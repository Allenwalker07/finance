import type { SpendingAllowance } from '../domain/budget';
import { balances, belowMinimum, summarize } from '../domain/ledger';
import { addDays, periodFor, type ISODate, type Period } from '../domain/period';
import { categoryBreakdown, dailyExpenses, type DayTotal } from '../domain/summary';
import type { Db } from '../db/types';
import { listAccounts, type AccountRow } from './accountService';
import { listActivity, type ActivityRow } from './activityQueries';
import { lowBalanceWarnings, type LowBalanceItem } from './lowBalanceService';
import { activeAlerts, type BudgetAlert } from './budgetAlertService';
import { owedTotals, type OwedTotals } from './peopleService';
import { closeCandidate } from './periodService';
import { planLines, type PlanLine } from './planQueries';
import { pendingReminders, upcoming, type DueReminder, type UpcomingItem } from './recurringService';
import { categoryInfo, loadReportLedger } from './reportQueries';
import { getSetting, setSetting } from './setupService';
import { getSpendingAllowance } from './spendingService';

// ---------------------------------------------------------------------------
// Home widgets: show/hide and order (Edit Home). The hero card is always first.
// ---------------------------------------------------------------------------

export const HOME_WIDGETS = ['accounts', 'month', 'categories', 'owed', 'upcoming', 'recent', 'backup'] as const;
export type HomeWidget = (typeof HOME_WIDGETS)[number];
export type WidgetPref = { id: HomeWidget; visible: boolean };

export const WIDGET_LABEL: Record<HomeWidget, string> = {
  accounts: 'Accounts',
  month: 'This month: income, expenses, net',
  categories: 'Spending by category',
  owed: 'Money owed (people)',
  upcoming: 'Coming up (recurring payments)',
  recent: 'Recent transactions',
  backup: 'Backup status',
};

/** Saved order and visibility; widgets added in later versions appear at the end, visible. */
export function homeWidgets(db: Db): WidgetPref[] {
  const saved = getSetting<WidgetPref[]>(db, 'home_widgets', []);
  const known = saved.filter((w) => (HOME_WIDGETS as readonly string[]).includes(w.id));
  const missing = HOME_WIDGETS.filter((id) => !known.some((w) => w.id === id)).map((id) => ({ id, visible: true }));
  return [...known, ...missing];
}

export function setHomeWidgets(db: Db, prefs: WidgetPref[]): void {
  setSetting(db, 'home_widgets', prefs.map(({ id, visible }) => ({ id, visible })));
}

// ---------------------------------------------------------------------------

export interface TopCategory {
  categoryId: string | null;
  name: string;
  icon: string | null;
  color: string | null;
  amount: number;
}

export interface HomeSummary {
  period: Period;
  displayName: string;
  /** The money that's yours to use: every account in the total, less their minimum balances. */
  combined: number;
  /** The minimum balances left out of `combined`. */
  minimums: number;
  /** Accounts under their minimum balance, with how far under. */
  belowMinimum: { name: string; minBalance: number; short: number }[];
  /**
   * Accounts that will drop under their minimum, or below ₹0, in the next 30 days (§6.4d), soonest
   * first. Accounts already under a minimum are left out: `belowMinimum` covers them.
   */
  lowBalance: LowBalanceItem[];
  accounts: (AccountRow & { balance: number })[];
  income: number;
  expenses: number;
  netCashFlow: number;
  /** Expenses on each of the last 7 days, oldest first, ending today (a day with more refunds than spending is negative). */
  week: DayTotal[];
  /** The month's total budget with spending through today and today's allowance; null when not set. */
  budget: PlanLine | null;
  /** Safe to spend from the chosen spending accounts; null when none are chosen (the budget's allowance is used). */
  spending: SpendingAllowance | null;
  alerts: BudgetAlert[];
  owed: OwedTotals;
  /** Recurring payments waiting to be confirmed, and the next week's. */
  dueReminders: DueReminder[];
  upcoming: UpcomingItem[];
  /** A month ready to close (its last day, or ended and not closed); null when there's none. */
  closeCandidate: Period | null;
  transactionCount: number;
  /** Every transaction ever recorded (not deleted); opening balances live on the accounts, so they don't count. */
  totalTransactions: number;
  recent: ActivityRow[];
  /** Every category with spending this month, largest first, summing exactly to `expenses`. */
  topCategories: TopCategory[];
  widgets: WidgetPref[];
  privacy: boolean;
  lastBackupAt: string | null;
  lastSharedAt: string | null;
}

/** Everything the Home screen shows, computed from the ledger in one pass. */
export function getHomeSummary(db: Db, today: ISODate): HomeSummary {
  const startDay = getSetting<number>(db, 'month_start_day', 1);
  const period = periodFor(today, startDay);
  const { accounts, txs } = loadReportLedger(db);
  const bal = balances(accounts, txs);
  const s = summarize(accounts, txs, period.start, period.end);

  const cats = categoryInfo(db);
  const lines = categoryBreakdown(txs, period.start, period.end);
  // Every category this month, largest first, like Money Manager's Stats (refunds are a negative line).
  const top: TopCategory[] = lines.map((l) => {
    const c = l.categoryId ? cats.get(l.categoryId) : undefined;
    return { categoryId: l.categoryId, name: c?.name ?? 'No category', icon: c?.icon ?? null, color: c?.color ?? null, amount: l.amount };
  });

  const names = new Map(listAccounts(db, { includeArchived: true }).map((a) => [a.id, a.name]));
  const backup = db.get<{ last: string | null; shared: string | null }>('SELECT max(created_at) AS last, max(shared_at) AS shared FROM backup_log');
  return {
    period,
    displayName: getSetting<string>(db, 'display_name', ''),
    combined: bal.available,
    minimums: bal.minimums,
    belowMinimum: belowMinimum(accounts, bal.byAccount).map((b) => ({ name: names.get(b.accountId) ?? 'Account', minBalance: b.minBalance, short: b.short })),
    lowBalance: lowBalanceWarnings(db, today).filter((w) => !(w.already && w.floor > 0)),
    accounts: listAccounts(db).map((a) => ({ ...a, balance: bal.byAccount.get(a.id) ?? 0 })),
    income: s.income,
    expenses: s.expenses,
    netCashFlow: s.netCashFlow,
    week: dailyExpenses(txs, addDays(today, -6), today),
    budget: planLines(db, txs, period, today).find((l) => l.scope === 'total') ?? null,
    spending: getSpendingAllowance(db, today, { accounts, txs }),
    alerts: activeAlerts(db, today),
    closeCandidate: closeCandidate(db, today),
    owed: owedTotals(db),
    dueReminders: pendingReminders(db, today),
    upcoming: upcoming(db, today, 7).slice(0, 4),
    transactionCount: s.transactionCount,
    totalTransactions: txs.length,
    recent: listActivity(db, {}, 5),
    topCategories: top,
    widgets: homeWidgets(db),
    privacy: getSetting<boolean>(db, 'privacy_mode', false),
    lastBackupAt: backup?.last ?? null,
    lastSharedAt: backup?.shared ?? null,
  };
}
