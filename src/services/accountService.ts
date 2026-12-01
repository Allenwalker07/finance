import type { LedgerAccount } from '../domain/ledger';
import { isValidDate, type ISODate } from '../domain/period';
import type { Db } from '../db/types';
import { audit, NotFoundError, PeriodClosedError, ValidationError, type Ctx } from './context';

export const ACCOUNT_TYPES = ['bank', 'cash', 'wallet', 'savings', 'credit', 'other'] as const;
export type AccountType = (typeof ACCOUNT_TYPES)[number];

export interface AccountRow {
  id: string;
  name: string;
  type: AccountType;
  opening_balance: number;
  opening_date: ISODate;
  currency: string;
  icon: string | null;
  color: string | null;
  sort_order: number;
  include_in_total: number;
  archived_at: string | null;
  last_reconciled_at: string | null;
  last_reconciled_balance: number | null;
  /** Set on an archived "history" account holding imported rows from before this account's opening date. */
  history_of: string | null;
  /** The bank's required minimum balance, in paise (0 = none). */
  min_balance: number;
  created_at: string;
  updated_at: string;
}

export interface AccountInput {
  name: string;
  type: AccountType;
  openingBalance: number;
  openingDate: ISODate;
  icon?: string | null;
  color?: string | null;
  includeInTotal?: boolean;
  /** Only for the importer's history accounts. */
  historyOf?: string | null;
}

function validate(input: AccountInput): string[] {
  const errors: string[] = [];
  if (!input.name?.trim()) errors.push('Give the account a name');
  if (!ACCOUNT_TYPES.includes(input.type)) errors.push('Choose an account type');
  if (!Number.isSafeInteger(input.openingBalance)) errors.push('Opening balance must be a whole number of paise');
  if (!isValidDate(input.openingDate)) errors.push('Opening date is invalid');
  return errors;
}

export function getAccount(db: Db, id: string): AccountRow {
  const row = db.get<AccountRow>('SELECT * FROM accounts WHERE id = ?', [id]);
  if (!row) throw new NotFoundError('Account');
  return row;
}

export function listAccounts(db: Db, { includeArchived = false } = {}): AccountRow[] {
  return db.all<AccountRow>(
    `SELECT * FROM accounts ${includeArchived ? '' : 'WHERE archived_at IS NULL'} ORDER BY sort_order, created_at`,
  );
}

export function toLedgerAccount(r: AccountRow): LedgerAccount {
  return { id: r.id, openingBalance: r.opening_balance, openingDate: r.opening_date, includeInTotal: r.include_in_total === 1, minBalance: r.min_balance ?? 0 };
}

/**
 * Set the bank's required minimum balance (0 removes it). It only changes what Home and safe to
 * spend count as yours today; balances and reports are unchanged, so closed months don't block it.
 */
export function setMinBalance(ctx: Ctx, id: string, paise: number): void {
  if (!Number.isSafeInteger(paise) || paise < 0) throw new ValidationError(['The minimum balance must be zero or more']);
  ctx.db.transaction((db) => {
    const before = getAccount(db, id);
    if (before.min_balance === paise) return;
    db.run('UPDATE accounts SET min_balance = ?, updated_at = ? WHERE id = ?', [paise, ctx.now(), id]);
    audit(db, ctx, 'account', id, 'update', before, getAccount(db, id));
  });
}

export function createAccount(ctx: Ctx, input: AccountInput): string {
  const errors = validate(input);
  if (errors.length) throw new ValidationError(errors);
  const id = ctx.newId();
  ctx.db.transaction((db) => {
    const now = ctx.now();
    const order = db.get<{ n: number }>('SELECT coalesce(max(sort_order) + 1, 0) AS n FROM accounts');
    db.run(
      `INSERT INTO accounts (id, name, type, opening_balance, opening_date, icon, color, sort_order, include_in_total, history_of, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      [id, input.name.trim(), input.type, input.openingBalance, input.openingDate, input.icon ?? null, input.color ?? null,
        order!.n, input.includeInTotal === false ? 0 : 1, input.historyOf ?? null, now, now],
    );
    audit(db, ctx, 'account', id, 'create', null, getAccount(db, id));
  });
  return id;
}

/**
 * Edit an account. Changing the opening balance shifts every later balance — that is the
 * intended effect, and it is recorded in the audit log. Moving the opening date later than an
 * existing transaction is refused (it would leave transactions before the account existed).
 */
export function updateAccount(ctx: Ctx, id: string, patch: Partial<AccountInput>): void {
  ctx.db.transaction((db) => {
    const before = getAccount(db, id);
    const merged: AccountInput = {
      name: patch.name ?? before.name,
      type: patch.type ?? before.type,
      openingBalance: patch.openingBalance ?? before.opening_balance,
      openingDate: patch.openingDate ?? before.opening_date,
      icon: patch.icon !== undefined ? patch.icon : before.icon,
      color: patch.color !== undefined ? patch.color : before.color,
      includeInTotal: patch.includeInTotal ?? before.include_in_total === 1,
    };
    const errors = validate(merged);
    if (merged.openingDate > before.opening_date) {
      const earliest = db.get<{ d: string | null }>(
        'SELECT min(date) AS d FROM transactions WHERE deleted_at IS NULL AND (account_id = ? OR to_account_id = ?)',
        [id, id],
      );
      if (earliest?.d && earliest.d < merged.openingDate)
        errors.push(`This account has transactions from ${earliest.d}; the opening date must be on or before that`);
    }
    if (errors.length) throw new ValidationError(errors);
    // These change balances in every month from the opening date on (include-in-total: in every month),
    // so a closed month in that range must be reopened first.
    const includeChanged = merged.includeInTotal !== (before.include_in_total === 1);
    if (includeChanged || merged.openingBalance !== before.opening_balance || merged.openingDate !== before.opening_date) {
      const from = includeChanged ? '0000-01-01' : merged.openingDate < before.opening_date ? merged.openingDate : before.opening_date;
      const closed = db.get<{ period_key: string }>("SELECT period_key FROM periods WHERE status = 'closed' AND end_date >= ? ORDER BY period_key LIMIT 1", [from]);
      if (closed) throw new PeriodClosedError(closed.period_key);
    }
    db.run(
      `UPDATE accounts SET name=?, type=?, opening_balance=?, opening_date=?, icon=?, color=?, include_in_total=?, updated_at=? WHERE id=?`,
      [merged.name.trim(), merged.type, merged.openingBalance, merged.openingDate, merged.icon ?? null, merged.color ?? null,
        merged.includeInTotal ? 1 : 0, ctx.now(), id],
    );
    audit(db, ctx, 'account', id, 'update', before, getAccount(db, id));
  });
}

/** Archive: hidden from pickers, but history, balances and reports keep it. */
export function setAccountArchived(ctx: Ctx, id: string, archived: boolean): void {
  ctx.db.transaction((db) => {
    const before = getAccount(db, id);
    db.run('UPDATE accounts SET archived_at = ?, updated_at = ? WHERE id = ?', [archived ? ctx.now() : null, ctx.now(), id]);
    audit(db, ctx, 'account', id, 'update', before, getAccount(db, id));
  });
}
