import { uuidv7 } from '../db/ids';
import type { Db } from '../db/types';

/** Everything a service needs; injected so tests control time and ids. */
export interface Ctx {
  db: Db;
  /** Current instant as an ISO-8601 UTC string. */
  now: () => string;
  newId: () => string;
}

export function makeCtx(db: Db, overrides: Partial<Omit<Ctx, 'db'>> = {}): Ctx {
  return { db, now: () => new Date().toISOString(), newId: () => uuidv7(), ...overrides };
}

/** A user-facing validation failure. `errors` are readable sentences. */
export class ValidationError extends Error {
  constructor(public errors: string[]) {
    super(errors.join(' '));
    this.name = 'ValidationError';
  }
}

export class NotFoundError extends Error {
  constructor(what: string) {
    super(`${what} not found`);
    this.name = 'NotFoundError';
  }
}

/** Raised when editing a month that has been closed; the UI offers "Reopen month". */
export class PeriodClosedError extends Error {
  constructor(public periodKey: string) {
    super(`${periodKey} is closed. Reopen it to make changes.`);
    this.name = 'PeriodClosedError';
  }
}

export function audit(
  db: Db,
  ctx: Ctx,
  entity: string,
  entityId: string,
  action: 'create' | 'update' | 'delete' | 'restore' | 'purge' | 'reopen' | 'close',
  before: unknown,
  after: unknown,
): void {
  db.run(
    'INSERT INTO audit_log (id, entity, entity_id, action, before_json, after_json, at) VALUES (?,?,?,?,?,?,?)',
    [ctx.newId(), entity, entityId, action, before == null ? null : JSON.stringify(before), after == null ? null : JSON.stringify(after), ctx.now()],
  );
}
