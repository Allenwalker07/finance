/**
 * Budgets, the daily allowance and the month-end projection (spec §6.4, §6.5). Pure functions over
 * report rows; the service layer loads budgets and rows, and screens only display what comes back.
 *
 * Spending here is computed independently of `drillDown`. Each result carries the `Figure` behind
 * it, and tests prove the two agree (CLAUDE.md rule 9).
 */
import { accountEffects, expenseOf, type LedgerAccount, type LedgerTx } from './ledger';
import type { Paise } from './money';
import { addDays, daysElapsedInclusive, daysRemainingInclusive, eachDay, type ISODate, type Period } from './period';
import { divRound, spendClassOf, type Figure, type ReportTx } from './summary';

export const BUDGET_SCOPES = ['total', 'essential', 'non_essential', 'category'] as const;
export type BudgetScope = (typeof BUDGET_SCOPES)[number];

export interface BudgetLine {
  scope: BudgetScope;
  /** The category for `category` budgets; null otherwise. */
  targetId: string | null;
  amount: Paise;
}

/** Stable identity of a budget line across months and edits: "total", "category:<id>". */
export function budgetKey(b: Pick<BudgetLine, 'scope' | 'targetId'>): string {
  return b.targetId ? `${b.scope}:${b.targetId}` : b.scope;
}

const within = (tx: ReportTx, start: ISODate, end: ISODate) => tx.date >= start && tx.date <= end;

/** Whether a row's spending counts against a budget line. A category budget covers its subcategories. */
export function countsToward(b: Pick<BudgetLine, 'scope' | 'targetId'>, tx: ReportTx): boolean {
  switch (b.scope) {
    case 'total':
      return true;
    case 'category':
      return tx.categoryId === b.targetId || tx.topCategoryId === b.targetId;
    case 'essential':
      return spendClassOf(tx) === 'essential';
    case 'non_essential':
      return spendClassOf(tx) === 'non_essential';
  }
}

/** Net spending against a budget line from `start` to `end` inclusive (refunds reduce it). */
export function spentAgainst(b: Pick<BudgetLine, 'scope' | 'targetId'>, txs: readonly ReportTx[], start: ISODate, end: ISODate): Paise {
  let sum = 0;
  for (const tx of txs) if (within(tx, start, end) && countsToward(b, tx)) sum += expenseOf(tx);
  return sum;
}

/** The drill-down behind `spentAgainst` for the same range. */
export function budgetFigure(b: Pick<BudgetLine, 'scope' | 'targetId'>, start: ISODate, end: ISODate, day?: ISODate): Figure {
  const f: Figure = { kind: 'expenses', start, end };
  if (day) f.day = day;
  if (b.scope === 'category') f.categoryId = b.targetId!;
  if (b.scope === 'essential' || b.scope === 'non_essential') f.spendClass = b.scope;
  return f;
}

// ---------------------------------------------------------------------------
// Daily allowance (§6.4): today counts as a remaining day
// ---------------------------------------------------------------------------

export interface Allowance {
  /** D: days left in the period including today; at least 1. */
  daysLeft: number;
  spentBeforeToday: Paise;
  /** Budget − spent before today − committed. Negative when over budget. */
  remaining: Paise;
  /** max(0, remaining) ÷ D, floored to the paisa. Stays fixed for the whole day. */
  perDay: Paise;
  spentToday: Paise;
  /** perDay − spent today; negative means "over today". */
  safeToday: Paise;
  /** How far over the whole budget you already are before today; 0 when not over. */
  overBy: Paise;
}

export function dailyAllowance(input: {
  budget: Paise;
  spentBeforeToday: Paise;
  spentToday: Paise;
  /** Scheduled spending still to come this period (optional setting; 0 in v1.0). */
  committed?: Paise;
  today: ISODate;
  period: Period;
}): Allowance {
  const { budget, spentBeforeToday, spentToday, committed = 0, today, period } = input;
  const daysLeft = Math.max(1, daysRemainingInclusive(today, period));
  const remaining = budget - spentBeforeToday - committed;
  const perDay = Math.floor(Math.max(0, remaining) / daysLeft);
  return { daysLeft, spentBeforeToday, remaining, perDay, spentToday, safeToday: perDay - spentToday, overBy: Math.max(0, -remaining) };
}

// ---------------------------------------------------------------------------
// Safe to spend from chosen spending accounts (instead of a budget)
// ---------------------------------------------------------------------------

/** A recurring payment still to come this month, and what it will take out of the spending accounts. */
export interface Bill {
  ruleId: string;
  name: string;
  due: ISODate;
  amount: Paise;
}

export interface SpendingAllowance {
  accountIds: string[];
  /** The spending accounts at the start of today: opening balances plus every row before today. */
  startBalance: Paise;
  startFigure: Figure;
  /** Bills still due this month from those accounts (including reminders not yet confirmed). */
  bills: Bill[];
  billsTotal: Paise;
  /** The banks' required minimum balances in those accounts, kept aside like a bill. */
  minimums: { accountId: string; amount: Paise }[];
  minimumsTotal: Paise;
  /** startBalance − billsTotal − minimumsTotal; negative when they need more than there is. */
  available: Paise;
  /** D: days left in the period including today; at least 1. */
  daysLeft: number;
  /** max(0, available) ÷ D, floored to the paisa. Stays fixed for the whole day. */
  perDay: Paise;
  /** Money that left the spending accounts today. Money coming in today is shared out from tomorrow. */
  outToday: Paise;
  outFigure: Figure;
  /** perDay − outToday; negative means "over today". */
  safeToday: Paise;
  /** How much more the bills (and minimum balances) need than the accounts hold; 0 when they're covered. */
  short: Paise;
}

/** What a row does to a set of accounts in total (a transfer between two of them nets to 0). */
function netInto(tx: LedgerTx, ids: ReadonlySet<string>): Paise {
  let v = 0;
  for (const e of accountEffects(tx)) if (ids.has(e.accountId)) v += e.delta;
  return v;
}

export function spendingAllowance(input: {
  accountIds: string[];
  accounts: readonly LedgerAccount[];
  txs: readonly LedgerTx[];
  bills: Bill[];
  today: ISODate;
  period: Period;
}): SpendingAllowance {
  const { accountIds, accounts, txs, bills, today, period } = input;
  const ids = new Set(accountIds);
  let startBalance = 0;
  for (const a of accounts) if (ids.has(a.id) && a.openingDate <= today) startBalance += a.openingBalance;
  let outToday = 0;
  for (const tx of txs) {
    if (tx.date < today) startBalance += netInto(tx, ids);
    else if (tx.date === today) outToday += Math.max(0, -netInto(tx, ids));
  }
  const billsTotal = bills.reduce((s, b) => s + b.amount, 0);
  const minimums = accounts.filter((a) => ids.has(a.id) && (a.minBalance ?? 0) > 0).map((a) => ({ accountId: a.id, amount: a.minBalance! }));
  const minimumsTotal = minimums.reduce((s, m) => s + m.amount, 0);
  const available = startBalance - billsTotal - minimumsTotal;
  const daysLeft = Math.max(1, daysRemainingInclusive(today, period));
  const perDay = Math.floor(Math.max(0, available) / daysLeft);
  return {
    accountIds,
    startBalance,
    startFigure: { kind: 'balance', accountIds, startOf: today },
    bills,
    billsTotal,
    minimums,
    minimumsTotal,
    available,
    daysLeft,
    perDay,
    outToday,
    outFigure: { kind: 'outflow', accountIds, day: today },
    safeToday: perDay - outToday,
    short: Math.max(0, -available),
  };
}

// ---------------------------------------------------------------------------
// "Can I afford this?" (§6.4c): a purchase today against whichever safe-to-spend is in use
// ---------------------------------------------------------------------------

/** What's left to share out this month, from the spending accounts or the budget. */
export interface AffordBase {
  source: 'accounts' | 'budget';
  /** D: days left including today; at least 1. */
  daysLeft: number;
  /** Today's fixed daily amount. */
  perDay: Paise;
  /** perDay − money out (or spent) today; negative means over today. */
  safeToday: Paise;
  /** Left for the rest of the month after what's already gone today: available − outToday, or remaining − spentToday. */
  left: Paise;
}

/** The base from the spending accounts when chosen, otherwise from the total budget's allowance; null when neither. */
export function affordBase(spending: SpendingAllowance | null, allowance: Allowance | null): AffordBase | null {
  if (spending) return { source: 'accounts', daysLeft: spending.daysLeft, perDay: spending.perDay, safeToday: spending.safeToday, left: spending.available - spending.outToday };
  if (allowance) return { source: 'budget', daysLeft: allowance.daysLeft, perDay: allowance.perDay, safeToday: allowance.safeToday, left: allowance.remaining - allowance.spentToday };
  return null;
}

export type AffordVerdict = 'today' | 'month' | 'no';

export interface AffordCheck extends AffordBase {
  amount: Paise;
  /** today: within today's safe to spend; month: fits the month but later days get less; no: more than is left. */
  verdict: AffordVerdict;
  /** left − amount; negative when it doesn't fit. */
  leftAfter: Paise;
  /** Days after today: D − 1. */
  daysAfter: number;
  /** max(0, leftAfter) ÷ (D − 1), floored to the paisa, as tomorrow's allowance would be; null on the last day. */
  perDayAfter: Paise | null;
  /** How much more it needs than is left; 0 when it fits. */
  short: Paise;
}

/** Whether `amount` spent today fits. Nothing is saved: it's what the numbers would be after it. */
export function canAfford(base: AffordBase, amount: Paise): AffordCheck {
  const leftAfter = base.left - amount;
  const daysAfter = base.daysLeft - 1;
  const verdict: AffordVerdict = amount <= base.safeToday ? 'today' : leftAfter >= 0 ? 'month' : 'no';
  return {
    ...base,
    amount,
    verdict,
    leftAfter,
    daysAfter,
    perDayAfter: daysAfter > 0 ? Math.floor(Math.max(0, leftAfter) / daysAfter) : null,
    short: Math.max(0, -leftAfter),
  };
}

export type Timing = 'past' | 'current' | 'future';

export function timingOf(period: Period, today: ISODate): Timing {
  return today > period.end ? 'past' : today < period.start ? 'future' : 'current';
}

/** One budget line's state for a period, as the Plan tab and Reports show it. */
export interface BudgetStatus extends BudgetLine {
  key: string;
  /** Spent so far: through today for the current month (future-dated rows wait for their day). */
  spent: Paise;
  spentFigure: Figure;
  /** Budget − spent; negative when over. */
  left: Paise;
  /** spent ÷ budget; Infinity for a ₹0 budget with spending. Display only. */
  used: number;
  /** Only for the current period. */
  allowance: Allowance | null;
  allowanceFigures: { before: Figure; today: Figure } | null;
}

export function budgetStatus(b: BudgetLine, txs: readonly ReportTx[], period: Period, today: ISODate): BudgetStatus {
  const timing = timingOf(period, today);
  const through = timing === 'current' ? today : period.end;
  const spent = timing === 'future' ? 0 : spentAgainst(b, txs, period.start, through);
  let allowance: Allowance | null = null;
  let allowanceFigures: BudgetStatus['allowanceFigures'] = null;
  if (timing === 'current') {
    const yesterday = addDays(today, -1);
    allowance = dailyAllowance({
      budget: b.amount,
      spentBeforeToday: spentAgainst(b, txs, period.start, yesterday),
      spentToday: spentAgainst(b, txs, today, today),
      today,
      period,
    });
    allowanceFigures = { before: budgetFigure(b, period.start, yesterday), today: budgetFigure(b, period.start, period.end, today) };
  }
  return {
    ...b,
    key: budgetKey(b),
    spent,
    spentFigure: budgetFigure(b, period.start, through),
    left: b.amount - spent,
    used: b.amount > 0 ? spent / b.amount : spent > 0 ? Infinity : 0,
    allowance,
    allowanceFigures,
  };
}

/** Sorted for display: total, essential, non-essential, then categories in the given order. */
export function sortLines<T extends Pick<BudgetLine, 'scope' | 'targetId'>>(lines: T[], categoryOrder: readonly string[]): T[] {
  const rank = (b: T) => (b.scope === 'category' ? 3 + Math.max(0, categoryOrder.indexOf(b.targetId!)) : BUDGET_SCOPES.indexOf(b.scope));
  return [...lines].sort((a, b) => rank(a) - rank(b));
}

// ---------------------------------------------------------------------------
// Alerts (§6.4): each threshold fires once per period per budget
// ---------------------------------------------------------------------------

export const DEFAULT_ALERT_THRESHOLDS = [50, 75, 90, 100] as const;

/** Thresholds (in %) that `spent` has reached and that haven't been sent yet, lowest first. */
export function newThresholds(spent: Paise, budget: Paise, thresholds: readonly number[], sent: ReadonlySet<number>): number[] {
  if (spent <= 0) return [];
  // Integer comparison: spent / budget ≥ t / 100. A ₹0 budget is "used up" by any spending.
  return [...thresholds].sort((a, b) => a - b).filter((t) => !sent.has(t) && spent * 100 >= t * budget);
}

// ---------------------------------------------------------------------------
// Projection (§6.5, v1.0 simple)
// ---------------------------------------------------------------------------

export const PROJECTION_MIN_DAYS = 7;
export const PROJECTION_MIN_EXPENSES = 5;
export const PROJECTION_WINDOW = 28;

export type Projection =
  | { ready: false; daysElapsed: number; expenseCount: number }
  | {
      ready: true;
      daysElapsed: number;
      expenseCount: number;
      /** Spent from the period start through today. */
      spent: Paise;
      spentFigure: Figure;
      /** Recurring spending still due this period after today (from recurring rules). */
      fixedRemaining: Paise;
      /** The days the rate is averaged over: the last min(elapsed, 28) days, ending today. */
      window: { start: ISODate; end: ISODate; days: number };
      /** Everyday spending in the window (no recurring rows, no outliers), and its drill-down. */
      everydaySpent: Paise;
      everydayFigure: Figure;
      /** Rows left out of the rate as unusually large (> 3 × the median spending day). */
      outliers: { tx: ReportTx; amount: Paise }[];
      /** Median of the days in the window that had any everyday spending. */
      medianDay: Paise;
      /** everydaySpent ÷ window days, rounded to the paisa. */
      ratePerDay: Paise;
      /** Days after today: D − 1. */
      daysAfterToday: number;
      projected: Paise;
    };

function median(values: readonly Paise[]): Paise {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : divRound(s[mid - 1] + s[mid], 2);
}

/**
 * Projected total spending at the end of the current period:
 * `Spent + Fixed_remaining + VariableRate × (D − 1)`.
 *
 * The median is taken over days that had spending, not all days: a student who spends on fewer
 * than half the days would otherwise get a median of ₹0 and every row would count as an outlier.
 */
export function project(txs: readonly ReportTx[], period: Period, today: ISODate, fixedRemaining: Paise = 0): Projection {
  const daysElapsed = timingOf(period, today) === 'current' ? daysElapsedInclusive(today, period) : 0;
  const expenseCount = daysElapsed ? txs.filter((t) => t.type === 'expense' && within(t, period.start, today)).length : 0;
  if (daysElapsed < PROJECTION_MIN_DAYS || expenseCount < PROJECTION_MIN_EXPENSES) return { ready: false, daysElapsed, expenseCount };

  const total = { scope: 'total', targetId: null } as const;
  const spent = spentAgainst(total, txs, period.start, today);
  const days = Math.min(daysElapsed, PROJECTION_WINDOW);
  const window = { start: addDays(today, -(days - 1)), end: today, days };

  const everyday = txs.filter((t) => within(t, window.start, window.end) && !t.recurring && expenseOf(t) !== 0);
  const byDay = new Map(eachDay(window.start, window.end).map((d) => [d, 0]));
  for (const t of everyday) byDay.set(t.date, byDay.get(t.date)! + expenseOf(t));
  const medianDay = median([...byDay.values()].filter((v) => v > 0));

  const outliers = everyday.filter((t) => medianDay > 0 && expenseOf(t) > 3 * medianDay).map((tx) => ({ tx, amount: expenseOf(tx) }));
  const left = new Set(outliers.map((o) => o.tx.id));
  const everydaySpent = everyday.reduce((s, t) => (left.has(t.id) ? s : s + expenseOf(t)), 0);
  const ratePerDay = Math.max(0, divRound(everydaySpent, days));
  const daysAfterToday = daysRemainingInclusive(today, period) - 1;

  const everydayFigure: Figure = { kind: 'expenses', start: window.start, end: window.end, nonRecurring: true };
  if (outliers.length) everydayFigure.excludeTxIds = outliers.map((o) => o.tx.id);
  return {
    ready: true,
    daysElapsed,
    expenseCount,
    spent,
    spentFigure: budgetFigure(total, period.start, today),
    fixedRemaining,
    window,
    everydaySpent,
    everydayFigure,
    outliers,
    medianDay,
    ratePerDay,
    daysAfterToday,
    projected: spent + fixedRemaining + ratePerDay * daysAfterToday,
  };
}
