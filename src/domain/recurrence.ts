/**
 * When recurring payments fall due (spec: recurring rules, remind or auto-post). Pure date maths on
 * local 'YYYY-MM-DD' dates. A monthly rule on the 31st falls on the last day of shorter months, and a
 * yearly rule on 29 Feb falls on 28 Feb in other years.
 */
import type { Paise } from './money';
import { addDays, daysInMonth, isoWeekday, makeDate, parseDate, type ISODate } from './period';
import { divRound } from './summary';

export type Freq = 'daily' | 'weekly' | 'monthly' | 'yearly';

export interface Recurrence {
  freq: Freq;
  /** Every `interval` days / weeks / months / years. */
  interval: number;
  /** Monthly: day of month (1–31). Weekly: ISO weekday (1 = Monday). Defaults to the start date's. */
  byDay: number | null;
  startDate: ISODate;
  endDate: ISODate | null;
}

function nth(r: Recurrence, k: number): ISODate {
  const s = parseDate(r.startDate);
  switch (r.freq) {
    case 'daily':
      return addDays(r.startDate, k * r.interval);
    case 'weekly': {
      const wd = r.byDay ?? isoWeekday(r.startDate);
      const first = addDays(r.startDate, (wd - isoWeekday(r.startDate) + 7) % 7);
      return addDays(first, k * 7 * r.interval);
    }
    case 'monthly': {
      const m0 = s.y * 12 + (s.m - 1) + k * r.interval;
      const y = Math.floor(m0 / 12);
      const m = (m0 % 12) + 1;
      return makeDate(y, m, Math.min(r.byDay ?? s.d, daysInMonth(y, m)));
    }
    case 'yearly': {
      const y = s.y + k * r.interval;
      return makeDate(y, s.m, Math.min(s.d, daysInMonth(y, s.m)));
    }
  }
}

/** Due dates from `from` to `to` inclusive, oldest first. */
export function occurrences(r: Recurrence, from: ISODate, to: ISODate): ISODate[] {
  if (!Number.isInteger(r.interval) || r.interval < 1) throw new Error('interval must be a positive whole number');
  const last = r.endDate && r.endDate < to ? r.endDate : to;
  const out: ISODate[] = [];
  for (let k = 0; k < 100_000; k++) {
    const d = nth(r, k);
    if (d > last) break;
    if (d >= from && d >= r.startDate) out.push(d);
  }
  return out;
}

/** The first due date on or after `date`, or null when the rule has ended. */
export function nextOccurrence(r: Recurrence, date: ISODate): ISODate | null {
  for (let k = 0; k < 100_000; k++) {
    const d = nth(r, k);
    if (r.endDate && d > r.endDate) return null;
    if (d >= date && d >= r.startDate) return d;
  }
  return null;
}

/** What a recurring amount costs per month on average (for the subscriptions list). Display only. */
export function monthlyCost(amount: Paise, freq: Freq, interval: number): Paise {
  switch (freq) {
    case 'daily':
      return divRound(amount * 365, 12 * interval);
    case 'weekly':
      return divRound(amount * 52, 12 * interval);
    case 'monthly':
      return divRound(amount, interval);
    case 'yearly':
      return divRound(amount, 12 * interval);
  }
}

/** "Every month on the 1st", "Every 2 weeks on Monday", "Every year on 14 Feb". */
export function describe(r: Recurrence): string {
  const s = parseDate(r.startDate);
  const every = (unit: string) => (r.interval === 1 ? `Every ${unit}` : `Every ${r.interval} ${unit}s`);
  const ord = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? 'st' : n % 10 === 2 && n !== 12 ? 'nd' : n % 10 === 3 && n !== 13 ? 'rd' : 'th'}`;
  switch (r.freq) {
    case 'daily':
      return every('day');
    case 'weekly':
      return `${every('week')} on ${['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'][(r.byDay ?? isoWeekday(r.startDate)) - 1]}`;
    case 'monthly':
      return `${every('month')} on the ${ord(r.byDay ?? s.d)}`;
    case 'yearly':
      return `${every('year')} on ${s.d} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][s.m - 1]}`;
  }
}
