/**
 * People and money between you (spec §7): lending, borrowing, split bills, settling up and writing
 * off. Balances come from the ledger's per-person debt effects; nothing is stored as a running total.
 */
import { debtEffects, type TxType } from '../domain/ledger';
import type { ISODate } from '../domain/period';
import type { Db } from '../db/types';
import { listActivityByIds, type ActivityRow } from './activityQueries';
import { audit, NotFoundError, ValidationError, type Ctx } from './context';
import { createTx, loadLedger } from './transactionService';

export interface PersonRow {
  id: string;
  name: string;
  phone: string | null;
  note: string | null;
  archived_at: string | null;
}

export function getPerson(db: Db, id: string): PersonRow {
  const p = db.get<PersonRow>('SELECT id, name, phone, note, archived_at FROM people WHERE id = ?', [id]);
  if (!p) throw new NotFoundError('Person');
  return p;
}

/** Find a person by name (any case), or add them. Returns the id. */
export function ensurePerson(ctx: Ctx, name: string): string {
  const clean = name.trim().replace(/\s+/g, ' ');
  if (!clean) throw new ValidationError(['Enter a name']);
  if (clean.length > 40) throw new ValidationError(['Keep the name under 40 characters']);
  return ctx.db.transaction((db) => {
    const existing = db.get<{ id: string; archived_at: string | null }>('SELECT id, archived_at FROM people WHERE lower(name) = lower(?) ORDER BY archived_at IS NOT NULL LIMIT 1', [clean]);
    if (existing) {
      if (existing.archived_at) db.run('UPDATE people SET archived_at = NULL, updated_at = ? WHERE id = ?', [ctx.now(), existing.id]);
      return existing.id;
    }
    const id = ctx.newId();
    const now = ctx.now();
    db.run('INSERT INTO people (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)', [id, clean, now, now]);
    audit(db, ctx, 'person', id, 'create', null, { id, name: clean });
    return id;
  });
}

export function renamePerson(ctx: Ctx, id: string, name: string): void {
  const clean = name.trim().replace(/\s+/g, ' ');
  if (!clean) throw new ValidationError(['Enter a name']);
  ctx.db.transaction((db) => {
    const before = getPerson(db, id);
    const clash = db.get<{ id: string }>('SELECT id FROM people WHERE lower(name) = lower(?) AND id <> ?', [clean, id]);
    if (clash) throw new ValidationError([`There is already someone called ${clean}`]);
    db.run('UPDATE people SET name = ?, updated_at = ? WHERE id = ?', [clean, ctx.now(), id]);
    audit(db, ctx, 'person', id, 'update', before, getPerson(db, id));
  });
}

/** Archive: hidden from pickers, kept in history. Refused while money is still owed either way. */
export function setPersonArchived(ctx: Ctx, id: string, archived: boolean): void {
  ctx.db.transaction((db) => {
    const before = getPerson(db, id);
    if (archived && balanceWith(db, id) !== 0) throw new ValidationError(['Settle up or write off what’s owed before archiving']);
    db.run('UPDATE people SET archived_at = ?, updated_at = ? WHERE id = ?', [archived ? ctx.now() : null, ctx.now(), id]);
    audit(db, ctx, 'person', id, 'update', before, getPerson(db, id));
  });
}

// ---------------------------------------------------------------------------
// Balances and history
// ---------------------------------------------------------------------------

/** Per person: what they owe me (+) or I owe them (−), today, from every live row. */
export function balances(db: Db, asOf?: ISODate): Map<string, number> {
  const out = new Map<string, number>();
  for (const tx of loadLedger(db).txs) {
    if (asOf && tx.date > asOf) continue;
    for (const { personId, delta } of debtEffects(tx)) out.set(personId, (out.get(personId) ?? 0) + delta);
  }
  return out;
}

export function balanceWith(db: Db, personId: string): number {
  return balances(db).get(personId) ?? 0;
}

export interface PersonSummary extends PersonRow {
  /** + they owe me, − I owe them. */
  balance: number;
  lastActivity: string | null;
}

/** Everyone, those with money outstanding first (largest first), then by name. */
export function listPeople(db: Db, { includeArchived = false } = {}): PersonSummary[] {
  const bal = balances(db);
  const last = new Map(
    db
      .all<{ person_id: string; d: string }>(
        `SELECT person_id, max(date) AS d FROM (
           SELECT person_id, date FROM transactions WHERE deleted_at IS NULL AND person_id IS NOT NULL
           UNION ALL SELECT s.person_id, t.date FROM splits s JOIN transactions t ON t.id = s.transaction_id WHERE t.deleted_at IS NULL)
         GROUP BY person_id`,
      )
      .map((r) => [r.person_id, r.d]),
  );
  return db
    .all<PersonRow>(`SELECT id, name, phone, note, archived_at FROM people ${includeArchived ? '' : 'WHERE archived_at IS NULL'} ORDER BY name COLLATE NOCASE`)
    .map((p) => ({ ...p, balance: bal.get(p.id) ?? 0, lastActivity: last.get(p.id) ?? null }))
    .sort((a, b) => Number(b.balance !== 0) - Number(a.balance !== 0) || Math.abs(b.balance) - Math.abs(a.balance));
}

export interface PersonHistoryLine {
  row: ActivityRow;
  /** How this row changed what they owe (+) or I owe (−). */
  delta: number;
  /** Running balance after this row. */
  balance: number;
}

/** Every row involving a person, newest first, with its effect and the running balance. */
export function personHistory(db: Db, personId: string): PersonHistoryLine[] {
  const { txs } = loadLedger(db);
  const lines: { id: string; delta: number }[] = [];
  for (const tx of txs) {
    const delta = debtEffects(tx)
      .filter((e) => e.personId === personId)
      .reduce((s, e) => s + e.delta, 0);
    if (delta !== 0 || tx.personId === personId) lines.push({ id: tx.id, delta });
  }
  const rows = new Map(listActivityByIds(db, lines.map((l) => l.id)).map((r) => [r.id, r]));
  let running = 0;
  const out = lines.map((l) => ({ row: rows.get(l.id)!, delta: l.delta, balance: (running += l.delta) }));
  return out.reverse();
}

export interface OwedTotals {
  owedToMe: number;
  iOwe: number;
  people: number;
}

export function owedTotals(db: Db): OwedTotals {
  let owedToMe = 0;
  let iOwe = 0;
  let people = 0;
  for (const v of balances(db).values()) {
    if (v > 0) owedToMe += v;
    if (v < 0) iOwe -= v;
    if (v !== 0) people++;
  }
  return { owedToMe, iOwe, people };
}

// ---------------------------------------------------------------------------
// Recording money between you
// ---------------------------------------------------------------------------

export type DebtKind = Extract<TxType, 'lend' | 'borrow' | 'repay_in' | 'repay_out'>;

export interface DebtInput {
  id: string;
  kind: DebtKind;
  personId: string;
  amount: number;
  accountId: string;
  date: ISODate;
  description?: string | null;
}

/** Lent, borrowed, or a repayment either way. Repayments can't exceed what is owed in that direction. */
export function recordDebt(ctx: Ctx, input: DebtInput): void {
  ctx.db.transaction((db) => {
    getPerson(db, input.personId);
    const owed = balanceWith(db, input.personId);
    if (input.kind === 'repay_in' && input.amount > Math.max(0, owed))
      throw new ValidationError([owed > 0 ? `They owe you ${owed / 100}; record ${owed / 100} or less` : 'They don’t owe you anything right now']);
    if (input.kind === 'repay_out' && input.amount > Math.max(0, -owed))
      throw new ValidationError([owed < 0 ? `You owe ${-owed / 100}; record ${-owed / 100} or less` : 'You don’t owe them anything right now']);
    createTx(ctx, { id: input.id, type: input.kind, date: input.date, amount: input.amount, accountId: input.accountId, personId: input.personId, description: input.description ?? null });
  });
}

/** Settle up (fully or partly) in whichever direction money is owed. */
export function settleUp(ctx: Ctx, input: Omit<DebtInput, 'kind'>): DebtKind {
  const owed = balanceWith(ctx.db, input.personId);
  if (owed === 0) throw new ValidationError(['Nothing is owed either way']);
  const kind: DebtKind = owed > 0 ? 'repay_in' : 'repay_out';
  recordDebt(ctx, { ...input, kind });
  return kind;
}

/**
 * Write off money a friend won't pay back. It becomes your expense (as a gift, or as a bad debt) and
 * they no longer owe it. No cash moves.
 */
export function writeOff(ctx: Ctx, input: { id: string; personId: string; amount: number; date: ISODate; as: 'gift' | 'bad_debt' }): void {
  ctx.db.transaction((db) => {
    const owed = balanceWith(db, input.personId);
    if (owed <= 0) throw new ValidationError(['They don’t owe you anything to write off']);
    if (input.amount > owed) throw new ValidationError([`They owe you ${owed / 100}; write off ${owed / 100} or less`]);
    const categoryId = input.as === 'gift' ? categoryByName(db, 'Gifts') : ensureBadDebtCategory(ctx);
    createTx(ctx, { id: input.id, type: 'write_off', date: input.date, amount: input.amount, personId: input.personId, categoryId, accountId: null });
  });
}

function categoryByName(db: Db, name: string): string {
  const c = db.get<{ id: string }>("SELECT id FROM categories WHERE name = ? AND kind = 'expense' AND parent_id IS NULL", [name]);
  if (!c) throw new NotFoundError(`Category ${name}`);
  return c.id;
}

/** "Bad debt" isn't a default category; it's added the first time something is written off as one. */
function ensureBadDebtCategory(ctx: Ctx): string {
  const db = ctx.db;
  const existing = db.get<{ id: string }>("SELECT id FROM categories WHERE name = 'Bad debt' AND kind = 'expense' AND parent_id IS NULL");
  if (existing) return existing.id;
  const id = ctx.newId();
  const now = ctx.now();
  const order = db.get<{ n: number }>("SELECT coalesce(max(sort_order), 0) + 1 AS n FROM categories WHERE kind = 'expense'")!.n;
  db.run(
    "INSERT INTO categories (id, kind, name, icon, color, sort_order, is_essential_default, created_at, updated_at) VALUES (?, 'expense', 'Bad debt', 'person.crop.circle.badge.xmark', '#8A6F6F', ?, 0, ?, ?)",
    [id, order, now, now],
  );
  audit(db, ctx, 'category', id, 'create', null, { id, name: 'Bad debt' });
  return id;
}
