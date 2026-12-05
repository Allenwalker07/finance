/**
 * Low-balance warning (v1.1; ACCOUNTING_RULES.md §6.4d): which accounts will drop under their minimum
 * balance (or below ₹0) in the coming days, and whether a row about to be saved takes one there.
 * Read-only: nothing here writes.
 */
import type { LedgerTx } from '../domain/ledger';
import { balanceAfterSaving, lowBalanceForecast, type LowBalanceWarning } from '../domain/lowBalance';
import { addDays, type ISODate } from '../domain/period';
import type { Db } from '../db/types';
import { listAccounts, type AccountRow } from './accountService';
import { loadReportLedger } from './ledgerQueries';
import { getRule, plannedMoves } from './recurringService';
import type { TxInput } from './transactionService';

/** How far ahead Home looks (design guess: a month, whatever the day of the month). */
export const LOW_BALANCE_DAYS = 30;

/**
 * Accounts the warning watches: open (not archived), counted in the total, and not credit cards,
 * whose balance is normally below zero (design guess).
 */
function watched(db: Db): AccountRow[] {
  return listAccounts(db).filter((a) => a.include_in_total === 1 && a.type !== 'credit');
}

export interface LowBalanceItem extends LowBalanceWarning {
  name: string;
  /** What takes it under: a recurring payment's name, or the recorded row's payee or description. */
  causeName: string | null;
}

/** Warnings from today through `days` ahead, soonest first. */
export function lowBalanceWarnings(db: Db, today: ISODate, days = LOW_BALANCE_DAYS): LowBalanceItem[] {
  const rows = watched(db);
  const ids = new Set(rows.map((a) => a.id));
  const names = new Map(rows.map((a) => [a.id, a.name]));
  const { accounts, txs } = loadReportLedger(db);
  const until = addDays(today, days);
  const warnings = lowBalanceForecast(accounts.filter((a) => ids.has(a.id)), txs, plannedMoves(db, until), today, until);
  return warnings.map((w) => ({ ...w, name: names.get(w.accountId) ?? 'Account', causeName: causeName(db, w) }));
}

function causeName(db: Db, w: LowBalanceWarning): string | null {
  const c = w.cause;
  if (!c) return null;
  if (c.kind === 'planned') {
    const t = getRule(db, c.ruleId).template;
    return t.payee || t.description || 'Recurring payment';
  }
  const r = db.get<{ payee: string | null; description: string | null }>('SELECT payee, description FROM transactions WHERE id = ?', [c.txId]);
  return r?.payee || r?.description || null;
}

export interface SaveWarning {
  accountId: string;
  name: string;
  /** Balance with every recorded row, before and after this one. */
  before: number;
  after: number;
  floor: number;
}

/**
 * Whether saving this row (new, or an edit of the row with the same id) takes an account under its
 * minimum, or below ₹0 when it has none. Counts every recorded row, future-dated ones too.
 */
export function saveWarning(db: Db, input: TxInput): SaveWarning | null {
  const rows = watched(db);
  const ids = new Set(rows.map((a) => a.id));
  const { accounts, txs } = loadReportLedger(db);
  const tx: LedgerTx = {
    id: input.id,
    type: input.type,
    date: input.date,
    amount: input.amount,
    shareAmount: input.shareAmount ?? null,
    accountId: input.accountId ?? null,
    toAccountId: input.toAccountId ?? null,
    personId: input.personId ?? null,
    incomeClass: null,
  };
  const r = balanceAfterSaving(accounts.filter((a) => ids.has(a.id)), txs, tx);
  return r && { ...r, name: rows.find((a) => a.id === r.accountId)!.name };
}
