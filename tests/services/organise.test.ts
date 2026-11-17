import { listActivity } from '../../src/services/activityQueries';
import { completeOnboarding } from '../../src/services/onboardingService';
import { deleteSavedFilter, EMPTY_FILTER, listSavedFilters, resolveFilter, saveFilter } from '../../src/services/savedFilterService';
import { payeeCompletions, suggestCategory } from '../../src/services/suggestService';
import { listTags, setTxTags, tagsForTx } from '../../src/services/tagService';
import { createTx, deleteTx } from '../../src/services/transactionService';
import { categoryId, testCtx } from '../helpers/setup';

function setup() {
  const ctx = testCtx();
  completeOnboarding(ctx, { displayName: '', accounts: [{ name: 'HDFC', type: 'bank', openingBalance: 100_000, openingDate: '2026-09-01' }], monthlyBudget: null });
  const hdfc = ctx.db.get<{ id: string }>('SELECT id FROM accounts')!.id;
  const add = (p: { date: string; amount: number; cat: string; payee?: string; description?: string; share?: number }) => {
    const id = ctx.newId();
    createTx(ctx, { id, type: 'expense', date: p.date, amount: p.amount, shareAmount: p.share, accountId: hdfc, categoryId: categoryId(ctx, p.cat), payee: p.payee, description: p.description });
    ctx.tick();
    return id;
  };
  return { ctx, add };
}

describe('tags', () => {
  it('replaces a transaction’s tags, merges names case-insensitively, audits the change', () => {
    const { ctx, add } = setup();
    const a = add({ date: '2026-10-01', amount: 5_000, cat: 'Snacks' });
    const b = add({ date: '2026-10-02', amount: 7_000, cat: 'Snacks' });
    setTxTags(ctx, a, ['#Goa trip', ' goa  TRIP ', 'work']);
    setTxTags(ctx, b, ['Goa Trip']);
    expect(tagsForTx(ctx.db, a).map((t) => t.name)).toEqual(['Goa trip', 'work']);
    expect(listTags(ctx.db).map((t) => [t.name, t.count])).toEqual([['Goa trip', 2], ['work', 1]]);
    const goa = listTags(ctx.db)[0].id;
    expect(listActivity(ctx.db, { tagId: goa }).map((r) => r.id).sort()).toEqual([a, b].sort());
    expect(listActivity(ctx.db, { search: 'goa' })).toHaveLength(2);
    setTxTags(ctx, a, []);
    expect(tagsForTx(ctx.db, a)).toEqual([]);
    const audits = ctx.db.all<{ before_json: string; after_json: string }>("SELECT before_json, after_json FROM audit_log WHERE entity = 'transaction' AND entity_id = ? AND action = 'update'", [a]);
    expect(audits.map((x) => JSON.parse(x.after_json).tags)).toEqual([['Goa trip', 'work'], []]);
    deleteTx(ctx, b);
    expect(listTags(ctx.db)).toEqual([]); // counts only live rows
    expect(() => setTxTags(ctx, b, ['x'])).toThrow(/restore it first/);
  });
});

describe('activity filters', () => {
  it('filters by amount range on my share, and by month', () => {
    const { ctx, add } = setup();
    add({ date: '2026-09-30', amount: 50_000, cat: 'Taxi' });
    const split = add({ date: '2026-10-01', amount: 60_000, share: 20_000, cat: 'Taxi' });
    add({ date: '2026-10-02', amount: 9_000, cat: 'Snacks' });
    const f = resolveFilter({ ...EMPTY_FILTER, minAmount: 10_000, maxAmount: 30_000, range: 'this-month' }, '2026-10-16', 1);
    expect(f).toMatchObject({ from: '2026-10-01', to: '2026-10-31', minAmount: 10_000 });
    expect(listActivity(ctx.db, f).map((r) => r.id)).toEqual([split]);
    expect(resolveFilter({ ...EMPTY_FILTER, range: 'last-month' }, '2026-10-16', 1)).toMatchObject({ from: '2026-09-01', to: '2026-09-30' });
    expect(listActivity(ctx.db, { categoryId: categoryId(ctx, 'Transport') })).toHaveLength(2); // parent matches children
  });

  it('saved filters: save, replace by name, delete', () => {
    const { ctx } = setup();
    const id = saveFilter(ctx, 'Taxis', { ...EMPTY_FILTER, categoryId: 'x' });
    expect(saveFilter(ctx, ' taxis ', { ...EMPTY_FILTER, categoryId: 'y' })).toBe(id);
    expect(listSavedFilters(ctx.db)).toEqual([{ id, name: 'taxis', filter: { ...EMPTY_FILTER, categoryId: 'y' } }]);
    deleteSavedFilter(ctx, id);
    expect(listSavedFilters(ctx.db)).toEqual([]);
    expect(() => saveFilter(ctx, '  ', EMPTY_FILTER)).toThrow(/name/);
  });
});

describe('payee suggestions', () => {
  it('suggests the usual category with a reason, from payee or note', () => {
    const { ctx, add } = setup();
    for (const d of ['01', '02', '03']) add({ date: `2026-10-${d}`, amount: 2_000, cat: 'Snacks', payee: 'SUNNY CORNER BAKERY' });
    add({ date: '2026-10-04', amount: 2_000, cat: 'Cafes', description: 'Sunny Corner  Bakery' });
    add({ date: '2026-10-05', amount: 2_000, cat: 'Uncategorised', payee: 'Sunny Corner Bakery' });
    const s = suggestCategory(ctx.db, 'sunny corner bakery', 'expense');
    expect(s).toMatchObject({ categoryId: categoryId(ctx, 'Snacks'), count: 3, total: 4, categoryName: 'Snacks' });
    expect(s!.reason).toBe("based on 3 of 4 'sunny corner bakery' entries");
    expect(suggestCategory(ctx.db, 'nobody', 'expense')).toBeNull();
    expect(payeeCompletions(ctx.db, 'sunny', 'expense')).toEqual(['SUNNY CORNER BAKERY']);
    expect(payeeCompletions(ctx.db, 'SUNNY CORNER BAKERY', 'expense')).toEqual([]); // already typed in full
  });
});
