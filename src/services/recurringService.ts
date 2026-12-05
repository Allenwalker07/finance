/**
 * Recurring payments (Deliverable 10, Phase 6). A rule is a transaction template plus a recurrence.
 * - auto_post: due rows are created on app open, one per due date (UNIQUE(rule, due date) makes it
 *   impossible to post twice), never into a closed month.
 * - remind: each due date waits for "Confirm" (creates the row, amount editable) or "Skip".
 * `last_generated_through` is the last due date handled, so nothing is offered twice.
 */
import { monthlyCost, nextOccurrence, occurrences, type Freq, type Recurrence } from '../domain/recurrence';
import { addDays, type ISODate, type Period } from '../domain/period';
import type { TxType } from '../domain/ledger';
import type { PlannedMove } from '../domain/lowBalance';
import type { Db } from '../db/types';
import { audit, NotFoundError, PeriodClosedError, ValidationError, type Ctx } from './context';
import { createTx } from './transactionService';

/** What each due date creates. Amounts in paise. */
export interface RuleTemplate {
  type: Extract<TxType, 'expense' | 'income' | 'transfer'>;
  amount: number;
  accountId: string;
  toAccountId?: string | null;
  categoryId?: string | null;
  payee?: string | null;
  description?: string | null;
}

export interface RuleRow {
  id: string;
  template_json: string;
  freq: Freq;
  interval: number;
  by_day: number | null;
  start_date: string;
  end_date: string | null;
  mode: 'remind' | 'auto_post';
  is_subscription: number;
  last_generated_through: string | null;
  paused_at: string | null;
}

export interface Rule {
  id: string;
  template: RuleTemplate;
  recurrence: Recurrence;
  mode: 'remind' | 'auto_post';
  isSubscription: boolean;
  lastHandled: ISODate | null;
  paused: boolean;
}

export const toRule = (r: RuleRow): Rule => ({
  id: r.id,
  template: JSON.parse(r.template_json),
  recurrence: { freq: r.freq, interval: r.interval, byDay: r.by_day, startDate: r.start_date, endDate: r.end_date },
  mode: r.mode,
  isSubscription: r.is_subscription === 1,
  lastHandled: r.last_generated_through,
  paused: r.paused_at != null,
});

export function getRule(db: Db, id: string): Rule {
  const r = db.get<RuleRow>('SELECT * FROM recurring_rules WHERE id = ?', [id]);
  if (!r) throw new NotFoundError('Recurring payment');
  return toRule(r);
}

export function listRules(db: Db): Rule[] {
  return db.all<RuleRow>('SELECT * FROM recurring_rules ORDER BY paused_at IS NOT NULL, start_date').map(toRule);
}

export interface RuleInput {
  template: RuleTemplate;
  recurrence: Recurrence;
  mode: 'remind' | 'auto_post';
  isSubscription: boolean;
}

function validate(db: Db, input: RuleInput) {
  const t = input.template;
  const errors: string[] = [];
  if (!Number.isSafeInteger(t.amount) || t.amount <= 0) errors.push('Amount must be more than zero');
  if (!db.get('SELECT id FROM accounts WHERE id = ?', [t.accountId])) errors.push('Choose an account');
  if (t.type === 'transfer' && (!t.toAccountId || t.toAccountId === t.accountId)) errors.push('Choose two different accounts');
  if (t.type !== 'transfer' && !t.categoryId) errors.push('Choose a category');
  const r = input.recurrence;
  if (!Number.isInteger(r.interval) || r.interval < 1 || r.interval > 99) errors.push('Repeat every 1 to 99');
  if (r.endDate && r.endDate < r.startDate) errors.push('The end date is before the start');
  if (r.freq === 'monthly' && r.byDay != null && (r.byDay < 1 || r.byDay > 31)) errors.push('Day of month must be 1–31');
  if (r.freq === 'weekly' && r.byDay != null && (r.byDay < 1 || r.byDay > 7)) errors.push('Choose a weekday');
  if (errors.length) throw new ValidationError(errors);
}

export function createRule(ctx: Ctx, input: RuleInput): string {
  return ctx.db.transaction((db) => {
    validate(db, input);
    const id = ctx.newId();
    const now = ctx.now();
    const r = input.recurrence;
    db.run(
      `INSERT INTO recurring_rules (id, template_json, freq, interval, by_day, start_date, end_date, mode, is_subscription, last_generated_through, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, JSON.stringify(input.template), r.freq, r.interval, r.byDay, r.startDate, r.endDate, input.mode, input.isSubscription ? 1 : 0, addDays(r.startDate, -1), now, now],
    );
    audit(db, ctx, 'recurring_rule', id, 'create', null, input);
    return id;
  });
}

/** Change a rule from now on. Rows already created keep their amounts. */
export function updateRule(ctx: Ctx, id: string, input: RuleInput): void {
  ctx.db.transaction((db) => {
    const before = getRule(db, id);
    validate(db, input);
    const r = input.recurrence;
    db.run(
      `UPDATE recurring_rules SET template_json = ?, freq = ?, interval = ?, by_day = ?, start_date = ?, end_date = ?, mode = ?, is_subscription = ?, updated_at = ? WHERE id = ?`,
      [JSON.stringify(input.template), r.freq, r.interval, r.byDay, r.startDate, r.endDate, input.mode, input.isSubscription ? 1 : 0, ctx.now(), id],
    );
    audit(db, ctx, 'recurring_rule', id, 'update', before, input);
  });
}

export function setRulePaused(ctx: Ctx, id: string, paused: boolean): void {
  ctx.db.transaction((db) => {
    const before = getRule(db, id);
    db.run('UPDATE recurring_rules SET paused_at = ?, updated_at = ? WHERE id = ?', [paused ? ctx.now() : null, ctx.now(), id]);
    audit(db, ctx, 'recurring_rule', id, 'update', { paused: before.paused }, { paused });
  });
}

/** Stop a rule after `date` (its history stays; past rows keep pointing to it). */
export function endRule(ctx: Ctx, id: string, date: ISODate): void {
  ctx.db.transaction((db) => {
    const before = getRule(db, id);
    db.run('UPDATE recurring_rules SET end_date = ?, updated_at = ? WHERE id = ?', [date, ctx.now(), id]);
    audit(db, ctx, 'recurring_rule', id, 'update', { end_date: before.recurrence.endDate }, { end_date: date });
  });
}

function markHandled(db: Db, ctx: Ctx, rule: Rule, date: ISODate) {
  if (rule.lastHandled && rule.lastHandled >= date) return;
  db.run('UPDATE recurring_rules SET last_generated_through = ?, updated_at = ? WHERE id = ?', [date, ctx.now(), rule.id]);
}

function postedFor(db: Db, ruleId: string, due: ISODate): boolean {
  return !!db.get('SELECT id FROM transactions WHERE recurring_rule_id = ? AND recurring_due_date = ?', [ruleId, due]);
}

function createFromRule(ctx: Ctx, rule: Rule, due: ISODate, overrides: { amount?: number; date?: ISODate; accountId?: string } = {}) {
  const t = rule.template;
  createTx(ctx, {
    id: ctx.newId(),
    type: t.type,
    date: overrides.date ?? due,
    amount: overrides.amount ?? t.amount,
    accountId: overrides.accountId ?? t.accountId,
    toAccountId: t.type === 'transfer' ? t.toAccountId : null,
    categoryId: t.type === 'transfer' ? null : t.categoryId,
    payee: t.payee ?? null,
    description: t.description ?? null,
    recurringRuleId: rule.id,
    recurringDueDate: due,
  });
}

/**
 * Create every auto-post row due up to today. Safe to run any number of times: a due date that
 * already has a row (even a deleted one) is never posted again. Returns how many rows were created.
 */
export function runAutoPost(ctx: Ctx, today: ISODate): { created: number; skippedClosed: number } {
  let created = 0;
  let skippedClosed = 0;
  for (const rule of listRules(ctx.db).filter((r) => r.mode === 'auto_post' && !r.paused)) {
    const from = rule.lastHandled ? addDays(rule.lastHandled, 1) : rule.recurrence.startDate;
    for (const due of occurrences(rule.recurrence, from, today)) {
      ctx.db.transaction((db) => {
        if (!postedFor(db, rule.id, due)) {
          try {
            createFromRule(ctx, rule, due);
            created++;
          } catch (e) {
            if (!(e instanceof PeriodClosedError)) throw e;
            skippedClosed++; // a closed month stays exactly as it was closed
            audit(db, ctx, 'recurring_rule', rule.id, 'update', null, { skipped_closed_month: due });
          }
        }
        markHandled(db, ctx, { ...rule, lastHandled: getRule(db, rule.id).lastHandled }, due);
      });
    }
  }
  return { created, skippedClosed };
}

export interface DueReminder {
  rule: Rule;
  due: ISODate;
  /** More due dates waiting after this one. */
  more: number;
}

/** Remind-mode payments due up to today that haven't been confirmed or skipped: the oldest per rule. */
export function pendingReminders(db: Db, today: ISODate): DueReminder[] {
  const out: DueReminder[] = [];
  for (const rule of listRules(db).filter((r) => r.mode === 'remind' && !r.paused)) {
    const from = rule.lastHandled ? addDays(rule.lastHandled, 1) : rule.recurrence.startDate;
    const due = occurrences(rule.recurrence, from, today).filter((d) => !postedFor(db, rule.id, d));
    if (due.length) out.push({ rule, due: due[0], more: due.length - 1 });
  }
  return out.sort((a, b) => (a.due < b.due ? -1 : 1));
}

/** Confirm a reminder: the row is created (amount, account and date can differ this time). */
export function confirmReminder(ctx: Ctx, ruleId: string, due: ISODate, overrides: { amount?: number; date?: ISODate; accountId?: string } = {}): void {
  ctx.db.transaction((db) => {
    const rule = getRule(db, ruleId);
    if (postedFor(db, ruleId, due)) throw new ValidationError(['Already recorded']);
    createFromRule(ctx, rule, due, overrides);
    markHandled(db, ctx, rule, due);
    audit(db, ctx, 'recurring_rule', ruleId, 'update', null, { confirmed: due });
  });
}

export function skipReminder(ctx: Ctx, ruleId: string, due: ISODate): void {
  ctx.db.transaction((db) => {
    const rule = getRule(db, ruleId);
    markHandled(db, ctx, rule, due);
    audit(db, ctx, 'recurring_rule', ruleId, 'update', null, { skipped: due });
  });
}

export interface UpcomingItem {
  rule: Rule;
  due: ISODate;
}

/** Due dates after today up to `days` ahead, soonest first (excluding paused rules). */
export function upcoming(db: Db, today: ISODate, days = 7): UpcomingItem[] {
  const out: UpcomingItem[] = [];
  const to = addDays(today, days);
  for (const rule of listRules(db).filter((r) => !r.paused))
    for (const due of occurrences(rule.recurrence, addDays(today, 1), to)) out.push({ rule, due });
  return out.sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : a.rule.template.amount - b.rule.template.amount));
}

/**
 * Recurring spending still due in a period after today (the projection's Fixed_remaining, and
 * "Committed" for the allowance). Expenses only; transfers and income don't count.
 */
export function fixedRemaining(db: Db, period: Period, today: ISODate): number {
  let sum = 0;
  for (const rule of listRules(db).filter((r) => !r.paused && r.template.type === 'expense'))
    for (const due of occurrences(rule.recurrence, addDays(today, 1), period.end)) if (due >= period.start) sum += rule.template.amount;
  return sum;
}

/**
 * Bills still to come out of a set of accounts by the end of a period: every due date not yet
 * recorded or skipped, from the first unhandled one (so a reminder not confirmed yet is still owed).
 * `amount` is what the row will take out of those accounts: a transfer between two of them takes
 * nothing, and income adds rather than takes, so neither is listed.
 */
export function billsDue(db: Db, accountIds: readonly string[], period: Period): { rule: Rule; due: ISODate; amount: number }[] {
  const ids = new Set(accountIds);
  const out: { rule: Rule; due: ISODate; amount: number }[] = [];
  for (const rule of listRules(db).filter((r) => !r.paused)) {
    const t = rule.template;
    let net = 0;
    if (ids.has(t.accountId)) net += t.type === 'income' ? t.amount : -t.amount;
    if (t.type === 'transfer' && t.toAccountId && ids.has(t.toAccountId)) net += t.amount;
    const amount = Math.max(0, -net);
    if (amount === 0) continue;
    const start = rule.lastHandled ? addDays(rule.lastHandled, 1) : rule.recurrence.startDate;
    for (const due of occurrences(rule.recurrence, start, period.end)) if (!postedFor(db, rule.id, due)) out.push({ rule, due, amount });
  }
  return out.sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
}

/**
 * Every recurring payment still to come through `until`, as the account moves it will make (the
 * low-balance warning's input). Like `billsDue`, a due date before today that was never recorded or
 * skipped still counts. Paused rules don't.
 */
export function plannedMoves(db: Db, until: ISODate): PlannedMove[] {
  const out: PlannedMove[] = [];
  for (const rule of listRules(db).filter((r) => !r.paused)) {
    const t = rule.template;
    const start = rule.lastHandled ? addDays(rule.lastHandled, 1) : rule.recurrence.startDate;
    for (const date of occurrences(rule.recurrence, start, until)) {
      if (postedFor(db, rule.id, date)) continue;
      out.push({ date, accountId: t.accountId, delta: t.type === 'income' ? t.amount : -t.amount, ruleId: rule.id });
      if (t.type === 'transfer' && t.toAccountId) out.push({ date, accountId: t.toAccountId, delta: t.amount, ruleId: rule.id });
    }
  }
  return out;
}

export interface Subscription {
  rule: Rule;
  perMonth: number;
  perYear: number;
  next: ISODate | null;
}

export function subscriptions(db: Db, today: ISODate): { list: Subscription[]; perMonth: number; perYear: number } {
  const list = listRules(db)
    .filter((r) => r.isSubscription && !r.paused && (!r.recurrence.endDate || r.recurrence.endDate >= today))
    .map((rule) => {
      const perMonth = monthlyCost(rule.template.amount, rule.recurrence.freq, rule.recurrence.interval);
      return { rule, perMonth, perYear: perMonth * 12, next: nextOccurrence(rule.recurrence, today) };
    })
    .sort((a, b) => b.perMonth - a.perMonth);
  return { list, perMonth: list.reduce((s, x) => s + x.perMonth, 0), perYear: list.reduce((s, x) => s + x.perYear, 0) };
}
