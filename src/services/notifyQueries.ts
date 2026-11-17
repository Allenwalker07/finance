/**
 * Inputs for the notification plan (src/domain/notify.ts), notification settings, and "No spending
 * today" days. Figures come from the same ledger and budget code as the screens.
 */
import { expenseOf } from '../domain/ledger';
import { DEFAULT_NOTIFY, type NotifyInput, type NotifySettings } from '../domain/notify';
import { addDays, isoWeekday, periodFor, type ISODate } from '../domain/period';
import { occurrences } from '../domain/recurrence';
import { divRound } from '../domain/summary';
import type { Db } from '../db/types';
import { audit, ValidationError, type Ctx } from './context';
import { loadReportLedger, startDay } from './ledgerQueries';
import { isClosed } from './periodService';
import { planLines } from './planQueries';
import { listRules } from './recurringService';
import { getSetting, setSetting } from './setupService';
import { getSpendingAllowance } from './spendingService';

export function getNotifySettings(db: Db): NotifySettings {
  const saved = getSetting<Partial<NotifySettings>>(db, 'notifications', {});
  return {
    ...DEFAULT_NOTIFY,
    ...saved,
    daily: { ...DEFAULT_NOTIFY.daily, ...saved.daily },
    weekly: { ...DEFAULT_NOTIFY.weekly, ...saved.weekly },
    monthEnd: { ...DEFAULT_NOTIFY.monthEnd, ...saved.monthEnd },
    bills: { ...DEFAULT_NOTIFY.bills, ...saved.bills },
  };
}

export function setNotifySettings(ctx: Ctx, next: NotifySettings): void {
  ctx.db.transaction((db) => {
    const before = getNotifySettings(db);
    setSetting(db, 'notifications', next);
    audit(db, ctx, 'setting', 'notifications', 'update', before, next);
  });
}

// ---------------------------------------------------------------------------
// No-spend days
// ---------------------------------------------------------------------------

export function isNoSpendDay(db: Db, date: ISODate): boolean {
  return !!db.get('SELECT date FROM no_spend_days WHERE date = ?', [date]);
}

/** Mark a day as "no spending". Refused if something was already spent that day. */
export function markNoSpendDay(ctx: Ctx, date: ISODate): void {
  ctx.db.transaction((db) => {
    const spent = loadReportLedger(db).txs.filter((t) => t.date === date).reduce((s, t) => s + expenseOf(t), 0);
    if (spent > 0) throw new ValidationError(['There is already spending on that day']);
    if (isNoSpendDay(db, date)) return;
    db.run('INSERT INTO no_spend_days (date, created_at) VALUES (?, ?)', [date, ctx.now()]);
    audit(db, ctx, 'no_spend_day', date, 'create', null, { date });
  });
}

export function clearNoSpendDay(ctx: Ctx, date: ISODate): void {
  ctx.db.transaction((db) => {
    if (!isNoSpendDay(db, date)) return;
    db.run('DELETE FROM no_spend_days WHERE date = ?', [date]);
    audit(db, ctx, 'no_spend_day', date, 'delete', { date }, null);
  });
}

// ---------------------------------------------------------------------------
// The plan's inputs
// ---------------------------------------------------------------------------

/** Monday of the week containing `d`. */
const monday = (d: ISODate) => addDays(d, 1 - isoWeekday(d));

export function getNotifyInput(db: Db, now: string): NotifyInput {
  const today = now.slice(0, 10);
  const sd = startDay(db);
  const period = periodFor(today, sd);
  const { accounts, txs } = loadReportLedger(db);

  const handled = new Set<ISODate>(db.all<{ date: string }>('SELECT date FROM no_spend_days WHERE date >= ?', [today]).map((r) => r.date));
  for (const t of txs) if (t.date >= today && t.date <= addDays(today, 7)) handled.add(t.date);

  const spentBetween = (from: ISODate, to: ISODate) => txs.filter((t) => t.date >= from && t.date <= to).reduce((s, t) => s + expenseOf(t), 0);
  const weekStart = monday(today);
  const pastWeeks = [1, 2, 3, 4].map((k) => spentBetween(addDays(weekStart, -7 * k), addDays(weekStart, -7 * k + 6)));
  const anyHistory = txs.some((t) => t.date < weekStart);
  const total = planLines(db, txs, period, today).find((b) => b.scope === 'total');
  // The same "left / per day" as Home: from the spending accounts when chosen, else the budget.
  const spending = getSpendingAllowance(db, today, { accounts, txs });
  const left = spending ? Math.max(0, spending.available) : total?.allowance ? Math.max(0, total.allowance.remaining) : null;

  const bills: NotifyInput['bills'] = [];
  for (const rule of listRules(db).filter((r) => !r.paused))
    for (const due of occurrences(rule.recurrence, today, addDays(today, 7)))
      bills.push({ ruleId: rule.id, due, payee: rule.template.payee || rule.template.description || 'Recurring payment', amount: rule.template.amount, remind: rule.mode === 'remind' });

  return {
    now,
    handledDays: handled,
    week: {
      spent: spentBetween(weekStart, today),
      usual: anyHistory ? divRound(pastWeeks.reduce((a, b) => a + b, 0), 4) : null,
      left,
      daysLeft: spending?.daysLeft ?? total?.allowance?.daysLeft ?? 0,
      perDay: spending?.perDay ?? total?.allowance?.perDay ?? null,
    },
    month: {
      key: period.key,
      name: new Date(`${period.start}T00:00:00`).toLocaleDateString('en-IN', { month: 'long' }),
      lastDay: period.end,
      closed: isClosed(db, period.key),
    },
    bills,
  };
}
