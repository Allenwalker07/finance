import { LATEST_SCHEMA_VERSION, MIGRATIONS, type Migration } from './migrations';
import type { Db } from './types';

/** Connection settings applied on every open. */
export function configure(db: Db): void {
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA synchronous = NORMAL;');
}

export function schemaVersion(db: Db): number {
  return db.get<{ user_version: number }>('PRAGMA user_version')?.user_version ?? 0;
}

/**
 * Apply pending migrations, each in its own transaction (schema change + version bump together).
 * Refuses to open a database written by a newer app version.
 */
export function migrate(db: Db, migrations: Migration[] = MIGRATIONS): { from: number; to: number } {
  const from = schemaVersion(db);
  const latest = migrations.length ? migrations[migrations.length - 1].version : 0;
  if (from > latest) {
    throw new Error(`This data was created by a newer version of the app (schema ${from} > ${latest}). Update the app first.`);
  }
  for (const m of migrations) {
    if (m.version <= from) continue;
    db.transaction((tx) => {
      tx.exec(m.sql);
      tx.exec(`PRAGMA user_version = ${m.version}`);
    });
  }
  return { from, to: Math.max(from, latest) };
}

export { LATEST_SCHEMA_VERSION };
