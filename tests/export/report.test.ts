import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import ExcelJS from 'exceljs';

import { buildDataWorkbook } from '../../src/export/dataWorkbook';
import { buildReportWorkbook, SHEETS } from '../../src/export/reportWorkbook';
import { exportData, exportReport } from '../../src/export/run';
import { readRows, validateData, validateReport } from '../../src/export/validate';
import { readXlsx } from '../../src/export/xlsxReader';
import { toPaise } from '../../src/export/xlsx';
import { saveBudgets } from '../../src/services/budgetService';
import { getDataModel, getReportModel } from '../../src/services/exportQueries';
import { changedSinceExport, recordReportExport } from '../../src/services/exportService';
import { completeOnboarding } from '../../src/services/onboardingService';
import { createTx, deleteTx } from '../../src/services/transactionService';
import { categoryId, testCtx } from '../helpers/setup';

const NOW = '2026-11-02T10:00:00.000Z';

function save(name: string, bytes: Uint8Array) {
  const out = process.env.EXPORT_XLSX_DIR;
  if (!out) return;
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, name), bytes);
}

/** October with every kind of row: splits, refunds, transfers, lending, an adjustment, an account opened mid-month. */
function october() {
  const ctx = testCtx();
  completeOnboarding(ctx, {
    displayName: 'Alex',
    accounts: [
      { name: 'HDFC', type: 'bank', openingBalance: 1_840_000, openingDate: '2026-09-01' },
      { name: 'SBI', type: 'bank', openingBalance: 650_050, openingDate: '2026-09-01' },
      { name: 'Cash', type: 'cash', openingBalance: 80_000, openingDate: '2026-10-10' },
    ],
    monthlyBudget: 1_200_000,
  });
  const acc = (n: string) => ctx.db.get<{ id: string }>('SELECT id FROM accounts WHERE name = ?', [n])!.id;
  const [hdfc, sbi, cash] = ['HDFC', 'SBI', 'Cash'].map(acc);
  ctx.db.run("INSERT INTO people (id, name, created_at, updated_at) VALUES ('p1', 'Rahul', ?, ?)", [NOW, NOW]);
  const cat = (n: string) => categoryId(ctx, n);
  saveBudgets(ctx, '2026-10', 'every', [{ scope: 'category', targetId: cat('Food & Dining'), amount: 450_000 }]);
  const add = (p: Record<string, unknown>) => {
    const id = ctx.newId();
    createTx(ctx, { id, ...p } as Parameters<typeof createTx>[1]);
    ctx.tick();
    return id;
  };
  const cats = ['Snacks', 'Cafes', 'Taxi', 'Bus', 'Groceries', 'Stationery', 'Movies', 'Medicines', 'Mobile recharge'];
  for (let d = 1; d <= 30; d++) {
    const date = `2026-10-${String(d).padStart(2, '0')}`;
    add({ type: 'expense', date, amount: 1_000 * d + 50, accountId: d % 3 ? hdfc : sbi, categoryId: cat(cats[d % cats.length]), payee: d % 5 ? null : 'Blinkit' });
    if (d % 7 === 0) add({ type: 'expense', date, amount: 60_000, shareAmount: 20_000, accountId: hdfc, categoryId: cat('Taxi') });
  }
  add({ type: 'expense', date: '2026-10-12', amount: 4_000, accountId: cash, categoryId: cat('Snacks'), isEssential: true });
  add({ type: 'income', date: '2026-10-01', amount: 500_000, accountId: sbi, categoryId: cat('Allowance'), payee: 'Dad' });
  add({ type: 'income', date: '2026-10-05', amount: 20_000, accountId: hdfc, categoryId: cat('Refunds & cashback'), description: 'Swiggy refund' });
  add({ type: 'transfer', date: '2026-10-10', amount: 200_000, accountId: hdfc, toAccountId: cash });
  add({ type: 'adjustment', date: '2026-10-14', amount: -1_550, accountId: hdfc, adjustmentReason: 'Bank charges I missed' });
  add({ type: 'lend', date: '2026-10-15', amount: 100_000, accountId: hdfc, personId: 'p1' });
  add({ type: 'repay_in', date: '2026-10-25', amount: 50_000, accountId: sbi, personId: 'p1' });
  add({ type: 'expense', date: '2026-09-28', amount: 99_900, accountId: hdfc, categoryId: cat('Clothing') });
  deleteTx(ctx, add({ type: 'expense', date: '2026-10-03', amount: 77_700, accountId: hdfc, categoryId: cat('Shopping') }));
  return { ctx, hdfc, sbi, cash };
}

async function sheet(bytes: Uint8Array, name: string) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  return wb.getWorksheet(name)!;
}

describe('Monthly Report workbook', () => {
  it('reads back to exactly the app’s figures', async () => {
    const { ctx } = october();
    const m = getReportModel(ctx.db, '2026-10', '2026-11-02', NOW, '1.0.0');
    const bytes = await buildReportWorkbook(m);
    save('Finance_2026-10_Report.xlsx', bytes);
    expect(Array.from(bytes.slice(0, 2))).toEqual([0x50, 0x4b]); // a real zip/xlsx, never CSV
    expect(await validateReport(bytes, m)).toEqual([]);
    expect(m.rows).toHaveLength(30 + 4 + 1 + 6);
    expect(m.debts).toEqual([expect.objectContaining({ name: 'Rahul', opening: 0, added: 100_000, settled: -50_000, outstanding: 50_000 })]);
  });

  it('one row per transfer, in the Transfer column only; refunds negative under Expense; my share for splits', async () => {
    const { ctx } = october();
    const m = getReportModel(ctx.db, '2026-10', '2026-11-02', NOW, '1.0.0');
    const rows = readRows(readXlsx(await buildReportWorkbook(m)).sheet(SHEETS.tx)!);
    const transfers = rows.filter((r) => r.type === 'transfer');
    expect(transfers).toHaveLength(1);
    expect(transfers[0].cells).toMatchObject({ Account: 'HDFC', 'To account': 'Cash', Transfer: 2_000, Income: 0, Expense: 0, 'Other movement': 0 });
    const refund = rows.find((r) => r.cells.Description === 'Swiggy refund')!;
    expect(refund.cells).toMatchObject({ Income: 0, Expense: -200 });
    const split = rows.find((r) => r.cells.Amount === 600)!;
    expect(split.cells).toMatchObject({ Expense: 200 });
    expect(rows.find((r) => r.type === 'lend')!.cells).toMatchObject({ Income: 0, Expense: 0, 'Other movement': -1_000 });
    expect(rows.every((r) => r.date instanceof Date)).toBe(true);
  });

  it('the validator catches a tampered file', async () => {
    const { ctx } = october();
    const m = getReportModel(ctx.db, '2026-10', '2026-11-02', NOW, '1.0.0');
    const wb = new ExcelJS.Workbook();
    const good = await buildReportWorkbook(m);
    await wb.xlsx.load(good.buffer.slice(good.byteOffset, good.byteOffset + good.byteLength) as ArrayBuffer);
    const tx = wb.getWorksheet(SHEETS.tx)!;
    tx.getRow(3).getCell(6).value = (tx.getRow(3).getCell(6).value as number) + 0.01; // one paisa on one expense
    tx.spliceRows(5, 1); // and one row lost
    const bad = new Uint8Array((await wb.xlsx.writeBuffer()) as ArrayBuffer);
    const problems = await validateReport(bad, m);
    expect(problems.map((p) => p.what)).toEqual(
      expect.arrayContaining(['Number of transactions', 'Transactions missing / unexpected', 'Expenses (sum of the Expense column)']),
    );
  });

  it('an empty month still exports and validates', async () => {
    const { ctx } = october();
    const m = getReportModel(ctx.db, '2026-12', '2026-12-05', NOW, '1.0.0');
    expect(m.rows).toEqual([]);
    const bytes = await buildReportWorkbook(m);
    expect(await validateReport(bytes, m)).toEqual([]);
    const cover = await sheet(bytes, SHEETS.cover);
    expect(cover.getCell('B21').value).toMatchObject({ result: '✔ OK' });
  });

  it('budget vs actual, daily rows for every day, and weeks that add up', async () => {
    const { ctx } = october();
    const m = getReportModel(ctx.db, '2026-10', '2026-11-02', NOW, '1.0.0');
    const bytes = await buildReportWorkbook(m);
    const daily = await sheet(bytes, SHEETS.daily);
    let days = 0;
    daily.eachRow((row, n) => {
      if (n > 3 && row.getCell(1).value instanceof Date) days++;
    });
    expect(days).toBe(31);
    expect(m.weeks.reduce((s, w) => s + w.expenses, 0)).toBe(m.report.summary.expenses);
    expect(m.weeks[0]).toMatchObject({ start: '2026-10-01', end: '2026-10-04' }); // 1 Oct 2026 is a Thursday
    const bva = await sheet(bytes, SHEETS.budget);
    const status: string[] = [];
    bva.eachRow((row, n) => {
      if (n > 3) status.push(`${row.getCell(1).value}: ${(row.getCell(7).value as ExcelJS.CellFormulaValue).result}`);
    });
    expect(status).toEqual(['Total spending: ✓ Under', 'Food & Dining: ✓ Under']);
  });

  it('remembers the last export and lists edits made since', async () => {
    const { ctx, hdfc } = october();
    const first = getReportModel(ctx.db, '2026-10', '2026-11-02', NOW, '1.0.0');
    ctx.db.run("INSERT INTO periods (period_key, start_date, end_date, last_export_at, last_export_fingerprint) VALUES ('2026-10', '2026-10-01', '2026-10-31', ?, ?)", [ctx.now(), first.fingerprint]);
    ctx.tick();
    createTx(ctx, { id: ctx.newId(), type: 'expense', date: '2026-10-20', amount: 9_900, accountId: hdfc, categoryId: categoryId(ctx, 'Snacks') });
    const again = getReportModel(ctx.db, '2026-10', '2026-11-02', NOW, '1.0.0');
    expect(again.fingerprint).not.toBe(first.fingerprint);
    expect(again.previousExport?.fingerprint).toBe(first.fingerprint);
    expect(again.edits.map((e) => e.summary)).toEqual(['create expense of ₹99.00 dated 2026-10-20']);
    expect(await validateReport(await buildReportWorkbook(again), again)).toEqual([]);
  });
});

describe('the mandatory ₹16,000 scenario, read back from a generated workbook', () => {
  it('A = ₹8,000, B = ₹8,000, combined ₹16,000; income ₹2,000, expenses ₹1,000; transfers add nothing', async () => {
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
    const m = getReportModel(ctx.db, '2026-10', '2026-10-31', NOW, '1.0.0');
    const bytes = await buildReportWorkbook(m);
    expect(await validateReport(bytes, m)).toEqual([]);

    const rows = readRows(readXlsx(bytes).sheet(SHEETS.tx)!);
    const sum = (c: string) => rows.reduce((s, r) => s + toPaise(r.cells[c]), 0);
    expect([sum('Income'), sum('Expense'), sum('Other movement')]).toEqual([200_000, 100_000, 0]);
    const accounts = await sheet(bytes, SHEETS.accounts);
    const closing = new Map<string, number>();
    accounts.eachRow((row, n) => {
      if (n > 3 && typeof row.getCell(11).value === 'number') closing.set(String(row.getCell(1).value), toPaise(row.getCell(11).value));
    });
    expect(Object.fromEntries(closing)).toEqual({ A: 800_000, B: 800_000 });
    const cover = await sheet(bytes, SHEETS.cover);
    expect(toPaise(cover.getCell('B19').value)).toBe(1_600_000);
    expect(toPaise(cover.getCell('B17').value)).toBe(0);
  });
});

describe('Data export', () => {
  it('all fields for a range, filtered by account and type, reads back exactly', async () => {
    const { ctx, hdfc } = october();
    const all = await exportData(ctx.db, { kind: 'all' }, {}, '2026-11-02', NOW, '1.0.0');
    expect(all.ok).toBe(true);
    expect(all.fileName).toBe('Finance_All_Data_2026-11-02.xlsx');
    expect(all.model.rows).toHaveLength(42); // September's row too; the deleted one never
    if (all.ok) save(all.fileName, all.bytes);

    const some = await exportData(ctx.db, { kind: 'range', start: '2026-10-01', end: '2026-10-15' }, { accountIds: [hdfc], types: ['expense'] }, '2026-11-02', NOW, '1.0.0');
    expect(some.ok).toBe(true);
    expect(some.fileName).toBe('Finance_2026-10-01_to_2026-10-15_Data.xlsx');
    expect(some.model.rows.every((r) => r.type === 'expense' && r.account === 'HDFC' && r.date <= '2026-10-15')).toBe(true);
    expect(some.model.rows.length).toBeGreaterThan(5);
  });

  it('refuses a tampered file', async () => {
    const { ctx } = october();
    const model = getDataModel(ctx.db, { kind: 'month', key: '2026-10' }, {}, NOW, '1.0.0');
    const bytes = await buildDataWorkbook({ ...model, rows: model.rows.slice(1) });
    expect((await validateData(bytes, model)).map((p) => p.what)).toContain('Number of transactions');
  });
});

describe('re-exporting', () => {
  it('an unchanged month gives the same rows and totals; a change is noticed with its edit count', async () => {
    const { ctx, hdfc } = october();
    const a = await exportReport(ctx.db, '2026-10', '2026-11-02', NOW, '1.0.0');
    const b = await exportReport(ctx.db, '2026-10', '2026-11-02', '2026-11-03T09:00:00.000Z', '1.0.0');
    if (!a.ok || !b.ok) throw new Error('export failed');
    const sheetValues = async (bytes: Uint8Array) => readRows(readXlsx(bytes).sheet(SHEETS.tx)!).map((r) => r.cells);
    expect(await sheetValues(b.bytes)).toEqual(await sheetValues(a.bytes));
    expect(b.model.fingerprint).toBe(a.model.fingerprint);

    expect(changedSinceExport(ctx, '2026-10')).toBeNull(); // never exported yet
    recordReportExport(ctx, '2026-10', a.model.fingerprint);
    expect(changedSinceExport(ctx, '2026-10')).toBeNull();
    ctx.tick();
    createTx(ctx, { id: ctx.newId(), type: 'expense', date: '2026-10-20', amount: 9_900, accountId: hdfc, categoryId: categoryId(ctx, 'Snacks') });
    ctx.tick();
    createTx(ctx, { id: ctx.newId(), type: 'expense', date: '2026-11-01', amount: 9_900, accountId: hdfc, categoryId: categoryId(ctx, 'Snacks') }); // another month
    expect(changedSinceExport(ctx, '2026-10')).toMatchObject({ edits: 1 });
    expect(ctx.db.get<{ n: number }>("SELECT count(*) AS n FROM audit_log WHERE entity = 'period'")!.n).toBe(1);
  });
});
