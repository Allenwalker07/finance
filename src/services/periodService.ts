/**
 * Month close (spec D.1): closing locks a month. Its transactions can't be added, edited or deleted
 * until it is reopened, its budgets are pinned, and a snapshot of its figures is kept so "Verify my
 * data" can prove later that nothing about it has changed.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { strToU8 } from 'fflate';

import { summarize } from '../domain/ledger';
import { addDays, nextPeriod, periodByKey, periodFor, previousPeriod, type ISODate, type Period } from '../domain/period';
import { debtsByPerson } from '../domain/summary';
import type { Db } from '../db/types';
import { listAccounts } from './accountService';
import { copyFromPreviousPlan, pinBudgets } from './budgetService';
import { audit, ValidationError, type Ctx } from './context';
import { getPeriodRow, periodFingerprint, type PeriodRow } from './exportQueries';
import { ensurePeriodRow } from './exportService';
import { loadReportLedger, startDay } from './ledgerQueries';
import { planLines } from './planQueries';
import { listRules, pendingReminders } from './recurringService';
import { getSetting, setSetting } from './setupService';

export interface PeriodSnapshot {
  version: 1;
  periodKey: string;
  start: ISODate;
  end: ISODate;
  closedAt: string;
  opening: number;
  income: number;
  expenses: number;
  net: number;
  other: number;
  closing: number;
  transactionCount: number;
  accounts: { id: string; name: string; closing: number }[];
  budgets: { key: string; name: string; amount: number; spent: number }[];
  fingerprint: string;
  skippedSteps: string[];
}

/** The figures a closed month must keep. Budgets are measured over the whole month. */
export function computeSnapshot(db: Db, key: string, closedAt: string, skippedSteps: string[] = []): PeriodSnapshot {
  const period = periodByKey(key, startDay(db));
  const { accounts, txs } = loadReportLedger(db);
  const s = summarize(accounts, txs, period.start, period.end);
  const names = new Map(listAccounts(db, { includeArchived: true }).map((a) => [a.id, a.name]));
  return {
    version: 1,
    periodKey: key,
    start: period.start,
    end: period.end,
    closedAt,
    opening: s.openingCombined,
    income: s.income,
    expenses: s.expenses,
    net: s.netCashFlow,
    other: s.otherMovements,
    closing: s.closingCombined,
    transactionCount: s.transactionCount,
    accounts: s.accounts.map((a) => ({ id: a.accountId, name: names.get(a.accountId) ?? '', closing: a.closing })),
    // Seen from the day after the month: final results, whatever today is.
    budgets: planLines(db, txs, period, addDays(period.end, 1)).map((b) => ({ key: b.key, name: b.name, amount: b.amount, spent: b.spent })),
    fingerprint: periodFingerprint(db, period.start, period.end),
    skippedSteps,
  };
}

const hash = (json: string) => bytesToHex(sha256(strToU8(json)));

export function isClosed(db: Db, key: string): boolean {
  return getPeriodRow(db, key)?.status === 'closed';
}

/**
 * Close a month: pins its budgets, stores the snapshot and its hash, and locks it. Allowed from the
 * month's last day on. Throws ValidationError if it's too early or already closed.
 */
export function closePeriod(ctx: Ctx, key: string, today: ISODate, skippedSteps: string[] = []): PeriodSnapshot {
  return ctx.db.transaction((db) => {
    const period = periodByKey(key, startDay(db));
    if (today < period.end) throw new ValidationError([`${key} can be closed from its last day, ${period.end}.`]);
    const row = ensurePeriodRow(ctx, key);
    if (row.status === 'closed') throw new ValidationError([`${key} is already closed.`]);
    pinBudgets(ctx, key);
    const closedAt = ctx.now();
    const snapshot = computeSnapshot(db, key, closedAt, skippedSteps);
    const json = JSON.stringify(snapshot);
    db.run("UPDATE periods SET status = 'closed', closed_at = ?, snapshot_json = ?, snapshot_hash = ? WHERE period_key = ?", [closedAt, json, hash(json), key]);
    audit(db, ctx, 'period', key, 'close', { status: row.status }, { status: 'closed', snapshot_hash: hash(json), skipped: skippedSteps });
    return snapshot;
  });
}

/** Reopen a closed month for changes. The old snapshot stays, so Verify can show what changed. */
export function reopenPeriod(ctx: Ctx, key: string): void {
  ctx.db.transaction((db) => {
    const row = getPeriodRow(db, key);
    if (row?.status !== 'closed') throw new ValidationError([`${key} isn't closed.`]);
    db.run("UPDATE periods SET status = 'open', reopened_count = reopened_count + 1 WHERE period_key = ?", [key]);
    audit(db, ctx, 'period', key, 'reopen', { status: 'closed' }, { status: 'open', reopened_count: row.reopened_count + 1 });
  });
}

export interface SnapshotDifference {
  what: string;
  snapshot: number;
  now: number;
}

/** Recompute a closed month and compare it with its snapshot. Empty means nothing changed. */
export function compareSnapshot(db: Db, row: PeriodRow): { tampered: boolean; differences: SnapshotDifference[] } {
  if (!row.snapshot_json) return { tampered: false, differences: [] };
  const tampered = hash(row.snapshot_json) !== row.snapshot_hash;
  const snap = JSON.parse(row.snapshot_json) as PeriodSnapshot;
  const now = computeSnapshot(db, row.period_key, snap.closedAt);
  const out: SnapshotDifference[] = [];
  const cmp = (what: string, a: number, b: number) => a !== b && out.push({ what, snapshot: a, now: b });
  for (const k of ['opening', 'income', 'expenses', 'net', 'other', 'closing', 'transactionCount'] as const) cmp(k, snap[k], now[k]);
  for (const a of snap.accounts) cmp(`${a.name} closing`, a.closing, now.accounts.find((x) => x.id === a.id)?.closing ?? 0);
  for (const b of snap.budgets) {
    const n = now.budgets.find((x) => x.key === b.key);
    cmp(`${b.name} budget`, b.amount, n?.amount ?? 0);
    cmp(`${b.name} spent`, b.spent, n?.spent ?? 0);
  }
  return { tampered, differences: out };
}

// ---------------------------------------------------------------------------
// The close wizard: which month to offer, and progress through its steps
// ---------------------------------------------------------------------------

export const CLOSE_STEPS = ['reconcile', 'review', 'debts', 'recurring', 'budget', 'lock'] as const;
export type CloseStep = (typeof CLOSE_STEPS)[number];
export type CloseProgress = { done: CloseStep[]; skipped: CloseStep[] };

/**
 * The month to offer closing on Home: this month on its last day, else the most recent ended month
 * that has transactions and isn't closed (looking back up to 3 months). Null when there is none.
 */
export function closeCandidate(db: Db, today: ISODate): Period | null {
  const sd = startDay(db);
  const current = periodFor(today, sd);
  if (today === current.end && !isClosed(db, current.key)) return current;
  let p = previousPeriod(current, sd);
  for (let i = 0; i < 3; i++, p = previousPeriod(p, sd)) {
    if (isClosed(db, p.key)) return null;
    const any = db.get<{ n: number }>('SELECT count(*) AS n FROM transactions WHERE deleted_at IS NULL AND date BETWEEN ? AND ?', [p.start, p.end])!.n;
    if (any > 0) return getSetting<string[]>(db, 'close_snoozed', []).includes(p.key) ? null : p;
  }
  return null;
}

export function snoozeClose(db: Db, key: string): void {
  setSetting(db, 'close_snoozed', [...getSetting<string[]>(db, 'close_snoozed', []).filter((k) => k !== key), key].slice(-12));
}

export function getCloseProgress(db: Db, key: string): CloseProgress {
  return getSetting<Record<string, CloseProgress>>(db, 'close_progress', {})[key] ?? { done: [], skipped: [] };
}

export function setCloseStep(db: Db, key: string, step: CloseStep, state: 'done' | 'skipped' | 'open'): void {
  const all = getSetting<Record<string, CloseProgress>>(db, 'close_progress', {});
  const cur = all[key] ?? { done: [], skipped: [] };
  const next: CloseProgress = { done: cur.done.filter((s) => s !== step), skipped: cur.skipped.filter((s) => s !== step) };
  if (state !== 'open') next[state].push(step);
  setSetting(db, 'close_progress', { ...all, [key]: next });
}

// ---------------------------------------------------------------------------
// What the close wizard shows
// ---------------------------------------------------------------------------

export interface CloseView {
  period: Period;
  row: PeriodRow | null;
  progress: CloseProgress;
  canCloseFrom: ISODate;
  accounts: { id: string; name: string; type: string; verified: string | null }[];
  /** Rows in "Uncategorised" (or with no category) this month, and the category's id for the drill-down. */
  uncategorised: { count: number; categoryId: string | null };
  debts: { personId: string; name: string; outstanding: number }[];
  budget: { amount: number; spent: number } | null;
  /** Recurring payments due by the month's end (or today) still waiting to be confirmed or skipped. */
  recurringDue: number;
  recurringRules: number;
  /** Budget lines that differ next month if it copied this month's ("Use October's budgets in November"). */
  nextMonth: { key: string; copyChanges: number };
}

export function getCloseView(db: Db, key: string, today: ISODate): CloseView {
  const sd = startDay(db);
  const period = periodByKey(key, sd);
  const { txs } = loadReportLedger(db);
  const uncat = db.get<{ id: string }>("SELECT id FROM categories WHERE name = 'Uncategorised' AND kind = 'expense'");
  const count = db.get<{ n: number }>(
    `SELECT count(*) AS n FROM transactions WHERE deleted_at IS NULL AND date BETWEEN ? AND ?
       AND type IN ('expense', 'income') AND (category_id IS NULL OR category_id = ?)`,
    [period.start, period.end, uncat?.id ?? ''],
  )!.n;
  const people = new Map(db.all<{ id: string; name: string }>('SELECT id, name FROM people').map((p) => [p.id, p.name]));
  const total = planLines(db, txs, period, today).find((b) => b.scope === 'total');
  const next = nextPeriod(period, sd);
  // Checked on (or after) the month's last day, or today when closing early.
  const checkFrom = today < period.end ? today : period.end;
  return {
    period,
    row: getPeriodRow(db, key),
    progress: getCloseProgress(db, key),
    canCloseFrom: period.end,
    accounts: listAccounts(db)
      .filter((a) => a.include_in_total === 1 && a.history_of == null && a.opening_date <= period.end)
      .map((a) => ({ id: a.id, name: a.name, type: a.type, verified: a.last_reconciled_at && a.last_reconciled_at >= checkFrom ? a.last_reconciled_at : null })),
    uncategorised: { count, categoryId: uncat?.id ?? null },
    debts: debtsByPerson(txs, period.start, period.end)
      .filter((d) => d.outstanding !== 0)
      .map((d) => ({ personId: d.personId, name: people.get(d.personId) ?? 'Someone', outstanding: d.outstanding })),
    budget: total ? { amount: total.amount, spent: total.spent } : null,
    recurringDue: pendingReminders(db, checkFrom).filter((r) => r.due <= period.end).length,
    recurringRules: listRules(db).length,
    nextMonth: { key: next.key, copyChanges: copyFromPreviousPlan(db, next.key).length },
  };
}
