/** Wording for budgets and alerts, shared by Plan, Home, Reports and the entry toast. No React. */
import type { AffordCheck, BudgetStatus, SpendingAllowance, Timing } from '../../domain/budget';
import { formatINR } from '../../domain/money';
import type { BudgetAlert } from '../../services/budgetAlertService';

export type StatusTone = 'secondary' | 'warning';

/** "₹2,400 left · ₹240/day", "Over by ₹600", "₹300 under". */
export function budgetStatusText(l: BudgetStatus, timing: Timing): { text: string; tone: StatusTone } {
  if (l.left < 0) return { text: `Over by ${formatINR(-l.left)}`, tone: 'warning' };
  if (timing === 'past') return { text: l.left === 0 ? 'Right on budget' : `${formatINR(l.left)} under`, tone: 'secondary' };
  if (timing === 'future' || !l.allowance) return { text: `${formatINR(l.left)} to spend`, tone: 'secondary' };
  return { text: `${formatINR(l.left)} left · ${formatINR(l.allowance.perDay)}/day`, tone: 'secondary' };
}

/** Whether spending is running ahead of the month: more than 10 points past the share of days gone. */
export function aheadOfPace(l: BudgetStatus, elapsedFraction: number): boolean {
  return l.left >= 0 && l.used > elapsedFraction + 0.1;
}

/** "Food & Dining: 90% of ₹4,500 used", "Over your Total spending budget by ₹120". */
export function alertText(a: Pick<BudgetAlert, 'name' | 'threshold' | 'spent' | 'budget'>): string {
  const over = a.spent - a.budget.amount;
  if (a.threshold >= 100 && over > 0) return `Over your ${a.name} budget by ${formatINR(over)}`;
  if (a.threshold >= 100) return `${a.name}: budget of ${formatINR(a.budget.amount)} used up`;
  return `${a.name}: ${a.threshold}% of ${formatINR(a.budget.amount)} used`;
}

export function percent(fraction: number): string {
  return Number.isFinite(fraction) ? `${Math.round(fraction * 100)}%` : '—';
}

/** Spending accounts by name: "HDFC", "HDFC + Cash", "3 accounts". */
export function accountsLabel(ids: readonly string[], name: (id: string) => string | undefined): string {
  return ids.length <= 2 ? ids.map((id) => name(id) ?? 'Account').join(' + ') : `${ids.length} accounts`;
}

/**
 * "Safe to spend today" for Home and Plan: from the spending accounts when any are chosen,
 * otherwise from the monthly budget's allowance; null when there's neither.
 */
export interface SafeView {
  source: 'accounts' | 'budget';
  safeToday: number;
  /** Money out of the spending accounts, or spending against the budget, today. */
  outToday: number;
  outLabel: string;
  /** Short line for Home; a sentence for Plan. */
  caption: string;
  sentence: string;
  tone: StatusTone;
}

export function safeToSpendView(spending: SpendingAllowance | null, total: BudgetStatus | null, name: (id: string) => string | undefined): SafeView | null {
  const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;
  if (spending) {
    const from = accountsLabel(spending.accountIds, name);
    const short = spending.short > 0;
    const needs = spending.billsTotal === 0 && spending.minimumsTotal > 0 ? 'The minimum balance needs' : spending.minimumsTotal > 0 ? 'Bills and the minimum balance need' : 'Bills due need';
    return {
      source: 'accounts',
      safeToday: spending.safeToday,
      outToday: spending.outToday,
      outLabel: `Money out of ${from} today`,
      caption: short ? `${needs} ${formatINR(spending.short)} more than ${from} has` : `From ${from} · ${formatINR(spending.perDay)}/day · ${days(spending.daysLeft)} left`,
      sentence: short
        ? `${spending.minimumsTotal > 0 ? 'Bills still due and the minimum balance' : 'Bills still due this month'} need ${formatINR(spending.short)} more than ${from} has, so nothing is safe to spend.`
        : `${formatINR(spending.perDay)} a day from ${from} for the ${days(spending.daysLeft)} left, including today, after setting aside bills still due${spending.minimumsTotal > 0 ? ' and the minimum balance' : ''}.`,
      tone: short ? 'warning' : 'secondary',
    };
  }
  const a = total?.allowance;
  if (!a) return null;
  return {
    source: 'budget',
    safeToday: a.safeToday,
    outToday: a.spentToday,
    outLabel: 'Spent today',
    caption: a.overBy > 0 ? 'Over budget this month' : `${formatINR(a.perDay)}/day · ${days(a.daysLeft)} left`,
    sentence: a.overBy > 0 ? `Over budget by ${formatINR(a.overBy)}, so there’s no daily allowance until next month.` : `${formatINR(a.perDay)} a day for the ${days(a.daysLeft)} left, including today.`,
    tone: a.overBy > 0 ? 'warning' : 'secondary',
  };
}

/**
 * "Can I afford this?" wording. `from` names the spending accounts ("HDFC") in accounts mode;
 * in budget mode the pool is "your budget".
 */
export interface AffordView {
  headline: string;
  sentence: string;
  tone: 'income' | 'warning' | 'expense';
  icon: string;
}

export function affordView(c: AffordCheck, from: string): AffordView {
  const pool = c.source === 'accounts' ? `in ${from}` : 'in your budget';
  const days = (n: number) => `${n} day${n === 1 ? '' : 's'}`;
  if (c.verdict === 'today') {
    return {
      headline: 'Yes, it fits today',
      sentence: `It’s within today’s ${formatINR(Math.max(0, c.safeToday))} safe to spend, leaving ${formatINR(c.safeToday - c.amount)} for the rest of today.`,
      tone: 'income',
      icon: 'checkmark.circle.fill',
    };
  }
  if (c.verdict === 'month') {
    const today = c.safeToday > 0 ? `more than today’s ${formatINR(c.safeToday)}` : 'over today’s amount';
    return {
      headline: 'Yes, but later days get less',
      sentence: `It’s ${today}. The ${days(c.daysAfter)} after today would get ${formatINR(c.perDayAfter ?? 0)} a day instead of ${formatINR(c.perDay)}.`,
      tone: 'warning',
      icon: 'exclamationmark.circle.fill',
    };
  }
  return {
    headline: 'Not this month',
    sentence:
      c.left <= 0
        ? `Nothing is left ${pool} this month${c.left < 0 ? `: it’s already ${formatINR(-c.left)} short` : ''}.`
        : `It’s ${formatINR(c.short)} more than the ${formatINR(c.left)} left ${pool} this month.`,
    tone: 'expense',
    icon: 'xmark.circle.fill',
  };
}
