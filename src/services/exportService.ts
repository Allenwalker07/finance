/** Writes for exports: remembering when each month was last exported and its fingerprint. */
import { periodByKey } from '../domain/period';
import { audit, type Ctx } from './context';
import { getPeriodRow, periodFingerprint } from './exportQueries';
import { startDay } from './ledgerQueries';

/** Ensure a `periods` row exists for a month (open), returning it. Runs inside the caller's transaction. */
export function ensurePeriodRow(ctx: Ctx, key: string) {
  const existing = getPeriodRow(ctx.db, key);
  if (existing) return existing;
  const p = periodByKey(key, startDay(ctx.db));
  ctx.db.run("INSERT INTO periods (period_key, start_date, end_date, status) VALUES (?, ?, ?, 'open')", [key, p.start, p.end]);
  return getPeriodRow(ctx.db, key)!;
}

/** Record a successful Monthly Report export (spec: "Every export updates last_export_at and the fingerprint"). */
export function recordReportExport(ctx: Ctx, key: string, fingerprint: string): void {
  ctx.db.transaction(() => {
    const before = ensurePeriodRow(ctx, key);
    const now = ctx.now();
    ctx.db.run('UPDATE periods SET last_export_at = ?, last_export_fingerprint = ? WHERE period_key = ?', [now, fingerprint, key]);
    audit(ctx.db, ctx, 'period', key, 'update', { last_export_at: before.last_export_at, last_export_fingerprint: before.last_export_fingerprint }, { last_export_at: now, last_export_fingerprint: fingerprint });
  });
}

/** "This month changed since your last export on 1 Nov (3 edits)", or null when unchanged or never exported. */
export function changedSinceExport(ctx: Ctx, key: string): { at: string; edits: number } | null {
  const p = getPeriodRow(ctx.db, key);
  if (!p?.last_export_at || !p.last_export_fingerprint) return null;
  if (periodFingerprint(ctx.db, p.start_date, p.end_date) === p.last_export_fingerprint) return null;
  const edits = ctx.db.get<{ n: number }>(
    "SELECT count(*) AS n FROM audit_log WHERE entity = 'transaction' AND at > ? AND (json_extract(after_json, '$.date') BETWEEN ? AND ? OR json_extract(before_json, '$.date') BETWEEN ? AND ?)",
    [p.last_export_at, p.start_date, p.end_date, p.start_date, p.end_date],
  )!.n;
  return { at: p.last_export_at, edits };
}
