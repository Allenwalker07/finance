import { completeOnboarding } from '../../src/services/onboardingService';
import { getHomeSummary } from '../../src/services/homeQueries';
import { getDrillDown } from '../../src/services/reportQueries';
import { createTx } from '../../src/services/transactionService';
import { categoryId, testCtx } from '../helpers/setup';

describe('home summary', () => {
  it('shows every account balance and only this month in the totals', () => {
    const ctx = testCtx();
    completeOnboarding(ctx, {
      displayName: 'Alex',
      accounts: [
        { name: 'HDFC', type: 'bank', openingBalance: 1_000_000, openingDate: '2026-09-01' },
        { name: 'Cash', type: 'cash', openingBalance: 50_000, openingDate: '2026-09-01' },
      ],
      monthlyBudget: 1_200_000,
    });
    const [hdfc] = ctx.db.all<{ id: string }>("SELECT id FROM accounts WHERE name = 'HDFC'");
    const food = categoryId(ctx, 'Food & Dining');
    createTx(ctx, { id: ctx.newId(), type: 'expense', date: '2026-09-20', amount: 10_000, accountId: hdfc.id, categoryId: food });
    createTx(ctx, { id: ctx.newId(), type: 'expense', date: '2026-10-05', amount: 8_000, accountId: hdfc.id, categoryId: food });

    const h = getHomeSummary(ctx.db, '2026-10-11');
    expect(h.period).toEqual({ key: '2026-10', start: '2026-10-01', end: '2026-10-31' });
    expect(h.displayName).toBe('Alex');
    expect(h.combined).toBe(1_050_000 - 18_000);
    expect(h.expenses).toBe(8_000); // September's expense is not in October
    expect(h.income).toBe(0);
    expect(h.budget).toMatchObject({ amount: 1_200_000, spent: 8_000 });
    expect(h.accounts.map((a) => [a.name, a.balance])).toEqual([
      ['HDFC', 982_000],
      ['Cash', 50_000],
    ]);
  });

  it('the last 7 days end today, and their bars sum to that range\'s expenses drill-down', () => {
    const ctx = testCtx();
    completeOnboarding(ctx, { displayName: '', accounts: [{ name: 'HDFC', type: 'bank', openingBalance: 1_000_000, openingDate: '2026-09-01' }], monthlyBudget: null });
    const [hdfc] = ctx.db.all<{ id: string }>("SELECT id FROM accounts WHERE name = 'HDFC'");
    const food = categoryId(ctx, 'Food & Dining');
    const spend = (date: string, amount: number) => createTx(ctx, { id: ctx.newId(), type: 'expense', date, amount, accountId: hdfc.id, categoryId: food });
    spend('2026-09-28', 99_000); // 8 days before today: outside the week
    spend('2026-09-29', 5_000); // the week crosses the month boundary
    spend('2026-10-05', 8_000);
    spend('2026-10-05', 2_000);

    const h = getHomeSummary(ctx.db, '2026-10-05');
    expect(h.week.map((d) => d.date)).toEqual(['2026-09-29', '2026-09-30', '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05']);
    expect(h.week.map((d) => d.expenses)).toEqual([5_000, 0, 0, 0, 0, 0, 10_000]);
    const drill = getDrillDown(ctx.db, { kind: 'expenses', start: h.week[0].date, end: h.week[6].date });
    expect(drill.total).toBe(15_000);
  });

  it('"Log your first expense" counts every month, not just this one', () => {
    const ctx = testCtx();
    completeOnboarding(ctx, { displayName: '', accounts: [{ name: 'HDFC', type: 'bank', openingBalance: 1_000_000, openingDate: '2026-09-01' }], monthlyBudget: null });
    expect(getHomeSummary(ctx.db, '2026-09-10').totalTransactions).toBe(0); // the opening balance isn't a transaction
    const [hdfc] = ctx.db.all<{ id: string }>("SELECT id FROM accounts WHERE name = 'HDFC'");
    createTx(ctx, { id: ctx.newId(), type: 'expense', date: '2026-09-20', amount: 10_000, accountId: hdfc.id, categoryId: categoryId(ctx, 'Food & Dining') });

    const october = getHomeSummary(ctx.db, '2026-10-02');
    expect(october.transactionCount).toBe(0); // nothing yet this month…
    expect(october.totalTransactions).toBe(1); // …but the user has logged before, so Home doesn't ask for a "first" expense
  });
});
