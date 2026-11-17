import { validateTx, type IncomeClass, type LedgerAccount, type LedgerTx, type SplitLine, type TxType } from '../domain/ledger';
import { localToday } from '../domain/period';
import type { Db } from '../db/types';
import { listAccounts, toLedgerAccount } from './accountService';
import { audit, NotFoundError, PeriodClosedError, ValidationError, type Ctx } from './context';
import { liveTransactions } from './ledgerCache';

export const PAYMENT_METHODS = ['upi', 'cash', 'debit_card', 'credit_card', 'netbanking', 'wallet', 'other'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export interface TxRow {
  id: string;
  type: TxType;
  date: string;
  amount: number;
  share_amount: number | null;
  account_id: string | null;
  to_account_id: string | null;
  category_id: string | null;
  person_id: string | null;
  space_id: string;
  payee: string | null;
  description: string | null;
  notes: string | null;
  payment_method: PaymentMethod | null;
  upi_ref: string | null;
  is_essential: number | null;
  orig_currency: string | null;
  orig_amount: number | null;
  fx_rate_micros: number | null;
  recurring_rule_id: string | null;
  recurring_due_date: string | null;
  import_batch_id: string | null;
  flagged: number;
  adjustment_reason: string | null;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

/** Fields a user can set. `id` is created by the caller when the entry form opens (idempotent save). */
export interface TxInput {
  id: string;
  type: TxType;
  date: string;
  amount: number;
  shareAmount?: number | null;
  accountId?: string | null;
  toAccountId?: string | null;
  categoryId?: string | null;
  personId?: string | null;
  spaceId?: string;
  payee?: string | null;
  description?: string | null;
  notes?: string | null;
  paymentMethod?: PaymentMethod | null;
  upiRef?: string | null;
  isEssential?: boolean | null;
  origCurrency?: string | null;
  origAmount?: number | null;
  fxRateMicros?: number | null;
  flagged?: boolean;
  adjustmentReason?: string | null;
  /** Set by the importer; lets a whole import be undone. */
  importBatchId?: string | null;
  /** Set when a recurring rule created the row: one row per rule and due date. */
  recurringRuleId?: string | null;
  recurringDueDate?: string | null;
  /** Expense only: who shares it (see domain/split.ts). Omitted in a patch: the lines are kept. */
  splits?: SplitLine[];
}

const COLUMNS: [keyof Omit<TxInput, 'id'>, keyof TxRow][] = [
  ['type', 'type'], ['date', 'date'], ['amount', 'amount'], ['shareAmount', 'share_amount'],
  ['accountId', 'account_id'], ['toAccountId', 'to_account_id'], ['categoryId', 'category_id'],
  ['personId', 'person_id'], ['spaceId', 'space_id'], ['payee', 'payee'], ['description', 'description'],
  ['notes', 'notes'], ['paymentMethod', 'payment_method'], ['upiRef', 'upi_ref'], ['isEssential', 'is_essential'],
  ['origCurrency', 'orig_currency'], ['origAmount', 'orig_amount'], ['fxRateMicros', 'fx_rate_micros'],
  ['flagged', 'flagged'], ['adjustmentReason', 'adjustment_reason'], ['importBatchId', 'import_batch_id'],
  ['recurringRuleId', 'recurring_rule_id'], ['recurringDueDate', 'recurring_due_date'],
];

export function rowToInput(r: TxRow): TxInput {
  return {
    id: r.id, type: r.type, date: r.date, amount: r.amount, shareAmount: r.share_amount, accountId: r.account_id,
    toAccountId: r.to_account_id, categoryId: r.category_id, personId: r.person_id, spaceId: r.space_id,
    payee: r.payee, description: r.description, notes: r.notes, paymentMethod: r.payment_method, upiRef: r.upi_ref,
    isEssential: r.is_essential == null ? null : r.is_essential === 1, origCurrency: r.orig_currency,
    origAmount: r.orig_amount, fxRateMicros: r.fx_rate_micros, flagged: r.flagged === 1, adjustmentReason: r.adjustment_reason,
    importBatchId: r.import_batch_id, recurringRuleId: r.recurring_rule_id, recurringDueDate: r.recurring_due_date,
  };
}

/** A row with its split lines, as edits and duplicates need it. */
export function txInputWithSplits(db: Db, id: string): TxInput {
  return { ...rowToInput(getTx(db, id)), splits: getSplits(db, id) };
}

export function getSplits(db: Db, txId: string): SplitLine[] {
  return db.all<SplitLine>('SELECT person_id AS personId, amount, direction FROM splits WHERE transaction_id = ? ORDER BY rowid', [txId]);
}

function writeSplits(db: Db, ctx: Ctx, txId: string, lines: readonly SplitLine[]) {
  db.run('DELETE FROM splits WHERE transaction_id = ?', [txId]);
  for (const l of lines) {
    if (!db.get('SELECT id FROM people WHERE id = ?', [l.personId])) throw new ValidationError(['Person not found']);
    db.run('INSERT INTO splits (id, transaction_id, person_id, amount, direction) VALUES (?, ?, ?, ?, ?)', [ctx.newId(), txId, l.personId, l.amount, l.direction]);
  }
}

/** What the audit log records for a row: its columns plus its split lines, when it has any. */
function snapshot(db: Db, id: string) {
  const lines = getSplits(db, id);
  return lines.length ? { ...getTx(db, id), splits: lines } : getTx(db, id);
}

function toDbValue(key: keyof TxInput, v: unknown): string | number | null {
  if (v === undefined || v === null) return key === 'spaceId' ? 'personal' : key === 'flagged' ? 0 : null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string') return v.trim() === '' && key !== 'date' ? null : (v as string);
  return v as number;
}

// ---------------------------------------------------------------------------
// Validation against the database
// ---------------------------------------------------------------------------

type CategoryInfo = { id: string; kind: 'expense' | 'income'; income_class: IncomeClass | null; parent_class: IncomeClass | null };

function categoryInfo(db: Db, id: string): CategoryInfo | null {
  return db.get<CategoryInfo>(
    `SELECT c.id, c.kind, c.income_class, p.income_class AS parent_class
     FROM categories c LEFT JOIN categories p ON p.id = c.parent_id WHERE c.id = ?`,
    [id],
  );
}

function accountMap(db: Db): Map<string, LedgerAccount> {
  return new Map((listAccounts(db, { includeArchived: true })).map((a) => [a.id, toLedgerAccount(a)]));
}

function toLedgerTx(db: Db, t: TxInput): { ledger: LedgerTx; errors: string[] } {
  const errors: string[] = [];
  let incomeClass: IncomeClass | null = null;
  if (t.categoryId) {
    const c = categoryInfo(db, t.categoryId);
    if (!c) errors.push('Category not found');
    else {
      if (t.type === 'income' && c.kind !== 'income') errors.push('Choose an income category');
      if (t.type === 'expense' && c.kind !== 'expense') errors.push('Choose an expense category');
      if (t.type === 'income') incomeClass = c.income_class ?? c.parent_class;
    }
  }
  if (t.type === 'expense' && !t.categoryId) errors.push('Choose a category');
  if (t.origAmount != null && (!t.origCurrency || !t.fxRateMicros)) errors.push('Foreign amounts need a currency and a rate');
  return {
    ledger: {
      id: t.id, type: t.type, date: t.date, amount: t.amount, shareAmount: t.shareAmount ?? null,
      accountId: t.accountId ?? null, toAccountId: t.toAccountId ?? null, personId: t.personId ?? null,
      incomeClass, adjustmentReason: t.adjustmentReason ?? null, splits: t.splits ?? [],
    },
    errors,
  };
}

function assertValid(db: Db, t: TxInput, isNew: boolean): void {
  const { ledger, errors } = toLedgerTx(db, t);
  const accounts = accountMap(db);
  errors.push(...validateTx(ledger, accounts));
  if (isNew) {
    for (const id of [t.accountId, t.toAccountId]) {
      if (id && (db.get<{ a: string | null }>('SELECT archived_at AS a FROM accounts WHERE id = ?', [id]))?.a)
        errors.push('This account is archived; unarchive it to add new transactions');
    }
  }
  if (errors.length) throw new ValidationError([...new Set(errors)]);
}

function assertPeriodOpen(db: Db, date: string): void {
  const closed = db.get<{ period_key: string }>(
    "SELECT period_key FROM periods WHERE status = 'closed' AND ? BETWEEN start_date AND end_date",
    [date],
  );
  if (closed) throw new PeriodClosedError(closed.period_key);
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

export function getTx(db: Db, id: string): TxRow {
  const row = db.get<TxRow>('SELECT * FROM transactions WHERE id = ?', [id]);
  if (!row) throw new NotFoundError('Transaction');
  return row;
}

/**
 * Save a new transaction. Idempotent: saving the same `id` twice (double tap, retry after an
 * interruption) leaves exactly one row and returns `created: false` the second time.
 */
export function createTx(ctx: Ctx, input: TxInput): { created: boolean } {
  return ctx.db.transaction((db) => {
    const existing = db.get<{ id: string }>('SELECT id FROM transactions WHERE id = ?', [input.id]);
    if (existing) return { created: false };
    assertValid(db, input, true);
    assertPeriodOpen(db, input.date);
    const now = ctx.now();
    const cols = COLUMNS.map(([, c]) => c);
    const vals = COLUMNS.map(([k]) => toDbValue(k, input[k]));
    db.run(
      `INSERT INTO transactions (id, ${cols.join(', ')}, created_at, updated_at) VALUES (?, ${cols.map(() => '?').join(', ')}, ?, ?)`,
      [input.id, ...vals, now, now],
    );
    if (input.splits?.length) writeSplits(db, ctx, input.id, input.splits);
    audit(db, ctx, 'transaction', input.id, 'create', null, snapshot(db, input.id));
    return { created: true };
  });
}

/**
 * Edit a transaction (any field, including moving it to another account or date).
 * Both the old and new dates must be in open periods.
 */
export function updateTx(ctx: Ctx, id: string, patch: Partial<Omit<TxInput, 'id'>>): void {
  ctx.db.transaction((db) => {
    const before = getTx(db, id);
    if (before.deleted_at) throw new ValidationError(['This transaction was deleted; restore it first']);
    const beforeSnapshot = snapshot(db, id);
    const merged: TxInput = { ...rowToInput(before), splits: getSplits(db, id), ...patch, id };
    // Type-specific fields that no longer apply are cleared rather than silently kept.
    if (merged.type !== 'transfer') merged.toAccountId = null;
    if (merged.type !== 'expense') {
      merged.shareAmount = null;
      merged.splits = [];
    }
    if (merged.type !== 'adjustment') merged.adjustmentReason = null;
    if (merged.type === 'transfer' || merged.type === 'adjustment') merged.categoryId = null;
    assertValid(db, merged, false);
    assertPeriodOpen(db, before.date);
    assertPeriodOpen(db, merged.date);
    const sets = COLUMNS.map(([, c]) => `${c} = ?`).join(', ');
    db.run(`UPDATE transactions SET ${sets}, updated_at = ? WHERE id = ?`, [
      ...COLUMNS.map(([k]) => toDbValue(k, merged[k])),
      ctx.now(),
      id,
    ]);
    writeSplits(db, ctx, id, merged.splits ?? []);
    audit(db, ctx, 'transaction', id, 'update', beforeSnapshot, snapshot(db, id));
  });
}

/** Soft delete: the row moves to "Recently deleted" and stops counting everywhere immediately. */
export function deleteTx(ctx: Ctx, id: string): void {
  ctx.db.transaction((db) => {
    const before = getTx(db, id);
    if (before.deleted_at) return;
    assertPeriodOpen(db, before.date);
    db.run('UPDATE transactions SET deleted_at = ?, updated_at = ? WHERE id = ?', [ctx.now(), ctx.now(), id]);
    audit(db, ctx, 'transaction', id, 'delete', before, null);
  });
}

/** Undo a delete (from the undo toast or "Recently deleted"). */
export function restoreTx(ctx: Ctx, id: string): void {
  ctx.db.transaction((db) => {
    const before = getTx(db, id);
    if (!before.deleted_at) return;
    assertPeriodOpen(db, before.date);
    db.run('UPDATE transactions SET deleted_at = NULL, updated_at = ? WHERE id = ?', [ctx.now(), id]);
    assertValid(db, { ...rowToInput(before), splits: getSplits(db, id) }, false); // e.g. account opening date may have moved since
    audit(db, ctx, 'transaction', id, 'restore', null, getTx(db, id));
  });
}

/** Copy of an existing transaction, dated today by default, with a fresh id. Not saved. */
export function duplicateTx(ctx: Ctx, id: string, date: string = localToday()): TxInput {
  const src = txInputWithSplits(ctx.db, id);
  return { ...src, id: ctx.newId(), date, flagged: false, importBatchId: null, recurringRuleId: null, recurringDueDate: null };
}

// ---------------------------------------------------------------------------
// Queries feeding the domain layer
// ---------------------------------------------------------------------------

/** Live rows in ledger form. All balances and reports are computed from this. */
export function loadLedger(db: Db): { accounts: LedgerAccount[]; txs: LedgerTx[] } {
  return { accounts: listAccounts(db, { includeArchived: true }).map(toLedgerAccount), txs: liveTransactions(db) };
}

/** Split lines of every live transaction, by transaction id. */
export function liveSplits(db: Db): Map<string, SplitLine[]> {
  const out = new Map<string, SplitLine[]>();
  for (const l of db.all<SplitLine & { transaction_id: string }>(
    `SELECT s.transaction_id, s.person_id AS personId, s.amount, s.direction FROM splits s
     JOIN transactions t ON t.id = s.transaction_id WHERE t.deleted_at IS NULL ORDER BY s.rowid`,
  )) {
    const { transaction_id, ...line } = l;
    if (!out.has(transaction_id)) out.set(transaction_id, []);
    out.get(transaction_id)!.push(line);
  }
  return out;
}
