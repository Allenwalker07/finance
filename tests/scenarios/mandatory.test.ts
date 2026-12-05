/**
 * The mandatory scenario (PLAN.md Deliverable 9), asserted at every layer: the pure domain functions,
 * the services on SQLite, the Home screen's data, and a generated Monthly Report read back from the file.
 *
 * A opens at ₹10,000 and B at ₹5,000. Income ₹2,000 into A, an expense of ₹1,000 from A, a transfer
 * of ₹3,000 from A to B. Expected: A = ₹8,000, B = ₹8,000, combined ₹16,000, income ₹2,000,
 * expenses ₹1,000, net ₹1,000, other movements 0, and the transfer adds nothing to income or expense.
 */
import { balances, expenseOf, incomeOf, summarize, type LedgerAccount, type LedgerTx } from '../../src/domain/ledger';
import { SHEETS, buildReportWorkbook } from '../../src/export/reportWorkbook';
import { readRows, validateReport } from '../../src/export/validate';
import { readXlsx } from '../../src/export/xlsxReader';
import { toPaise } from '../../src/export/xlsx';
import { getReportModel } from '../../src/services/exportQueries';
import { getHomeSummary } from '../../src/services/homeQueries';
import { completeOnboarding } from '../../src/services/onboardingService';
import { createTx, loadLedger } from '../../src/services/transactionService';
import { categoryId, testCtx } from '../helpers/setup';

const EXPECTED = { a: 800_000, b: 800_000, combined: 1_600_000, income: 200_000, expenses: 100_000, net: 100_000, other: 0 };

function database() {
  const ctx = testCtx();
  completeOnboarding(ctx, {
    displayName: '',
    accounts: [
      { name: 'A', type: 'bank', openingBalance: 1_000_000, openingDate: '2026-09-01' },
      { name: 'B', type: 'bank', openingBalance: 500_000, openingDate: '2026-09-01' },
    ],
    monthlyBudget: null,
  });
  const [a, b] = ['A', 'B'].map((n) => ctx.db.get<{ id: string }>('SELECT id FROM accounts WHERE name = ?', [n])!.id);
  createTx(ctx, { id: ctx.newId(), type: 'income', date: '2026-10-02', amount: 200_000, accountId: a, categoryId: categoryId(ctx, 'Allowance') });
  createTx(ctx, { id: ctx.newId(), type: 'expense', date: '2026-10-03', amount: 100_000, accountId: a, categoryId: categoryId(ctx, 'Snacks') });
  createTx(ctx, { id: ctx.newId(), type: 'transfer', date: '2026-10-04', amount: 300_000, accountId: a, toAccountId: b });
  return { ctx, a, b };
}

describe('mandatory scenario', () => {
  it('domain: the ledger functions on plain rows', () => {
    const accounts: LedgerAccount[] = [
      { id: 'A', openingBalance: 1_000_000, openingDate: '2026-09-01', includeInTotal: true },
      { id: 'B', openingBalance: 500_000, openingDate: '2026-09-01', includeInTotal: true },
    ];
    const base = { shareAmount: null, toAccountId: null, incomeClass: null } as const;
    const txs: LedgerTx[] = [
      { ...base, id: '1', type: 'income', date: '2026-10-02', amount: 200_000, accountId: 'A', incomeClass: 'allowance' },
      { ...base, id: '2', type: 'expense', date: '2026-10-03', amount: 100_000, accountId: 'A' },
      { ...base, id: '3', type: 'transfer', date: '2026-10-04', amount: 300_000, accountId: 'A', toAccountId: 'B' },
    ];
    const bal = balances(accounts, txs);
    const sum = summarize(accounts, txs, '2026-10-01', '2026-10-31');
    expect([bal.byAccount.get('A'), bal.byAccount.get('B'), bal.combined]).toEqual([EXPECTED.a, EXPECTED.b, EXPECTED.combined]);
    expect([sum.income, sum.expenses, sum.netCashFlow, sum.otherMovements]).toEqual([EXPECTED.income, EXPECTED.expenses, EXPECTED.net, EXPECTED.other]);
    expect([incomeOf(txs[2]), expenseOf(txs[2])]).toEqual([0, 0]);
  });

  it('services: the same figures from rows saved in SQLite', () => {
    const { ctx, a, b } = database();
    const { accounts, txs } = loadLedger(ctx.db);
    const bal = balances(accounts, txs);
    const sum = summarize(accounts, txs, '2026-10-01', '2026-10-31');
    expect([bal.byAccount.get(a), bal.byAccount.get(b), bal.combined]).toEqual([EXPECTED.a, EXPECTED.b, EXPECTED.combined]);
    expect([sum.income, sum.expenses, sum.netCashFlow, sum.otherMovements, sum.transactionCount]).toEqual([EXPECTED.income, EXPECTED.expenses, EXPECTED.net, EXPECTED.other, 3]);
    expect(ctx.db.get<{ n: number }>("SELECT count(*) n FROM transactions WHERE type = 'transfer'")!.n).toBe(1);
  });

  it('dashboard: Home shows the same figures', () => {
    const { ctx, a, b } = database();
    const home = getHomeSummary(ctx.db, '2026-10-20');
    const byId = new Map(home.accounts.map((x) => [x.id, x.balance]));
    expect([byId.get(a), byId.get(b), home.combined]).toEqual([EXPECTED.a, EXPECTED.b, EXPECTED.combined]);
    expect([home.income, home.expenses, home.netCashFlow]).toEqual([EXPECTED.income, EXPECTED.expenses, EXPECTED.net]);
  });

  it('workbook: a generated Monthly Report reads back to the same figures', async () => {
    const { ctx } = database();
    const model = getReportModel(ctx.db, '2026-10', '2026-10-31', '2026-11-02T10:00:00.000Z', '1.0.0');
    const bytes = await buildReportWorkbook(model);
    expect(await validateReport(bytes, model)).toEqual([]);
    const rows = readRows(readXlsx(bytes).sheet(SHEETS.tx)!);
    const total = (c: string) => rows.reduce((s, r) => s + toPaise(r.cells[c]), 0);
    expect([total('Income'), total('Expense'), total('Other movement')]).toEqual([EXPECTED.income, EXPECTED.expenses, EXPECTED.other]);
    expect(rows.filter((r) => toPaise(r.cells['Transfer']) !== 0)).toHaveLength(1);
  });
});
