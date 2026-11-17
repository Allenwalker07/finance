/**
 * Safe to spend from chosen spending accounts (HDFC), with savings (SBI, Cash) left out:
 * start-of-day balance − bills still due, shared over the days left, minus money out today.
 */
import { homeFigures, planFigures } from '../../src/features/reports/figureMap';
import { getHomeSummary } from '../../src/services/homeQueries';
import { getNotifyInput } from '../../src/services/notifyQueries';
import { completeOnboarding } from '../../src/services/onboardingService';
import { getPlan } from '../../src/services/planQueries';
import { confirmReminder, createRule, setRulePaused, type RuleInput } from '../../src/services/recurringService';
import { getDrillDown } from '../../src/services/reportQueries';
import { getSpendingAllowance, setSpendingAccounts, spendingAccountIds } from '../../src/services/spendingService';
import { loadReportLedger } from '../../src/services/ledgerQueries';
import { createTx } from '../../src/services/transactionService';
import { categoryId, testCtx } from '../helpers/setup';

const TODAY = '2026-10-21'; // 11 days left in October, counting today

function seeded() {
  const ctx = testCtx();
  completeOnboarding(ctx, {
    displayName: 'Alex',
    accounts: [
      { name: 'HDFC', type: 'bank', openingBalance: 900_000, openingDate: '2026-10-01' },
      { name: 'SBI', type: 'bank', openingBalance: 650_000, openingDate: '2026-10-01' },
      { name: 'Cash', type: 'cash', openingBalance: 80_000, openingDate: '2026-10-01' },
    ],
    monthlyBudget: 1_200_000,
  });
  const acc = (n: string) => ctx.db.get<{ id: string }>('SELECT id FROM accounts WHERE name = ?', [n])!.id;
  const [hdfc, sbi, cash] = ['HDFC', 'SBI', 'Cash'].map(acc);
  const snacks = categoryId(ctx, 'Snacks');
  const add = (p: Omit<Parameters<typeof createTx>[1], 'id'>) => {
    createTx(ctx, { id: ctx.newId(), ...p } as Parameters<typeof createTx>[1]);
    ctx.tick();
  };
  add({ type: 'expense', date: '2026-10-05', amount: 100_000, accountId: hdfc, categoryId: snacks }); // before today
  add({ type: 'expense', date: TODAY, amount: 12_000, accountId: hdfc, categoryId: snacks }); // out today
  add({ type: 'income', date: TODAY, amount: 500_000, accountId: hdfc, categoryId: categoryId(ctx, 'Allowance') }); // in: from tomorrow
  add({ type: 'transfer', date: TODAY, amount: 50_000, accountId: hdfc, toAccountId: sbi }); // to savings: out
  add({ type: 'transfer', date: TODAY, amount: 30_000, accountId: sbi, toAccountId: hdfc }); // from savings: in
  add({ type: 'expense', date: TODAY, amount: 7_000, accountId: sbi, categoryId: snacks }); // not a spending account
  add({ type: 'expense', date: '2026-10-22', amount: 9_000, accountId: hdfc, categoryId: snacks }); // future-dated

  const rule = (over: Partial<RuleInput['template']> & { byDay: number; mode?: RuleInput['mode'] }): string =>
    createRule(ctx, {
      template: { type: 'expense', amount: 49_900, accountId: hdfc, categoryId: categoryId(ctx, 'Mobile recharge'), payee: null, ...over },
      recurrence: { freq: 'monthly', interval: 1, byDay: over.byDay, startDate: '2026-10-01', endDate: null },
      mode: over.mode ?? 'remind',
      isSubscription: false,
    });
  const jio = rule({ payee: 'Jio', byDay: 25 }); // due later this month from HDFC
  const rent = rule({ payee: 'Hostel mess', amount: 20_000, byDay: 5 }); // due on the 5th, never confirmed
  rule({ payee: 'Apple', amount: 7_500, byDay: 28, accountId: sbi }); // from savings
  rule({ type: 'income', payee: 'Dad', amount: 1_000_000, byDay: 30, categoryId: categoryId(ctx, 'Allowance') }); // money in
  rule({ type: 'transfer', amount: 100_000, byDay: 27, accountId: hdfc, toAccountId: sbi, categoryId: null }); // saving: out
  setRulePaused(ctx, rule({ payee: 'Paused gym', amount: 99_900, byDay: 26 }), true);
  return { ctx, hdfc, sbi, cash, jio, rent };
}

describe('safe to spend from spending accounts', () => {
  it('uses the budget until accounts are chosen', () => {
    const { ctx } = seeded();
    expect(spendingAccountIds(ctx.db)).toEqual([]);
    expect(getSpendingAllowance(ctx.db, TODAY, loadReportLedger(ctx.db))).toBeNull();
    expect(getHomeSummary(ctx.db, TODAY).spending).toBeNull();
  });

  it('works it out from HDFC only, setting bills aside', () => {
    const { ctx, hdfc } = seeded();
    setSpendingAccounts(ctx, [hdfc]);
    const s = getSpendingAllowance(ctx.db, TODAY, loadReportLedger(ctx.db))!;
    expect(s.startBalance).toBe(900_000 - 100_000); // today's and future rows don't count yet
    expect(s.bills.map((b) => [b.name, b.due, b.amount])).toEqual([
      ['Hostel mess', '2026-10-05', 20_000], // a reminder not confirmed is still owed
      ['Jio', '2026-10-25', 49_900],
      ['Recurring payment', '2026-10-27', 100_000], // the monthly move to savings leaves HDFC too
    ]); // Apple (from SBI), the allowance (money in) and the paused rule are left out
    expect(s.billsTotal).toBe(169_900);
    expect(s.available).toBe(630_100);
    expect(s.daysLeft).toBe(11);
    expect(s.perDay).toBe(Math.floor(630_100 / 11)); // 57_281, floored to the paisa
    expect(s.outToday).toBe(12_000 + 50_000); // the snack and the move to SBI; money in counts from tomorrow
    expect(s.safeToday).toBe(57_281 - 62_000);
    expect(s.short).toBe(0);
  });

  it('the Sunday check-in quotes the same figures as Home', () => {
    const { ctx, hdfc } = seeded();
    const budgetWeek = getNotifyInput(ctx.db, `${TODAY}T12:00:00.000Z`).week!;
    setSpendingAccounts(ctx, [hdfc]);
    const week = getNotifyInput(ctx.db, `${TODAY}T12:00:00.000Z`).week!;
    expect([week.left, week.perDay, week.daysLeft]).toEqual([630_100, 57_281, 11]);
    expect(week.perDay).not.toBe(budgetWeek.perDay);
  });

  it('a transfer between two spending accounts is not money out', () => {
    const { ctx, hdfc, sbi } = seeded();
    setSpendingAccounts(ctx, [hdfc, sbi]);
    const s = getSpendingAllowance(ctx.db, TODAY, loadReportLedger(ctx.db))!;
    expect(s.startBalance).toBe(800_000 + 650_000);
    expect(s.outToday).toBe(12_000 + 7_000); // both transfers stay inside the two accounts
    expect(s.bills.map((b) => b.name)).toEqual(['Hostel mess', 'Jio', 'Apple']); // the HDFC → SBI move stays inside too
  });

  it('a confirmed bill leaves the list and shows in the balance instead', () => {
    const { ctx, hdfc, rent } = seeded();
    setSpendingAccounts(ctx, [hdfc]);
    confirmReminder(ctx, rent, '2026-10-05');
    const s = getSpendingAllowance(ctx.db, TODAY, loadReportLedger(ctx.db))!;
    expect(s.bills.map((b) => b.name)).toEqual(['Jio', 'Recurring payment']);
    expect(s.startBalance).toBe(800_000 - 20_000);
    expect(s.available).toBe(780_000 - 149_900); // the same as before: the money was set aside already
  });

  it('when bills need more than there is, nothing is safe to spend', () => {
    const { ctx, cash } = seeded();
    setSpendingAccounts(ctx, [cash]);
    createRule(ctx, {
      template: { type: 'expense', amount: 100_000, accountId: cash, categoryId: categoryId(ctx, 'Snacks') },
      recurrence: { freq: 'monthly', interval: 1, byDay: 30, startDate: '2026-10-01', endDate: null },
      mode: 'remind',
      isSubscription: false,
    });
    const s = getSpendingAllowance(ctx.db, TODAY, loadReportLedger(ctx.db))!;
    expect(s.available).toBe(80_000 - 100_000);
    expect([s.perDay, s.safeToday, s.short]).toEqual([0, 0, 20_000]);
  });

  it('an account opened today counts from the start of today', () => {
    const { ctx } = seeded();
    const ids = loadReportLedger(ctx.db).accounts.map((a) => a.id);
    ctx.db.run("UPDATE accounts SET opening_date = ? WHERE id = ?", [TODAY, ids[2]]);
    setSpendingAccounts(ctx, [ids[2]]);
    expect(getSpendingAllowance(ctx.db, TODAY, loadReportLedger(ctx.db))!.startBalance).toBe(80_000);
  });

  it('the choice is audited, refuses unknown accounts and drops archived ones', () => {
    const { ctx, hdfc, cash } = seeded();
    setSpendingAccounts(ctx, [hdfc, cash, hdfc]);
    expect(spendingAccountIds(ctx.db)).toEqual([hdfc, cash]);
    expect(ctx.db.get<{ n: number }>("SELECT count(*) AS n FROM audit_log WHERE entity = 'setting' AND entity_id = 'spending_accounts'")!.n).toBe(1);
    expect(() => setSpendingAccounts(ctx, ['nope'])).toThrow('Choose open accounts only');
    ctx.db.run("UPDATE accounts SET archived_at = '2026-10-20T00:00:00Z' WHERE id = ?", [cash]); // as archiving does, once settled
    expect(spendingAccountIds(ctx.db)).toEqual([hdfc]);
  });

  it('every figure drills down to rows that sum to it, on Home and in Plan', () => {
    const { ctx, hdfc } = seeded();
    setSpendingAccounts(ctx, [hdfc]);
    const h = getHomeSummary(ctx.db, TODAY);
    const p = getPlan(ctx.db, TODAY);
    expect(p.spending).toEqual(h.spending);
    for (const figures of [homeFigures(h), planFigures(p)]) {
      const keys = figures.map((f) => f.key);
      expect(keys).toEqual(expect.arrayContaining(['spending-start', 'spending-out']));
      for (const f of figures) expect([f.key, getDrillDown(ctx.db, f.figure).total]).toEqual([f.key, f.value]);
    }
    const out = getDrillDown(ctx.db, h.spending!.outFigure);
    expect(out.lines.map((l) => l.amount).sort((a, b) => a - b)).toEqual([12_000, 50_000]);
  });
});
