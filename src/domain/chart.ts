/**
 * Pie / donut chart slices from amounts (spending by category). Pure; the drawing is in
 * src/design/charts.tsx. Amounts stay integer paise. Angles are for drawing only and are
 * fractions of a turn.
 */
import type { Paise } from './money';

export interface Slice<K extends string = string> {
  key: K;
  amount: Paise;
  /** Share of the chart in tenths of a percent (289 = 28.9%); all slices add up to exactly 1000. */
  tenths: number;
  /** Where the slice starts and ends, as fractions of a full turn from 12 o'clock, clockwise. */
  start: number;
  end: number;
}

export interface Pie<K extends string = string> {
  slices: Slice<K>[];
  /** What the whole chart stands for: the sum of the positive amounts. */
  total: Paise;
  /** Negative amounts (a category with more refunds than spending) can't be drawn; their size, as a positive number. */
  leftOut: Paise;
}

/**
 * Slices in the order given, positive amounts only. Percentages (to one decimal) use the
 * largest-remainder method, so they always add up to 100.0 (plain rounding can give 99.9 or 100.1).
 */
export function pieSlices<K extends string>(items: readonly { key: K; amount: Paise }[]): Pie<K> {
  const shown = items.filter((i) => i.amount > 0);
  const total = shown.reduce((s, i) => s + i.amount, 0);
  const leftOut = items.reduce((s, i) => s + (i.amount < 0 ? -i.amount : 0), 0);
  if (total === 0) return { slices: [], total: 0, leftOut };

  const base = shown.map((i) => Math.floor((i.amount * 1000) / total));
  const remainder = shown.map((i) => (i.amount * 1000) % total);
  let missing = 1000 - base.reduce((s, p) => s + p, 0);
  const order = shown.map((_, n) => n).sort((a, b) => remainder[b] - remainder[a] || a - b);
  for (const n of order) {
    if (missing === 0) break;
    base[n]++;
    missing--;
  }

  let at = 0;
  const slices = shown.map((i, n) => {
    const start = at / total;
    at += i.amount;
    return { key: i.key, amount: i.amount, tenths: base[n], start, end: at / total };
  });
  return { slices, total, leftOut };
}

/** "28.9%" from tenths of a percent. */
export function percentText(tenths: number): string {
  return `${Math.floor(tenths / 10)}.${tenths % 10}%`;
}
