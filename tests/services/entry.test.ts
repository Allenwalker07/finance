import { createAccount } from '../../src/services/accountService';
import { activityTitle, groupByDay, listActivity } from '../../src/services/activityQueries';
import { frequentCategories, listCategoryTree } from '../../src/services/categoryService';
import { clearDraft, defaultAccount, findSimilarRecent, loadDraft, rememberAccount, saveDraft } from '../../src/services/entryService';
import { createTx, deleteTx, type TxInput } from '../../src/services/transactionService';
import { deletedCount, purgeExpired } from '../../src/services/trashService';
import { categoryId, testCtx } from '../helpers/setup';

function setup() {
  const ctx = testCtx();
  const A = createAccount(ctx, { name: 'HDFC', type: 'bank', openingBalance: 1_000_000, openingDate: '2026-09-01' });
  const B = createAccount(ctx, { name: 'SBI', type: 'bank', openingBalance: 500_000, openingDate: '2026-09-01' });
  const add = (p: Omit<TxInput, 'id'>) => {
    const id = ctx.newId();
    createTx(ctx, { id, ...p });
    ctx.tick(60_000);
    return id;
  };
  return { ctx, A, B, add, cat: (n: string) => categoryId(ctx, n) };
}

describe('categories', () => {
  it('builds a two-level tree in display order', () => {
    const { ctx } = setup();
    const tree = listCategoryTree(ctx.db, 'expense');
    expect(tree[0].name).toBe('Food & Dining');
    expect(tree[0].children.map((c) => c.name)).toContain('College meals');
    expect(listCategoryTree(ctx.db, 'income').map((c) => c.name)).toContain('Allowance');
  });

  it('puts the categories you use most first, then fills with defaults', () => {
    const { ctx, A, add, cat } = setup();
    for (let i = 0; i < 3; i++) add({ type: 'expense', date: '2026-10-05', amount: 4_000, accountId: A, categoryId: cat('Snacks') });
    add({ type: 'expense', date: '2026-10-05', amount: 4_000, accountId: A, categoryId: cat('Auto-rickshaw') });
    const f = frequentCategories(ctx.db, 'expense', '2026-10-11', 6);
    expect(f.slice(0, 2).map((c) => c.name)).toEqual(['Snacks', 'Auto-rickshaw']);
    expect(f).toHaveLength(6);
    expect(new Set(f.map((c) => c.id)).size).toBe(6);
  });
});

describe('entry defaults are explicit', () => {
  it('prefers the category default, then last used, then the first account', () => {
    const { ctx, A, B, cat } = setup();
    expect(defaultAccount(ctx.db, null)).toEqual({ accountId: A, reason: 'first' });
    rememberAccount(ctx.db, B);
    expect(defaultAccount(ctx.db, cat('Snacks'))).toEqual({ accountId: B, reason: 'last-used' });
    ctx.db.run('UPDATE categories SET default_account_id = ? WHERE name = ?', [A, 'Food & Dining']);
    expect(defaultAccount(ctx.db, cat('Snacks'))).toEqual({ accountId: A, reason: 'category' }); // inherited from parent
  });

  it('ignores a remembered account that has been archived', () => {
    const { ctx, A, B } = setup();
    rememberAccount(ctx.db, B);
    ctx.db.run('UPDATE accounts SET archived_at = ? WHERE id = ?', [ctx.now(), B]);
    expect(defaultAccount(ctx.db, null)).toEqual({ accountId: A, reason: 'first' });
  });
});

describe('similar-entry warning', () => {
  it('flags the same amount, category, account and date within 15 minutes only', () => {
    const { ctx, A, B, add, cat } = setup();
    const id = add({ type: 'expense', date: '2026-10-11', amount: 8_000, accountId: A, categoryId: cat('College meals') });
    const probe = { id: 'new', type: 'expense' as const, amount: 8_000, date: '2026-10-11', accountId: A, categoryId: cat('College meals') };
    expect(findSimilarRecent(ctx.db, probe, ctx.now())?.id).toBe(id);
    expect(findSimilarRecent(ctx.db, { ...probe, accountId: B }, ctx.now())).toBeNull();
    expect(findSimilarRecent(ctx.db, { ...probe, amount: 8_001 }, ctx.now())).toBeNull();
    expect(findSimilarRecent(ctx.db, probe, new Date(Date.parse(ctx.now()) + 20 * 60_000).toISOString())).toBeNull();
    deleteTx(ctx, id);
    expect(findSimilarRecent(ctx.db, probe, ctx.now())).toBeNull();
  });
});

describe('drafts survive restarts', () => {
  it('saves, loads and clears', () => {
    const { ctx } = setup();
    saveDraft(ctx.db, 'entry', { amount: '250', type: 'expense' }, ctx.now());
    saveDraft(ctx.db, 'entry', { amount: '250+30', type: 'expense' }, ctx.now());
    expect(loadDraft(ctx.db, 'entry')?.value).toEqual({ amount: '250+30', type: 'expense' });
    clearDraft(ctx.db, 'entry');
    expect(loadDraft(ctx.db, 'entry')).toBeNull();
  });
});

describe('activity', () => {
  it('searches text, category, account and exact amounts, newest first', () => {
    const { ctx, A, B, add, cat } = setup();
    add({ type: 'expense', date: '2026-10-09', amount: 16_100, accountId: A, categoryId: cat('Food delivery'), payee: 'SWIGGY' });
    add({ type: 'expense', date: '2026-10-10', amount: 4_500, accountId: B, categoryId: cat('Auto-rickshaw'), description: 'Auto to college' });
    add({ type: 'transfer', date: '2026-10-11', amount: 200_000, accountId: A, toAccountId: B });
    expect(listActivity(ctx.db).map((r) => r.date)).toEqual(['2026-10-11', '2026-10-10', '2026-10-09']);
    expect(listActivity(ctx.db, { search: 'swiggy' }).map((r) => r.payee)).toEqual(['SWIGGY']);
    expect(listActivity(ctx.db, { search: 'food' })).toHaveLength(1); // parent category name
    expect(listActivity(ctx.db, { search: '45' }).map((r) => r.description)).toEqual(['Auto to college']);
    expect(listActivity(ctx.db, { search: '161' })).toHaveLength(1);
    expect(listActivity(ctx.db, { accountId: B })).toHaveLength(2); // includes transfer into B
    expect(listActivity(ctx.db, { types: ['transfer'] }).map(activityTitle)).toEqual(['HDFC → SBI']);
    expect(listActivity(ctx.db, { search: '100%' })).toHaveLength(0); // LIKE wildcards are escaped
  });

  it('groups by day with the same expense rule as reports (transfers excluded)', () => {
    const { ctx, A, B, add, cat } = setup();
    add({ type: 'expense', date: '2026-10-11', amount: 60_000, shareAmount: 20_000, accountId: A, categoryId: cat('Taxi') });
    add({ type: 'transfer', date: '2026-10-11', amount: 100_000, accountId: A, toAccountId: B });
    add({ type: 'income', date: '2026-10-11', amount: 5_000, accountId: A, categoryId: cat('Refunds & cashback') });
    const [day] = groupByDay(listActivity(ctx.db));
    expect(day).toMatchObject({ date: '2026-10-11', expenses: 15_000, income: 0 });
    expect(day.rows).toHaveLength(3);
  });
});

describe('recently deleted', () => {
  it('keeps deleted rows for 30 days, then purges them with an audit record', () => {
    const { ctx, A, add, cat } = setup();
    const id = add({ type: 'expense', date: '2026-10-05', amount: 1_000, accountId: A, categoryId: cat('Snacks') });
    deleteTx(ctx, id);
    expect(listActivity(ctx.db, { deleted: true }).map((r) => r.id)).toEqual([id]);
    ctx.tick(29 * 86_400_000);
    expect(purgeExpired(ctx)).toBe(0);
    ctx.tick(2 * 86_400_000);
    expect(purgeExpired(ctx)).toBe(1);
    expect(deletedCount(ctx.db)).toBe(0);
    const log = ctx.db.get<{ before_json: string }>("SELECT before_json FROM audit_log WHERE entity_id = ? AND action = 'purge'", [id]);
    expect(JSON.parse(log!.before_json).amount).toBe(1_000);
  });
});
