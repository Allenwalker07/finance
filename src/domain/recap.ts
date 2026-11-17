/** The Monthly Recap card (spec D.3): a few honest numbers about a month, worth sharing. */
import { change, formatINR, type Change, type Paise } from './money';
import { daysElapsedInclusive, periodLength, type ISODate } from './period';
import type { DayTotal, MonthReport } from './summary';

export interface Recap {
  /** Fewer than 5 transactions: the card shows only the basics. */
  simple: boolean;
  headline: string;
  spent: Paise;
  income: Paise;
  net: Paise;
  transactionCount: number;
  averageDaily: Paise;
  budget: { amount: Paise; spent: Paise } | null;
  /** Up to three biggest spending categories, with their share of all spending. */
  topCategories: { categoryId: string | null; amount: Paise; share: number }[];
  biggestDay: DayTotal | null;
  /** Days so far (the whole month once it's over) with no spending at all. */
  noSpendDays: number;
  daysCounted: number;
  vsLastMonth: Change;
}

export function buildRecap(report: MonthReport, previous: MonthReport, budget: { amount: Paise; spent: Paise } | null, today: ISODate): Recap {
  const s = report.summary;
  const daysCounted = today > report.period.end ? periodLength(report.period) : daysElapsedInclusive(today, report.period);
  const counted = report.daily.slice(0, daysCounted);
  const headline =
    budget && budget.amount > 0
      ? budget.spent <= budget.amount
        ? `${formatINR(budget.amount - budget.spent)} under budget`
        : `${formatINR(budget.spent - budget.amount)} over budget`
      : s.netCashFlow > 0
        ? `Kept ${formatINR(s.netCashFlow)}`
        : `Spent ${formatINR(s.expenses)}`;
  return {
    simple: s.transactionCount < 5,
    headline,
    spent: s.expenses,
    income: s.income,
    net: s.netCashFlow,
    transactionCount: s.transactionCount,
    averageDaily: report.averageDaily,
    budget,
    topCategories: report.categories
      .filter((c) => c.amount > 0)
      .slice(0, 3)
      .map((c) => ({ categoryId: c.categoryId, amount: c.amount, share: s.expenses > 0 ? c.amount / s.expenses : 0 })),
    biggestDay: report.highestDay,
    noSpendDays: counted.filter((d) => d.expenses <= 0).length,
    daysCounted,
    vsLastMonth: change(previous.summary.expenses, s.expenses),
  };
}
