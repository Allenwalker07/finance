/**
 * The live transactions every balance and report is derived from, kept in memory between writes.
 *
 * Reloading all rows after every save cost ~200 ms at 10,000 rows on the phone, and Home alone did it
 * three times. Instead, temporary SQLite triggers (per connection, not part of the schema) log the
 * id of every transaction whose row or split lines change; the next read re-reads only those rows.
 * A category change, or a large change such as a restore, reloads everything.
 *
 * This caches rows, never results: every figure is still computed from these rows by
 * domain/ledger.ts (CLAUDE.md rule 5). The cache only advances on committed data: inside a
 * transaction, changes are overlaid on a copy, so a rollback can't leave anything stale behind.
 */
import type { IncomeClass, SplitLine, TxType } from '../domain/ledger';
import type { ReportTx } from '../domain/summary';
import type { Db } from '../db/types';

const TRACKING = `
CREATE TEMP TABLE IF NOT EXISTS ledger_changes (seq INTEGER PRIMARY KEY, tx_id TEXT);
CREATE TEMP TRIGGER IF NOT EXISTS ledger_tx_insert AFTER INSERT ON main.transactions BEGIN INSERT INTO ledger_changes (tx_id) VALUES (NEW.id); END;
CREATE TEMP TRIGGER IF NOT EXISTS ledger_tx_update AFTER UPDATE ON main.transactions BEGIN INSERT INTO ledger_changes (tx_id) VALUES (NEW.id); END;
CREATE TEMP TRIGGER IF NOT EXISTS ledger_tx_delete AFTER DELETE ON main.transactions BEGIN INSERT INTO ledger_changes (tx_id) VALUES (OLD.id); END;
CREATE TEMP TRIGGER IF NOT EXISTS ledger_split_insert AFTER INSERT ON main.splits BEGIN INSERT INTO ledger_changes (tx_id) VALUES (NEW.transaction_id); END;
CREATE TEMP TRIGGER IF NOT EXISTS ledger_split_update AFTER UPDATE ON main.splits BEGIN INSERT INTO ledger_changes (tx_id) VALUES (NEW.transaction_id), (OLD.transaction_id); END;
CREATE TEMP TRIGGER IF NOT EXISTS ledger_split_delete AFTER DELETE ON main.splits BEGIN INSERT INTO ledger_changes (tx_id) VALUES (OLD.transaction_id); END;
CREATE TEMP TRIGGER IF NOT EXISTS ledger_category_update AFTER UPDATE ON main.categories BEGIN INSERT INTO ledger_changes (tx_id) VALUES (NULL); END;
CREATE TEMP TRIGGER IF NOT EXISTS ledger_category_delete AFTER DELETE ON main.categories BEGIN INSERT INTO ledger_changes (tx_id) VALUES (NULL); END;
`;

/** Above this many changed rows a full reload is simpler and as fast. */
const FULL_RELOAD_AT = 300;

const SELECT = `
SELECT t.id, t.type, t.date, t.amount, t.share_amount, t.account_id, t.to_account_id, t.person_id,
  t.adjustment_reason, t.category_id, t.recurring_rule_id, t.created_at, c.parent_id,
  coalesce(c.income_class, p.income_class) AS income_class,
  coalesce(t.is_essential, c.is_essential_default, p.is_essential_default) AS essential
FROM transactions t
LEFT JOIN categories c ON c.id = t.category_id
LEFT JOIN categories p ON p.id = c.parent_id
WHERE t.deleted_at IS NULL`;

type Row = {
  id: string; type: TxType; date: string; amount: number; share_amount: number | null; account_id: string | null;
  to_account_id: string | null; person_id: string | null; adjustment_reason: string | null; category_id: string | null;
  recurring_rule_id: string | null; created_at: string; parent_id: string | null; income_class: IncomeClass | null; essential: number | null;
};

interface Snapshot {
  seq: number;
  txs: ReportTx[];
  /** Sort key of each row in `txs` (same order): date, then entry time, then id, as the SQL orders them. */
  keys: string[];
}

const tracked = new WeakSet<Db>();
const cache = new WeakMap<Db, Snapshot>();

/** Called once per connection, after migrations. */
export function installLedgerTracking(db: Db): void {
  db.exec(TRACKING);
  tracked.add(db);
}

const sortKey = (r: Row) => `${r.date}\u0000${r.created_at}\u0000${r.id}`;

function toTx(r: Row, splits: Map<string, SplitLine[]>): ReportTx {
  return {
    id: r.id, type: r.type, date: r.date, amount: r.amount, shareAmount: r.share_amount, accountId: r.account_id,
    toAccountId: r.to_account_id, personId: r.person_id, incomeClass: r.type === 'income' ? r.income_class : null,
    adjustmentReason: r.adjustment_reason, categoryId: r.category_id, topCategoryId: r.parent_id ?? r.category_id,
    essential: r.essential == null ? null : r.essential === 1, recurring: r.recurring_rule_id != null, splits: splits.get(r.id),
  };
}

function splitsFor(db: Db, ids: readonly string[] | null): Map<string, SplitLine[]> {
  const out = new Map<string, SplitLine[]>();
  const rows = db.all<SplitLine & { transaction_id: string }>(
    `SELECT s.transaction_id, s.person_id AS personId, s.amount, s.direction FROM splits s
     JOIN transactions t ON t.id = s.transaction_id WHERE t.deleted_at IS NULL
     ${ids ? `AND s.transaction_id IN (${ids.map(() => '?').join(',')})` : ''} ORDER BY s.rowid`,
    ids ? [...ids] : [],
  );
  for (const { transaction_id, ...line } of rows) {
    if (!out.has(transaction_id)) out.set(transaction_id, []);
    out.get(transaction_id)!.push(line);
  }
  return out;
}

function fullLoad(db: Db, seq: number): Snapshot {
  const rows = db.all<Row>(`${SELECT} ORDER BY t.date, t.created_at, t.id`);
  const splits = splitsFor(db, null);
  return { seq, txs: rows.map((r) => toTx(r, splits)), keys: rows.map(sortKey) };
}

/** `base` with the given ids re-read from the database (removed if deleted), still in order. */
function merge(db: Db, base: Snapshot, ids: string[], seq: number): Snapshot {
  const changed = new Set(ids);
  const txs: ReportTx[] = [];
  const keys: string[] = [];
  base.txs.forEach((t, i) => {
    if (!changed.has(t.id)) {
      txs.push(t);
      keys.push(base.keys[i]);
    }
  });
  const rows = db.all<Row>(`${SELECT} AND t.id IN (${ids.map(() => '?').join(',')})`, ids);
  const splits = splitsFor(db, ids);
  for (const r of rows) {
    const k = sortKey(r);
    let lo = 0;
    let hi = keys.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (keys[mid] < k) lo = mid + 1;
      else hi = mid;
    }
    txs.splice(lo, 0, toTx(r, splits));
    keys.splice(lo, 0, k);
  }
  return { seq, txs, keys };
}

/** Every live transaction, oldest first. Treat the result as read-only: it's shared until the next write. */
export function liveTransactions(db: Db): ReportTx[] {
  if (!tracked.has(db)) return fullLoad(db, 0).txs;
  const seq = db.get<{ s: number }>('SELECT coalesce(max(seq), 0) AS s FROM temp.ledger_changes')!.s;
  const base = cache.get(db);
  if (base && base.seq === seq) return base.txs;
  let next: Snapshot;
  if (!base) next = fullLoad(db, seq);
  else {
    const changes = db.all<{ tx_id: string | null }>('SELECT tx_id FROM temp.ledger_changes WHERE seq > ?', [base.seq]);
    const ids = [...new Set(changes.map((c) => c.tx_id))];
    next = ids.includes(null) || ids.length > FULL_RELOAD_AT ? fullLoad(db, seq) : merge(db, base, ids as string[], seq);
  }
  // Inside a transaction the rows may still be rolled back: use them, but don't keep them.
  // The log itself is never trimmed here: a read must not write (every write re-renders the screens).
  if (!db.inTransaction()) cache.set(db, next);
  return next.txs;
}
