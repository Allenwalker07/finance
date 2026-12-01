/**
 * Monthly report figures and their drill-downs (spec §8, §10).
 *
 * Every figure the app shows is described by a `Figure`. `drillDown(figure)` returns the rows
 * behind it and how much each row contributes, so a tap on any number can list exactly the
 * rows that add up to it. The report itself is computed separately (`buildReport`), and tests
 * prove the two always agree.
 */
import {
  accountEffects,
  balances,
  bucketFor,
  debtEffects,
  expenseOf,
  incomeOf,
  summarize,
  type LedgerAccount,
  type LedgerTx,
  type OtherBucket,
  type PeriodSummary,
} from './ledger';
import type { Paise } from './money';
import { daysElapsedInclusive, eachDay, isoWeekday, periodLength, type ISODate, type Period } from './period';

/** A ledger row plus what reports group by. */
export interface ReportTx extends LedgerTx {
  categoryId: string | null;
  /** The top-level category: the parent, or the category itself when it has none. */
  topCategoryId: string | null;
  /** The row's own flag, else its category's default, else the parent's; null when never set. */
  essential: boolean | null;
  /** Created by a recurring rule (Phase 6). Projections treat these as fixed, not everyday, spending. */
  recurring?: boolean;
}

export type SpendClass = 'essential' | 'non_essential' | 'refunds';

/** Essential vs non-essential spending. Refunds can't be classified, so they get their own line. */
export function spendClassOf(tx: ReportTx): SpendClass | null {
  if (expenseOf(tx) === 0) return null;
  if (tx.type === 'income') return 'refunds';
  return tx.essential ? 'essential' : 'non_essential';
}

export type AccountFlow = 'income' | 'expenses' | 'transfersIn' | 'transfersOut' | 'other';

export type Figure =
  | { kind: 'income'; start: ISODate; end: ISODate }
  /**
   * Spending; optionally one category (top-level or sub), one class, one day, or all but some top-level categories.
   * `nonRecurring` and `excludeTxIds` describe the everyday spending a projection averages (budget.ts).
   */
  | {
      kind: 'expenses';
      start: ISODate;
      end: ISODate;
      categoryId?: string;
      spendClass?: SpendClass;
      day?: ISODate;
      excludeTopCategoryIds?: (string | null)[];
      nonRecurring?: boolean;
      excludeTxIds?: string[];
    }
  | { kind: 'net'; start: ISODate; end: ISODate }
  | { kind: 'other'; start: ISODate; end: ISODate; bucket?: OtherBucket }
  /**
   * Combined balance (accounts in the total), one account's, or a chosen set's: at the end of `asOf`,
   * or at the start of `startOf` (opening balances up to that day, rows before it).
   * `lessMinimums`: minus those accounts' minimum balances (Home's combined balance).
   */
  | { kind: 'balance'; asOf?: ISODate; startOf?: ISODate; accountId?: string; accountIds?: string[]; lessMinimums?: boolean }
  /** Money that left a set of accounts on one day, transaction by transaction (incoming money counts as 0). */
  | { kind: 'outflow'; accountIds: string[]; day: ISODate }
  | { kind: 'account'; accountId: string; flow: AccountFlow; start: ISODate; end: ISODate };

export interface DrillLine {
  tx: ReportTx;
  /** What this row adds to the figure (negative for e.g. a refund inside "Expenses"). */
  amount: Paise;
}

export interface DrillDown {
  /** The part of the figure that isn't a transaction: opening balances. */
  openingPart: Paise;
  /** Minimum balances taken off the figure (0 unless it's a `balance` figure with `lessMinimums`). */
  minimumsPart: Paise;
  lines: DrillLine[];
  total: Paise;
}

const within = (tx: LedgerTx, start: ISODate, end: ISODate) => tx.date >= start && tx.date <= end;

function cashInto(tx: LedgerTx, ids: ReadonlySet<string>): Paise {
  let v = 0;
  for (const e of accountEffects(tx)) if (ids.has(e.accountId)) v += e.delta;
  return v;
}

function balanceIds(f: Extract<Figure, { kind: 'balance' }>, accounts: readonly LedgerAccount[]): ReadonlySet<string> {
  if (f.accountId) return new Set([f.accountId]);
  if (f.accountIds) return new Set(f.accountIds);
  return new Set(accounts.filter((a) => a.includeInTotal).map((a) => a.id));
}

/** How much one transaction contributes to a figure; 0 means it isn't part of it. */
export function contribution(f: Figure, tx: ReportTx, accounts: readonly LedgerAccount[]): Paise {
  switch (f.kind) {
    case 'income':
      return within(tx, f.start, f.end) ? incomeOf(tx) : 0;
    case 'expenses': {
      if (!within(tx, f.start, f.end)) return 0;
      if (f.day && tx.date !== f.day) return 0;
      if (f.categoryId && tx.categoryId !== f.categoryId && tx.topCategoryId !== f.categoryId) return 0;
      if (f.spendClass && spendClassOf(tx) !== f.spendClass) return 0;
      if (f.excludeTopCategoryIds?.includes(tx.topCategoryId)) return 0;
      if (f.nonRecurring && tx.recurring) return 0;
      if (f.excludeTxIds?.includes(tx.id)) return 0;
      return expenseOf(tx);
    }
    case 'net':
      return within(tx, f.start, f.end) ? incomeOf(tx) - expenseOf(tx) : 0;
    case 'other': {
      if (!within(tx, f.start, f.end)) return 0;
      const included = new Set(accounts.filter((a) => a.includeInTotal).map((a) => a.id));
      if (f.bucket && (f.bucket === 'openingBalances' || bucketFor(tx, included) !== f.bucket)) return 0;
      return cashInto(tx, included) - (incomeOf(tx) - expenseOf(tx));
    }
    case 'balance': {
      if (f.asOf && tx.date > f.asOf) return 0;
      if (f.startOf && tx.date >= f.startOf) return 0;
      return cashInto(tx, balanceIds(f, accounts));
    }
    case 'outflow':
      // A transfer between two of these accounts nets to 0, so it isn't money out.
      return tx.date === f.day ? Math.max(0, -cashInto(tx, new Set(f.accountIds))) : 0;
    case 'account': {
      if (!within(tx, f.start, f.end)) return 0;
      const id = f.accountId;
      const ordinaryIncome = tx.type === 'income' && tx.incomeClass !== 'refund';
      const flows: Record<AccountFlow, Paise> = {
        income: ordinaryIncome && tx.accountId === id ? tx.amount : 0,
        expenses: tx.type === 'expense' && tx.accountId === id ? tx.amount : 0,
        transfersIn: tx.type === 'transfer' && tx.toAccountId === id ? tx.amount : 0,
        transfersOut: tx.type === 'transfer' && tx.accountId === id ? tx.amount : 0,
        other: 0,
      };
      if (f.flow !== 'other') return flows[f.flow];
      // Everything that moved the balance but isn't one of the four named flows.
      return cashInto(tx, new Set([id])) - flows.income + flows.expenses - flows.transfersIn + flows.transfersOut;
    }
  }
}

function openingPart(f: Figure, accounts: readonly LedgerAccount[]): Paise {
  const opened = (a: LedgerAccount, start: ISODate, end: ISODate) => a.openingDate >= start && a.openingDate <= end;
  switch (f.kind) {
    case 'balance': {
      const ids = balanceIds(f, accounts);
      return accounts
        .filter((a) => ids.has(a.id))
        .filter((a) => (!f.asOf || a.openingDate <= f.asOf) && (!f.startOf || a.openingDate <= f.startOf))
        .reduce((s, a) => s + a.openingBalance, 0);
    }
    case 'other':
      if (f.bucket && f.bucket !== 'openingBalances') return 0;
      return accounts.filter((a) => a.includeInTotal && opened(a, f.start, f.end)).reduce((s, a) => s + a.openingBalance, 0);
    case 'account': {
      const a = accounts.find((x) => x.id === f.accountId);
      return f.flow === 'other' && a && opened(a, f.start, f.end) ? a.openingBalance : 0;
    }
    default:
      return 0;
  }
}

/** The rows behind a figure, newest first, and the figure's value as their sum. */
export function drillDown(f: Figure, accounts: readonly LedgerAccount[], txs: readonly ReportTx[]): DrillDown {
  const lines: DrillLine[] = [];
  let total = openingPart(f, accounts);
  const base = total;
  for (let i = txs.length - 1; i >= 0; i--) {
    const tx = txs[i];
    const amount = contribution(f, tx, accounts);
    if (amount !== 0) {
      lines.push({ tx, amount });
      total += amount;
    }
  }
  let minimumsPart = 0;
  if (f.kind === 'balance' && f.lessMinimums) {
    const ids = balanceIds(f, accounts);
    for (const a of accounts) if (ids.has(a.id)) minimumsPart += a.minBalance ?? 0;
    total -= minimumsPart;
  }
  // Newest first; the sort is stable, so same-day rows keep their reverse input order.
  lines.sort((a, b) => (a.tx.date < b.tx.date ? 1 : a.tx.date > b.tx.date ? -1 : 0));
  return { openingPart: base, minimumsPart, lines, total };
}

// ---------------------------------------------------------------------------
// The monthly report (computed directly, independently of drillDown)
// ---------------------------------------------------------------------------

export interface CategoryLine {
  categoryId: string | null;
  amount: Paise;
  count: number;
  children: { categoryId: string | null; amount: Paise; count: number }[];
}

/** Net spending per top-level category (refunds appear as their own negative line), largest first. */
export function categoryBreakdown(txs: readonly ReportTx[], start: ISODate, end: ISODate): CategoryLine[] {
  const top = new Map<string | null, CategoryLine>();
  for (const tx of txs) {
    if (!within(tx, start, end)) continue;
    const v = expenseOf(tx);
    if (v === 0) continue;
    let line = top.get(tx.topCategoryId);
    if (!line) top.set(tx.topCategoryId, (line = { categoryId: tx.topCategoryId, amount: 0, count: 0, children: [] }));
    line.amount += v;
    line.count++;
    let child = line.children.find((c) => c.categoryId === tx.categoryId);
    if (!child) line.children.push((child = { categoryId: tx.categoryId, amount: 0, count: 0 }));
    child.amount += v;
    child.count++;
  }
  const lines = [...top.values()];
  for (const l of lines) l.children.sort((a, b) => b.amount - a.amount);
  return lines.sort((a, b) => b.amount - a.amount);
}

export function spendClassTotals(txs: readonly ReportTx[], start: ISODate, end: ISODate): Record<SpendClass, Paise> {
  const out: Record<SpendClass, Paise> = { essential: 0, non_essential: 0, refunds: 0 };
  for (const tx of txs) {
    if (!within(tx, start, end)) continue;
    const c = spendClassOf(tx);
    if (c) out[c] += expenseOf(tx);
  }
  return out;
}

export interface DayTotal {
  date: ISODate;
  expenses: Paise;
}

export function dailyExpenses(txs: readonly ReportTx[], start: ISODate, end: ISODate): DayTotal[] {
  const byDay = new Map(eachDay(start, end).map((d) => [d, 0]));
  for (const tx of txs) {
    if (!within(tx, start, end)) continue;
    byDay.set(tx.date, byDay.get(tx.date)! + expenseOf(tx));
  }
  return [...byDay].map(([date, expenses]) => ({ date, expenses }));
}

/** Integer division rounded half away from zero; for display averages only. */
export function divRound(n: Paise, d: number): Paise {
  if (d <= 0) return 0;
  const q = Math.trunc(n / d);
  const r = n - q * d;
  return 2 * Math.abs(r) >= d ? q + Math.sign(n) : q;
}

export interface MonthReport {
  period: Period;
  summary: PeriodSummary;
  categories: CategoryLine[];
  spendClass: Record<SpendClass, Paise>;
  daily: DayTotal[];
  /** Days counted for the average: elapsed so far for the current month, all days for a past one. */
  daysCounted: number;
  averageDaily: Paise;
  highestDay: DayTotal | null;
  largest: { tx: ReportTx; amount: Paise }[];
}

export function buildReport(
  accounts: readonly LedgerAccount[],
  txs: readonly ReportTx[],
  period: Period,
  today: ISODate,
  largestCount = 5,
): MonthReport {
  const summary = summarize(accounts, txs, period.start, period.end);
  const daily = dailyExpenses(txs, period.start, period.end);
  const daysCounted = today >= period.start && today <= period.end ? daysElapsedInclusive(today, period) : periodLength(period);
  let highestDay: DayTotal | null = null;
  for (const d of daily) if (d.expenses > 0 && (!highestDay || d.expenses > highestDay.expenses)) highestDay = d;
  const largest = txs
    .filter((t) => within(t, period.start, period.end) && expenseOf(t) > 0)
    .map((tx) => ({ tx, amount: expenseOf(tx) }))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, largestCount);
  return {
    period,
    summary,
    categories: categoryBreakdown(txs, period.start, period.end),
    spendClass: spendClassTotals(txs, period.start, period.end),
    daily,
    daysCounted,
    averageDaily: today < period.start ? 0 : divRound(summary.expenses, daysCounted),
    highestDay,
    largest,
  };
}

/** Combined balance at the end of a day; a convenience over `balances`. */
export function combinedAsOf(accounts: readonly LedgerAccount[], txs: readonly LedgerTx[], asOf?: ISODate): Paise {
  return balances(accounts, txs, asOf).combined;
}

// ---------------------------------------------------------------------------
// Report extras: weekly blocks, per-row "other movements", lending by person
// ---------------------------------------------------------------------------

export interface WeekTotal {
  /** Monday, or the period start for a partial first week. */
  start: ISODate;
  /** Sunday, or the period end for a partial last week. */
  end: ISODate;
  expenses: Paise;
}

/** Daily totals grouped into Monday–Sunday weeks, clipped to the period. */
export function weeklyExpenses(daily: readonly DayTotal[]): WeekTotal[] {
  const out: WeekTotal[] = [];
  for (const d of daily) {
    const last = out.at(-1);
    if (!last || isoWeekday(d.date) === 1) out.push({ start: d.date, end: d.date, expenses: d.expenses });
    else {
      last.end = d.date;
      last.expenses += d.expenses;
    }
  }
  return out;
}

/**
 * What a row adds to "other money movements" (spec §6.2): its cash effect on accounts in the
 * total, minus its income, plus its expense. Summed over a period this equals `otherMovements`
 * less opening balances added in the period.
 */
export function otherOf(tx: LedgerTx, included: ReadonlySet<string>): Paise {
  return cashInto(tx, included) - (incomeOf(tx) - expenseOf(tx));
}

export interface PersonDebt {
  personId: string;
  /** Owed to me (+) / by me (−) before the period. */
  opening: Paise;
  /** Lent, borrowed and split amounts in the period (signed like `opening`). */
  added: Paise;
  /** Repayments and write-offs in the period (signed like `opening`, so usually the opposite sign). */
  settled: Paise;
  outstanding: Paise;
}

/** Lending, borrowing and split bills per person around a period, from the ledger's debt effects. */
export function debtsByPerson(txs: readonly LedgerTx[], start: ISODate, end: ISODate): PersonDebt[] {
  const by = new Map<string, PersonDebt>();
  for (const tx of txs) {
    if (tx.date > end) continue;
    for (const { personId, delta } of debtEffects(tx)) {
      let p = by.get(personId);
      if (!p) by.set(personId, (p = { personId, opening: 0, added: 0, settled: 0, outstanding: 0 }));
      if (tx.date < start) p.opening += delta;
      else if (tx.type === 'lend' || tx.type === 'borrow' || tx.type === 'expense') p.added += delta;
      else p.settled += delta;
      p.outstanding += delta;
    }
  }
  return [...by.values()];
}
