/**
 * Read side of the Plan tab and the Budget Editor. Figures come from src/domain/budget.ts over the
 * live rows; SQL here only loads.
 */
import { budgetKey, budgetStatus, project, sortLines, timingOf, type BudgetScope, type BudgetStatus, type Projection, type SpendingAllowance, type Timing } from '../domain/budget';
import { periodByKey, periodFor, previousPeriod, type ISODate, type Period } from '../domain/period';
import type { ReportTx } from '../domain/summary';
import type { Db } from '../db/types';
import { activeAlerts, alertThresholds, type BudgetAlert } from './budgetAlertService';
import { budgetLabel, copyFromPreviousPlan, effectiveBudgets, everyMonthBudgets, type EffectiveBudget } from './budgetService';
import { listCategoryTree } from './categoryService';
import { fixedRemaining, pendingReminders, upcoming, type UpcomingItem } from './recurringService';
import { categoryInfo, loadReportLedger, startDay } from './ledgerQueries';
import { getSpendingAllowance } from './spendingService';

export interface PlanLine extends BudgetStatus {
  id: string;
  source: EffectiveBudget['source'];
  name: string;
  icon: string | null;
  color: string | null;
}

export interface PlanView {
  period: Period;
  timing: Timing;
  total: PlanLine | null;
  /** Essential and non-essential budgets, when set. */
  byType: PlanLine[];
  categories: PlanLine[];
  /** Sum of the category budgets; flagged (not blocked) when it exceeds the total. */
  categoryBudgetSum: number;
  projection: Projection;
  /** Safe to spend from the chosen spending accounts (current month only); null means the budget's allowance is used. */
  spending: SpendingAllowance | null;
  alerts: BudgetAlert[];
  thresholds: number[];
  /** How many lines "Copy last month" would change (0 hides the button). */
  copyChanges: number;
  /** Recurring payments in the next week, and how many wait to be confirmed. */
  upcoming: UpcomingItem[];
  dueCount: number;
}

/** Every budget line in force for a period, with its spending; total first, then by type, then categories. */
export function planLines(db: Db, txs: readonly ReportTx[], period: Period, today: ISODate): PlanLine[] {
  const cats = categoryInfo(db);
  const order = listCategoryTree(db, 'expense', { includeArchived: true }).flatMap((p) => [p.id, ...p.children.map((c) => c.id)]);
  return sortLines(effectiveBudgets(db, period.key), order).map(
    (b): PlanLine => ({ ...budgetStatus(b, txs, period, today), id: b.id, source: b.source, ...budgetLabel(b, cats) }),
  );
}

/** Budgets with their spending for a month (the current one by default). */
export function getPlan(db: Db, today: ISODate, key?: string): PlanView {
  const sd = startDay(db);
  const period = key ? periodByKey(key, sd) : periodFor(today, sd);
  const timing = timingOf(period, today);
  const { accounts, txs } = loadReportLedger(db);
  const lines = planLines(db, txs, period, today);
  const categories = lines.filter((l) => l.scope === 'category');
  return {
    period,
    timing,
    total: lines.find((l) => l.scope === 'total') ?? null,
    byType: lines.filter((l) => l.scope === 'essential' || l.scope === 'non_essential'),
    categories,
    categoryBudgetSum: categories.reduce((s, l) => s + l.amount, 0),
    spending: timing === 'current' ? getSpendingAllowance(db, today, { accounts, txs }) : null,
    projection: project(txs, period, today, timing === 'current' ? fixedRemaining(db, period, today) : 0),
    alerts: timing === 'current' ? activeAlerts(db, today) : [],
    thresholds: alertThresholds(db),
    copyChanges: copyFromPreviousPlan(db, period.key).length,
    upcoming: timing === 'current' ? upcoming(db, today, 7) : [],
    dueCount: timing === 'current' ? pendingReminders(db, today).length : 0,
  };
}

// ---------------------------------------------------------------------------
// Budget Editor
// ---------------------------------------------------------------------------

export interface EditorLine {
  key: string;
  scope: BudgetScope;
  targetId: string | null;
  name: string;
  icon: string | null;
  color: string | null;
  /** In force this month (null: none). */
  amount: number | null;
  /** The every-month default (null: none). */
  every: number | null;
  /** Last month's amount, for the hint under the field. */
  lastMonth: number | null;
}

export interface BudgetEditorView {
  period: Period;
  previous: Period;
  total: EditorLine;
  byType: EditorLine[];
  /** Top-level spending categories, plus any other category that already has a budget. */
  categories: EditorLine[];
  copyChanges: number;
}

export function getBudgetEditor(db: Db, periodKey: string): BudgetEditorView {
  const sd = startDay(db);
  const period = periodByKey(periodKey, sd);
  const previous = previousPeriod(period, sd);
  const cur = new Map(effectiveBudgets(db, period.key).map((b) => [b.key, b]));
  const every = new Map(everyMonthBudgets(db).map((b) => [b.key, b]));
  const last = new Map(effectiveBudgets(db, previous.key).map((b) => [b.key, b]));
  const cats = categoryInfo(db);

  const line = (scope: BudgetScope, targetId: string | null): EditorLine => {
    const key = budgetKey({ scope, targetId });
    return {
      key,
      scope,
      targetId,
      ...budgetLabel({ scope, targetId }, cats),
      amount: cur.get(key)?.amount ?? null,
      every: every.get(key)?.amount ?? null,
      lastMonth: last.get(key)?.amount ?? null,
    };
  };

  const tops = listCategoryTree(db, 'expense').map((c) => c.id);
  const extra = [...cur.values(), ...every.values()]
    .filter((b) => b.scope === 'category' && !tops.includes(b.targetId!))
    .map((b) => b.targetId!);
  return {
    period,
    previous,
    total: line('total', null),
    byType: [line('essential', null), line('non_essential', null)],
    categories: [...new Set([...tops, ...extra])].map((id) => line('category', id)),
    copyChanges: copyFromPreviousPlan(db, period.key).length,
  };
}
