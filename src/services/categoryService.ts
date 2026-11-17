import { addDays, type ISODate } from '../domain/period';
import type { IncomeClass } from '../domain/ledger';
import type { Db } from '../db/types';
import { audit, NotFoundError, PeriodClosedError, ValidationError, type Ctx } from './context';

export interface CategoryRow {
  id: string;
  kind: 'expense' | 'income';
  parent_id: string | null;
  name: string;
  icon: string | null;
  color: string | null;
  sort_order: number;
  is_essential_default: number | null;
  income_class: IncomeClass | null;
  default_account_id: string | null;
  archived_at: string | null;
}

export type CategoryNode = CategoryRow & { children: CategoryRow[] };

export function getCategory(db: Db, id: string): CategoryRow {
  const row = db.get<CategoryRow>('SELECT * FROM categories WHERE id = ?', [id]);
  if (!row) throw new NotFoundError('Category');
  return row;
}

/** Top-level categories of a kind with their subcategories, in display order. */
export function listCategoryTree(db: Db, kind: 'expense' | 'income', { includeArchived = false } = {}): CategoryNode[] {
  const rows = db.all<CategoryRow>(
    `SELECT * FROM categories WHERE kind = ? ${includeArchived ? '' : 'AND archived_at IS NULL'} ORDER BY sort_order, name`,
    [kind],
  );
  const parents: CategoryNode[] = rows.filter((r) => !r.parent_id).map((r) => ({ ...r, children: [] }));
  const byId = new Map(parents.map((p) => [p.id, p]));
  for (const r of rows) if (r.parent_id) byId.get(r.parent_id)?.children.push(r);
  return parents;
}

/** "Food & Dining › Cafes" for a subcategory, "Food & Dining" for a top-level one. */
export function categoryPath(db: Db, id: string): { name: string; parentName: string | null; icon: string | null; color: string | null } {
  const row = db.get<{ name: string; parent_name: string | null; icon: string | null; color: string | null }>(
    `SELECT c.name, p.name AS parent_name, coalesce(c.icon, p.icon) AS icon, coalesce(c.color, p.color) AS color
     FROM categories c LEFT JOIN categories p ON p.id = c.parent_id WHERE c.id = ?`,
    [id],
  );
  if (!row) throw new NotFoundError('Category');
  return { name: row.name, parentName: row.parent_name, icon: row.icon, color: row.color };
}

/**
 * Categories you use most, for the top of quick entry: frequency over the last 90 days,
 * ties broken by most recent use. Falls back to the default order when there is no history.
 */
export function frequentCategories(db: Db, kind: 'expense' | 'income', today: ISODate, limit = 8): CategoryRow[] {
  const used = db.all<CategoryRow>(
    `SELECT c.* FROM transactions t JOIN categories c ON c.id = t.category_id
     WHERE t.deleted_at IS NULL AND t.type = ? AND t.date >= ? AND c.archived_at IS NULL
     GROUP BY c.id ORDER BY count(*) DESC, max(t.created_at) DESC LIMIT ?`,
    [kind, addDays(today, -90), limit],
  );
  if (used.length >= limit) return used;
  const seen = new Set(used.map((c) => c.id));
  const fill = db.all<CategoryRow>(
    `SELECT * FROM categories WHERE kind = ? AND parent_id IS NULL AND archived_at IS NULL ORDER BY sort_order LIMIT ?`,
    [kind, limit + used.length],
  );
  return [...used, ...fill.filter((c) => !seen.has(c.id))].slice(0, limit);
}

// ---------------------------------------------------------------------------
// Managing categories (create, rename and restyle, archive). Archived categories stay on their
// transactions and in history and reports; they only leave the pickers.
// ---------------------------------------------------------------------------

export interface CategoryInput {
  kind: 'expense' | 'income';
  name: string;
  /** An SF Symbol name or an emoji (design/components `Icon` draws either). */
  icon?: string | null;
  color?: string | null;
  parentId?: string | null;
  /** Expense categories: whether their spending counts as essential unless a row says otherwise. */
  isEssential?: boolean | null;
  /** Income categories: what kind of money in it is. `refund` reduces spending and is never income. */
  incomeClass?: IncomeClass | null;
  sortOrder?: number;
}

function checkName(db: Db, kind: string, parentId: string | null, name: string, exceptId: string | null): string[] {
  if (!name.trim()) return ['Give the category a name'];
  const clash = db.get(
    `SELECT id FROM categories WHERE kind = ? AND parent_id IS ? AND lower(trim(name)) = lower(trim(?)) AND archived_at IS NULL AND id IS NOT ?`,
    [kind, parentId, name, exceptId],
  );
  return clash ? [`There is already a category called “${name.trim()}”`] : [];
}

export function createCategory(ctx: Ctx, input: CategoryInput): string {
  return ctx.db.transaction((db) => {
    const parentId = input.parentId ?? null;
    const errors = checkName(db, input.kind, parentId, input.name, null);
    if (parentId) {
      const parent = db.get<CategoryRow>('SELECT * FROM categories WHERE id = ?', [parentId]);
      if (!parent || parent.kind !== input.kind || parent.parent_id) errors.push('Choose a top-level category of the same kind as the parent');
    }
    if (input.kind === 'income' && !parentId && !input.incomeClass) errors.push('Choose what kind of income it is');
    if (input.kind === 'expense' && input.incomeClass) errors.push('Only income categories have an income kind');
    if (errors.length) throw new ValidationError(errors);
    const id = ctx.newId();
    const now = ctx.now();
    const order = input.sortOrder ?? db.get<{ n: number }>('SELECT coalesce(max(sort_order), 0) + 1 AS n FROM categories WHERE kind = ?', [input.kind])!.n;
    db.run(
      `INSERT INTO categories (id, kind, parent_id, name, icon, color, sort_order, is_essential_default, income_class, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, input.kind, parentId, input.name.trim(), input.icon ?? null, input.color ?? null, order,
        input.isEssential == null ? null : input.isEssential ? 1 : 0, input.kind === 'income' ? (input.incomeClass ?? null) : null, now, now],
    );
    audit(db, ctx, 'category', id, 'create', null, input);
    return id;
  });
}

export function updateCategory(ctx: Ctx, id: string, patch: Partial<Pick<CategoryInput, 'name' | 'icon' | 'color' | 'isEssential' | 'incomeClass' | 'sortOrder'>>): void {
  ctx.db.transaction((db) => {
    const before = getCategory(db, id);
    const name = patch.name ?? before.name;
    const errors = checkName(db, before.kind, before.parent_id, name, id);
    if (patch.incomeClass !== undefined && before.kind !== 'income') errors.push('Only income categories have an income kind');
    if (patch.incomeClass === null && before.kind === 'income' && !before.parent_id) errors.push('Choose what kind of income it is');
    if (errors.length) throw new ValidationError(errors);
    const essential = patch.isEssential === undefined ? before.is_essential_default : patch.isEssential == null ? null : patch.isEssential ? 1 : 0;
    const incomeClass = patch.incomeClass === undefined ? before.income_class : patch.incomeClass;
    // The income kind and the essential default decide past figures (refunds aren't income;
    // essential vs non-essential), so a closed month with rows in this category must be reopened first.
    if (essential !== before.is_essential_default || incomeClass !== before.income_class) {
      const closed = db.get<{ period_key: string }>(
        `SELECT p.period_key FROM periods p JOIN transactions t ON t.date BETWEEN p.start_date AND p.end_date
         JOIN categories c ON c.id = t.category_id
         WHERE p.status = 'closed' AND (c.id = ? OR c.parent_id = ?) ORDER BY p.period_key LIMIT 1`,
        [id, id],
      );
      if (closed) throw new PeriodClosedError(closed.period_key);
    }
    db.run('UPDATE categories SET name = ?, icon = ?, color = ?, is_essential_default = ?, income_class = ?, sort_order = ?, updated_at = ? WHERE id = ?', [
      name.trim(), patch.icon === undefined ? before.icon : patch.icon, patch.color === undefined ? before.color : patch.color,
      essential, incomeClass, patch.sortOrder ?? before.sort_order, ctx.now(), id,
    ]);
    audit(db, ctx, 'category', id, 'update', before, getCategory(db, id));
  });
}

/** Archive or bring back a category; a top-level category takes its subcategories with it. */
export function setCategoryArchived(ctx: Ctx, id: string, archived: boolean): void {
  ctx.db.transaction((db) => {
    const before = getCategory(db, id);
    const at = archived ? ctx.now() : null;
    db.run('UPDATE categories SET archived_at = ?, updated_at = ? WHERE id = ? OR parent_id = ?', [at, ctx.now(), id, before.parent_id ? null : id]);
    audit(db, ctx, 'category', id, 'update', { archived_at: before.archived_at }, { archived_at: at });
  });
}
