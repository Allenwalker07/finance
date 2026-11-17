/**
 * Local notifications (Phase 6): which reminders to schedule for the next week. Pure and
 * deterministic, so rescheduling is idempotent: the app computes this plan on every open and after
 * changes, and `diffPlan` turns it into exactly the cancels and adds needed (none when unchanged).
 */
import { formatINR, type Paise } from './money';
import { addDays, isoWeekday, type ISODate } from './period';

export interface NotifySettings {
  enabled: boolean;
  /** Evening nudge: "Anything to log today?", with a "No spending today" button. */
  daily: { on: boolean; hour: number; minute: number };
  /** Weekly check-in; weekday 1 = Monday … 7 = Sunday. */
  weekly: { on: boolean; weekday: number; hour: number };
  /** Evening of a month's last day: time to close it. */
  monthEnd: { on: boolean; hour: number };
  /** Morning of the day a recurring payment is due. */
  bills: { on: boolean; hour: number };
}

export const DEFAULT_NOTIFY: NotifySettings = {
  enabled: false,
  daily: { on: true, hour: 21, minute: 30 },
  weekly: { on: true, weekday: 7, hour: 19 },
  monthEnd: { on: true, hour: 19 },
  bills: { on: true, hour: 9 },
};

export type NotifyKind = 'daily' | 'weekly' | 'monthEnd' | 'bill';

export interface PlannedNotification {
  /** Stable id: same reminder, same id, so an unchanged plan changes nothing. */
  id: string;
  kind: NotifyKind;
  /** Local date and time, 'YYYY-MM-DDTHH:MM'. */
  at: string;
  title: string;
  body: string;
  /** For the tap: the date it's about (daily, bill) or the month key (month end). */
  ref: string;
}

export interface NotifyInput {
  /** Local now, 'YYYY-MM-DDTHH:MM'. */
  now: string;
  /** Days with something logged or marked "no spending", from today on (to skip their nudge). */
  handledDays: ReadonlySet<ISODate>;
  /** This week so far, compared with a usual week, and what the budget allows for the rest of the month. */
  week: { spent: Paise; usual: Paise | null; left: Paise | null; daysLeft: number; perDay: Paise | null } | null;
  /** The current month's last day and whether it's already closed. */
  month: { key: string; name: string; lastDay: ISODate; closed: boolean };
  /** Recurring payments due in the next week. */
  bills: { ruleId: string; due: ISODate; payee: string; amount: Paise; remind: boolean }[];
}

const pad = (n: number) => String(n).padStart(2, '0');
const at = (d: ISODate, h: number, m = 0) => `${d}T${pad(h)}:${pad(m)}`;

/** iOS keeps at most 64 pending local notifications per app. */
export const MAX_PENDING = 60;

export function planNotifications(s: NotifySettings, input: NotifyInput, days = 7): PlannedNotification[] {
  if (!s.enabled) return [];
  const today = input.now.slice(0, 10);
  const out: PlannedNotification[] = [];
  const add = (p: PlannedNotification) => p.at > input.now && out.push(p);

  for (let i = 0; i < days; i++) {
    const d = addDays(today, i);
    if (s.daily.on && !input.handledDays.has(d))
      add({ id: `daily:${d}`, kind: 'daily', at: at(d, s.daily.hour, s.daily.minute), title: 'Anything to log today?', body: 'Add what you spent, or tap “No spending today”.', ref: d });
    if (s.weekly.on && isoWeekday(d) === s.weekly.weekday && input.week) {
      const w = input.week;
      const parts = [w.usual != null ? `This week ${formatINR(w.spent)} vs your usual ${formatINR(w.usual)}.` : `This week ${formatINR(w.spent)}.`];
      if (w.left != null && w.perDay != null) parts.push(`${formatINR(w.left)} left for ${w.daysLeft} day${w.daysLeft === 1 ? '' : 's'} (${formatINR(w.perDay)}/day).`);
      add({ id: `weekly:${d}`, kind: 'weekly', at: at(d, s.weekly.hour), title: 'Your week in money', body: parts.join(' '), ref: d });
    }
    if (s.monthEnd.on && d === input.month.lastDay && !input.month.closed)
      add({ id: `monthEnd:${input.month.key}`, kind: 'monthEnd', at: at(d, s.monthEnd.hour), title: `${input.month.name} ends today`, body: 'Check your balances and close the month: about 4 minutes.', ref: input.month.key });
  }
  if (s.bills.on)
    for (const b of input.bills)
      add({
        id: `bill:${b.ruleId}:${b.due}`,
        kind: 'bill',
        at: at(b.due, s.bills.hour),
        title: `${b.payee} ${formatINR(b.amount)} ${b.due === today ? 'due today' : 'due'}`,
        body: b.remind ? 'Tap to confirm it once it’s paid.' : 'It will be recorded automatically.',
        ref: b.due,
      });
  return out.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.id < b.id ? -1 : 1)).slice(0, MAX_PENDING);
}

/** What to cancel and what to schedule to turn what's pending into the plan. Same plan twice → nothing to do. */
export function diffPlan(pending: readonly { id: string; fingerprint: string }[], plan: readonly PlannedNotification[]): { cancel: string[]; schedule: PlannedNotification[] } {
  const want = new Map(plan.map((p) => [p.id, p]));
  const have = new Map(pending.map((p) => [p.id, p.fingerprint]));
  return {
    cancel: pending.filter((p) => {
      const w = want.get(p.id);
      return !w || fingerprint(w) !== p.fingerprint;
    }).map((p) => p.id),
    schedule: plan.filter((p) => have.get(p.id) !== fingerprint(p)),
  };
}

/** Everything that matters about a scheduled notification, to tell whether it needs replacing. */
export function fingerprint(p: PlannedNotification): string {
  return `${p.at}|${p.title}|${p.body}`;
}
