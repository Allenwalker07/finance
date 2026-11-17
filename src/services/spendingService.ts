/**
 * Spending accounts: the accounts you actually spend from (e.g. HDFC, not the SBI and cash you're
 * saving). When any are chosen, "Safe to spend today" comes from the money in them instead of the
 * monthly budget (domain/budget.ts `spendingAllowance`). Budgets and alerts are unaffected.
 */
import { spendingAllowance, type SpendingAllowance } from '../domain/budget';
import { periodFor, type ISODate } from '../domain/period';
import type { LedgerAccount } from '../domain/ledger';
import type { ReportTx } from '../domain/summary';
import type { Db } from '../db/types';
import { audit, ValidationError, type Ctx } from './context';
import { categoryInfo, startDay } from './ledgerQueries';
import { billsDue } from './recurringService';
import { getSetting, setSetting } from './setupService';

const KEY = 'spending_accounts';

/** The chosen accounts that are still open (an archived one drops out); empty means "use the budget". */
export function spendingAccountIds(db: Db): string[] {
  const saved = getSetting<string[]>(db, KEY, []);
  if (saved.length === 0) return [];
  const open = new Set(db.all<{ id: string }>('SELECT id FROM accounts WHERE archived_at IS NULL AND history_of IS NULL').map((a) => a.id));
  return saved.filter((id) => open.has(id));
}

export function setSpendingAccounts(ctx: Ctx, ids: string[]): void {
  const clean = [...new Set(ids)];
  ctx.db.transaction((db) => {
    const known = new Set(db.all<{ id: string }>('SELECT id FROM accounts WHERE archived_at IS NULL AND history_of IS NULL').map((a) => a.id));
    if (clean.some((id) => !known.has(id))) throw new ValidationError(['Choose open accounts only']);
    const before = getSetting<string[]>(db, KEY, []);
    setSetting(db, KEY, clean);
    audit(db, ctx, 'setting', KEY, 'update', before, clean);
  });
}

/** Today's safe-to-spend from the spending accounts, or null when none are chosen. */
export function getSpendingAllowance(db: Db, today: ISODate, ledger: { accounts: readonly LedgerAccount[]; txs: readonly ReportTx[] }): SpendingAllowance | null {
  const accountIds = spendingAccountIds(db);
  if (accountIds.length === 0) return null;
  const period = periodFor(today, startDay(db));
  const cats = categoryInfo(db);
  const bills = billsDue(db, accountIds, period).map(({ rule, due, amount }) => ({
    ruleId: rule.id,
    name: rule.template.payee || rule.template.description || (rule.template.categoryId && cats.get(rule.template.categoryId)?.name) || 'Recurring payment',
    due,
    amount,
  }));
  return spendingAllowance({ accountIds, accounts: ledger.accounts, txs: ledger.txs, bills, today, period });
}
