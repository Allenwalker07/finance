import type { Db } from '../db/types';
import { audit, ValidationError, type Ctx } from './context';
import { getTx } from './transactionService';

export interface TagRow {
  id: string;
  name: string;
  color: string | null;
}

/** "  Goa   trip " → "Goa trip". Tags match case-insensitively ("Trip" = "trip"). */
export function cleanTagName(name: string): string {
  return name.replace(/^#+/, '').replace(/\s+/g, ' ').trim().slice(0, 30);
}

/** Tags in use on live transactions, most used first. */
export function listTags(db: Db): (TagRow & { count: number })[] {
  return db.all<TagRow & { count: number }>(
    `SELECT g.id, g.name, g.color, count(t.id) AS count FROM tags g
     JOIN transaction_tags tt ON tt.tag_id = g.id
     JOIN transactions t ON t.id = tt.transaction_id AND t.deleted_at IS NULL
     GROUP BY g.id ORDER BY count DESC, g.name COLLATE NOCASE`,
  );
}

export function tagsForTx(db: Db, txId: string): TagRow[] {
  return db.all<TagRow>(
    `SELECT g.id, g.name, g.color FROM transaction_tags tt JOIN tags g ON g.id = tt.tag_id
     WHERE tt.transaction_id = ? ORDER BY g.name COLLATE NOCASE`,
    [txId],
  );
}

/** Find or create tags by name, returning their ids. Runs inside the caller's transaction. */
export function ensureTags(db: Db, ctx: Ctx, names: readonly string[]): string[] {
  const ids: string[] = [];
  for (const raw of names) {
    const name = cleanTagName(raw);
    if (!name) continue;
    let row = db.get<{ id: string }>('SELECT id FROM tags WHERE name = ? COLLATE NOCASE', [name]);
    if (!row) {
      const id = ctx.newId();
      db.run('INSERT INTO tags (id, name) VALUES (?, ?)', [id, name]);
      audit(db, ctx, 'tag', id, 'create', null, { id, name });
      row = { id };
    }
    if (!ids.includes(row.id)) ids.push(row.id);
  }
  return ids;
}

/** Replace a transaction's tags. One SQLite transaction, audited on the transaction's history. */
export function setTxTags(ctx: Ctx, txId: string, names: readonly string[]): void {
  ctx.db.transaction((db) => {
    const tx = getTx(db, txId);
    if (tx.deleted_at) throw new ValidationError(['This transaction was deleted; restore it first']);
    const before = tagsForTx(db, txId).map((t) => t.name);
    const ids = ensureTags(db, ctx, names);
    db.run('DELETE FROM transaction_tags WHERE transaction_id = ?', [txId]);
    for (const id of ids) db.run('INSERT INTO transaction_tags (transaction_id, tag_id) VALUES (?, ?)', [txId, id]);
    const after = tagsForTx(db, txId).map((t) => t.name);
    if (before.join('\u0000') !== after.join('\u0000')) audit(db, ctx, 'transaction', txId, 'update', { tags: before }, { tags: after });
  });
}
