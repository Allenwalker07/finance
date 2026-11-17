import { DatabaseSync } from 'node:sqlite';
import { makeDb, type Db, type SqlValue } from '../../src/db/types';

/** Test implementation of Db on Node's built-in SQLite — same transaction logic as the phone. */
export function openNodeDb(path = ':memory:'): Db & { close(): void; raw: DatabaseSync } {
  const raw = new DatabaseSync(path);
  const db = makeDb({
    exec: (sql) => raw.exec(sql),
    run: (sql, params: SqlValue[] = []) => ({ changes: Number(raw.prepare(sql).run(...params).changes) }),
    all: <T>(sql: string, params: SqlValue[] = []) => raw.prepare(sql).all(...params) as T[],
    get: <T>(sql: string, params: SqlValue[] = []) => (raw.prepare(sql).get(...params) as T | undefined) ?? null,
  });
  return Object.assign(db, { close: () => raw.close(), raw });
}
