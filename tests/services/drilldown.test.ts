import { homeFigures, reportFigures } from '../../src/features/reports/figureMap';
import { getHomeSummary } from '../../src/services/homeQueries';
import { completeOnboarding } from '../../src/services/onboardingService';
import { availableMonths, getComparison, getDrillDown, getMonthReport } from '../../src/services/reportQueries';
import { createTx, deleteTx } from '../../src/services/transactionService';
import { categoryId, testCtx } from '../helpers/setup';

/** A realistic month: every kind of row the app can record in Phase 3, across three accounts. */
function seeded() {
  const ctx = testCtx();
  completeOnboarding(ctx, {
    displayName: 'Alex',
    accounts: [
      { name: 'HDFC', type: 'bank', openingBalance: 1_840_000, openingDate: '2026-09-01' },
      { name: 'SBI', type: 'bank', openingBalance: 650_050, openingDate: '2026-09-01' },
      { name: 'Cash', type: 'cash', openingBalance: 80_000, openingDate: '2026-10-10' }, // opened mid-month
    ],
    monthlyBudget: 1_200_000,
  });
  const acc = (n: string) => ctx.db.get<{ id: string }>('SELECT id FROM accounts WHERE name = ?', [n])!.id;
  const [hdfc, sbi, cash] = ['HDFC', 'SBI', 'Cash'].map(acc);
  const cat = (n: string) => categoryId(ctx, n);
  const add = (p: Parameters<typeof createTx>[1] extends infer T ? Omit<T, 'id'> : never) => {
    const id = ctx.newId();
    createTx(ctx, { id, ...p } as Parameters<typeof createTx>[1]);
    ctx.tick();
    return id;
  };
  const cats = ['Snacks', 'Cafes', 'Taxi', 'Bus', 'Groceries', 'Stationery', 'Movies', 'Medicines', 'Mobile recharge'];
  for (let d = 1; d <= 16; d++) {
    const date = `2026-10-${String(d).padStart(2, '0')}`;
    add({ type: 'expense', date, amount: 1_000 * d + 50, accountId: d % 3 ? hdfc : sbi, categoryId: cat(cats[d % cats.length]) });
    if (d % 4 === 0) add({ type: 'expense', date, amount: 60_000, shareAmount: 20_000, accountId: hdfc, categoryId: cat('Taxi') });
  }
  add({ type: 'expense', date: '2026-10-12', amount: 4_000, accountId: cash, categoryId: cat('Snacks'), isEssential: true });
  add({ type: 'income', date: '2026-10-01', amount: 500_000, accountId: sbi, categoryId: cat('Allowance') });
  add({ type: 'income', date: '2026-10-05', amount: 20_000, accountId: hdfc, categoryId: cat('Refunds & cashback') });
  add({ type: 'transfer', date: '2026-10-10', amount: 200_000, accountId: hdfc, toAccountId: cash });
  add({ type: 'adjustment', date: '2026-10-14', amount: -1_550, accountId: hdfc, adjustmentReason: 'Bank charges I missed' });
  add({ type: 'expense', date: '2026-09-28', amount: 99_900, accountId: hdfc, categoryId: cat('Clothing') });
  const gone = add({ type: 'expense', date: '2026-10-03', amount: 77_700, accountId: hdfc, categoryId: cat('Shopping') });
  deleteTx(ctx, gone);
  return ctx;
}

describe('every dashboard and report figure drills down to rows that sum to it', () => {
  const ctx = seeded();
  const today = '2026-10-16';

  it('Home', () => {
    const h = getHomeSummary(ctx.db, today);
    const figures = homeFigures(h);
    expect(figures.length).toBeGreaterThan(8);
    for (const f of figures) expect([f.key, getDrillDown(ctx.db, f.figure).total]).toEqual([f.key, f.value]);
    // Every category is listed (no "Everything else"), and together they add up to the month's spending.
    expect(h.topCategories.reduce((n, c) => n + c.amount, 0)).toBe(h.expenses);
    expect(h.topCategories.length).toBeGreaterThan(5);
    expect(h.topCategories.map((c) => c.name)).not.toContain('Everything else');
  });

  it('Reports: this month and last month', () => {
    for (const key of ['2026-10', '2026-09']) {
      const v = getMonthReport(ctx.db, key, today);
      const figures = reportFigures(v);
      expect(figures.length).toBeGreaterThan(key === '2026-10' ? 30 : 5);
      for (const f of figures) expect([key, f.key, getDrillDown(ctx.db, f.figure).total]).toEqual([key, f.key, f.value]);
      const s = v.report.summary;
      expect(s.openingCombined + s.netCashFlow + s.otherMovements).toBe(s.closingCombined);
    }
  });

  it('drill-down rows carry each row’s contribution, deleted rows excluded', () => {
    const v = getMonthReport(ctx.db, '2026-10', today);
    const d = getDrillDown(ctx.db, { kind: 'expenses', start: v.report.period.start, end: v.report.period.end });
    expect(d.lines.some((l) => l.row.category_name === 'Shopping')).toBe(false);
    const split = d.lines.find((l) => l.row.share_amount === 20_000)!;
    expect(split.amount).toBe(20_000); // my share, not the ₹600 paid
    const refund = d.lines.find((l) => l.row.category_name === 'Refunds & cashback')!;
    expect(refund.amount).toBe(-20_000);
    expect(d.lines.map((l) => l.row.date)).toEqual([...d.lines.map((l) => l.row.date)].sort().reverse());
  });

  it('month list and comparison', () => {
    expect(availableMonths(ctx.db, today).map((p) => p.key)).toEqual(['2026-09', '2026-10']);
    const c = getComparison(ctx.db, '2026-09', '2026-10', today);
    expect(c.comparison.expenses.base).toBe(99_900);
    expect(c.comparison.expenses.cur).toBe(c.cur.summary.expenses);
    expect(c.comparison.categories[0].change.kind).toBe('new'); // a category with no September spend
  });
});
