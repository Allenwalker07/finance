/**
 * Low-balance warning (v1.1; ACCOUNTING_RULES.md §6.4d).
 *
 * Walks each account forward from the end of today through the rows already recorded for later dates
 * and the recurring payments still to come, and reports the first day its balance would fall under its
 * floor: the account's minimum balance, or ₹0 when none is set. Nothing is stored; balances come from
 * `balanceAsOf`, the one place balances are worked out.
 */
import { accountEffects, balanceAsOf, type LedgerAccount, type LedgerTx } from './ledger';
import type { Paise } from './money';
import type { ISODate } from './period';

/** A recurring payment that hasn't happened yet, as it will move one account. */
export interface PlannedMove {
  /** The due date. A due date before today that was never recorded or skipped still counts, as today. */
  date: ISODate;
  accountId: string;
  /** Negative when money leaves the account. */
  delta: Paise;
  ruleId: string;
}

/** What made the balance go under the floor: a recorded future-dated row, or a recurring payment. */
export type LowBalanceCause = { kind: 'row'; txId: string; delta: Paise } | { kind: 'planned'; ruleId: string; delta: Paise };

export interface LowBalanceWarning {
  accountId: string;
  /** The minimum balance, or 0 when the account has none. */
  floor: Paise;
  /** Balance at the end of today (the `balance` figure `{ accountId, asOf: today }`). */
  start: Paise;
  /** True when the account is already under its floor today; then `date` is today and `cause` is null. */
  already: boolean;
  /** The first day it ends under the floor, and the balance then. */
  date: ISODate;
  balance: Paise;
  /** How far under the floor it is on that day. */
  short: Paise;
  cause: LowBalanceCause | null;
  /** Every change counted from today up to and including `date`, in the order applied. */
  steps: { date: ISODate; cause: LowBalanceCause }[];
}

/**
 * Warnings for the given accounts between today and `until` (inclusive), soonest first.
 * Within a day, money going out is applied before money coming in, so a bill and an income on the same
 * day can't hide a dip (design guess: we don't know which arrives first).
 */
export function lowBalanceForecast(
  accounts: readonly LedgerAccount[],
  txs: readonly LedgerTx[],
  planned: readonly PlannedMove[],
  today: ISODate,
  until: ISODate,
): LowBalanceWarning[] {
  const out: LowBalanceWarning[] = [];
  for (const a of accounts) {
    const floor = a.minBalance ?? 0;
    const start = balanceAsOf(a, txs, today);
    if (start < floor) {
      out.push({ accountId: a.id, floor, start, already: true, date: today, balance: start, short: floor - start, cause: null, steps: [] });
      continue;
    }
    const events: { date: ISODate; cause: LowBalanceCause }[] = [];
    for (const tx of txs) {
      if (tx.date <= today || tx.date > until) continue;
      for (const e of accountEffects(tx)) if (e.accountId === a.id && e.delta !== 0) events.push({ date: tx.date, cause: { kind: 'row', txId: tx.id, delta: e.delta } });
    }
    for (const p of planned) {
      if (p.accountId !== a.id || p.delta === 0 || p.date > until) continue;
      events.push({ date: p.date < today ? today : p.date, cause: { kind: 'planned', ruleId: p.ruleId, delta: p.delta } });
    }
    events.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : x.cause.delta - y.cause.delta));

    let bal = start;
    for (let i = 0; i < events.length; i++) {
      bal += events[i].cause.delta;
      // Judge a day by where it ends, after all of that day's money out has gone.
      const endOfDay = i + 1 === events.length || events[i + 1].date !== events[i].date || events[i + 1].cause.delta > 0;
      if (endOfDay && bal < floor) {
        let cause = events[i].cause;
        // Name the payment that pushed it over, not a smaller one that happened to come last.
        for (let j = i; j >= 0 && events[j].date === events[i].date && events[j].cause.delta < 0; j--) if (events[j].cause.delta < cause.delta) cause = events[j].cause;
        out.push({ accountId: a.id, floor, start, already: false, date: events[i].date, balance: bal, short: floor - bal, cause, steps: events.slice(0, i + 1) });
        break;
      }
    }
  }
  return out.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));
}

/**
 * What saving (or editing) one row would do to an account, for the "this leaves HDFC under its
 * minimum" prompt: the balance with every recorded row, before and after. Returns the account the row
 * takes below its floor, or null. Only warns when the row makes things worse (`after < before`).
 */
export function balanceAfterSaving(
  accounts: readonly LedgerAccount[],
  txs: readonly LedgerTx[],
  tx: LedgerTx,
): { accountId: string; before: Paise; after: Paise; floor: Paise } | null {
  const without = txs.filter((t) => t.id !== tx.id);
  const withIt = [...without, tx];
  for (const e of accountEffects(tx)) {
    if (e.delta >= 0) continue;
    const a = accounts.find((x) => x.id === e.accountId);
    if (!a) continue;
    const floor = a.minBalance ?? 0;
    const before = balanceAsOf(a, txs);
    const after = balanceAsOf(a, withIt);
    if (after < floor && after < before) return { accountId: a.id, before, after, floor };
  }
  return null;
}
