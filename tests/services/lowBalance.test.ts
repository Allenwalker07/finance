import { createAccount, setAccountArchived, setMinBalance } from '../../src/services/accountService';
import { getHomeSummary } from '../../src/services/homeQueries';
import { lowBalanceWarnings, saveWarning } from '../../src/services/lowBalanceService';
import { completeOnboarding } from '../../src/services/onboardingService';
import { createRule, confirmReminder, setRulePaused, type RuleInput } from '../../src/services/recurringService';
import { getDrillDown } from '../../src/services/reportQueries';
import { createTx } from '../../src/services/transactionService';
import { lowBalanceText, saveWarningText } from '../../src/features/lowBalance/format';
import { categoryId, testCtx } from '../helpers/setup';

const TODAY = '2026-12-05';

function setup() {
  const ctx = testCtx();
  completeOnboarding(ctx, {
    displayName: 'Alex',
    accounts: [
      { name: 'HDFC', type: 'bank', openingBalance: 1_000_000, openingDate: '2026-09-01' },
      { name: 'Cash', type: 'cash', openingBalance: 50_000, openingDate: '2026-09-01' },
    ],
    monthlyBudget: null,
  });
  const id = (n: string) => ctx.db.get<{ id: string }>('SELECT id FROM accounts WHERE name = ?', [n])!.id;
  const [hdfc, cash] = [id('HDFC'), id('Cash')];
  const rent = (p: Partial<RuleInput> = {}): string =>
    createRule(ctx, {
      template: { type: 'expense', amount: 800_000, accountId: hdfc, categoryId: categoryId(ctx, 'Mobile recharge'), payee: 'Rent' },
      recurrence: { freq: 'monthly', interval: 1, byDay: null, startDate: '2026-12-28', endDate: null },
      mode: 'remind',
      isSubscription: false,
      ...p,
    });
  return { ctx, hdfc, cash, rent };
}

describe('low-balance warning (§6.4d)', () => {
  it('a recurring bill that would take HDFC under its minimum shows on Home, named and dated', () => {
    const { ctx, hdfc, rent } = setup();
    setMinBalance(ctx, hdfc, 500_000);
    rent();
    const [w] = getHomeSummary(ctx.db, TODAY).lowBalance;
    expect(w).toMatchObject({ name: 'HDFC', date: '2026-12-28', start: 1_000_000, balance: 200_000, short: 300_000, floor: 500_000, causeName: 'Rent' });
    expect(lowBalanceText(w, TODAY, '2026-12-06', false)).toBe('⚠ HDFC could drop ₹3,000 below its ₹5,000 minimum on 28 Dec (Rent)');
    expect(lowBalanceText(w, TODAY, '2026-12-06', true)).toBe('⚠ HDFC could drop below its minimum on 28 Dec (Rent)');
    // The starting figure is the account's balance, which drills down to its rows.
    expect(getDrillDown(ctx.db, { kind: 'balance', accountId: hdfc, asOf: TODAY }).total).toBe(w.start);
    expect(w.start + w.steps.reduce((s, x) => s + x.cause.delta, 0)).toBe(w.balance);
  });

  it('nothing shows when the money is there, the rule is paused, or the bill is beyond 30 days', () => {
    const { ctx, hdfc, rent } = setup();
    rent({ template: { type: 'expense', amount: 900_000, accountId: hdfc, categoryId: categoryId(ctx, 'Mobile recharge'), payee: 'Rent' } });
    expect(lowBalanceWarnings(ctx.db, TODAY)).toEqual([]); // ₹10,000 − ₹9,000 stays above ₹0
    const big = rent({ recurrence: { freq: 'monthly', interval: 1, byDay: null, startDate: '2027-01-10', endDate: null } });
    expect(lowBalanceWarnings(ctx.db, TODAY)).toEqual([]); // 10 Jan is 36 days away
    expect(lowBalanceWarnings(ctx.db, '2026-12-12').map((w) => [w.date, w.causeName])).toEqual([['2027-01-10', 'Rent']]);
    setRulePaused(ctx, big, true);
    expect(lowBalanceWarnings(ctx.db, '2026-12-12')).toEqual([]);
  });

  it('a confirmed bill is counted once, as a row, not again as still due', () => {
    const { ctx, hdfc, rent } = setup();
    setMinBalance(ctx, hdfc, 500_000);
    const r = rent({ recurrence: { freq: 'monthly', interval: 1, byDay: null, startDate: '2026-12-03', endDate: null } });
    expect(lowBalanceWarnings(ctx.db, TODAY)[0]).toMatchObject({ date: TODAY, balance: 200_000 }); // overdue reminder counts today
    confirmReminder(ctx, r, '2026-12-03');
    const home = getHomeSummary(ctx.db, TODAY);
    expect(home.belowMinimum).toHaveLength(1); // now it's real: the existing warning covers it…
    expect(home.lowBalance).toEqual([]); // …so Home doesn't say it twice
  });

  it('an overdrawn cash wallet shows; credit cards and archived accounts are left out', () => {
    const { ctx, cash } = setup();
    createTx(ctx, { id: ctx.newId(), type: 'expense', date: '2026-12-04', amount: 80_000, accountId: cash, categoryId: categoryId(ctx, 'Snacks') });
    const [w] = getHomeSummary(ctx.db, TODAY).lowBalance;
    expect(w).toMatchObject({ name: 'Cash', already: true, short: 30_000 });
    expect(lowBalanceText(w, TODAY, '2026-12-06', false)).toBe('⚠ Cash is overdrawn by ₹300');
    setAccountArchived(ctx, cash, true);
    expect(lowBalanceWarnings(ctx.db, TODAY)).toEqual([]);
    const card = createAccount(ctx, { name: 'Card', type: 'credit', openingBalance: -200_000, openingDate: '2026-09-01' });
    expect(lowBalanceWarnings(ctx.db, TODAY)).toEqual([]);
    expect(saveWarning(ctx.db, { id: ctx.newId(), type: 'expense', date: TODAY, amount: 1_000, accountId: card })).toBeNull();
  });

  it('saving: prompts when the row takes an account under its minimum or below ₹0', () => {
    const { ctx, hdfc, cash } = setup();
    setMinBalance(ctx, hdfc, 500_000);
    const spend = { id: ctx.newId(), type: 'expense' as const, date: TODAY, amount: 600_000, accountId: hdfc };
    const w = saveWarning(ctx.db, spend)!;
    expect(w).toEqual({ accountId: hdfc, name: 'HDFC', before: 1_000_000, after: 400_000, floor: 500_000 });
    expect(saveWarningText(w)).toEqual({ title: 'This leaves HDFC at ₹4,000', message: 'That’s ₹1,000 under its ₹5,000 minimum balance.' });
    expect(saveWarning(ctx.db, { ...spend, amount: 500_000 })).toBeNull();

    const atm = { id: ctx.newId(), type: 'transfer' as const, date: TODAY, amount: 60_000, accountId: cash, toAccountId: hdfc };
    expect(saveWarningText(saveWarning(ctx.db, atm)!)).toEqual({ title: 'This leaves Cash at −₹100', message: 'That’s ₹100 overdrawn.' });
    // Editing a saved row compares with what it replaces.
    createTx(ctx, { ...spend, amount: 400_000, categoryId: categoryId(ctx, 'Snacks') });
    expect(saveWarning(ctx.db, { ...spend, amount: 450_000 })).toBeNull();
    expect(saveWarning(ctx.db, { ...spend, amount: 550_000 })).toMatchObject({ before: 600_000, after: 450_000 });
  });
});
