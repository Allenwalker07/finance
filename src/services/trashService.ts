import type { Db } from '../db/types';
import { audit, type Ctx } from './context';

export const TRASH_DAYS = 30;

/**
 * Permanently remove transactions deleted more than 30 days ago (run at app start).
 * Each purge is recorded in the audit log with the full row, so nothing vanishes untraceably.
 */
export function purgeExpired(ctx: Ctx, days = TRASH_DAYS): number {
  const cutoff = new Date(Date.parse(ctx.now()) - days * 86_400_000).toISOString();
  return ctx.db.transaction((db) => {
    const rows = db.all<{ id: string }>('SELECT * FROM transactions WHERE deleted_at IS NOT NULL AND deleted_at < ?', [cutoff]);
    for (const r of rows) {
      audit(db, ctx, 'transaction', r.id, 'purge', r, null);
      db.run('DELETE FROM transactions WHERE id = ?', [r.id]);
    }
    return rows.length;
  });
}

export function deletedCount(db: Db): number {
  return db.get<{ n: number }>('SELECT count(*) AS n FROM transactions WHERE deleted_at IS NOT NULL')!.n;
}
