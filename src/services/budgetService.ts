/**
 * Budgets: a default that applies every month (`period_key` NULL), optionally overridden for one
 * month (`period_key` 'YYYY-MM'). The amounts are inputs, not derived figures; everything computed
 * from them lives in src/domain/budget.ts.
 */
import { budgetKey, BUDGET_SCOPES, type BudgetLine, type BudgetScope } from '../domain/budget';
import { periodByKey, previousPeriod } from '../domain/period';
import { PERSONAL_SPACE_ID } from '../db/defaults';
import type { Db } from '../db/types';
import { audit, PeriodClosedError, ValidationError, type Ctx } from './context';
import type { CategoryInfo } from './ledgerQueries';

export const SCOPE_LABEL: Record<Exclude<BudgetScope, 'category'>, string> = {
  total: 'Total spending',
  essential: 'Essential',
  non_essential: 'Non-essential',
};

/** Display name and icon of a budget line: "Total spending", "Food & Dining", "Food & Dining › Cafes". */
export function budgetLabel(b: Pick<BudgetLine, 'scope' | 'targetId'>, cats: Map<string, CategoryInfo>) {
  if (b.scope !== 'category') return { name: SCOPE_LABEL[b.scope], icon: null, color: null };
  const c = cats.get(b.targetId!);
  return { name: c ? (c.parentName ? `${c.parentName} › ${c.name}` : c.name) : 'Deleted category', icon: c?.icon ?? null, color: c?.color ?? null };
}

export interface BudgetRow {
  id: string;
  period_key: string | null;
  scope: BudgetScope;
  target_id: string | null;
  amount: number;
}

export type EffectiveBudget = BudgetLine & {
  id: string;
  key: string;
  /** 'every': the default for every month; 'month': changed for this month only. */
  source: 'every' | 'month';
};

/** What the Budget Editor saves: one line, with null meaning "no budget". */
export type BudgetDraft = { scope: BudgetScope; targetId: string | null; amount: number | null };
export type ApplyTo = 'every' | 'month';

const COLUMNS = 'id, period_key, scope, target_id, amount';

function rows(db: Db, periodKey: string | null): BudgetRow[] {
  return periodKey === null
    ? db.all<BudgetRow>(`SELECT ${COLUMNS} FROM budgets WHERE period_key IS NULL AND space_id = ?`, [PERSONAL_SPACE_ID])
    : db.all<BudgetRow>(`SELECT ${COLUMNS} FROM budgets WHERE period_key = ? AND space_id = ?`, [periodKey, PERSONAL_SPACE_ID]);
}

const toEffective = (r: BudgetRow, source: EffectiveBudget['source']): EffectiveBudget => ({
  id: r.id,
  scope: r.scope,
  targetId: r.target_id,
  amount: r.amount,
  key: budgetKey({ scope: r.scope, targetId: r.target_id }),
  source,
});

/** The budgets in force for a month: its own overrides, else the every-month defaults. */
export function effectiveBudgets(db: Db, periodKey: string): EffectiveBudget[] {
  const out = new Map<string, EffectiveBudget>();
  for (const r of rows(db, null)) out.set(budgetKey({ scope: r.scope, targetId: r.target_id }), toEffective(r, 'every'));
  for (const r of rows(db, periodKey)) out.set(budgetKey({ scope: r.scope, targetId: r.target_id }), toEffective(r, 'month'));
  return [...out.values()];
}

/** The every-month defaults alone. */
export function everyMonthBudgets(db: Db): EffectiveBudget[] {
  return rows(db, null).map((r) => toEffective(r, 'every'));
}

export function effectiveTotalBudget(db: Db, periodKey: string): number | null {
  return effectiveBudgets(db, periodKey).find((b) => b.scope === 'total')?.amount ?? null;
}

function findRow(db: Db, periodKey: string | null, scope: BudgetScope, targetId: string | null): BudgetRow | null {
  return db.get<BudgetRow>(
    `SELECT ${COLUMNS} FROM budgets WHERE coalesce(period_key,'') = ? AND scope = ? AND coalesce(target_id,'') = ? AND space_id = ?`,
    [periodKey ?? '', scope, targetId ?? '', PERSONAL_SPACE_ID],
  );
}

function upsert(db: Db, ctx: Ctx, periodKey: string | null, scope: BudgetScope, targetId: string | null, amount: number) {
  const now = ctx.now();
  const existing = findRow(db, periodKey, scope, targetId);
  if (existing) {
    if (existing.amount === amount) return;
    db.run('UPDATE budgets SET amount = ?, updated_at = ? WHERE id = ?', [amount, now, existing.id]);
    audit(db, ctx, 'budget', existing.id, 'update', existing, { ...existing, amount });
  } else {
    const id = ctx.newId();
    db.run(
      `INSERT INTO budgets (id, period_key, scope, target_id, amount, space_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, periodKey, scope, targetId, amount, PERSONAL_SPACE_ID, now, now],
    );
    audit(db, ctx, 'budget', id, 'create', null, { id, period_key: periodKey, scope, target_id: targetId, amount });
  }
}

function remove(db: Db, ctx: Ctx, row: BudgetRow | null) {
  if (!row) return;
  db.run('DELETE FROM budgets WHERE id = ?', [row.id]);
  audit(db, ctx, 'budget', row.id, 'delete', row, null);
}

function validate(db: Db, lines: readonly BudgetDraft[]) {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const l of lines) {
    if (!BUDGET_SCOPES.includes(l.scope)) errors.push(`Unknown budget "${l.scope}"`);
    if ((l.scope === 'category') !== (l.targetId != null)) errors.push('Only category budgets have a category');
    if (l.amount != null && (!Number.isSafeInteger(l.amount) || l.amount < 0)) errors.push('A budget must be zero or more');
    if (l.scope === 'category' && l.targetId) {
      const c = db.get<{ kind: string }>('SELECT kind FROM categories WHERE id = ?', [l.targetId]);
      if (!c) errors.push('Category not found');
      else if (c.kind !== 'expense') errors.push('Budgets are for spending categories');
    }
    const key = budgetKey(l);
    if (seen.has(key)) errors.push('Each budget can appear only once');
    seen.add(key);
  }
  if (errors.length) throw new ValidationError([...new Set(errors)]);
}

/**
 * Save the Budget Editor in one transaction. Only the lines passed are touched.
 * - 'every': sets the default for every month, and drops this month's and later months' one-off
 *   changes to those lines, so the new amount really applies from now on.
 * - 'month': changes this month only. A line equal to the default needs no override, so none is kept.
 */
export function saveBudgets(ctx: Ctx, periodKey: string, apply: ApplyTo, lines: readonly BudgetDraft[]): void {
  periodByKey(periodKey, 1); // validates the key
  ctx.db.transaction((db) => {
    validate(db, lines);
    if (apply === 'month' && isClosedKey(db, periodKey)) throw new PeriodClosedError(periodKey);
    for (const l of lines) {
      if (apply === 'every') {
        if (l.amount == null) remove(db, ctx, findRow(db, null, l.scope, l.targetId));
        else upsert(db, ctx, null, l.scope, l.targetId, l.amount);
        // Closed months keep their pinned budgets.
        const later = db.all<BudgetRow>(
          `SELECT ${COLUMNS} FROM budgets b WHERE period_key >= ? AND scope = ? AND coalesce(target_id,'') = ? AND space_id = ?
             AND NOT EXISTS (SELECT 1 FROM periods p WHERE p.period_key = b.period_key AND p.status = 'closed')`,
          [periodKey, l.scope, l.targetId ?? '', PERSONAL_SPACE_ID],
        );
        for (const r of later) remove(db, ctx, r);
      } else {
        const every = findRow(db, null, l.scope, l.targetId);
        const override = findRow(db, periodKey, l.scope, l.targetId);
        if (l.amount == null) {
          if (every)
            throw new ValidationError([
              'A budget that applies every month can’t be removed for one month only. Set it to ₹0 for this month, or choose “Every month”.',
            ]);
          remove(db, ctx, override);
        } else if (every && every.amount === l.amount) remove(db, ctx, override);
        else upsert(db, ctx, periodKey, l.scope, l.targetId, l.amount);
      }
    }
  });
}

/** Lines that would change if this month copied last month's budgets; empty when they already match. */
export function copyFromPreviousPlan(db: Db, periodKey: string): BudgetDraft[] {
  const prevKey = previousPeriod(periodByKey(periodKey, 1), 1).key;
  const prev = new Map(effectiveBudgets(db, prevKey).map((b) => [b.key, b]));
  const cur = new Map(effectiveBudgets(db, periodKey).map((b) => [b.key, b]));
  const out: BudgetDraft[] = [];
  for (const [key, p] of prev) if (cur.get(key)?.amount !== p.amount) out.push({ scope: p.scope, targetId: p.targetId, amount: p.amount });
  // Defaults apply to both months, so anything here missing last month is a one-off change to drop.
  for (const [key, c] of cur) if (!prev.has(key)) out.push({ scope: c.scope, targetId: c.targetId, amount: null });
  return out;
}

/** Make this month's budgets match last month's, as changes to this month only. */
export function copyBudgetsFromPrevious(ctx: Ctx, periodKey: string): number {
  const changes = copyFromPreviousPlan(ctx.db, periodKey);
  if (changes.length) saveBudgets(ctx, periodKey, 'month', changes);
  return changes.length;
}

function isClosedKey(db: Db, key: string): boolean {
  return db.get<{ n: number }>("SELECT count(*) AS n FROM periods WHERE period_key = ? AND status = 'closed'", [key])!.n > 0;
}

/**
 * Pin a month's budgets before it is closed: every-month amounts become that month's own, so later
 * changes to the defaults never rewrite a closed month's budget vs actual. Runs inside the caller's transaction.
 */
export function pinBudgets(ctx: Ctx, periodKey: string): void {
  for (const b of effectiveBudgets(ctx.db, periodKey)) if (b.source === 'every') upsert(ctx.db, ctx, periodKey, b.scope, b.targetId, b.amount);
}

/** Onboarding's single question: the every-month total. */
export function setDefaultTotalBudget(ctx: Ctx, amount: number): void {
  if (!Number.isSafeInteger(amount) || amount < 0) throw new ValidationError(['Budget must be zero or more']);
  ctx.db.transaction((db) => upsert(db, ctx, null, 'total', null, amount));
}

export function getDefaultTotalBudget(db: Db): number | null {
  return findRow(db, null, 'total', null)?.amount ?? null;
}
