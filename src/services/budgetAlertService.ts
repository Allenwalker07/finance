/**
 * Budget alerts (spec §6.4): 50, 75, 90 and 100% of each budget by default, each fired once per
 * period. `budget_alerts_sent.budget_id` holds the line's stable key ("total", "category:<id>"), so
 * moving a budget between "every month" and "this month only" doesn't fire its alerts again.
 */
import { DEFAULT_ALERT_THRESHOLDS, newThresholds, spentAgainst } from '../domain/budget';
import { periodFor, type ISODate } from '../domain/period';
import type { Db } from '../db/types';
import { budgetLabel, effectiveBudgets, type EffectiveBudget } from './budgetService';
import { audit, ValidationError, type Ctx } from './context';
import { categoryInfo, loadReportLedger, startDay } from './ledgerQueries';
import { getSetting, setSetting } from './setupService';

export interface BudgetAlert {
  periodKey: string;
  key: string;
  budget: EffectiveBudget;
  name: string;
  /** The highest threshold reached (%). */
  threshold: number;
  spent: number;
  sentAt: string;
}

export function alertThresholds(db: Db): number[] {
  return getSetting<number[]>(db, 'budget_alert_thresholds', [...DEFAULT_ALERT_THRESHOLDS]);
}

export function setAlertThresholds(ctx: Ctx, thresholds: number[]): void {
  const clean = [...new Set(thresholds)].sort((a, b) => a - b);
  if (clean.some((t) => !Number.isInteger(t) || t < 1 || t > 200)) throw new ValidationError(['Alert levels must be whole percentages from 1 to 200']);
  ctx.db.transaction((db) => {
    const before = alertThresholds(db);
    setSetting(db, 'budget_alert_thresholds', clean);
    audit(db, ctx, 'setting', 'budget_alert_thresholds', 'update', before, clean);
  });
}

/**
 * Record every threshold newly reached this period and return one alert per budget (its highest new
 * threshold). Writes nothing when nothing is new, so calling it after every write can't loop.
 */
export function checkBudgetAlerts(ctx: Ctx, today: ISODate): BudgetAlert[] {
  const db = ctx.db;
  const period = periodFor(today, startDay(db));
  const budgets = effectiveBudgets(db, period.key);
  if (budgets.length === 0) return [];
  const thresholds = alertThresholds(db);
  if (thresholds.length === 0) return [];
  const { txs } = loadReportLedger(db);
  const sent = new Map<string, Set<number>>();
  for (const r of db.all<{ budget_id: string; threshold: number }>('SELECT budget_id, threshold FROM budget_alerts_sent WHERE period_key = ?', [period.key])) {
    if (!sent.has(r.budget_id)) sent.set(r.budget_id, new Set());
    sent.get(r.budget_id)!.add(r.threshold);
  }

  const now = ctx.now();
  const cats = categoryInfo(db);
  const fresh: { alert: BudgetAlert; reached: number[] }[] = [];
  for (const b of budgets) {
    const spent = spentAgainst(b, txs, period.start, today);
    const reached = newThresholds(spent, b.amount, thresholds, sent.get(b.key) ?? new Set());
    if (reached.length) fresh.push({ alert: { periodKey: period.key, key: b.key, budget: b, name: budgetLabel(b, cats).name, threshold: reached.at(-1)!, spent, sentAt: now }, reached });
  }
  if (fresh.length === 0) return [];

  db.transaction((tx) => {
    for (const { alert: a, reached } of fresh) {
      for (const t of reached)
        tx.run('INSERT OR IGNORE INTO budget_alerts_sent (period_key, budget_id, threshold, sent_at) VALUES (?, ?, ?, ?)', [a.periodKey, a.key, t, now]);
      audit(tx, ctx, 'budget_alert', a.key, 'create', null, { period_key: a.periodKey, thresholds: reached, spent: a.spent, amount: a.budget.amount });
    }
  });
  return fresh.map((f) => f.alert);
}

/** This period's alerts not yet dismissed: the highest threshold sent per budget, newest first. */
export function activeAlerts(db: Db, today: ISODate): BudgetAlert[] {
  const period = periodFor(today, startDay(db));
  const dismissedAt = getSetting<string>(db, 'budget_alerts_dismissed_at', '');
  const budgets = new Map(effectiveBudgets(db, period.key).map((b) => [b.key, b]));
  const rows = db.all<{ budget_id: string; threshold: number; sent_at: string }>(
    `SELECT budget_id, max(threshold) AS threshold, max(sent_at) AS sent_at FROM budget_alerts_sent
     WHERE period_key = ? GROUP BY budget_id HAVING max(sent_at) > ? ORDER BY max(sent_at) DESC`,
    [period.key, dismissedAt],
  );
  if (rows.length === 0) return [];
  const { txs } = loadReportLedger(db);
  const cats = categoryInfo(db);
  return rows
    .filter((r) => budgets.has(r.budget_id))
    .map((r) => {
      const b = budgets.get(r.budget_id)!;
      return { periodKey: period.key, key: r.budget_id, budget: b, name: budgetLabel(b, cats).name, threshold: r.threshold, spent: spentAgainst(b, txs, period.start, today), sentAt: r.sent_at };
    });
}

export function dismissAlerts(ctx: Ctx): void {
  ctx.db.transaction((db) => {
    const now = ctx.now();
    setSetting(db, 'budget_alerts_dismissed_at', now);
    audit(db, ctx, 'setting', 'budget_alerts_dismissed_at', 'update', null, now);
  });
}

/**
 * Changes whenever any service has written (every write is audited), so the app can re-check
 * alerts after a write without reloading the ledger for drafts, settings and other non-audited writes.
 */
export function alertCheckToken(db: Db): number {
  return db.get<{ n: number | null }>('SELECT max(rowid) AS n FROM audit_log')?.n ?? 0;
}
