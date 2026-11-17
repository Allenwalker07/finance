import { configure, migrate } from '../db/migrate';
import { DEFAULT_EXPENSE_CATEGORIES, DEFAULT_INCOME_CATEGORIES, DEFAULT_SETTINGS, PERSONAL_SPACE_ID } from '../db/defaults';
import type { Db } from '../db/types';
import type { Ctx } from './context';
import { installLedgerTracking } from './ledgerCache';

/** Open-time initialisation: connection pragmas, migrations, and first-run defaults (idempotent). */
export function initDatabase(ctx: Ctx): void {
  configure(ctx.db);
  migrate(ctx.db);
  seedDefaults(ctx);
  installLedgerTracking(ctx.db);
}

export function seedDefaults(ctx: Ctx): void {
  ctx.db.transaction((db: Db) => {
    const seeded = db.get<{ n: number }>('SELECT count(*) AS n FROM spaces');
    if (seeded && seeded.n > 0) return;
    const now = ctx.now();
    db.run('INSERT INTO spaces (id, name, icon, color, is_personal, created_at, updated_at) VALUES (?,?,?,?,1,?,?)', [
      PERSONAL_SPACE_ID, 'Personal', 'person', '#2B7671', now, now,
    ]);
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
      db.run('INSERT OR IGNORE INTO settings (key, value_json) VALUES (?, ?)', [key, JSON.stringify(value)]);
    }
    let order = 0;
    for (const c of DEFAULT_EXPENSE_CATEGORIES) {
      const id = ctx.newId();
      db.run(
        `INSERT INTO categories (id, kind, name, icon, color, sort_order, is_essential_default, created_at, updated_at)
         VALUES (?, 'expense', ?, ?, ?, ?, ?, ?, ?)`,
        [id, c.name, c.icon, c.color, order++, c.essential == null ? null : c.essential ? 1 : 0, now, now],
      );
      let sub = 0;
      for (const child of c.children ?? []) {
        db.run(
          `INSERT INTO categories (id, kind, parent_id, name, icon, color, sort_order, created_at, updated_at)
           VALUES (?, 'expense', ?, ?, ?, ?, ?, ?, ?)`,
          [ctx.newId(), id, child, c.icon, c.color, sub++, now, now],
        );
      }
    }
    for (const c of DEFAULT_INCOME_CATEGORIES) {
      db.run(
        `INSERT INTO categories (id, kind, name, icon, color, sort_order, income_class, created_at, updated_at)
         VALUES (?, 'income', ?, ?, ?, ?, ?, ?, ?)`,
        [ctx.newId(), c.name, c.icon, c.color, order++, c.incomeClass, now, now],
      );
    }
  });
}

export function getSetting<T>(db: Db, key: string, fallback: T): T {
  const row = db.get<{ value_json: string }>('SELECT value_json FROM settings WHERE key = ?', [key]);
  return row ? (JSON.parse(row.value_json) as T) : fallback;
}

export function setSetting(db: Db, key: string, value: unknown): void {
  db.run(
    'INSERT INTO settings (key, value_json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json',
    [key, JSON.stringify(value)],
  );
}
