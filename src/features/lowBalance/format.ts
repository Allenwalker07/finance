/** Wording for the low-balance warning (ACCOUNTING_RULES.md §6.4d). Pure, so it's unit-tested. */
import { formatINR } from '../../domain/money';
import { parseDate, type ISODate } from '../../domain/period';
import type { LowBalanceItem, SaveWarning } from '../../services/lowBalanceService';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "28 Dec"; "today" and "tomorrow" when they apply. */
export function whenText(date: ISODate, today: ISODate, tomorrow: ISODate): string {
  if (date === today) return 'today';
  if (date === tomorrow) return 'tomorrow';
  const { d, m } = parseDate(date);
  return `on ${d} ${MONTHS[m - 1]}`;
}

/** One line for Home's card. With "Hide balances" on, the amounts are left out. */
export function lowBalanceText(w: LowBalanceItem, today: ISODate, tomorrow: ISODate, privacy: boolean): string {
  if (w.already) return privacy ? `⚠ ${w.name} is overdrawn` : `⚠ ${w.name} is overdrawn by ${formatINR(w.short)}`;
  const when = whenText(w.date, today, tomorrow);
  const why = w.causeName ? ` (${w.causeName})` : '';
  if (w.floor > 0)
    return privacy
      ? `⚠ ${w.name} could drop below its minimum ${when}${why}`
      : `⚠ ${w.name} could drop ${formatINR(w.short)} below its ${formatINR(w.floor)} minimum ${when}${why}`;
  return privacy ? `⚠ ${w.name} could be overdrawn ${when}${why}` : `⚠ ${w.name} could be overdrawn by ${formatINR(w.short)} ${when}${why}`;
}

/**
 * The prompt before saving a row that takes an account under its minimum or below ₹0. With "Hide
 * balances" on, the balance it leaves isn't shown, as everywhere else.
 */
export function saveWarningText(w: SaveWarning, privacy = false): { title: string; message: string } {
  if (privacy)
    return w.floor > 0
      ? { title: `This takes ${w.name} below its minimum balance`, message: 'Balances are hidden. Save it anyway?' }
      : { title: `This leaves ${w.name} overdrawn`, message: 'Balances are hidden. Save it anyway?' };
  const title = `This leaves ${w.name} at ${formatINR(w.after)}`;
  const message =
    w.floor > 0
      ? `That’s ${formatINR(w.floor - w.after)} under its ${formatINR(w.floor)} minimum balance.`
      : `That’s ${formatINR(-w.after)} overdrawn.`;
  return { title, message };
}
