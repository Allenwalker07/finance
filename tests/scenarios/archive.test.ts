/**
 * §5 Categories (and §4 accounts): archiving hides a category or account from new entries, but past
 * reports, drill-downs and balances stay exactly as they were.
 */
import { setAccountArchived } from '../../src/services/accountService';
import { frequentCategories, listCategoryTree, setCategoryArchived } from '../../src/services/categoryService';
import { getDrillDown } from '../../src/services/reportQueries';
import { world } from './world';

describe('archiving (§5, §4)', () => {
  it('a category archived after October leaves October’s report, its line and its drill-down unchanged', () => {
    const w = world();
    const stationery = w.cat('Stationery');
    w.spend('2026-10-05', 12_000, w.hdfc, 'Stationery');
    w.spend('2026-10-06', 3_000, w.hdfc, 'Snacks');
    const before = w.report();
    const figure = { kind: 'expenses', start: '2026-10-01', end: '2026-10-31', categoryId: stationery } as const;
    const drillBefore = getDrillDown(w.ctx.db, figure);

    setCategoryArchived(w.ctx, stationery, true);
    const after = w.report();
    expect(after.report).toEqual(before.report);
    expect(after.categories.get(stationery)).toBeDefined(); // still named in history
    const drillAfter = getDrillDown(w.ctx.db, figure);
    expect(drillAfter.total).toBe(12_000);
    expect(drillAfter.lines.map((l) => [l.row.id, l.amount])).toEqual(drillBefore.lines.map((l) => [l.row.id, l.amount]));

    // …but it isn't offered for new entries.
    const offered = listCategoryTree(w.ctx.db, 'expense').flatMap((c) => [c.id, ...c.children.map((k) => k.id)]);
    expect(offered).not.toContain(stationery);
    expect(frequentCategories(w.ctx.db, 'expense', '2026-10-20').map((c) => c.id)).not.toContain(stationery);
  });

  it('an archived account keeps its balance in history and in the month it moved', () => {
    const w = world();
    w.spend('2026-10-05', 20_000, w.cash);
    w.add({ type: 'transfer', date: '2026-10-07', amount: 30_000, accountId: w.cash, toAccountId: w.hdfc });
    const before = w.report();
    setAccountArchived(w.ctx, w.cash, true);
    const after = w.report();
    expect(after.report).toEqual(before.report);
    const cash = after.accounts.find((a) => a.id === w.cash)!;
    expect([cash.opening, cash.closing, cash.archived_at !== null]).toEqual([50_000, 0, true]);
    expect(w.totals().bal.combined).toBe(1_550_000 - 20_000);
  });
});
