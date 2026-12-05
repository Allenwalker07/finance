/**
 * Shared fixture for the scenario suite (PLAN.md Deliverable 9): a migrated in-memory database with
 * HDFC, SBI and a cash wallet, set up through onboarding like the app does, plus small helpers that
 * write only through the services.
 */
import { balances, summarize } from '../../src/domain/ledger';
import { completeOnboarding } from '../../src/services/onboardingService';
import { ensurePerson } from '../../src/services/peopleService';
import { getMonthReport } from '../../src/services/reportQueries';
import { createTx, loadLedger, type TxInput } from '../../src/services/transactionService';
import { categoryId, testCtx } from '../helpers/setup';

export type World = ReturnType<typeof world>;

export function world({ monthlyBudget = 1_200_000 as number | null } = {}) {
  const ctx = testCtx();
  completeOnboarding(ctx, {
    displayName: 'Alex',
    accounts: [
      { name: 'HDFC', type: 'bank', openingBalance: 1_000_000, openingDate: '2026-09-01' },
      { name: 'SBI', type: 'bank', openingBalance: 500_000, openingDate: '2026-09-01' },
      { name: 'Cash', type: 'cash', openingBalance: 50_000, openingDate: '2026-09-01' },
    ],
    monthlyBudget,
  });
  const acc = (n: string) => ctx.db.get<{ id: string }>('SELECT id FROM accounts WHERE name = ?', [n])!.id;
  const cat = (n: string) => categoryId(ctx, n);

  /** Saves one transaction through the service and moves the clock on, like a separate tap. */
  const add = (p: Omit<TxInput, 'id'>): string => {
    const id = ctx.newId();
    createTx(ctx, { id, ...p });
    ctx.tick();
    return id;
  };
  const spend = (date: string, amount: number, accountId = acc('HDFC'), category = 'Snacks') =>
    add({ type: 'expense', date, amount, accountId, categoryId: cat(category) });

  /** Balances and the month's summary, straight from the one ledger module. */
  const totals = (start = '2026-10-01', end = '2026-10-31', asOf?: string) => {
    const { accounts, txs } = loadLedger(ctx.db);
    return { bal: balances(accounts, txs, asOf), sum: summarize(accounts, txs, start, end) };
  };
  const report = (key = '2026-10', today = '2026-11-02') => getMonthReport(ctx.db, key, today);
  const count = (sql: string, params: (string | number)[] = []) => ctx.db.get<{ n: number }>(sql, params)!.n;
  const person = (name: string) => ensurePerson(ctx, name);

  return { ctx, hdfc: acc('HDFC'), sbi: acc('SBI'), cash: acc('Cash'), acc, cat, add, spend, totals, report, count, person };
}
