/**
 * Synchronous SQL interface, implemented by expo-sqlite's JSI sync API on the phone
 * (src/db/expoDb.ts) and node:sqlite in tests (tests/helpers/nodeDb.ts), so both run identical SQL.
 *
 * Why synchronous: measured on the iPhone (Release build), each `await` costs ~5 ms while a sync
 * statement costs ~0.03 ms; an async save with ~14 awaits took 84 ms, a sync one well under 1 ms.
 * It also makes every transaction atomic by construction: no other JS can run in the middle.
 */
export type SqlValue = string | number | null;

export interface Db {
  exec(sql: string): void;
  run(sql: string, params?: SqlValue[]): { changes: number };
  all<T>(sql: string, params?: SqlValue[]): T[];
  get<T>(sql: string, params?: SqlValue[]): T | null;
  /**
   * Run `fn` atomically: commit if it returns, roll back if it throws. `fn` MUST be synchronous;
   * returning a Promise rolls back and throws. Nested calls join the outer transaction.
   */
  transaction<T>(fn: (tx: Db) => T): T;
  /** True inside `transaction`: what's read there may still be rolled back. */
  inTransaction(): boolean;
  /** Close the connection (switching between the real, demo and timing databases). */
  close?(): void;
}

/**
 * Shared transaction logic for both adapters. `afterWrite` fires after every committed
 * transaction and every top-level write statement — the UI uses it to refresh live queries.
 */
export function makeDb(conn: Omit<Db, 'transaction' | 'inTransaction'>, hooks: { afterWrite?: () => void } = {}): Db {
  let depth = 0;
  const wrote = () => {
    if (depth === 0) hooks.afterWrite?.();
  };
  const db: Db = {
    ...conn,
    run: (sql, params) => {
      const r = conn.run(sql, params);
      wrote();
      return r;
    },
    exec: (sql) => {
      conn.exec(sql);
      wrote();
    },
    inTransaction: () => depth > 0,
    transaction<T>(fn: (tx: Db) => T): T {
      if (depth > 0) return fn(db);
      conn.exec('BEGIN IMMEDIATE');
      depth++;
      let result: T;
      try {
        result = fn(db);
        if (result && typeof (result as { then?: unknown }).then === 'function') {
          throw new Error('Db.transaction callback must be synchronous (it returned a Promise)');
        }
        conn.exec('COMMIT');
      } catch (e) {
        conn.exec('ROLLBACK');
        throw e;
      } finally {
        depth--;
      }
      hooks.afterWrite?.();
      return result;
    },
  };
  return db;
}
