/**
 * The live ledger as reports see it, plus category names and the month start day. Shared by
 * Reports, Home, Plan and budget alerts; SQL here only loads and joins.
 */
import type { LedgerAccount } from '../domain/ledger';
import type { ReportTx } from '../domain/summary';
import type { Db } from '../db/types';
import { listAccounts, toLedgerAccount } from './accountService';
import { liveTransactions } from './ledgerCache';
import { getSetting } from './setupService';

export function startDay(db: Db): number {
  return getSetting<number>(db, 'month_start_day', 1);
}

/** Live rows with what reports group by: category, top-level category and essential flag. */
export function loadReportLedger(db: Db): { accounts: LedgerAccount[]; txs: ReportTx[] } {
  return { accounts: listAccounts(db, { includeArchived: true }).map(toLedgerAccount), txs: liveTransactions(db) };
}

export interface CategoryInfo {
  id: string;
  name: string;
  parentName: string | null;
  icon: string | null;
  color: string | null;
  kind: 'expense' | 'income';
}

/** Every category, archived included, so old reports keep their names. */
export function categoryInfo(db: Db): Map<string, CategoryInfo> {
  const rows = db.all<CategoryInfo>(
    `SELECT c.id, c.name, p.name AS parentName, coalesce(c.icon, p.icon) AS icon, coalesce(c.color, p.color) AS color, c.kind
     FROM categories c LEFT JOIN categories p ON p.id = c.parent_id`,
  );
  return new Map(rows.map((r) => [r.id, r]));
}
