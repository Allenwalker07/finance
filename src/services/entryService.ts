/**
 * Quick-entry support: visible smart defaults, the "similar entry" warning and crash-safe drafts.
 * Remembered values are always shown with the reason they were chosen; nothing is saved silently.
 */
import type { TxType } from '../domain/ledger';
import type { Db } from '../db/types';
import { listAccounts } from './accountService';
import { getSetting, setSetting } from './setupService';

export type DefaultReason = 'category' | 'last-used' | 'first';

export interface AccountDefault {
  accountId: string | null;
  reason: DefaultReason | null;
}

/** Which account to preselect: the category's own default, else the last one used, else the first. */
export function defaultAccount(db: Db, categoryId: string | null): AccountDefault {
  const active = new Set(listAccounts(db).map((a) => a.id));
  if (categoryId) {
    const c = db.get<{ default_account_id: string | null; parent_default: string | null }>(
      `SELECT c.default_account_id, p.default_account_id AS parent_default
       FROM categories c LEFT JOIN categories p ON p.id = c.parent_id WHERE c.id = ?`,
      [categoryId],
    );
    const id = c?.default_account_id ?? c?.parent_default;
    if (id && active.has(id)) return { accountId: id, reason: 'category' };
  }
  const last = getSetting<string | null>(db, 'last_account_id', null);
  if (last && active.has(last)) return { accountId: last, reason: 'last-used' };
  const first = listAccounts(db)[0];
  return first ? { accountId: first.id, reason: 'first' } : { accountId: null, reason: null };
}

export function rememberAccount(db: Db, accountId: string): void {
  setSetting(db, 'last_account_id', accountId);
}

export interface SimilarProbe {
  id: string;
  type: TxType;
  amount: number;
  date: string;
  accountId: string | null;
  categoryId: string | null;
}

/**
 * A recently saved transaction with the same type, amount, date, account and category — the
 * likely result of a double entry. Used for a gentle "save anyway?" prompt, never to block.
 */
export function findSimilarRecent(db: Db, p: SimilarProbe, nowIso: string, windowMinutes = 15): { id: string; created_at: string } | null {
  const since = new Date(Date.parse(nowIso) - windowMinutes * 60_000).toISOString();
  return db.get<{ id: string; created_at: string }>(
    `SELECT id, created_at FROM transactions
     WHERE deleted_at IS NULL AND id <> ? AND type = ? AND amount = ? AND date = ?
       AND account_id IS ? AND category_id IS ? AND created_at >= ?
     ORDER BY created_at DESC LIMIT 1`,
    [p.id, p.type, p.amount, p.date, p.accountId, p.categoryId, since],
  );
}

// ---------------------------------------------------------------------------
// Drafts: the entry form is autosaved so a crash or restart never loses it
// ---------------------------------------------------------------------------

export function saveDraft(db: Db, key: string, value: unknown, nowIso: string): void {
  db.run(
    `INSERT INTO drafts (key, json, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET json = excluded.json, updated_at = excluded.updated_at`,
    [key, JSON.stringify(value), nowIso],
  );
}

export function loadDraft<T>(db: Db, key: string): { value: T; updatedAt: string } | null {
  const row = db.get<{ json: string; updated_at: string }>('SELECT json, updated_at FROM drafts WHERE key = ?', [key]);
  if (!row) return null;
  try {
    return { value: JSON.parse(row.json) as T, updatedAt: row.updated_at };
  } catch {
    return null;
  }
}

export function clearDraft(db: Db, key: string): void {
  db.run('DELETE FROM drafts WHERE key = ?', [key]);
}
