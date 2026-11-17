import * as SQLite from 'expo-sqlite';
import { makeDb, type Db, type SqlValue } from './types';

/**
 * One connection for the whole app using expo-sqlite's synchronous (JSI) API.
 * Not withExclusiveTransactionAsync: it opens a new native connection per transaction
 * (~3 s per save on the iPhone) and PRAGMAs like foreign_keys don't apply on those connections.
 */
export function openExpoDb(name = 'finance.db', hooks: { afterWrite?: () => void } = {}): Db {
  const conn = SQLite.openDatabaseSync(name);
  const db = makeDb({
    exec: (sql) => conn.execSync(sql),
    run: (sql, params: SqlValue[] = []) => ({ changes: conn.runSync(sql, params).changes }),
    all: <T>(sql: string, params: SqlValue[] = []) => conn.getAllSync<T>(sql, params),
    get: <T>(sql: string, params: SqlValue[] = []) => conn.getFirstSync<T>(sql, params),
  }, hooks);
  return Object.assign(db, { close: () => conn.closeSync() });
}
