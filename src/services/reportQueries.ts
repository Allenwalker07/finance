/**
 * Read side of Reports, the Home dashboard and drill-downs. All figures come from
 * `src/domain/summary.ts` over the live rows; SQL here only loads and joins.
 */
import { compareReports, type Comparison } from '../domain/compare';
import { nextPeriod, periodByKey, periodFor, previousPeriod, type ISODate, type Period } from '../domain/period';
import { buildRecap, type Recap } from '../domain/recap';
import { buildReport, drillDown, type DrillDown, type Figure, type MonthReport } from '../domain/summary';
import type { Db } from '../db/types';
import { listAccounts, type AccountRow } from './accountService';
import { listActivityByIds, type ActivityRow } from './activityQueries';
import { categoryInfo, loadReportLedger, startDay, type CategoryInfo } from './ledgerQueries';
import { planLines, type PlanLine } from './planQueries';
import { getSetting } from './setupService';

export { categoryInfo, loadReportLedger, startDay, type CategoryInfo };

/** Every month from the first one with data (or an opening balance) up to the current month. */
export function availableMonths(db: Db, today: ISODate): Period[] {
  const sd = startDay(db);
  const first = db.get<{ d: string | null }>(
    `SELECT min(d) AS d FROM (SELECT min(date) AS d FROM transactions WHERE deleted_at IS NULL
       UNION ALL SELECT min(opening_date) FROM accounts WHERE history_of IS NULL)`,
  )?.d;
  const current = periodFor(today, sd);
  const out: Period[] = [];
  let p = periodFor(first && first < current.start ? first : current.start, sd);
  while (p.start <= current.start && out.length < 600) {
    out.push(p);
    p = nextPeriod(p, sd);
  }
  return out;
}

export interface MonthReportView {
  report: MonthReport;
  isCurrent: boolean;
  /** Budgets in force that month with what was spent against each (budget vs actual). */
  budgets: PlanLine[];
  categories: Map<string, CategoryInfo>;
  /** Accounts with a balance or activity this month, archived and history accounts included. */
  accounts: (AccountRow & { opening: number; closing: number; moved: boolean })[];
}

export function getMonthReport(db: Db, key: string, today: ISODate): MonthReportView {
  const period = periodByKey(key, startDay(db));
  const { accounts, txs } = loadReportLedger(db);
  const report = buildReport(accounts, txs, period, today);
  const rows = new Map(listAccounts(db, { includeArchived: true }).map((a) => [a.id, a]));
  return {
    report,
    isCurrent: today >= period.start && today <= period.end,
    budgets: planLines(db, txs, period, today),
    categories: categoryInfo(db),
    accounts: report.summary.accounts
      .map((s) => {
        const moved = s.income !== 0 || s.expenses !== 0 || s.transfersIn !== 0 || s.transfersOut !== 0 || s.other !== 0;
        return { ...rows.get(s.accountId)!, opening: s.opening, closing: s.closing, moved };
      })
      .filter((a) => a.moved || (a.closing !== 0 && !a.archived_at)),
  };
}

export function getComparison(db: Db, baseKey: string, curKey: string, today: ISODate): { base: MonthReport; cur: MonthReport; comparison: Comparison; categories: Map<string, CategoryInfo> } {
  const sd = startDay(db);
  const { accounts, txs } = loadReportLedger(db);
  const base = buildReport(accounts, txs, periodByKey(baseKey, sd), today);
  const cur = buildReport(accounts, txs, periodByKey(curKey, sd), today);
  return { base, cur, comparison: compareReports(base, cur), categories: categoryInfo(db) };
}

export interface DrillView extends Omit<DrillDown, 'lines'> {
  lines: { row: ActivityRow; amount: number }[];
}

/** The rows behind a figure with each row's contribution; `total` always equals the figure. */
export function getDrillDown(db: Db, figure: Figure): DrillView {
  const { accounts, txs } = loadReportLedger(db);
  const d = drillDown(figure, accounts, txs);
  const rows = new Map(listActivityByIds(db, d.lines.map((l) => l.tx.id)).map((r) => [r.id, r]));
  return { openingPart: d.openingPart, minimumsPart: d.minimumsPart, total: d.total, lines: d.lines.map((l) => ({ row: rows.get(l.tx.id)!, amount: l.amount })) };
}

export interface RecapView {
  recap: Recap;
  period: Period;
  categories: Map<string, CategoryInfo>;
  displayName: string;
}

/** The Monthly Recap for a month, from the same report the Reports tab shows. */
export function getRecap(db: Db, key: string, today: ISODate): RecapView {
  const sd = startDay(db);
  const period = periodByKey(key, sd);
  const { accounts, txs } = loadReportLedger(db);
  const report = buildReport(accounts, txs, period, today);
  const previous = buildReport(accounts, txs, previousPeriod(period, sd), today);
  const total = planLines(db, txs, period, today).find((b) => b.scope === 'total');
  return {
    recap: buildRecap(report, previous, total ? { amount: total.amount, spent: total.spent } : null, today),
    period,
    categories: categoryInfo(db),
    displayName: getSetting<string>(db, 'display_name', ''),
  };
}
