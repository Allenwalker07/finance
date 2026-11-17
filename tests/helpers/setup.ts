import { uuidv7 } from '../../src/db/ids';
import { makeCtx, type Ctx } from '../../src/services/context';
import { initDatabase } from '../../src/services/setupService';
import { openNodeDb } from './nodeDb';

/** A fresh, migrated, seeded in-memory database with a controllable clock. */
export function testCtx(): Ctx & { tick(ms?: number): void; close(): void } {
  const db = openNodeDb();
  let t = Date.parse('2026-10-11T08:00:00.000Z');
  const ctx = makeCtx(db, { now: () => new Date(t).toISOString(), newId: () => uuidv7(t) });
  initDatabase(ctx);
  return Object.assign(ctx, { tick: (ms = 1000) => void (t += ms), close: () => db.close() });
}

export function categoryId(ctx: Ctx, name: string): string {
  const row = ctx.db.get<{ id: string }>('SELECT id FROM categories WHERE name = ?', [name]);
  if (!row) throw new Error(`No category "${name}"`);
  return row.id;
}
