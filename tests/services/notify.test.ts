import { DEFAULT_NOTIFY, planNotifications } from '../../src/domain/notify';
import { ValidationError } from '../../src/services/context';
import { getNotifyInput, getNotifySettings, isNoSpendDay, markNoSpendDay, setNotifySettings } from '../../src/services/notifyQueries';
import { completeOnboarding } from '../../src/services/onboardingService';
import { createRule } from '../../src/services/recurringService';
import { createTx } from '../../src/services/transactionService';
import { categoryId, testCtx } from '../helpers/setup';

function setup() {
  const ctx = testCtx();
  completeOnboarding(ctx, { displayName: '', accounts: [{ name: 'HDFC', type: 'bank', openingBalance: 1_000_000, openingDate: '2026-09-01' }], monthlyBudget: 1_200_000 });
  const hdfc = ctx.db.get<{ id: string }>('SELECT id FROM accounts')!.id;
  const spend = (date: string, amount: number) => createTx(ctx, { id: ctx.newId(), type: 'expense', date, amount, accountId: hdfc, categoryId: categoryId(ctx, 'Snacks') });
  return { ctx, hdfc, spend };
}

describe('notification inputs', () => {
  it('this week vs the usual week, what the budget allows, bills due, and days already handled', () => {
    const { ctx, hdfc, spend } = setup();
    for (const d of ['2026-10-05', '2026-10-12', '2026-10-19']) spend(d, 200_000); // three past Mondays
    spend('2026-10-26', 50_000); // today (Monday 26 Oct)
    createRule(ctx, {
      template: { type: 'expense', amount: 29_900, accountId: hdfc, categoryId: categoryId(ctx, 'Mobile recharge'), payee: 'Jio' },
      recurrence: { freq: 'monthly', interval: 1, byDay: 28, startDate: '2026-10-28', endDate: null },
      mode: 'remind',
      isSubscription: true,
    });
    markNoSpendDay(ctx, '2026-10-27');
    const input = getNotifyInput(ctx.db, '2026-10-26T12:00');
    expect(input.week).toMatchObject({ spent: 50_000, usual: 150_000 }); // (2000×3 + 0) ÷ 4 weeks
    expect(input.bills).toEqual([{ ruleId: expect.any(String), due: '2026-10-28', payee: 'Jio', amount: 29_900, remind: true }]);
    expect([...input.handledDays].sort()).toEqual(['2026-10-26', '2026-10-27']);
    const plan = planNotifications({ ...DEFAULT_NOTIFY, enabled: true }, input);
    expect(plan.filter((p) => p.kind === 'daily').map((p) => p.ref)).toEqual(['2026-10-28', '2026-10-29', '2026-10-30', '2026-10-31', '2026-11-01']);
  });

  it('no-spend days can’t be marked on a day with spending; settings round-trip with defaults filled in', () => {
    const { ctx, spend } = setup();
    spend('2026-10-26', 1_000);
    expect(() => markNoSpendDay(ctx, '2026-10-26')).toThrow(ValidationError);
    markNoSpendDay(ctx, '2026-10-25');
    markNoSpendDay(ctx, '2026-10-25');
    expect(isNoSpendDay(ctx.db, '2026-10-25')).toBe(true);
    expect(getNotifySettings(ctx.db)).toEqual(DEFAULT_NOTIFY);
    setNotifySettings(ctx, { ...DEFAULT_NOTIFY, enabled: true, daily: { on: true, hour: 22, minute: 0 } });
    expect(getNotifySettings(ctx.db)).toMatchObject({ enabled: true, daily: { hour: 22, minute: 0 }, weekly: DEFAULT_NOTIFY.weekly });
  });
});
