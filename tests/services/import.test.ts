import { readImportFile } from '../../src/import/readGrid';
import { TEMPLATE_CSV } from '../../src/import/template';
import { listActivity } from '../../src/services/activityQueries';
import { completeOnboarding } from '../../src/services/onboardingService';
import { commitImport, listImports, planImport, undoImport, type ImportPlan } from '../../src/services/importService';
import { getDrillDown, getMonthReport } from '../../src/services/reportQueries';
import { getHomeSummary } from '../../src/services/homeQueries';
import { createTx } from '../../src/services/transactionService';
import { categoryId, testCtx } from '../helpers/setup';

const enc = (s: string) => new TextEncoder().encode(s);

function setup() {
  const ctx = testCtx();
  completeOnboarding(ctx, {
    displayName: 'Alex',
    accounts: [
      { name: 'HDFC', type: 'bank', openingBalance: 1_840_000, openingDate: '2026-10-01' },
      { name: 'Cash', type: 'cash', openingBalance: 80_000, openingDate: '2026-10-01' },
    ],
    monthlyBudget: 1_200_000,
  });
  const id = (name: string) => ctx.db.get<{ id: string }>('SELECT id FROM accounts WHERE name = ?', [name])!.id;
  return { ctx, hdfc: id('HDFC'), cash: id('Cash') };
}

async function plan(ctx: ReturnType<typeof setup>['ctx'], bytes: Uint8Array, fileName = 'file.csv', extra = {}): Promise<ImportPlan> {
  const r = await readImportFile(bytes);
  return planImport(ctx.db, r.sheet, { fileName, fileSha256: r.sha256, ...extra });
}

const SHEET = `DATE,PLACE,AMOUNT,ACCOUNT,CATEGORY
01/04/26,CORNERBAKERY,10,HDFC  1234,BAKERY
01/04/26,CORNERBAKERY,10,HDFC  1234,UNKNOWN
02/04/26,JUSTVEND PRIVATE LIMITED,40,HDFC  1234,VENDING MACHINE
12/04/26,PRIYA.N2000@OKAXIS,220,HDFC  1234,CREDIT
13/04/26,KARAN.M30@OKAXIS,,HDFC  1234,CREDIT
14/04/26,RAPIDO,90,HDFC  1234,TAXI SPLIT
05/10/26,THIRD WAVE,180,HDFC  1234,COFFEE
TOTAL,,550,,`;

describe('import: expense-sheet preset', () => {
  it('plans every row with categories, suggestions, history routing and the file-total check', async () => {
    const { ctx, hdfc } = setup();
    const p = await plan(ctx, enc(SHEET));
    expect(p.preset).toBe('expense-sheet');
    expect(p.rows).toHaveLength(7);
    expect(p.counts).toEqual({ ready: 6, duplicate: 0, error: 1, skipped: 0 });
    expect(p.rows[4].errors).toEqual(['Amount is missing']);
    expect(p.sourceAccounts).toEqual([expect.objectContaining({ key: 'HDFC  1234', accountId: hdfc, guessed: true, historyCount: 5 })]);

    const snacks = categoryId(ctx, 'Snacks');
    expect(p.rows[0]).toMatchObject({ kind: 'expense', categoryId: snacks, categoryReason: 'mapped', intoHistory: true });
    // UNKNOWN learns from the BAKERY row for the same payee in this file.
    expect(p.rows[1]).toMatchObject({ categoryId: snacks, categoryReason: 'suggested', suggestion: { count: 1, total: 1 } });
    expect(p.rows[3]).toMatchObject({ kind: 'income', categoryId: categoryId(ctx, 'Refunds & cashback') });
    expect(p.rows[5]).toMatchObject({ categoryId: categoryId(ctx, 'Taxi'), tags: ['split'] });
    expect(p.rows[6]).toMatchObject({ intoHistory: false, accountId: hdfc }); // on/after HDFC's opening date
    expect(p.ready).toMatchObject({ count: 6, expenses: 33_000, moneyIn: 22_000, history: 5, suggested: 1 });
    expect(p.totalCheck).toEqual({ kind: 'match', total: 55_000 });
  });

  it('commits atomically; history rows count in their month but never change today’s balance', async () => {
    const { ctx, hdfc } = setup();
    const before = getHomeSummary(ctx.db, '2026-10-16');
    const { created } = commitImport(ctx, await plan(ctx, enc(SHEET)));
    expect(created).toBe(6);

    const after = getHomeSummary(ctx.db, '2026-10-16');
    // Only the October row (on/after the opening date) touches the real account.
    expect(after.combined).toBe(before.combined - 18_000);
    const history = ctx.db.get<{ id: string; name: string; include_in_total: number; archived_at: string | null; opening_date: string }>(
      'SELECT * FROM accounts WHERE history_of = ?',
      [hdfc],
    )!;
    expect(history).toMatchObject({ name: 'HDFC · history', include_in_total: 0, opening_date: '2026-04-01' });
    expect(history.archived_at).not.toBeNull();

    const april = getMonthReport(ctx.db, '2026-04', '2026-10-16');
    expect(april.report.summary).toMatchObject({ income: 0, expenses: 15_000 - 22_000, openingCombined: 0, closingCombined: 0 });
    expect(april.report.summary.otherBreakdown).toEqual({ excludedAccounts: -7_000 });
    expect(getDrillDown(ctx.db, { kind: 'expenses', start: '2026-04-01', end: '2026-04-30' }).total).toBe(-7_000);
    const taxi = listActivity(ctx.db, { search: 'split' });
    expect(taxi.map((r) => r.payee)).toEqual(['RAPIDO']); // found by its tag
  });

  it('importing the same file twice flags every row as a duplicate', async () => {
    const { ctx } = setup();
    commitImport(ctx, await plan(ctx, enc(SHEET), 'april.csv'));
    const again = await plan(ctx, enc(SHEET), 'april.csv');
    expect(again.counts).toEqual({ ready: 0, duplicate: 6, error: 1, skipped: 0 });
    expect(again.previousImport).toMatchObject({ fileName: 'april.csv' });
    expect(() => commitImport(ctx, again)).toThrow(/no rows ready/);
    const forced = await plan(ctx, enc(SHEET), 'april.csv', { includeDuplicates: true });
    expect(forced.counts.ready).toBe(6);
  });

  it('honours overrides: a category can be remapped or skipped, an account chosen', async () => {
    const { ctx, cash } = setup();
    const p = await plan(ctx, enc(SHEET), 'f.csv', {
      accounts: { 'HDFC  1234': cash },
      categories: { CREDIT: { kind: 'skip' }, BAKERY: { kind: 'expense', categoryId: categoryId(ctx, 'Food & Dining') } },
    });
    expect(p.counts).toMatchObject({ ready: 5, skipped: 1 });
    expect(p.rows[0]).toMatchObject({ accountId: cash, categoryId: categoryId(ctx, 'Food & Dining') });
  });

  it('undo removes the whole import into Recently deleted', async () => {
    const { ctx } = setup();
    const { batchId } = commitImport(ctx, await plan(ctx, enc(SHEET)));
    expect(undoImport(ctx, batchId)).toBe(6);
    expect(listActivity(ctx.db)).toHaveLength(0);
    expect(listActivity(ctx.db, { deleted: true })).toHaveLength(6);
    expect(listImports(ctx.db)[0]).toMatchObject({ live: 0 });
    expect(listImports(ctx.db)[0].undone_at).not.toBeNull();
    // A later import of the same file is no longer a duplicate.
    expect((await plan(ctx, enc(SHEET))).counts.ready).toBe(6);
  });

  it('a row the services reject rolls back the entire import', async () => {
    const { ctx } = setup();
    const p = await plan(ctx, enc(SHEET));
    p.rows[2].row.amount = -5; // simulate a corrupted plan
    expect(() => commitImport(ctx, p)).toThrow();
    expect(ctx.db.get<{ n: number }>('SELECT count(*) n FROM transactions')!.n).toBe(0);
    expect(ctx.db.get<{ n: number }>('SELECT count(*) n FROM import_batches')!.n).toBe(0);
    expect(ctx.db.get<{ n: number }>("SELECT count(*) n FROM accounts WHERE history_of IS NOT NULL")!.n).toBe(0);
  });

  it('learns from existing history for unknown rows', async () => {
    const { ctx, hdfc } = setup();
    const cafes = categoryId(ctx, 'Cafes');
    for (const d of ['2026-10-02', '2026-10-03'])
      createTx(ctx, { id: ctx.newId(), type: 'expense', date: d, amount: 15_000, accountId: hdfc, categoryId: cafes, payee: 'Third Wave' });
    const p = await plan(ctx, enc('DATE,PLACE,AMOUNT,CATEGORY\n06/10/26,THIRD  WAVE,200,UNKNOWN'));
    expect(p.rows[0]).toMatchObject({ categoryId: cafes, categoryReason: 'suggested', suggestion: { count: 2, total: 2 } });
  });
});

describe('import: template', () => {
  it('imports expenses, income and transfers by category name', async () => {
    const { ctx, hdfc, cash } = setup();
    const csv =
      'date,type,amount,account,to account,category,subcategory,payee,note,tags\n' +
      '2026-10-02,expense,80,HDFC,,Food & Dining,Cafes,Third Wave,,coffee\n' +
      '2026-10-03,income,5000,HDFC,,Allowance,,,,\n' +
      '2026-10-04,transfer,500,HDFC,Cash,,,,ATM,\n' +
      '2026-10-05,expense,40,Cash,,Nonexistent,,,,\n';
    const p = await plan(ctx, enc(csv));
    expect(p.preset).toBe('template');
    expect(p.counts.ready).toBe(4);
    expect(p.rows[2]).toMatchObject({ kind: 'transfer', accountId: hdfc, toAccountId: cash });
    expect(p.rows[3]).toMatchObject({ categoryId: categoryId(ctx, 'Uncategorised'), categoryReason: 'fallback' });
    expect(p.sources.find((s) => s.label === 'Nonexistent')?.note).toBe('No expense category called "Nonexistent"');
    commitImport(ctx, p);
    const h = getHomeSummary(ctx.db, '2026-10-16');
    expect([h.income, h.expenses]).toEqual([500_000, 12_000]);
    expect(h.combined).toBe(1_840_000 + 80_000 + 500_000 - 12_000);
  });
});

describe('the shared template', () => {
  it('imports cleanly as written', async () => {
    const { ctx } = setup();
    const p = await plan(ctx, enc(TEMPLATE_CSV), 'Finance_Import_Template.csv');
    expect(p.preset).toBe('template');
    expect(p.counts).toEqual({ ready: 4, duplicate: 0, error: 0, skipped: 0 });
    expect(p.rows.every((r) => r.categoryReason === 'mapped' || r.kind === 'transfer')).toBe(true);
  });
});
