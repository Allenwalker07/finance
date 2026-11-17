/**
 * Everything an Excel export contains, computed once from the ledger (Deliverable 7). The workbook
 * is written only from this model, and the read-back validation compares the file to it, so the
 * file can never disagree with the app without the export refusing to go out.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { strToU8 } from 'fflate';

import { compareReports, type Comparison } from '../domain/compare';
import { expenseOf, incomeOf, type TxType } from '../domain/ledger';
import { periodByKey, previousPeriod, type ISODate, type Period } from '../domain/period';
import { buildReport, debtsByPerson, otherOf, spendClassOf, weeklyExpenses, type MonthReport, type WeekTotal } from '../domain/summary';
import { LATEST_SCHEMA_VERSION } from '../db/migrations';
import type { Db, SqlValue } from '../db/types';
import { listAccounts, type AccountRow } from './accountService';
import { categoryInfo, loadReportLedger, startDay, type CategoryInfo } from './ledgerQueries';
import { planLines, type PlanLine } from './planQueries';

/** One transaction as both workbooks show it. Money in paise; the writer converts to rupees. */
export interface ExportRow {
  id: string;
  date: ISODate;
  type: TxType;
  /** Cash moved (adjustments signed). */
  amount: number;
  /** My share for split expenses; null otherwise. */
  share: number | null;
  income: number;
  /** My consumption: share or amount, refunds negative, write-offs positive. */
  expense: number;
  /** Transfers only: the amount moved between accounts. */
  transfer: number;
  /** Cash effect on accounts in the total that is neither income nor expense. */
  other: number;
  category: string;
  subcategory: string;
  categoryColor: string | null;
  account: string;
  toAccount: string;
  person: string;
  payee: string;
  paymentMethod: string;
  upiRef: string;
  description: string;
  notes: string;
  essential: 'Yes' | 'No' | '';
  tags: string;
  space: string;
  original: string;
  adjustmentReason: string;
  origCurrency: string;
  /** Minor units of the original currency, and the rate in millionths, as entered. */
  origAmount: number | null;
  fxRateMicros: number | null;
  recurringRuleId: string;
  importBatchId: string;
  flagged: boolean;
  createdAt: string;
  updatedAt: string;
  /** For read-back: the raw ids the per-account check needs. */
  accountId: string | null;
  toAccountId: string | null;
}

interface RawRow {
  id: string;
  type: TxType;
  date: string;
  amount: number;
  share_amount: number | null;
  account_id: string | null;
  to_account_id: string | null;
  category_id: string | null;
  payee: string | null;
  description: string | null;
  notes: string | null;
  payment_method: string | null;
  upi_ref: string | null;
  orig_currency: string | null;
  orig_amount: number | null;
  fx_rate_micros: number | null;
  recurring_rule_id: string | null;
  import_batch_id: string | null;
  flagged: number;
  adjustment_reason: string | null;
  created_at: string;
  updated_at: string;
  person_name: string | null;
  account_name: string | null;
  to_account_name: string | null;
  space_name: string | null;
  tag_names: string | null;
}

const RAW_SELECT = `
SELECT t.*, pe.name AS person_name, a.name AS account_name, ta.name AS to_account_name, s.name AS space_name,
  (SELECT group_concat(g.name, ', ') FROM transaction_tags tt JOIN tags g ON g.id = tt.tag_id WHERE tt.transaction_id = t.id) AS tag_names
FROM transactions t
LEFT JOIN people pe ON pe.id = t.person_id
LEFT JOIN accounts a ON a.id = t.account_id
LEFT JOIN accounts ta ON ta.id = t.to_account_id
LEFT JOIN spaces s ON s.id = t.space_id
WHERE t.deleted_at IS NULL`;

export const NO_CATEGORY = 'No category';

const PAY_LABEL: Record<string, string> = {
  upi: 'UPI',
  cash: 'Cash',
  debit_card: 'Debit card',
  credit_card: 'Credit card',
  netbanking: 'Net banking',
  wallet: 'Wallet',
  other: 'Other',
};

/** Rows dated in a range (or all), in date then entry order, with every column the workbooks use. */
export function exportRows(db: Db, range: { start: ISODate; end: ISODate } | null, filter: { accountIds?: string[]; types?: TxType[] } = {}): ExportRow[] {
  const { accounts, txs } = loadReportLedger(db);
  const included = new Set(accounts.filter((a) => a.includeInTotal).map((a) => a.id));
  const ledger = new Map(txs.map((t) => [t.id, t]));
  const cats = categoryInfo(db);
  const where: string[] = [];
  const params: SqlValue[] = [];
  if (range) {
    where.push('t.date BETWEEN ? AND ?');
    params.push(range.start, range.end);
  }
  if (filter.accountIds?.length) {
    const q = filter.accountIds.map(() => '?').join(',');
    where.push(`(t.account_id IN (${q}) OR t.to_account_id IN (${q}))`);
    params.push(...filter.accountIds, ...filter.accountIds);
  }
  if (filter.types?.length) {
    where.push(`t.type IN (${filter.types.map(() => '?').join(',')})`);
    params.push(...filter.types);
  }
  const raw = db.all<RawRow>(`${RAW_SELECT}${where.length ? ` AND ${where.join(' AND ')}` : ''} ORDER BY t.date, t.created_at, t.id`, params);
  return raw.map((r) => {
    const tx = ledger.get(r.id)!;
    const c = r.category_id ? cats.get(r.category_id) : undefined;
    return {
      id: r.id,
      date: r.date,
      type: r.type,
      amount: r.amount,
      share: r.share_amount,
      income: incomeOf(tx),
      expense: expenseOf(tx),
      transfer: r.type === 'transfer' ? r.amount : 0,
      other: otherOf(tx, included),
      category: c ? (c.parentName ?? c.name) : expenseOf(tx) !== 0 ? NO_CATEGORY : '',
      subcategory: c?.parentName ? c.name : '',
      categoryColor: c?.color ?? null,
      account: r.account_name ?? '',
      toAccount: r.to_account_name ?? '',
      person: r.person_name ?? '',
      payee: r.payee ?? '',
      paymentMethod: r.payment_method ? (PAY_LABEL[r.payment_method] ?? r.payment_method) : '',
      upiRef: r.upi_ref ?? '',
      description: r.description ?? '',
      notes: r.notes ?? '',
      // Same rule as Reports: an unflagged expense is non-essential; refunds belong to neither.
      essential: ({ essential: 'Yes', non_essential: 'No' } as const)[spendClassOf(tx) as 'essential'] ?? '',
      tags: r.tag_names ?? '',
      space: r.space_name ?? '',
      original: r.orig_currency ? `${r.orig_currency} ${(r.orig_amount! / 100).toFixed(2)}` : '',
      adjustmentReason: r.adjustment_reason ?? '',
      origCurrency: r.orig_currency ?? '',
      origAmount: r.orig_amount,
      fxRateMicros: r.fx_rate_micros,
      recurringRuleId: r.recurring_rule_id ?? '',
      importBatchId: r.import_batch_id ?? '',
      flagged: r.flagged === 1,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      accountId: r.account_id,
      toAccountId: r.to_account_id,
    };
  });
}

/**
 * A short fingerprint of a period's rows: SHA-256 of the sorted `id|updated_at|deleted_at` of every
 * row dated in it (deleted ones too, so a deletion changes it), first 12 hex characters.
 */
export function periodFingerprint(db: Db, start: ISODate, end: ISODate): string {
  const rows = db.all<{ k: string }>(
    "SELECT id || '|' || updated_at || '|' || coalesce(deleted_at, '') AS k FROM transactions WHERE date BETWEEN ? AND ? ORDER BY k",
    [start, end],
  );
  return bytesToHex(sha256(strToU8(rows.map((r) => r.k).join('\n')))).slice(0, 12);
}

export interface PeriodRow {
  period_key: string;
  start_date: string;
  end_date: string;
  status: 'open' | 'closed';
  closed_at: string | null;
  snapshot_json: string | null;
  snapshot_hash: string | null;
  last_export_at: string | null;
  last_export_fingerprint: string | null;
  reopened_count: number;
}

export function getPeriodRow(db: Db, key: string): PeriodRow | null {
  return db.get<PeriodRow>('SELECT * FROM periods WHERE period_key = ?', [key]);
}

export interface AuditEdit {
  at: string;
  entity: string;
  action: string;
  entityId: string;
  summary: string;
}

/** Changes to this period's transactions after `since` (the last export), oldest first. */
export function editsSince(db: Db, start: ISODate, end: ISODate, since: string): AuditEdit[] {
  const rows = db.all<{ at: string; entity: string; action: string; entity_id: string; before_json: string | null; after_json: string | null }>(
    "SELECT at, entity, action, entity_id, before_json, after_json FROM audit_log WHERE entity = 'transaction' AND at > ? ORDER BY at",
    [since],
  );
  const inPeriod = (j: string | null) => {
    if (!j) return false;
    const d = (JSON.parse(j) as { date?: string }).date;
    return !!d && d >= start && d <= end;
  };
  return rows
    .filter((r) => inPeriod(r.before_json) || inPeriod(r.after_json))
    .map((r) => {
      const t = JSON.parse((r.after_json ?? r.before_json)!) as { date: string; amount: number; type: string };
      return { at: r.at, entity: r.entity, action: r.action, entityId: r.entity_id, summary: `${r.action} ${t.type} of ₹${(t.amount / 100).toFixed(2)} dated ${t.date}` };
    });
}

export interface AccountLine {
  id: string;
  name: string;
  type: string;
  includeInTotal: boolean;
  opening: number;
  income: number;
  expenses: number;
  transfersIn: number;
  transfersOut: number;
  other: number;
  closing: number;
  /** The opening balance, when the account was opened during this period (it is part of `other`). */
  openedInPeriod: number;
  lastReconciled: string;
}

export interface ReportModel {
  period: Period;
  generatedAt: string;
  appVersion: string;
  schemaVersion: number;
  fingerprint: string;
  previousExport: { at: string; fingerprint: string } | null;
  closeStatus: string;
  report: MonthReport;
  rows: ExportRow[];
  accounts: AccountLine[];
  categories: Map<string, CategoryInfo>;
  previous: MonthReport;
  lastYear: MonthReport | null;
  comparison: Comparison;
  budgets: PlanLine[];
  weeks: WeekTotal[];
  debts: { name: string; opening: number; added: number; settled: number; outstanding: number }[];
  adjustments: ExportRow[];
  reconciliations: { date: string; account: string; statement: number; app: number; note: string }[];
  edits: AuditEdit[];
}

function closeStatusText(p: PeriodRow | null): string {
  if (!p || (p.status === 'open' && !p.closed_at)) return 'Open (not closed yet)';
  const d = (iso: string) => iso.slice(0, 10);
  if (p.status === 'closed') return `Closed ${d(p.closed_at!)}${p.reopened_count ? ` (reopened ${p.reopened_count}× before)` : ''}`;
  return `Reopened after closing on ${d(p.closed_at!)}`;
}

export function getReportModel(db: Db, key: string, today: ISODate, generatedAt: string, appVersion: string): ReportModel {
  const sd = startDay(db);
  const period = periodByKey(key, sd);
  const { accounts, txs } = loadReportLedger(db);
  const report = buildReport(accounts, txs, period, today, 10);
  const prev = previousPeriod(period, sd);
  const previous = buildReport(accounts, txs, prev, today);
  const lyKey = `${String(+key.slice(0, 4) - 1).padStart(4, '0')}${key.slice(4)}`;
  const ly = periodByKey(lyKey, sd);
  const lastYear = txs.some((t) => t.date >= ly.start && t.date <= ly.end) ? buildReport(accounts, txs, ly, today) : null;
  const rows = exportRows(db, period);
  const accountRows = new Map(listAccounts(db, { includeArchived: true }).map((a) => [a.id, a] as [string, AccountRow]));
  const recon = new Map(
    db.all<{ account_id: string; date: string }>('SELECT account_id, max(date) AS date FROM reconciliations WHERE date <= ? GROUP BY account_id', [period.end]).map((r) => [r.account_id, r.date]),
  );
  const people = new Map(db.all<{ id: string; name: string }>('SELECT id, name FROM people').map((p) => [p.id, p.name]));
  const p = getPeriodRow(db, key);

  return {
    period,
    generatedAt,
    appVersion,
    schemaVersion: LATEST_SCHEMA_VERSION,
    fingerprint: periodFingerprint(db, period.start, period.end),
    previousExport: p?.last_export_at && p.last_export_fingerprint ? { at: p.last_export_at, fingerprint: p.last_export_fingerprint } : null,
    closeStatus: closeStatusText(p),
    report,
    rows,
    accounts: report.summary.accounts
      .map((s) => {
        const a = accountRows.get(s.accountId)!;
        return {
          id: a.id,
          name: a.name,
          type: a.type,
          includeInTotal: a.include_in_total === 1,
          opening: s.opening,
          income: s.income,
          expenses: s.expenses,
          transfersIn: s.transfersIn,
          transfersOut: s.transfersOut,
          other: s.other,
          closing: s.closing,
          openedInPeriod: a.opening_date >= period.start && a.opening_date <= period.end ? a.opening_balance : 0,
          lastReconciled: recon.get(a.id) ?? '',
        };
      })
      .filter((a) => a.opening !== 0 || a.closing !== 0 || a.income || a.expenses || a.transfersIn || a.transfersOut || a.other),
    categories: categoryInfo(db),
    previous,
    lastYear,
    comparison: compareReports(previous, report),
    budgets: planLines(db, txs, period, today),
    weeks: weeklyExpenses(report.daily),
    debts: debtsByPerson(txs, period.start, period.end).map((d) => ({ ...d, name: people.get(d.personId) ?? 'Unknown' })),
    adjustments: rows.filter((r) => r.type === 'adjustment'),
    reconciliations: db
      .all<{ date: string; name: string; statement_balance: number; app_balance: number; note: string | null }>(
        `SELECT r.date, a.name, r.statement_balance, r.app_balance, r.note FROM reconciliations r JOIN accounts a ON a.id = r.account_id
         WHERE r.date BETWEEN ? AND ? ORDER BY r.date`,
        [period.start, period.end],
      )
      .map((r) => ({ date: r.date, account: r.name, statement: r.statement_balance, app: r.app_balance, note: r.note ?? '' })),
    edits: p?.last_export_at ? editsSince(db, period.start, period.end, p.last_export_at) : [],
  };
}

// ---------------------------------------------------------------------------
// Data export
// ---------------------------------------------------------------------------

export type DataRange = { kind: 'month'; key: string } | { kind: 'range'; start: ISODate; end: ISODate } | { kind: 'all' };

export interface DataModel {
  generatedAt: string;
  appVersion: string;
  schemaVersion: number;
  range: DataRange;
  /** Resolved dates; null for all time. */
  dates: { start: ISODate; end: ISODate } | null;
  filter: { accountIds?: string[]; types?: TxType[] };
  filterText: string;
  rows: ExportRow[];
  /** Raw reference tables, each a list of rows with column names as keys. */
  tables: Record<'Accounts' | 'Categories' | 'People' | 'Splits' | 'Budgets' | 'Recurring', Record<string, SqlValue>[]>;
}

export function resolveRange(db: Db, range: DataRange): { start: ISODate; end: ISODate } | null {
  if (range.kind === 'all') return null;
  if (range.kind === 'range') return { start: range.start, end: range.end };
  const p = periodByKey(range.key, startDay(db));
  return { start: p.start, end: p.end };
}

export function getDataModel(db: Db, range: DataRange, filter: DataModel['filter'], generatedAt: string, appVersion: string): DataModel {
  const dates = resolveRange(db, range);
  const accounts = new Map(listAccounts(db, { includeArchived: true }).map((a) => [a.id, a.name]));
  const parts = [
    filter.accountIds?.length ? `accounts: ${filter.accountIds.map((id) => accounts.get(id) ?? id).join(', ')}` : 'all accounts',
    filter.types?.length ? `types: ${filter.types.join(', ')}` : 'all types',
  ];
  return {
    generatedAt,
    appVersion,
    schemaVersion: LATEST_SCHEMA_VERSION,
    range,
    dates,
    filter,
    filterText: parts.join(' · '),
    rows: exportRows(db, dates, filter),
    tables: {
      Accounts: db.all('SELECT * FROM accounts ORDER BY sort_order, name'),
      Categories: db.all('SELECT * FROM categories ORDER BY kind, parent_id IS NOT NULL, sort_order, name'),
      People: db.all('SELECT * FROM people ORDER BY name'),
      Splits: db.all('SELECT s.* FROM splits s JOIN transactions t ON t.id = s.transaction_id WHERE t.deleted_at IS NULL'),
      Budgets: db.all('SELECT * FROM budgets ORDER BY coalesce(period_key, \'\'), scope'),
      Recurring: db.all('SELECT * FROM recurring_rules ORDER BY start_date'),
    },
  };
}

/** File names from Deliverable 7. */
export function exportFileName(kind: 'report' | 'data', range: DataRange, today: ISODate): string {
  if (kind === 'report' && range.kind === 'month') return `Finance_${range.key}_Report.xlsx`;
  if (range.kind === 'month') return `Finance_${range.key}_Data.xlsx`;
  if (range.kind === 'range') return `Finance_${range.start}_to_${range.end}_Data.xlsx`;
  return `Finance_All_Data_${today}.xlsx`;
}

export interface ExportPreview {
  label: string;
  count: number;
  income: number;
  expenses: number;
  net: number;
  /** Combined closing balance and per account, for a Monthly Report. */
  closing: number | null;
  accounts: { name: string; closing: number }[];
}

/** What the export will contain, shown before generating it. Same rows and rules as the file. */
export function exportPreview(db: Db, kind: 'report' | 'data', range: DataRange, filter: DataModel['filter'], today: ISODate): ExportPreview {
  const dates = resolveRange(db, range);
  const label = dates ? `${dates.start} to ${dates.end}` : 'All time';
  if (kind === 'report' && range.kind === 'month') {
    const { accounts, txs } = loadReportLedger(db);
    const p = periodByKey(range.key, startDay(db));
    const r = buildReport(accounts, txs, p, today);
    const names = new Map(listAccounts(db, { includeArchived: true }).map((a) => [a.id, a]));
    return {
      label,
      count: r.summary.transactionCount,
      income: r.summary.income,
      expenses: r.summary.expenses,
      net: r.summary.netCashFlow,
      closing: r.summary.closingCombined,
      accounts: r.summary.accounts
        .filter((a) => names.get(a.accountId)?.include_in_total === 1 && (a.closing !== 0 || a.opening !== 0))
        .map((a) => ({ name: names.get(a.accountId)!.name, closing: a.closing })),
    };
  }
  const rows = exportRows(db, dates, filter);
  const income = rows.reduce((s, r) => s + r.income, 0);
  const expenses = rows.reduce((s, r) => s + r.expense, 0);
  return { label, count: rows.length, income, expenses, net: income - expenses, closing: null, accounts: [] };
}
