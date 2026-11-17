import { saveBudgets } from '../../src/services/budgetService';
import { PeriodClosedError, ValidationError } from '../../src/services/context';
import { updateAccount } from '../../src/services/accountService';
import { completeOnboarding } from '../../src/services/onboardingService';
import {
  closeCandidate,
  closePeriod,
  compareSnapshot,
  getCloseProgress,
  getCloseView,
  isClosed,
  reopenPeriod,
  setCloseStep,
  snoozeClose,
} from '../../src/services/periodService';
import { getPeriodRow } from '../../src/services/exportQueries';
import { appBalanceOn, getReconcileView, reconcile } from '../../src/services/reconcileService';
import { createTx, deleteTx, restoreTx, updateTx } from '../../src/services/transactionService';
import { categoryId, testCtx } from '../helpers/setup';

function setup() {
  const ctx = testCtx();
  completeOnboarding(ctx, {
    displayName: 'Alex',
    accounts: [
      { name: 'HDFC', type: 'bank', openingBalance: 1_000_000, openingDate: '2026-09-01' },
      { name: 'Cash', type: 'cash', openingBalance: 50_000, openingDate: '2026-09-01' },
    ],
    monthlyBudget: 1_200_000,
  });
  const [hdfc, cash] = ['HDFC', 'Cash'].map((n) => ctx.db.get<{ id: string }>('SELECT id FROM accounts WHERE name = ?', [n])!.id);
  const spend = (date: string, amount: number, accountId = hdfc) => {
    const id = ctx.newId();
    createTx(ctx, { id, type: 'expense', date, amount, accountId, categoryId: categoryId(ctx, 'Snacks') });
    ctx.tick();
    return id;
  };
  return { ctx, hdfc, cash, spend };
}

describe('closing a month', () => {
  it('is allowed from the last day, stores a snapshot, and locks every kind of change', () => {
    const { ctx, spend, hdfc } = setup();
    const kept = spend('2026-10-05', 10_000);
    const gone = spend('2026-10-06', 2_000);
    deleteTx(ctx, gone);
    expect(() => closePeriod(ctx, '2026-10', '2026-10-30')).toThrow(ValidationError);
    const snap = closePeriod(ctx, '2026-10', '2026-10-31', ['debts']);
    expect(snap).toMatchObject({ expenses: 10_000, closing: 1_050_000 - 10_000, transactionCount: 1, skippedSteps: ['debts'] });
    expect(isClosed(ctx.db, '2026-10')).toBe(true);
    expect(() => closePeriod(ctx, '2026-10', '2026-11-01')).toThrow('already closed');

    const blocked = [
      () => spend('2026-10-20', 500),
      () => updateTx(ctx, kept, { amount: 1 }),
      () => deleteTx(ctx, kept),
      () => restoreTx(ctx, gone),
      () => updateTx(ctx, spend('2026-11-02', 100), { date: '2026-10-31' }), // moving a row into a closed month
      () => updateAccount(ctx, hdfc, { openingBalance: 1 }),
      () => saveBudgets(ctx, '2026-10', 'month', [{ scope: 'total', targetId: null, amount: 1 }]),
    ];
    for (const fn of blocked) expect(fn).toThrow(PeriodClosedError);
    updateAccount(ctx, hdfc, { name: 'HDFC Bank' }); // a rename doesn't change any figure
    expect(compareSnapshot(ctx.db, getPeriodRow(ctx.db, '2026-10')!)).toEqual({ tampered: false, differences: [] });
  });

  it('pins the month’s budgets, so changing the every-month budget later leaves it alone', () => {
    const { ctx, spend } = setup();
    spend('2026-10-05', 10_000);
    closePeriod(ctx, '2026-10', '2026-11-01');
    saveBudgets(ctx, '2026-11', 'every', [{ scope: 'total', targetId: null, amount: 2_000_000 }]);
    const snap = JSON.parse(getPeriodRow(ctx.db, '2026-10')!.snapshot_json!);
    expect(snap.budgets).toEqual([{ key: 'total', name: 'Total spending', amount: 1_200_000, spent: 10_000 }]);
    expect(compareSnapshot(ctx.db, getPeriodRow(ctx.db, '2026-10')!).differences).toEqual([]);
  });

  it('reopening allows edits, and Verify then shows exactly what changed', () => {
    const { ctx, spend } = setup();
    const id = spend('2026-10-05', 10_000);
    closePeriod(ctx, '2026-10', '2026-11-01');
    reopenPeriod(ctx, '2026-10');
    updateTx(ctx, id, { amount: 12_500 });
    const row = getPeriodRow(ctx.db, '2026-10')!;
    expect(row).toMatchObject({ status: 'open', reopened_count: 1 });
    const { differences } = compareSnapshot(ctx.db, row);
    expect(differences).toEqual(
      expect.arrayContaining([
        { what: 'expenses', snapshot: 10_000, now: 12_500 },
        { what: 'closing', snapshot: 1_040_000, now: 1_037_500 },
        { what: 'Total spending spent', snapshot: 10_000, now: 12_500 },
      ]),
    );
    closePeriod(ctx, '2026-10', '2026-11-01'); // close again: a new snapshot
    expect(compareSnapshot(ctx.db, getPeriodRow(ctx.db, '2026-10')!).differences).toEqual([]);
    const audit = ctx.db.all<{ action: string }>("SELECT action FROM audit_log WHERE entity = 'period' ORDER BY at");
    expect(audit.map((a) => a.action)).toEqual(['close', 'reopen', 'close']);
  });

  it('a snapshot edited outside the app is detected', () => {
    const { ctx, spend } = setup();
    spend('2026-10-05', 10_000);
    closePeriod(ctx, '2026-10', '2026-11-01');
    ctx.db.run("UPDATE periods SET snapshot_json = replace(snapshot_json, '\"expenses\":10000', '\"expenses\":1') WHERE period_key = '2026-10'");
    expect(compareSnapshot(ctx.db, getPeriodRow(ctx.db, '2026-10')!).tampered).toBe(true);
  });

  it('offers the right month to close, and remembers wizard progress', () => {
    const { ctx, spend } = setup();
    expect(closeCandidate(ctx.db, '2026-10-15')).toBeNull(); // nothing in September
    spend('2026-10-05', 10_000);
    expect(closeCandidate(ctx.db, '2026-10-31')?.key).toBe('2026-10'); // last day of the month
    expect(closeCandidate(ctx.db, '2026-11-03')?.key).toBe('2026-10');
    snoozeClose(ctx.db, '2026-10');
    expect(closeCandidate(ctx.db, '2026-11-03')).toBeNull();
    setCloseStep(ctx.db, '2026-10', 'reconcile', 'done');
    setCloseStep(ctx.db, '2026-10', 'debts', 'skipped');
    setCloseStep(ctx.db, '2026-10', 'debts', 'done');
    expect(getCloseProgress(ctx.db, '2026-10')).toEqual({ done: ['reconcile', 'debts'], skipped: [] });
    closePeriod(ctx, '2026-10', '2026-11-03');
    expect(closeCandidate(ctx.db, '2026-12-03')).toBeNull(); // November is empty and October is closed
  });
});

describe('reconciliation', () => {
  it('equal balances: verified, nothing created', () => {
    const { ctx, hdfc, spend } = setup();
    spend('2026-10-05', 10_000);
    expect(reconcile(ctx, { accountId: hdfc, date: '2026-10-31', statementBalance: 990_000 })).toEqual({ difference: 0, adjustmentId: null });
    const v = getReconcileView(ctx.db, hdfc, '2026-11-30');
    expect(v.lastReconciled).toEqual({ date: '2026-10-31', balance: 990_000 });
    expect(v.unverified).toEqual([]);
  });

  it('a difference needs a reason, then becomes an adjustment that makes the balances agree', () => {
    const { ctx, hdfc, spend } = setup();
    spend('2026-10-05', 10_000);
    expect(() => reconcile(ctx, { accountId: hdfc, date: '2026-10-31', statementBalance: 988_000 })).toThrow(ValidationError);
    expect(ctx.db.get<{ n: number }>('SELECT count(*) AS n FROM reconciliations')!.n).toBe(0); // rolled back
    const r = reconcile(ctx, { accountId: hdfc, date: '2026-10-31', statementBalance: 988_000, adjustmentReason: 'Vending machine I forgot' });
    expect(r.difference).toBe(-2_000);
    expect(appBalanceOn(ctx.db, hdfc, '2026-10-31')).toBe(988_000);
    const rec = ctx.db.get<{ app_balance: number; adjustment_tx_id: string }>('SELECT * FROM reconciliations')!;
    expect(rec).toMatchObject({ app_balance: 990_000, adjustment_tx_id: r.adjustmentId });
  });

  it('lists only rows since the last reconciliation', () => {
    const { ctx, hdfc, spend } = setup();
    spend('2026-10-05', 10_000);
    reconcile(ctx, { accountId: hdfc, date: '2026-10-10', statementBalance: 990_000 });
    spend('2026-10-12', 500);
    spend('2026-10-20', 700);
    expect(getReconcileView(ctx.db, hdfc, '2026-10-31').unverified.map((r) => r.amount)).toEqual([700, 500]);
  });

  it('an adjustment into a closed month is refused', () => {
    const { ctx, hdfc, spend } = setup();
    spend('2026-10-05', 10_000);
    closePeriod(ctx, '2026-10', '2026-11-01');
    expect(() => reconcile(ctx, { accountId: hdfc, date: '2026-10-31', statementBalance: 1, adjustmentReason: 'x' })).toThrow(PeriodClosedError);
  });
});

describe('the close wizard view', () => {
  it('counts a check made today as verified when closing early, and finds uncategorised rows', () => {
    const { ctx, hdfc } = setup();
    createTx(ctx, { id: ctx.newId(), type: 'expense', date: '2026-10-05', amount: 1_000, accountId: hdfc, categoryId: categoryId(ctx, 'Uncategorised') });
    reconcile(ctx, { accountId: hdfc, date: '2026-10-26', statementBalance: 999_000 });
    const v = getCloseView(ctx.db, '2026-10', '2026-10-26');
    expect(v.accounts.map((a) => [a.name, a.verified])).toEqual([
      ['HDFC', '2026-10-26'],
      ['Cash', null],
    ]);
    expect(v.uncategorised.count).toBe(1);
    expect(getCloseView(ctx.db, '2026-10', '2026-11-02').accounts[0].verified).toBeNull(); // after the month: must cover its last day
  });
});
