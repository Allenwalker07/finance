import { expenseOf, incomeOf, type IncomeClass, type TxType } from '../domain/ledger';
import { parseAmount } from '../domain/money';
import type { Db, SqlValue } from '../db/types';
import type { TxRow } from './transactionService';

export interface ActivityRow extends TxRow {
  category_name: string | null;
  parent_category_name: string | null;
  category_icon: string | null;
  category_color: string | null;
  income_class: IncomeClass | null;
  account_name: string | null;
  to_account_name: string | null;
  person_name: string | null;
}

export interface ActivityFilter {
  search?: string;
  types?: TxType[];
  accountId?: string;
  /** A top-level category also matches its subcategories. */
  categoryId?: string;
  tagId?: string;
  from?: string;
  to?: string;
  /** Inclusive bounds on the amount shown in lists (my share for split expenses), in paise. */
  minAmount?: number;
  maxAmount?: number;
  deleted?: boolean;
}

const SELECT = `
SELECT t.*,
  c.name AS category_name, p.name AS parent_category_name,
  coalesce(c.icon, p.icon) AS category_icon, coalesce(c.color, p.color) AS category_color,
  coalesce(c.income_class, p.income_class) AS income_class,
  a.name AS account_name, ta.name AS to_account_name, pe.name AS person_name
FROM transactions t
LEFT JOIN categories c ON c.id = t.category_id
LEFT JOIN categories p ON p.id = c.parent_id
LEFT JOIN accounts a ON a.id = t.account_id
LEFT JOIN accounts ta ON ta.id = t.to_account_id
LEFT JOIN people pe ON pe.id = t.person_id`;

/**
 * Transactions newest first. Search matches description, payee, notes, UPI ref, category,
 * subcategory, account and tag names; a numeric search also matches the exact amount.
 */
export function listActivity(db: Db, f: ActivityFilter = {}, limit = 500): ActivityRow[] {
  const where: string[] = [f.deleted ? 't.deleted_at IS NOT NULL' : 't.deleted_at IS NULL'];
  const params: SqlValue[] = [];
  if (f.types?.length) {
    where.push(`t.type IN (${f.types.map(() => '?').join(',')})`);
    params.push(...f.types);
  }
  if (f.accountId) {
    where.push('(t.account_id = ? OR t.to_account_id = ?)');
    params.push(f.accountId, f.accountId);
  }
  if (f.categoryId) {
    where.push('(t.category_id = ? OR c.parent_id = ?)');
    params.push(f.categoryId, f.categoryId);
  }
  if (f.tagId) {
    where.push('EXISTS (SELECT 1 FROM transaction_tags tt WHERE tt.transaction_id = t.id AND tt.tag_id = ?)');
    params.push(f.tagId);
  }
  if (f.minAmount != null) {
    where.push('coalesce(t.share_amount, abs(t.amount)) >= ?');
    params.push(f.minAmount);
  }
  if (f.maxAmount != null) {
    where.push('coalesce(t.share_amount, abs(t.amount)) <= ?');
    params.push(f.maxAmount);
  }
  if (f.from) {
    where.push('t.date >= ?');
    params.push(f.from);
  }
  if (f.to) {
    where.push('t.date <= ?');
    params.push(f.to);
  }
  const q = f.search?.trim();
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
    const fields = ['t.description', 't.payee', 't.notes', 't.upi_ref', 'c.name', 'p.name', 'a.name', 'ta.name', 'pe.name'];
    const clauses = fields.map((fld) => `${fld} LIKE ? ESCAPE '\\'`);
    params.push(...fields.map(() => like));
    clauses.push(`EXISTS (SELECT 1 FROM transaction_tags tt JOIN tags g ON g.id = tt.tag_id WHERE tt.transaction_id = t.id AND g.name LIKE ? ESCAPE '\\')`);
    params.push(like);
    const amt = /^[\d,.]+$/.test(q) ? parseAmount(q) : null;
    if (amt?.ok) {
      clauses.push('t.amount = ?');
      params.push(amt.value);
    }
    where.push(`(${clauses.join(' OR ')})`);
  }
  params.push(limit);
  return db.all<ActivityRow>(
    `${SELECT} WHERE ${where.join(' AND ')} ORDER BY ${f.deleted ? 't.deleted_at DESC' : 't.date DESC, t.created_at DESC'} LIMIT ?`,
    params,
  );
}

/** Rows by id, in no particular order (used by drill-downs). */
export function listActivityByIds(db: Db, ids: readonly string[]): ActivityRow[] {
  const out: ActivityRow[] = [];
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500);
    out.push(...db.all<ActivityRow>(`${SELECT} WHERE t.id IN (${chunk.map(() => '?').join(',')})`, chunk as string[]));
  }
  return out;
}

export function getActivityRow(db: Db, id: string): ActivityRow | null {
  return db.get<ActivityRow>(`${SELECT} WHERE t.id = ?`, [id]);
}

/** Title shown in lists: description, else payee, else the category or a type label. */
export function activityTitle(r: ActivityRow): string {
  if (r.description?.trim()) return r.description.trim();
  if (r.payee?.trim()) return r.payee.trim();
  if (r.type === 'transfer') return `${r.account_name ?? '?'} → ${r.to_account_name ?? '?'}`;
  if (r.category_name) return r.category_name;
  return { adjustment: 'Balance adjustment', lend: 'Lent', borrow: 'Borrowed', repay_in: 'Repayment received', repay_out: 'Repayment made', write_off: 'Written off' }[
    r.type as 'adjustment'
  ] ?? r.type;
}

export interface DaySection {
  date: string;
  rows: ActivityRow[];
  /** Personal spending that day (the same rule as monthly totals). */
  expenses: number;
  income: number;
}

export function groupByDay(rows: ActivityRow[]): DaySection[] {
  const out: DaySection[] = [];
  for (const r of rows) {
    let s = out[out.length - 1];
    if (!s || s.date !== r.date) {
      s = { date: r.date, rows: [], expenses: 0, income: 0 };
      out.push(s);
    }
    s.rows.push(r);
    const lt = { ...r, shareAmount: r.share_amount, accountId: r.account_id, toAccountId: r.to_account_id, incomeClass: r.type === 'income' ? r.income_class : null };
    s.expenses += expenseOf(lt);
    s.income += incomeOf(lt);
  }
  return out;
}
