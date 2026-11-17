import { planFigures } from '../../src/features/reports/figureMap';
import { activeAlerts, alertCheckToken, checkBudgetAlerts, dismissAlerts, setAlertThresholds } from '../../src/services/budgetAlertService';
import { copyBudgetsFromPrevious, effectiveBudgets, getDefaultTotalBudget, saveBudgets } from '../../src/services/budgetService';
import { ValidationError } from '../../src/services/context';
import { completeOnboarding } from '../../src/services/onboardingService';
import { getBudgetEditor, getPlan } from '../../src/services/planQueries';
import { getDrillDown, getMonthReport } from '../../src/services/reportQueries';
import { createTx, deleteTx } from '../../src/services/transactionService';
import { categoryId, testCtx } from '../helpers/setup';

function setup(monthlyBudget: number | null = 1_200_000) {
  const ctx = testCtx();
  completeOnboarding(ctx, {
    displayName: 'Alex',
    accounts: [{ name: 'HDFC', type: 'bank', openingBalance: 5_000_000, openingDate: '2026-08-01' }],
    monthlyBudget,
  });
  const hdfc = ctx.db.get<{ id: string }>("SELECT id FROM accounts WHERE name = 'HDFC'")!.id;
  const spend = (date: string, amount: number, cat = 'Snacks', extra: Record<string, unknown> = {}) => {
    const id = ctx.newId();
    createTx(ctx, { id, type: 'expense', date, amount, accountId: hdfc, categoryId: categoryId(ctx, cat), ...extra });
    ctx.tick();
    return id;
  };
  return { ctx, hdfc, spend, food: categoryId(ctx, 'Food & Dining'), transport: categoryId(ctx, 'Transport') };
}

const amounts = (ctx: ReturnType<typeof testCtx>, key: string) =>
  Object.fromEntries(effectiveBudgets(ctx.db, key).map((b) => [b.key, [b.amount, b.source]]));

describe('saving budgets', () => {
  it('every month: sets the default, and the onboarding total is part of it', () => {
    const { ctx, food } = setup();
    saveBudgets(ctx, '2026-10', 'every', [{ scope: 'category', targetId: food, amount: 450_000 }]);
    for (const key of ['2026-09', '2026-10', '2026-11'])
      expect(amounts(ctx, key)).toEqual({ total: [1_200_000, 'every'], [`category:${food}`]: [450_000, 'every'] });
  });

  it('this month only: overrides one month and leaves the others', () => {
    const { ctx } = setup();
    saveBudgets(ctx, '2026-10', 'month', [{ scope: 'total', targetId: null, amount: 1_500_000 }]);
    expect(amounts(ctx, '2026-10').total).toEqual([1_500_000, 'month']);
    expect(amounts(ctx, '2026-11').total).toEqual([1_200_000, 'every']);
    // Setting it back to the default leaves no override behind.
    saveBudgets(ctx, '2026-10', 'month', [{ scope: 'total', targetId: null, amount: 1_200_000 }]);
    expect(ctx.db.get<{ n: number }>('SELECT count(*) AS n FROM budgets WHERE period_key IS NOT NULL')!.n).toBe(0);
  });

  it('every month from now drops this and later months’ one-off changes, but keeps earlier ones', () => {
    const { ctx } = setup();
    for (const key of ['2026-09', '2026-10', '2026-12']) saveBudgets(ctx, key, 'month', [{ scope: 'total', targetId: null, amount: 1_000_000 }]);
    saveBudgets(ctx, '2026-10', 'every', [{ scope: 'total', targetId: null, amount: 1_300_000 }]);
    expect(amounts(ctx, '2026-09').total).toEqual([1_000_000, 'month']);
    expect(amounts(ctx, '2026-10').total).toEqual([1_300_000, 'every']);
    expect(amounts(ctx, '2026-12').total).toEqual([1_300_000, 'every']);
    expect(getDefaultTotalBudget(ctx.db)).toBe(1_300_000);
  });

  it('removing: every month deletes it; this month only is refused for an every-month budget', () => {
    const { ctx, food } = setup();
    saveBudgets(ctx, '2026-10', 'every', [{ scope: 'category', targetId: food, amount: 450_000 }]);
    expect(() => saveBudgets(ctx, '2026-10', 'month', [{ scope: 'category', targetId: food, amount: null }])).toThrow(ValidationError);
    expect(amounts(ctx, '2026-10')[`category:${food}`]).toEqual([450_000, 'every']); // the failed save rolled back
    saveBudgets(ctx, '2026-10', 'every', [{ scope: 'category', targetId: food, amount: null }]);
    expect(amounts(ctx, '2026-10')[`category:${food}`]).toBeUndefined();
  });

  it('validates amounts and categories, and audits every change', () => {
    const { ctx } = setup();
    const before = ctx.db.get<{ n: number }>("SELECT count(*) AS n FROM audit_log WHERE entity = 'budget'")!.n;
    expect(() => saveBudgets(ctx, '2026-10', 'every', [{ scope: 'total', targetId: null, amount: -1 }])).toThrow('zero or more');
    expect(() => saveBudgets(ctx, '2026-10', 'every', [{ scope: 'total', targetId: null, amount: 1.5 }])).toThrow('zero or more');
    expect(() => saveBudgets(ctx, '2026-10', 'every', [{ scope: 'category', targetId: categoryId(ctx, 'Allowance'), amount: 1 }])).toThrow('spending categories');
    expect(() => saveBudgets(ctx, '2026-10', 'every', [{ scope: 'category', targetId: null, amount: 1 }])).toThrow('category');
    saveBudgets(ctx, '2026-10', 'every', [
      { scope: 'total', targetId: null, amount: 1_000_000 },
      { scope: 'essential', targetId: null, amount: 600_000 },
    ]);
    expect(ctx.db.get<{ n: number }>("SELECT count(*) AS n FROM audit_log WHERE entity = 'budget'")!.n).toBe(before + 2);
  });

  it('copy last month makes this month match it, as this-month-only changes', () => {
    const { ctx, food, transport } = setup();
    saveBudgets(ctx, '2026-09', 'month', [
      { scope: 'total', targetId: null, amount: 1_000_000 },
      { scope: 'category', targetId: food, amount: 400_000 },
    ]);
    saveBudgets(ctx, '2026-10', 'month', [{ scope: 'category', targetId: transport, amount: 120_000 }]);
    expect(getBudgetEditor(ctx.db, '2026-10').copyChanges).toBe(3);
    expect(copyBudgetsFromPrevious(ctx, '2026-10')).toBe(3);
    expect(amounts(ctx, '2026-10')).toEqual({ total: [1_000_000, 'month'], [`category:${food}`]: [400_000, 'month'] });
    expect(amounts(ctx, '2026-11')).toEqual({ total: [1_200_000, 'every'] });
    expect(getBudgetEditor(ctx.db, '2026-10').copyChanges).toBe(0);
  });
});

describe('budget alerts', () => {
  it('fire once per threshold per month, highest first in the result', () => {
    const { ctx, spend } = setup(100_000); // ₹1,000
    spend('2026-10-02', 40_000);
    expect(checkBudgetAlerts(ctx, '2026-10-02')).toEqual([]);
    spend('2026-10-03', 15_000); // 55%
    expect(checkBudgetAlerts(ctx, '2026-10-03').map((a) => [a.key, a.threshold])).toEqual([['total', 50]]);
    expect(checkBudgetAlerts(ctx, '2026-10-03')).toEqual([]); // not again
    spend('2026-10-04', 40_000); // 95%: 75 and 90 crossed together → one alert at 90
    expect(checkBudgetAlerts(ctx, '2026-10-04').map((a) => a.threshold)).toEqual([90]);
    const sent = ctx.db.all<{ threshold: number }>("SELECT threshold FROM budget_alerts_sent WHERE period_key = '2026-10' ORDER BY threshold");
    expect(sent.map((r) => r.threshold)).toEqual([50, 75, 90]);
  });

  it('do not refire after an undo and redo, or after the budget moves to this-month-only', () => {
    const { ctx, spend } = setup(100_000);
    const id = spend('2026-10-05', 60_000);
    expect(checkBudgetAlerts(ctx, '2026-10-05')).toHaveLength(1);
    deleteTx(ctx, id);
    spend('2026-10-05', 60_000);
    saveBudgets(ctx, '2026-10', 'month', [{ scope: 'total', targetId: null, amount: 110_000 }]);
    expect(checkBudgetAlerts(ctx, '2026-10-05')).toEqual([]);
  });

  it('start again next month', () => {
    const { ctx, spend } = setup(100_000);
    spend('2026-10-05', 60_000);
    checkBudgetAlerts(ctx, '2026-10-05');
    spend('2026-11-02', 60_000);
    expect(checkBudgetAlerts(ctx, '2026-11-02').map((a) => [a.periodKey, a.threshold])).toEqual([['2026-11', 50]]);
  });

  it('cover category and essential budgets, and future-dated rows wait for their day', () => {
    const { ctx, spend, food } = setup(null);
    saveBudgets(ctx, '2026-10', 'every', [
      { scope: 'category', targetId: food, amount: 10_000 },
      { scope: 'essential', targetId: null, amount: 10_000 },
    ]);
    spend('2026-10-20', 10_000, 'Cafes'); // a Food & Dining subcategory, not essential
    expect(checkBudgetAlerts(ctx, '2026-10-19')).toEqual([]);
    expect(checkBudgetAlerts(ctx, '2026-10-20').map((a) => [a.key, a.threshold])).toEqual([[`category:${food}`, 100]]);
    spend('2026-10-20', 5_000, 'Groceries'); // essential by default
    expect(checkBudgetAlerts(ctx, '2026-10-20').map((a) => [a.key, a.threshold])).toEqual([['essential', 50]]);
  });

  it('use the configured levels; dismissing hides the current ones until the next alert', () => {
    const { ctx, spend } = setup(100_000);
    setAlertThresholds(ctx, [80, 100]);
    spend('2026-10-05', 60_000);
    expect(checkBudgetAlerts(ctx, '2026-10-05')).toEqual([]);
    spend('2026-10-06', 25_000);
    expect(checkBudgetAlerts(ctx, '2026-10-06').map((a) => a.threshold)).toEqual([80]);
    expect(activeAlerts(ctx.db, '2026-10-06').map((a) => [a.threshold, a.spent])).toEqual([[80, 85_000]]);
    ctx.tick();
    dismissAlerts(ctx);
    expect(activeAlerts(ctx.db, '2026-10-06')).toEqual([]);
    ctx.tick();
    spend('2026-10-07', 20_000);
    checkBudgetAlerts(ctx, '2026-10-07');
    expect(activeAlerts(ctx.db, '2026-10-07').map((a) => a.threshold)).toEqual([100]);
    expect(() => setAlertThresholds(ctx, [0])).toThrow(ValidationError);
  });

  it('the change token moves on every audited write, and not on a check that finds nothing', () => {
    const { ctx, spend } = setup(100_000);
    const t0 = alertCheckToken(ctx.db);
    spend('2026-10-02', 1_000);
    const t1 = alertCheckToken(ctx.db);
    expect(t1).toBeGreaterThan(t0);
    checkBudgetAlerts(ctx, '2026-10-02');
    expect(alertCheckToken(ctx.db)).toBe(t1);
  });
});

describe('the Plan tab', () => {
  function month() {
    const s = setup();
    const { ctx, spend, food } = s;
    saveBudgets(ctx, '2026-10', 'every', [
      { scope: 'category', targetId: food, amount: 450_000 },
      { scope: 'essential', targetId: null, amount: 500_000 },
    ]);
    for (let d = 1; d <= 21; d++) spend(`2026-10-${String(d).padStart(2, '0')}`, 25_000 + d * 100, d % 2 ? 'Cafes' : 'Bus');
    spend('2026-10-10', 1_500_000, 'Electronics'); // a one-off laptop
    spend('2026-10-22', 12_000, 'Snacks'); // today
    spend('2026-10-28', 9_999, 'Snacks'); // future-dated
    return s;
  }

  it('shows each budget with today’s allowance, and every figure drills down to its rows', () => {
    const { ctx } = month();
    const p = getPlan(ctx.db, '2026-10-22');
    expect(p.timing).toBe('current');
    expect(p.total!.allowance!.daysLeft).toBe(10);
    expect(p.total!.allowance!.overBy).toBeGreaterThan(0); // the laptop blew the budget
    expect(p.total!.allowance!.perDay).toBe(0);
    expect(p.categories.map((c) => c.name)).toEqual(['Food & Dining']);
    expect(p.byType.map((c) => c.name)).toEqual(['Essential']);
    const figures = planFigures(p);
    expect(figures.length).toBeGreaterThanOrEqual(11);
    for (const f of figures) expect([f.key, getDrillDown(ctx.db, f.figure).total]).toEqual([f.key, f.value]);
  });

  it('projects month-end spending without letting the laptop set the daily rate', () => {
    const { ctx } = month();
    const p = getPlan(ctx.db, '2026-10-22').projection;
    if (!p.ready) throw new Error('projection not ready');
    expect(p.outliers.map((o) => o.amount)).toEqual([1_500_000]);
    expect(p.ratePerDay).toBeGreaterThan(20_000);
    expect(p.ratePerDay).toBeLessThan(30_000);
    expect(p.projected).toBe(p.spent + p.ratePerDay * 9);
  });

  it('flags category budgets that add up to more than the total', () => {
    const { ctx, food, transport } = setup(500_000);
    saveBudgets(ctx, '2026-10', 'every', [
      { scope: 'category', targetId: food, amount: 400_000 },
      { scope: 'category', targetId: transport, amount: 200_000 },
    ]);
    const p = getPlan(ctx.db, '2026-10-05');
    expect(p.categoryBudgetSum).toBe(600_000);
    expect(p.categoryBudgetSum > p.total!.amount).toBe(true);
  });

  it('a past month shows final results; Reports shows the budget that month had', () => {
    const { ctx, spend } = setup();
    saveBudgets(ctx, '2026-09', 'month', [{ scope: 'total', targetId: null, amount: 900_000 }]);
    spend('2026-09-12', 950_000);
    const p = getPlan(ctx.db, '2026-10-05', '2026-09');
    expect(p.timing).toBe('past');
    expect(p.total).toMatchObject({ amount: 900_000, spent: 950_000, left: -50_000, allowance: null });
    expect(p.projection.ready).toBe(false);
    expect(p.alerts).toEqual([]);
    const r = getMonthReport(ctx.db, '2026-09', '2026-10-05');
    expect(r.budgets.map((b) => [b.key, b.amount, b.spent])).toEqual([['total', 900_000, 950_000]]);
  });

  it('with no budget, the Plan has nothing to show but still projects', () => {
    const { ctx, spend } = setup(null);
    for (let d = 1; d <= 8; d++) spend(`2026-10-0${d}`, 10_000);
    const p = getPlan(ctx.db, '2026-10-08');
    expect(p.total).toBeNull();
    expect(p.projection.ready).toBe(true);
  });

  it('the editor lists top-level categories with this month, every month and last month', () => {
    const { ctx, food } = setup();
    saveBudgets(ctx, '2026-09', 'month', [{ scope: 'category', targetId: food, amount: 300_000 }]);
    saveBudgets(ctx, '2026-10', 'every', [{ scope: 'category', targetId: food, amount: 450_000 }]);
    const e = getBudgetEditor(ctx.db, '2026-10');
    expect(e.total).toMatchObject({ amount: 1_200_000, every: 1_200_000, lastMonth: 1_200_000 });
    const f = e.categories.find((c) => c.targetId === food)!;
    expect(f).toMatchObject({ name: 'Food & Dining', amount: 450_000, every: 450_000, lastMonth: 300_000 });
    expect(e.categories.length).toBe(14);
  });
});
