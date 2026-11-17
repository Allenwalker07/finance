/**
 * Reconciliation (spec §4B): compare an account with the bank's figure on a date. A difference is
 * either found and fixed (a missing entry), or recorded as a balance adjustment with a reason, so the
 * app never silently changes a balance.
 */
import { balanceAsOf } from '../domain/ledger';
import { addDays, type ISODate } from '../domain/period';
import type { Db } from '../db/types';
import { getAccount, toLedgerAccount } from './accountService';
import { listActivity, type ActivityRow } from './activityQueries';
import { audit, ValidationError, type Ctx } from './context';
import { createTx, loadLedger } from './transactionService';

export interface ReconcileView {
  accountId: string;
  name: string;
  date: ISODate;
  /** The app's balance at the end of `date`. */
  appBalance: number;
  lastReconciled: { date: string; balance: number } | null;
  /** Rows since the last reconciliation up to `date`, newest first: the ones to check against the statement. */
  unverified: ActivityRow[];
}

export function appBalanceOn(db: Db, accountId: string, date: ISODate): number {
  const { txs } = loadLedger(db);
  return balanceAsOf(toLedgerAccount(getAccount(db, accountId)), txs, date);
}

export function getReconcileView(db: Db, accountId: string, date: ISODate): ReconcileView {
  const a = getAccount(db, accountId);
  const last = a.last_reconciled_at ? { date: a.last_reconciled_at, balance: a.last_reconciled_balance ?? 0 } : null;
  return {
    accountId,
    name: a.name,
    date,
    appBalance: appBalanceOn(db, accountId, date),
    lastReconciled: last,
    unverified: listActivity(db, { accountId, from: last && last.date < date ? addDays(last.date, 1) : a.opening_date, to: date }, 200),
  };
}

export interface ReconcileInput {
  accountId: string;
  date: ISODate;
  /** What the bank (or a cash count) says, in paise. */
  statementBalance: number;
  /** Required when the balances differ: the difference is recorded as an adjustment with this reason. */
  adjustmentReason?: string | null;
  note?: string | null;
}

/**
 * Record a reconciliation in one transaction. Equal balances: the account is marked verified.
 * Different: an adjustment for the difference is created (reason required), then it's verified.
 */
export function reconcile(ctx: Ctx, input: ReconcileInput): { difference: number; adjustmentId: string | null } {
  if (!Number.isSafeInteger(input.statementBalance)) throw new ValidationError(['Enter the balance in rupees and paise']);
  return ctx.db.transaction((db) => {
    const app = appBalanceOn(db, input.accountId, input.date);
    const difference = input.statementBalance - app;
    let adjustmentId: string | null = null;
    if (difference !== 0) {
      const reason = input.adjustmentReason?.trim();
      if (!reason) throw new ValidationError(['The balances differ. Find the missing entry, or give a reason to record an adjustment.']);
      adjustmentId = ctx.newId();
      createTx(ctx, { id: adjustmentId, type: 'adjustment', date: input.date, amount: difference, accountId: input.accountId, adjustmentReason: reason });
    }
    const id = ctx.newId();
    db.run(
      'INSERT INTO reconciliations (id, account_id, date, statement_balance, app_balance, adjustment_tx_id, note, created_at) VALUES (?,?,?,?,?,?,?,?)',
      [id, input.accountId, input.date, input.statementBalance, app, adjustmentId, input.note?.trim() || null, ctx.now()],
    );
    const before = getAccount(db, input.accountId);
    if (!before.last_reconciled_at || before.last_reconciled_at <= input.date)
      db.run('UPDATE accounts SET last_reconciled_at = ?, last_reconciled_balance = ?, updated_at = ? WHERE id = ?', [input.date, input.statementBalance, ctx.now(), input.accountId]);
    audit(db, ctx, 'reconciliation', id, 'create', null, { accountId: input.accountId, date: input.date, statement: input.statementBalance, app, difference, adjustmentId });
    return { difference, adjustmentId };
  });
}
