/**
 * Month-over-month comparison (spec §8, §6.3). The absolute change is always given; the
 * percentage is n/a when the baseline is zero (see `change` in money.ts).
 */
import { change, type Change, type Paise } from './money';
import type { MonthReport } from './summary';

export interface CompareLine {
  /** Category id for category lines; a fixed key for the totals. */
  key: string | null;
  base: Paise;
  cur: Paise;
  change: Change;
}

export interface Comparison {
  income: CompareLine;
  expenses: CompareLine;
  net: CompareLine;
  averageDaily: CompareLine;
  /** Every category spent in either month, biggest movement first (the "why it changed" list). */
  categories: CompareLine[];
}

const line = (key: string | null, base: Paise, cur: Paise): CompareLine => ({ key, base, cur, change: change(base, cur) });

export function compareReports(base: MonthReport, cur: MonthReport): Comparison {
  const ids = new Map<string | null, { base: Paise; cur: Paise }>();
  for (const c of base.categories) ids.set(c.categoryId, { base: c.amount, cur: 0 });
  for (const c of cur.categories) ids.set(c.categoryId, { base: ids.get(c.categoryId)?.base ?? 0, cur: c.amount });
  const categories = [...ids].map(([id, v]) => line(id, v.base, v.cur));
  categories.sort((a, b) => Math.abs(b.cur - b.base) - Math.abs(a.cur - a.base) || b.cur - a.cur);
  return {
    income: line('income', base.summary.income, cur.summary.income),
    expenses: line('expenses', base.summary.expenses, cur.summary.expenses),
    net: line('net', base.summary.netCashFlow, cur.summary.netCashFlow),
    averageDaily: line('averageDaily', base.averageDaily, cur.averageDaily),
    categories,
  };
}

/** "+12.5%", "−3%", "n/a" (zero baseline) or "—" (both zero). One decimal, display only. */
export function formatChangePct(c: Change): string {
  if (c.kind === 'none') return '—';
  if (c.kind === 'new') return 'n/a';
  const pct = Math.round(c.pct * 1000) / 10;
  if (pct === 0) return '0%';
  return `${pct > 0 ? '+' : '−'}${Math.abs(pct)}%`;
}
