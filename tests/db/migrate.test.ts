import { migrate, schemaVersion } from '../../src/db/migrate';
import { LATEST_SCHEMA_VERSION, MIGRATIONS } from '../../src/db/migrations';
import { seedDefaults } from '../../src/services/setupService';
import { openNodeDb } from '../helpers/nodeDb';
import { testCtx } from '../helpers/setup';

describe('migrations', () => {
  it('migrates an empty database to the latest version and is idempotent', () => {
    const db = openNodeDb();
    db.exec('PRAGMA foreign_keys = ON');
    expect(migrate(db)).toEqual({ from: 0, to: LATEST_SCHEMA_VERSION });
    expect(migrate(db)).toEqual({ from: LATEST_SCHEMA_VERSION, to: LATEST_SCHEMA_VERSION });
    expect(schemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);
  });

  it('refuses a database from a newer app version', () => {
    const db = openNodeDb();
    db.exec('PRAGMA user_version = 999');
    expect(() => migrate(db)).toThrow(/newer version/);
  });

  it('rolls back a failing migration completely', () => {
    const db = openNodeDb();
    migrate(db);
    const bad = [{ version: LATEST_SCHEMA_VERSION + 1, name: 'bad', sql: 'CREATE TABLE ok_table (x); SELECT * FROM missing_table;' }];
    expect(() => migrate(db, bad)).toThrow();
    expect(schemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);
    expect(db.get("SELECT name FROM sqlite_master WHERE name = 'ok_table'")).toBeNull();
  });
});

describe('seed defaults', () => {
  it('creates the Personal space, settings and categories once', () => {
    const ctx = testCtx();
    seedDefaults(ctx); // second run must not duplicate
    const count = (sql: string) => (ctx.db.get<{ n: number }>(sql))!.n;
    expect(count('SELECT count(*) n FROM spaces')).toBe(1);
    expect(count("SELECT count(*) n FROM categories WHERE kind = 'expense' AND parent_id IS NULL")).toBe(14);
    expect(count("SELECT count(*) n FROM categories WHERE kind = 'income'")).toBe(6);
    expect(count("SELECT count(*) n FROM categories WHERE name = 'College meals'")).toBe(1);
    const start = ctx.db.get<{ value_json: string }>("SELECT value_json FROM settings WHERE key = 'month_start_day'");
    expect(JSON.parse(start!.value_json)).toBe(1);
  });
});

describe('database constraints are a second line of defence', () => {
  it('rejects float money and transfers to the same account even if a service bug slipped through', () => {
    const ctx = testCtx();
    const now = ctx.now();
    ctx.db.run(
      "INSERT INTO accounts (id,name,type,opening_balance,opening_date,created_at,updated_at) VALUES ('A','A','bank',0,'2026-01-01',?,?)",
      [now, now],
    );
    const ins = (amount: number, to: string | null, type = 'transfer') =>
      ctx.db.run(
        `INSERT INTO transactions (id,type,date,amount,account_id,to_account_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)`,
        [ctx.newId(), type, '2026-10-01', amount, 'A', to, now, now],
      );
    expect(() => ins(10.5, null, 'income')).toThrow(/CHECK/);
    expect(() => ins(100, 'A')).toThrow(/CHECK/);
    expect(() => ins(-5, null, 'income')).toThrow(/CHECK/);
  });

  it('enforces foreign keys inside transactions', () => {
    const ctx = testCtx();
    const now = ctx.now();
    expect(() => ctx.db.transaction((tx) =>
        tx.run(
          `INSERT INTO transactions (id,type,date,amount,account_id,created_at,updated_at) VALUES (?,?,?,?,?,?,?)`,
          [ctx.newId(), 'income', '2026-10-01', 100, 'no-such-account', now, now],
        ),
      ),).toThrow(/FOREIGN KEY/);
  });
});

describe('0001 → 0002 (import batches)', () => {
  it('upgrades a v1 database with data, keeping every row and balance', () => {
    const db = openNodeDb();
    db.exec('PRAGMA foreign_keys = ON');
    migrate(db, MIGRATIONS.slice(0, 1));
    expect(schemaVersion(db)).toBe(1);
    const now = '2026-10-11T08:00:00.000Z';
    db.run("INSERT INTO spaces (id,name,is_personal,created_at,updated_at) VALUES ('personal','Personal',1,?,?)", [now, now]);
    db.run("INSERT INTO accounts (id,name,type,opening_balance,opening_date,created_at,updated_at) VALUES ('A','HDFC','bank',1000000,'2026-10-01',?,?)", [now, now]);
    db.run("INSERT INTO categories (id,kind,name,created_at,updated_at) VALUES ('C','expense','Food',?,?)", [now, now]);
    db.run("INSERT INTO transactions (id,type,date,amount,account_id,category_id,created_at,updated_at) VALUES ('T','expense','2026-10-05',8000,'A','C',?,?)", [now, now]);

    expect(migrate(db, MIGRATIONS.slice(0, 2))).toEqual({ from: 1, to: 2 });
    expect(db.get<{ n: number }>('SELECT count(*) n FROM transactions')!.n).toBe(1);
    expect(db.get<{ b: number }>("SELECT opening_balance - (SELECT sum(amount) FROM transactions) AS b FROM accounts")!.b).toBe(992_000);
    db.run("INSERT INTO import_batches (id,file_name,file_sha256,preset,row_count,created_at) VALUES ('B','a.csv','x','template',1,?)", [now]);
    expect(() => db.run("INSERT INTO import_batches (id,file_name,file_sha256,preset,row_count,created_at) VALUES ('B2','a.csv','x','template',-1,?)", [now])).toThrow(/CHECK/);
  });
});

describe('0002 → 0003 (minimum balance)', () => {
  it('upgrades a v2 database with data: every account gets no minimum, and balances are unchanged', () => {
    const db = openNodeDb();
    db.exec('PRAGMA foreign_keys = ON');
    migrate(db, MIGRATIONS.slice(0, 2));
    const now = '2026-10-11T08:00:00.000Z';
    db.run("INSERT INTO spaces (id,name,is_personal,created_at,updated_at) VALUES ('personal','Personal',1,?,?)", [now, now]);
    db.run("INSERT INTO accounts (id,name,type,opening_balance,opening_date,created_at,updated_at) VALUES ('A','HDFC','bank',1000000,'2026-10-01',?,?)", [now, now]);
    db.run("INSERT INTO categories (id,kind,name,created_at,updated_at) VALUES ('C','expense','Food',?,?)", [now, now]);
    db.run("INSERT INTO transactions (id,type,date,amount,account_id,category_id,created_at,updated_at) VALUES ('T','expense','2026-10-05',8000,'A','C',?,?)", [now, now]);

    expect(migrate(db)).toEqual({ from: 2, to: 3 });
    expect(db.get<{ m: number }>("SELECT min_balance AS m FROM accounts WHERE id = 'A'")!.m).toBe(0);
    expect(db.get<{ n: number }>('SELECT count(*) n FROM transactions')!.n).toBe(1);
    expect(db.get<{ b: number }>("SELECT opening_balance - (SELECT sum(amount) FROM transactions) AS b FROM accounts")!.b).toBe(992_000);
    db.run("UPDATE accounts SET min_balance = 50000 WHERE id = 'A'");
    expect(() => db.run("UPDATE accounts SET min_balance = -1 WHERE id = 'A'")).toThrow(/CHECK/);
    expect(() => db.run("UPDATE accounts SET min_balance = 10.5 WHERE id = 'A'")).toThrow(/CHECK/);
  });
});
