import { DatabaseSync } from 'node:sqlite';
import { makeDb, type SqlValue } from '../../src/db/types';

function hookedDb() {
  const raw = new DatabaseSync(':memory:');
  let writes = 0;
  const db = makeDb(
    {
      exec: (sql) => raw.exec(sql),
      run: (sql, params: SqlValue[] = []) => ({ changes: Number(raw.prepare(sql).run(...params).changes) }),
      all: <T>(sql: string, params: SqlValue[] = []) => raw.prepare(sql).all(...params) as T[],
      get: <T>(sql: string, params: SqlValue[] = []) => (raw.prepare(sql).get(...params) as T | undefined) ?? null,
    },
    { afterWrite: () => void writes++ },
  );
  db.exec('CREATE TABLE t (x INTEGER)');
  writes = 0;
  return { db, writes: () => writes };
}

describe('afterWrite notifications (drive live UI refresh)', () => {
  it('fires once per committed transaction, not per statement', () => {
    const { db, writes } = hookedDb();
    db.transaction((tx) => {
      tx.run('INSERT INTO t VALUES (1)');
      tx.run('INSERT INTO t VALUES (2)');
      tx.transaction((inner) => inner.run('INSERT INTO t VALUES (3)'));
    });
    expect(writes()).toBe(1);
  });
  it('does not fire for rolled-back transactions or reads', () => {
    const { db, writes } = hookedDb();
    expect(() => db.transaction((tx) => {
      tx.run('INSERT INTO t VALUES (1)');
      throw new Error('nope');
    })).toThrow('nope');
    db.all('SELECT * FROM t');
    expect(writes()).toBe(0);
  });
  it('fires for top-level writes', () => {
    const { db, writes } = hookedDb();
    db.run('INSERT INTO t VALUES (1)');
    expect(writes()).toBe(1);
  });
});
