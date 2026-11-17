/**
 * Calendar maths on local dates stored as 'YYYY-MM-DD' strings.
 * Uses Date.UTC only as an integer day counter, so time zones and DST can never shift a date.
 */

export type ISODate = string; // 'YYYY-MM-DD'

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 86_400_000;

export function parseDate(d: ISODate): { y: number; m: number; d: number } {
  const m = DATE_RE.exec(d);
  if (!m) throw new Error(`Invalid date "${d}"`);
  const y = +m[1], mo = +m[2], day = +m[3];
  if (mo < 1 || mo > 12 || day < 1 || day > daysInMonth(y, mo)) throw new Error(`Invalid date "${d}"`);
  return { y, m: mo, d: day };
}

export function isValidDate(d: string): boolean {
  try {
    parseDate(d);
    return true;
  } catch {
    return false;
  }
}

export function isLeapYear(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

export function daysInMonth(y: number, m: number): number {
  return [31, isLeapYear(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');

export function makeDate(y: number, m: number, d: number): ISODate {
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
}

function toDayNumber(d: ISODate): number {
  const { y, m, d: day } = parseDate(d);
  return Date.UTC(y, m - 1, day) / DAY_MS;
}
function fromDayNumber(n: number): ISODate {
  const dt = new Date(n * DAY_MS);
  return makeDate(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function addDays(d: ISODate, n: number): ISODate {
  return fromDayNumber(toDayNumber(d) + n);
}

/** b − a in whole days. */
export function diffDays(a: ISODate, b: ISODate): number {
  return toDayNumber(b) - toDayNumber(a);
}

/** Monday = 1 … Sunday = 7 */
export function isoWeekday(d: ISODate): number {
  const wd = new Date(toDayNumber(d) * DAY_MS).getUTCDay();
  return wd === 0 ? 7 : wd;
}

/** Today's local date on this device. */
export function localToday(now: Date = new Date()): ISODate {
  return makeDate(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

// ---------------------------------------------------------------------------
// Financial periods
// ---------------------------------------------------------------------------

export type Period = { key: string; start: ISODate; end: ISODate };

function assertStartDay(startDay: number) {
  if (!Number.isInteger(startDay) || startDay < 1 || startDay > 31) throw new Error('Month start day must be 1–31');
}

/** The day a financial month begins in calendar month (y, m); days 29–31 clamp to the month's last day. */
export function effectiveStartDay(y: number, m: number, startDay: number): number {
  return Math.min(startDay, daysInMonth(y, m));
}

function prevMonth(y: number, m: number) {
  return m === 1 ? { y: y - 1, m: 12 } : { y, m: m - 1 };
}
function nextMonth(y: number, m: number) {
  return m === 12 ? { y: y + 1, m: 1 } : { y, m: m + 1 };
}

/** The period that begins in calendar month (y, m). Its key is 'YYYY-MM' of that month. */
export function periodStartingIn(y: number, m: number, startDay: number): Period {
  assertStartDay(startDay);
  const start = makeDate(y, m, effectiveStartDay(y, m, startDay));
  const n = nextMonth(y, m);
  const end = addDays(makeDate(n.y, n.m, effectiveStartDay(n.y, n.m, startDay)), -1);
  return { key: `${pad(y, 4)}-${pad(m)}`, start, end };
}

export function periodByKey(key: string, startDay: number): Period {
  const m = /^(\d{4})-(\d{2})$/.exec(key);
  if (!m || +m[2] < 1 || +m[2] > 12) throw new Error(`Invalid period key "${key}"`);
  return periodStartingIn(+m[1], +m[2], startDay);
}

export function periodFor(date: ISODate, startDay: number): Period {
  const { y, m, d } = parseDate(date);
  if (d >= effectiveStartDay(y, m, startDay)) return periodStartingIn(y, m, startDay);
  const p = prevMonth(y, m);
  return periodStartingIn(p.y, p.m, startDay);
}

export function previousPeriod(period: Period, startDay: number): Period {
  return periodFor(addDays(period.start, -1), startDay);
}

export function nextPeriod(period: Period, startDay: number): Period {
  return periodFor(addDays(period.end, 1), startDay);
}

export function periodLength(period: Period): number {
  return diffDays(period.start, period.end) + 1;
}

export function inRange(date: ISODate, start: ISODate, end: ISODate): boolean {
  return date >= start && date <= end; // ISO strings compare lexicographically
}

/**
 * Days left in the period counting today. Returns 0 when today is after the period,
 * and the full length when today is before it.
 */
export function daysRemainingInclusive(today: ISODate, period: Period): number {
  if (today > period.end) return 0;
  if (today < period.start) return periodLength(period);
  return diffDays(today, period.end) + 1;
}

/** Days elapsed in the period up to and including today (capped to the period length). */
export function daysElapsedInclusive(today: ISODate, period: Period): number {
  if (today < period.start) return 0;
  if (today > period.end) return periodLength(period);
  return diffDays(period.start, today) + 1;
}

/** Every date from start to end inclusive. */
export function eachDay(start: ISODate, end: ISODate): ISODate[] {
  const out: ISODate[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) out.push(d);
  return out;
}
