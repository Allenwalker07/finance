/**
 * "Verify my data" (Deliverable 5): independent checks that the database is sound and every figure
 * still adds up. Read-only. Balances are recomputed a second way, in SQL, and compared with the
 * ledger's; closed months are compared with their snapshots.
 */
import { balances, summarize, validateTx } from '../domain/ledger';
import type { Db } from '../db/types';
import { listAccounts } from './accountService';
import type { PeriodRow } from './exportQueries';
import { compareSnapshot } from './periodService';
import { availableMonths } from './reportQueries';
import { loadLedger } from './transactionService';

export interface Check {
  id: string;
  title: string;
  ok: boolean;
  /** One line when it passes; the problems when it fails. */
  detail: string[];
}

/** Each account's balance from SQL alone (opening + signed effects), as an independent cross-check. */
function sqlBalances(db: Db): Map<string, number> {
  const rows = db.all<{ id: string; bal: number }>(`
    SELECT a.id, a.opening_balance + coalesce((
      SELECT sum(CASE
        WHEN t.type IN ('income','borrow','repay_in','adjustment') AND t.account_id = a.id THEN t.amount
        WHEN t.type IN ('expense','lend','repay_out') AND t.account_id = a.id THEN -t.amount
        WHEN t.type = 'transfer' AND t.account_id = a.id THEN -t.amount
        WHEN t.type = 'transfer' AND t.to_account_id = a.id THEN t.amount
        ELSE 0 END)
      FROM transactions t WHERE t.deleted_at IS NULL AND (t.account_id = a.id OR t.to_account_id = a.id)), 0) AS bal
    FROM accounts a`);
  return new Map(rows.map((r) => [r.id, r.bal]));
}

export function runChecks(db: Db, today: string): Check[] {
  const checks: Check[] = [];
  const add = (id: string, title: string, problems: string[], okText: string) => checks.push({ id, title, ok: problems.length === 0, detail: problems.length ? problems.slice(0, 20) : [okText] });

  const integrity = db.all<{ integrity_check: string }>('PRAGMA integrity_check').map((r) => r.integrity_check);
  add('integrity', 'Database file is intact', integrity.filter((r) => r !== 'ok'), 'SQLite integrity check: ok');

  const fk = db.all<{ table: string; rowid: number; parent: string }>('PRAGMA foreign_key_check');
  const orphans: string[] = fk.map((r) => `${r.table} row ${r.rowid} points to a missing ${r.parent}`);
  const badBudgets = db.all<{ id: string }>("SELECT id FROM budgets WHERE scope = 'category' AND target_id NOT IN (SELECT id FROM categories)");
  for (const b of badBudgets) orphans.push(`Budget ${b.id} is for a category that no longer exists`);
  const deep = db.all<{ name: string }>('SELECT c.name FROM categories c JOIN categories p ON p.id = c.parent_id WHERE p.parent_id IS NOT NULL');
  for (const c of deep) orphans.push(`Category "${c.name}" is nested more than one level`);
  add('links', 'Records link up correctly', orphans, 'No missing accounts, categories, people or transactions');

  const { accounts, txs } = loadLedger(db);
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const invalid: string[] = [];
  for (const tx of txs) {
    const errs = validateTx(tx, byId);
    if (errs.length) invalid.push(`${tx.date} ${tx.type} ₹${(tx.amount / 100).toFixed(2)}: ${errs.join('; ')}`);
  }
  add('rules', 'Every transaction follows the rules', invalid, `${txs.length} transactions checked`);

  const ledger = balances(accounts, txs);
  const sql = sqlBalances(db);
  const names = new Map(listAccounts(db, { includeArchived: true }).map((a) => [a.id, a.name]));
  const mismatched = accounts
    .filter((a) => ledger.byAccount.get(a.id) !== sql.get(a.id))
    .map((a) => `${names.get(a.id)}: app ₹${((ledger.byAccount.get(a.id) ?? 0) / 100).toFixed(2)}, recount ₹${((sql.get(a.id) ?? 0) / 100).toFixed(2)}`);
  add('balances', 'Balances recount the same', mismatched, `${accounts.length} account${accounts.length === 1 ? '' : 's'} recounted independently`);

  const monthProblems: string[] = [];
  const months = availableMonths(db, today);
  let prevClosing: number | null = null;
  for (const p of months) {
    try {
      const s = summarize(accounts, txs, p.start, p.end);
      if (s.openingCombined + s.netCashFlow + s.otherMovements !== s.closingCombined) monthProblems.push(`${p.key}: opening + net + other ≠ closing`);
      if (prevClosing !== null && s.openingCombined !== prevClosing) monthProblems.push(`${p.key}: opening doesn't equal the previous month's closing`);
      prevClosing = s.closingCombined;
    } catch (e) {
      monthProblems.push(`${p.key}: ${String(e)}`);
    }
  }
  add('months', 'Every month adds up', monthProblems, `${months.length} month${months.length === 1 ? '' : 's'}: opening + income − expenses + other = closing, and each closing carries over`);

  // Reopened months are expected to differ from their old snapshot; only locked ones must match.
  const closed = db.all<PeriodRow>("SELECT * FROM periods WHERE status = 'closed' ORDER BY period_key");
  const snapProblems: string[] = [];
  for (const row of closed) {
    const { tampered, differences } = compareSnapshot(db, row);
    if (tampered) snapProblems.push(`${row.period_key}: the stored snapshot was altered outside the app`);
    for (const d of differences)
      snapProblems.push(`${row.period_key}: ${d.what} was ${d.what === 'transactionCount' ? d.snapshot : `₹${(d.snapshot / 100).toFixed(2)}`}, now ${d.what === 'transactionCount' ? d.now : `₹${(d.now / 100).toFixed(2)}`}`);
  }
  add(
    'snapshots',
    'Closed months are unchanged',
    snapProblems,
    closed.length === 0 ? 'No months closed yet' : closed.length === 1 ? '1 closed month matches its snapshot' : `${closed.length} closed months match their snapshots`,
  );
  return checks;
}
