/**
 * A bank's required minimum balance (e.g. ₹500 in HDFC): left out of Home's combined balance and of
 * safe to spend, flagged when the account is under it, and never changes balances or reports.
 */
import { homeFigures } from '../../src/features/reports/figureMap';
import { safeToSpendView } from '../../src/features/plan/format';
import { setMinBalance } from '../../src/services/accountService';
import { getHomeSummary } from '../../src/services/homeQueries';
import { loadReportLedger } from '../../src/services/ledgerQueries';
import { completeOnboarding } from '../../src/services/onboardingService';
import { getDrillDown, getMonthReport } from '../../src/services/reportQueries';
import { getSpendingAllowance, setSpendingAccounts } from '../../src/services/spendingService';
import { createTx } from '../../src/services/transactionService';
import { summarizeDb } from '../../src/backup/backup';
import { categoryId, testCtx } from '../helpers/setup';

const TODAY = '2026-10-21'; // 11 days left in October, counting today

function seeded(hdfcOpening = 900_000) {
  const ctx = testCtx();
  completeOnboarding(ctx, {
    displayName: 'Alex',
    accounts: [
      { name: 'HDFC', type: 'bank', openingBalance: hdfcOpening, openingDate: '2026-10-01' },
      { name: 'Cash', type: 'cash', openingBalance: 80_000, openingDate: '2026-10-01' },
    ],
    monthlyBudget: 1_200_000,
  });
  const acc = (n: string) => ctx.db.get<{ id: string }>('SELECT id FROM accounts WHERE name = ?', [n])!.id;
  const [hdfc, cash] = ['HDFC', 'Cash'].map(acc);
  createTx(ctx, { id: ctx.newId(), type: 'expense', date: '2026-10-05', amount: 100_000, accountId: hdfc, categoryId: categoryId(ctx, 'Snacks') });
  return { ctx, hdfc, cash };
}

describe('minimum balance', () => {
  it('is set through the service, audited, and refuses negative or fractional paise', () => {
    const { ctx, hdfc } = seeded();
    setMinBalance(ctx, hdfc, 50_000);
    expect(ctx.db.get<{ m: number }>('SELECT min_balance AS m FROM accounts WHERE id = ?', [hdfc])!.m).toBe(50_000);
    const audits = () => ctx.db.get<{ n: number }>("SELECT count(*) AS n FROM audit_log WHERE entity = 'account' AND entity_id = ? AND action = 'update'", [hdfc])!.n;
    expect(audits()).toBe(1);
    setMinBalance(ctx, hdfc, 50_000); // unchanged: nothing written
    expect(audits()).toBe(1);
    expect(() => setMinBalance(ctx, hdfc, -1)).toThrow('zero or more');
    expect(() => setMinBalance(ctx, hdfc, 10.5)).toThrow('zero or more');
    setMinBalance(ctx, hdfc, 0); // removes it
    expect(getHomeSummary(ctx.db, TODAY).minimums).toBe(0);
  });

  it('leaves it out of the combined balance, and the drill-down still adds up', () => {
    const { ctx, hdfc } = seeded();
    const before = getHomeSummary(ctx.db, TODAY);
    setMinBalance(ctx, hdfc, 50_000);
    const h = getHomeSummary(ctx.db, TODAY);
    expect(h.combined).toBe(before.combined - 50_000);
    expect(h.combined).toBe(900_000 + 80_000 - 100_000 - 50_000);
    expect(h.minimums).toBe(50_000);
    expect(h.belowMinimum).toEqual([]);
    // HDFC's own balance is still the money in it
    expect(h.accounts.find((a) => a.id === hdfc)!.balance).toBe(800_000);

    const drill = getDrillDown(ctx.db, { kind: 'balance', lessMinimums: true });
    expect(drill.minimumsPart).toBe(50_000);
    expect(drill.openingPart + drill.lines.reduce((s, l) => s + l.amount, 0) - drill.minimumsPart).toBe(h.combined);
    for (const f of homeFigures(h)) expect([f.key, getDrillDown(ctx.db, f.figure).total]).toEqual([f.key, f.value]);
  });

  it('never changes balances in reports or backups', () => {
    const { ctx, hdfc } = seeded();
    const report = () => getMonthReport(ctx.db, '2026-10', TODAY).report.summary;
    const [r0, b0] = [report(), summarizeDb(ctx.db)];
    setMinBalance(ctx, hdfc, 50_000);
    expect(report()).toEqual(r0);
    expect(summarizeDb(ctx.db).combinedBalance).toBe(b0.combinedBalance);
  });

  it('flags an account under its minimum, by how much', () => {
    const { ctx, hdfc } = seeded(130_000); // HDFC: 1,300 − 1,000 = ₹300
    setMinBalance(ctx, hdfc, 50_000);
    const h = getHomeSummary(ctx.db, TODAY);
    expect(h.belowMinimum).toEqual([{ name: 'HDFC', minBalance: 50_000, short: 20_000 }]);
    expect(h.combined).toBe(30_000 + 80_000 - 50_000);
    setMinBalance(ctx, hdfc, 30_000); // exactly at the minimum isn't under it
    expect(getHomeSummary(ctx.db, TODAY).belowMinimum).toEqual([]);
  });

  it('an account left out of the total is never flagged or subtracted', () => {
    const { ctx, cash } = seeded();
    setMinBalance(ctx, cash, 500_000);
    ctx.db.run('UPDATE accounts SET include_in_total = 0 WHERE id = ?', [cash]);
    const h = getHomeSummary(ctx.db, TODAY);
    expect([h.minimums, h.belowMinimum]).toEqual([0, []]);
  });

  it('is set aside in safe to spend, like a bill', () => {
    const { ctx, hdfc } = seeded();
    setSpendingAccounts(ctx, [hdfc]);
    const without = getSpendingAllowance(ctx.db, TODAY, loadReportLedger(ctx.db))!;
    setMinBalance(ctx, hdfc, 50_000);
    const s = getSpendingAllowance(ctx.db, TODAY, loadReportLedger(ctx.db))!;
    expect(s.startBalance).toBe(without.startBalance); // still the money there
    expect(s.minimums).toEqual([{ accountId: hdfc, amount: 50_000 }]);
    expect(s.available).toBe(800_000 - 50_000);
    expect(s.perDay).toBe(Math.floor(750_000 / 11));
    const view = safeToSpendView(s, null, () => 'HDFC')!;
    expect(view.sentence).toContain('and the minimum balance');
  });

  it('a minimum other accounts can’t cover leaves nothing safe to spend', () => {
    const { ctx, hdfc } = seeded(130_000); // ₹300 in HDFC
    setSpendingAccounts(ctx, [hdfc]);
    setMinBalance(ctx, hdfc, 50_000);
    const s = getSpendingAllowance(ctx.db, TODAY, loadReportLedger(ctx.db))!;
    expect(s.available).toBe(30_000 - 50_000);
    expect([s.perDay, s.short]).toEqual([0, 20_000]);
    expect(safeToSpendView(s, null, () => 'HDFC')!.caption).toBe('The minimum balance needs ₹200 more than HDFC has');
  });
});
