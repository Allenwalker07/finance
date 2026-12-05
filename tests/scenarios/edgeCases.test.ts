/**
 * The 25 named edge cases (spec §16B, as listed in PLAN.md Deliverable 9 "Scenario suite").
 * Each case is one named test, run through the services on SQLite where the app would, and read back
 * through the same ledger, report, plan, export and backup code the screens use.
 *
 * The spec's own §16B text isn't in the repository, so the numbering here follows the order of the
 * PLAN.md list (see docs/TRACEABILITY.md).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { zipSync, strToU8 } from 'fflate';

import { BACKUP_TABLES, createBackup, parseBackup, restoreBackup } from '../../src/backup/backup';
import { uuidv7 } from '../../src/db/ids';
import { dailyAllowance, PROJECTION_MIN_DAYS } from '../../src/domain/budget';
import { formatChangePct } from '../../src/domain/compare';
import { change, evaluateAmount, splitEvenly } from '../../src/domain/money';
import { addDays, nextPeriod, periodByKey, periodFor } from '../../src/domain/period';
import { equalSplit } from '../../src/domain/split';
import { exportReport } from '../../src/export/run';
import { SHEETS } from '../../src/export/reportWorkbook';
import { readRows } from '../../src/export/validate';
import { readXlsx } from '../../src/export/xlsxReader';
import { readImportFile } from '../../src/import/readGrid';
import { setAccountArchived, updateAccount } from '../../src/services/accountService';
import { saveBudgets } from '../../src/services/budgetService';
import { setCategoryArchived } from '../../src/services/categoryService';
import { makeCtx, PeriodClosedError } from '../../src/services/context';
import { loadDraft, saveDraft } from '../../src/services/entryService';
import { getHomeSummary } from '../../src/services/homeQueries';
import { commitImport, planImport } from '../../src/services/importService';
import { balanceWith, recordDebt, settleUp } from '../../src/services/peopleService';
import { closePeriod, reopenPeriod } from '../../src/services/periodService';
import { getPlan } from '../../src/services/planQueries';
import { createRule, runAutoPost } from '../../src/services/recurringService';
import { initDatabase } from '../../src/services/setupService';
import { createTx, deleteTx, getTx, restoreTx, rowToInput, updateTx } from '../../src/services/transactionService';
import { openNodeDb } from '../helpers/nodeDb';
import { world } from './world';

const NOW = '2026-11-02T10:00:00.000Z';
const enc = (s: string) => new TextEncoder().encode(s);

describe('§16B edge cases', () => {
  it('1. moving a transaction to another account moves its effect, and nothing else', () => {
    const w = world();
    const id = w.spend('2026-10-05', 12_000, w.hdfc);
    updateTx(w.ctx, id, { accountId: w.sbi });
    const { bal, sum } = w.totals();
    expect(bal.byAccount.get(w.hdfc)).toBe(1_000_000);
    expect(bal.byAccount.get(w.sbi)).toBe(500_000 - 12_000);
    expect([sum.expenses, sum.income, bal.combined]).toEqual([12_000, 0, 1_550_000 - 12_000]);
  });

  it('2. editing an old row changes that month and later balances, not earlier ones', () => {
    const w = world();
    const id = w.spend('2026-09-10', 10_000);
    w.spend('2026-10-10', 5_000);
    updateTx(w.ctx, id, { amount: 25_000 });
    const sep = w.totals('2026-09-01', '2026-09-30');
    const oct = w.totals('2026-10-01', '2026-10-31');
    expect(sep.sum.expenses).toBe(25_000);
    expect(oct.sum.expenses).toBe(5_000); // October's own figures don't move
    expect(oct.sum.openingCombined).toBe(1_550_000 - 25_000); // …but its opening balance does
    expect(w.totals('2026-09-01', '2026-09-30', '2026-09-09').bal.combined).toBe(1_550_000);
  });

  it('3. deleting and undoing restores every figure, and both steps are audited', () => {
    const w = world();
    const id = w.spend('2026-10-05', 8_000);
    const before = w.totals();
    deleteTx(w.ctx, id);
    expect(w.totals().sum.expenses).toBe(0);
    expect(getTx(w.ctx.db, id).deleted_at).not.toBeNull();
    restoreTx(w.ctx, id);
    expect(w.totals()).toEqual(before);
    expect(w.ctx.db.all<{ action: string }>("SELECT action FROM audit_log WHERE entity_id = ? ORDER BY at", [id]).map((a) => a.action)).toEqual(['create', 'delete', 'restore']);
  });

  it('4. backdating into the previous month; into a closed month only after reopening', () => {
    const w = world();
    w.spend('2026-10-05', 10_000);
    closePeriod(w.ctx, '2026-10', '2026-11-01');
    w.spend('2026-11-01', 1_000);
    expect(() => w.spend('2026-10-20', 4_000)).toThrow(PeriodClosedError);
    expect(w.totals().sum.expenses).toBe(10_000);

    reopenPeriod(w.ctx, '2026-10');
    w.spend('2026-10-20', 4_000);
    expect(w.totals().sum.expenses).toBe(14_000);
    expect(w.totals('2026-11-01', '2026-11-30').sum.openingCombined).toBe(1_550_000 - 14_000);
    expect(w.totals('2026-11-01', '2026-11-30').sum.expenses).toBe(1_000);
  });

  it('5. editing a transfer’s amount and accounts, then deleting it: never income or expense', () => {
    const w = world();
    const id = w.add({ type: 'transfer', date: '2026-10-04', amount: 300_000, accountId: w.hdfc, toAccountId: w.sbi });
    updateTx(w.ctx, id, { amount: 200_000, accountId: w.sbi, toAccountId: w.cash });
    let t = w.totals();
    expect([t.bal.byAccount.get(w.hdfc), t.bal.byAccount.get(w.sbi), t.bal.byAccount.get(w.cash)]).toEqual([1_000_000, 300_000, 250_000]);
    expect([t.sum.income, t.sum.expenses, t.sum.otherMovements, t.bal.combined]).toEqual([0, 0, 0, 1_550_000]);
    expect(w.count('SELECT count(*) n FROM transactions')).toBe(1); // one row per transfer
    deleteTx(w.ctx, id);
    t = w.totals();
    expect([t.bal.byAccount.get(w.sbi), t.bal.byAccount.get(w.cash), t.bal.combined]).toEqual([500_000, 50_000, 1_550_000]);
  });

  it('6. an empty month, an income-only month and an expenses-only month all add up', () => {
    const w = world();
    w.add({ type: 'income', date: '2026-11-03', amount: 500_000, accountId: w.sbi, categoryId: w.cat('Allowance') });
    w.spend('2026-12-03', 7_000);
    const shape = (key: string) => {
      const s = w.report(key, '2027-01-02').report.summary;
      expect(s.closingCombined - s.openingCombined).toBe(s.netCashFlow + s.otherMovements);
      return [s.income, s.expenses, s.netCashFlow, s.transactionCount];
    };
    expect(shape('2026-10')).toEqual([0, 0, 0, 0]);
    expect(shape('2026-11')).toEqual([500_000, 0, 500_000, 1]);
    expect(shape('2026-12')).toEqual([0, 7_000, -7_000, 1]);
  });

  it('7. over budget: allowance ₹0, "over by" shown, and the full spend still counted', () => {
    const w = world();
    saveBudgets(w.ctx, '2026-10', 'month', [{ scope: 'total', targetId: null, amount: 100_000 }]);
    w.spend('2026-10-05', 70_000);
    w.spend('2026-10-12', 50_000);
    const total = getPlan(w.ctx.db, '2026-10-20').total!;
    expect(total).toMatchObject({ amount: 100_000, spent: 120_000, left: -20_000 });
    expect(total.allowance).toMatchObject({ perDay: 0, overBy: 20_000, safeToday: 0 });
  });

  it('8. a negative balance is allowed and flows into every total', () => {
    const w = world();
    w.spend('2026-10-05', 80_000, w.cash);
    const { bal } = w.totals();
    expect(bal.byAccount.get(w.cash)).toBe(-30_000);
    expect(bal.combined).toBe(1_550_000 - 80_000);
    const home = getHomeSummary(w.ctx.db, '2026-10-20');
    expect(home.accounts.find((a) => a.id === w.cash)!.balance).toBe(-30_000);
    expect(home.combined).toBe(1_470_000);
  });

  it('9. changing an opening balance shifts every later balance, not income or expense', () => {
    const w = world();
    w.spend('2026-10-05', 10_000);
    updateAccount(w.ctx, w.hdfc, { openingBalance: 1_200_000 });
    const { bal, sum } = w.totals();
    expect(bal.byAccount.get(w.hdfc)).toBe(1_190_000);
    expect([sum.income, sum.expenses, sum.openingCombined]).toEqual([0, 10_000, 1_750_000]);
    expect(w.count("SELECT count(*) n FROM audit_log WHERE entity = 'account' AND entity_id = ? AND action = 'update'", [w.hdfc])).toBe(1);
  });

  it('10. archiving an account and a category leaves past reports unchanged', () => {
    const w = world();
    w.spend('2026-10-05', 12_000, w.cash, 'Stationery');
    w.add({ type: 'transfer', date: '2026-10-06', amount: 38_000, accountId: w.cash, toAccountId: w.hdfc });
    const before = w.report();
    setAccountArchived(w.ctx, w.cash, true);
    setCategoryArchived(w.ctx, w.cat('Stationery'), true);
    const after = w.report();
    expect(after.report).toEqual(before.report);
    expect(after.accounts.map((a) => [a.name, a.opening, a.closing])).toEqual(before.accounts.map((a) => [a.name, a.opening, a.closing]));
    const stationery = w.cat('Stationery');
    const line = after.report.categories.find((c) => c.categoryId === stationery || c.children.some((k) => k.categoryId === stationery));
    expect(line?.amount).toBe(12_000);
    expect(after.accounts.map((a) => a.name)).toContain('Cash');
  });

  it('11. two identical rows on the same day are both kept', () => {
    const w = world();
    w.spend('2026-10-05', 4_000);
    w.spend('2026-10-05', 4_000);
    expect(w.count('SELECT count(*) n FROM transactions WHERE deleted_at IS NULL')).toBe(2);
    expect(w.totals().sum.expenses).toBe(8_000);
  });

  it('12. exporting the same month twice gives identical rows and totals; only metadata differs', async () => {
    const w = world();
    w.spend('2026-10-05', 4_000);
    w.add({ type: 'income', date: '2026-10-01', amount: 500_000, accountId: w.sbi, categoryId: w.cat('Allowance') });
    w.add({ type: 'transfer', date: '2026-10-10', amount: 20_000, accountId: w.hdfc, toAccountId: w.cash });
    const a = await exportReport(w.ctx.db, '2026-10', '2026-11-02', NOW, '1.0.0');
    const b = await exportReport(w.ctx.db, '2026-10', '2026-11-03', '2026-11-03T09:30:00.000Z', '1.0.0');
    if (!a.ok || !b.ok) throw new Error('export failed');
    const rows = (bytes: Uint8Array) => readRows(readXlsx(bytes).sheet(SHEETS.tx)!).map((r) => r.cells);
    expect(rows(b.bytes)).toEqual(rows(a.bytes));
    expect(b.model.fingerprint).toBe(a.model.fingerprint);
    expect(b.model.generatedAt).not.toBe(a.model.generatedAt);
  });

  it('13. a backup restored on a new phone equals the original, table by table', () => {
    const w = world();
    const p = w.person('Rahul');
    w.spend('2026-10-05', 4_000);
    w.add({ type: 'lend', date: '2026-10-06', amount: 50_000, accountId: w.hdfc, personId: p });
    deleteTx(w.ctx, w.spend('2026-10-07', 999));
    const { bytes } = createBackup(w.ctx, '1.0.0');
    const dst = world().ctx; // a "new phone" that already has different data
    restoreBackup(dst, parseBackup(bytes));
    for (const t of BACKUP_TABLES.filter((t) => t !== 'audit_log'))
      expect([t, dst.db.all(`SELECT * FROM ${t} ORDER BY rowid`)]).toEqual([t, w.ctx.db.all(`SELECT * FROM ${t} ORDER BY rowid`)]);
  });

  it('14. importing the same file twice: the second import flags every row as a duplicate', async () => {
    const w = world();
    const csv = 'Date,Type,Amount,Account,To account,Category,Subcategory,Person,Description,Notes\n2026-10-03,expense,40,HDFC,,Snacks,,,Vending machine,\n2026-10-04,income,500,SBI,,Allowance,,,,\n';
    const plan = async () => {
      const r = await readImportFile(enc(csv));
      return planImport(w.ctx.db, r.sheet, { fileName: 'oct.csv', fileSha256: r.sha256 });
    };
    const first = await plan();
    expect(first.counts.ready).toBe(2);
    commitImport(w.ctx, first);
    const again = await plan();
    expect(again.counts).toMatchObject({ ready: 0, duplicate: 2 });
    expect(() => commitImport(w.ctx, again)).toThrow(/no rows ready/);
    expect(w.count('SELECT count(*) n FROM transactions')).toBe(2);
  });

  it('15. lend → partial repay → full repay: income stays ₹0 and the balance comes back', () => {
    const w = world();
    const rahul = w.person('Rahul');
    const income = () => w.totals().sum.income;
    recordDebt(w.ctx, { id: w.ctx.newId(), kind: 'lend', personId: rahul, amount: 100_000, accountId: w.hdfc, date: '2026-10-05' });
    expect([balanceWith(w.ctx.db, rahul), income(), w.totals().sum.expenses]).toEqual([100_000, 0, 0]);
    settleUp(w.ctx, { id: w.ctx.newId(), personId: rahul, amount: 40_000, accountId: w.hdfc, date: '2026-10-10' });
    expect([balanceWith(w.ctx.db, rahul), income()]).toEqual([60_000, 0]);
    settleUp(w.ctx, { id: w.ctx.newId(), personId: rahul, amount: 60_000, accountId: w.sbi, date: '2026-10-15' });
    const { bal, sum } = w.totals();
    expect([balanceWith(w.ctx.db, rahul), sum.income, sum.expenses, bal.combined]).toEqual([0, 0, 0, 1_550_000]);
  });

  it('16. ₹600 split three ways: my expense ₹200, receivable ₹400, then a friend settles', () => {
    const w = world();
    const [rahul, meera] = [w.person('Rahul'), w.person('Meera')];
    const plan = equalSplit(60_000, [rahul, meera]);
    w.add({ type: 'expense', date: '2026-10-12', amount: plan.amount, shareAmount: plan.shareAmount, accountId: w.hdfc, categoryId: w.cat('Taxi'), splits: plan.lines });
    let t = w.totals();
    expect([t.sum.expenses, t.bal.byAccount.get(w.hdfc), balanceWith(w.ctx.db, rahul) + balanceWith(w.ctx.db, meera)]).toEqual([20_000, 940_000, 40_000]);
    settleUp(w.ctx, { id: w.ctx.newId(), personId: rahul, amount: 20_000, accountId: w.hdfc, date: '2026-10-14' });
    t = w.totals();
    expect([t.sum.expenses, t.sum.income, t.bal.byAccount.get(w.hdfc), balanceWith(w.ctx.db, rahul), balanceWith(w.ctx.db, meera)]).toEqual([20_000, 0, 960_000, 0, 20_000]);
  });

  it('17. leap years and month boundaries: 29 Feb 2028, the 31st, and every start day', () => {
    expect(periodByKey('2028-02', 1)).toEqual({ key: '2028-02', start: '2028-02-01', end: '2028-02-29' });
    expect(periodByKey('2027-02', 1).end).toBe('2027-02-28');
    expect(periodFor('2026-10-31', 1).key).toBe('2026-10');
    expect(periodFor('2026-11-01', 1).key).toBe('2026-11');
    // Every start day: periods tile the calendar with no gaps or overlaps, through a leap February.
    for (const startDay of [1, 15, 28, 29, 30, 31]) {
      let p = periodFor('2027-01-01', startDay);
      while (p.start <= '2028-12-31') {
        const next = nextPeriod(p, startDay);
        expect([startDay, next.start]).toEqual([startDay, addDays(p.end, 1)]);
        expect(periodFor(p.end, startDay)).toEqual(p);
        p = next;
      }
    }
    // A row on the 31st counts in that month's report, not the next one's.
    const w = world();
    w.spend('2026-10-31', 3_100);
    expect([w.totals('2026-10-01', '2026-10-31').sum.expenses, w.totals('2026-11-01', '2026-11-30').sum.expenses]).toEqual([3_100, 0]);
  });

  it('18. running recurring generation twice gives exactly one row per due date', () => {
    const w = world();
    createRule(w.ctx, {
      template: { type: 'expense', amount: 29_900, accountId: w.hdfc, categoryId: w.cat('Mobile recharge'), payee: 'Jio' },
      recurrence: { freq: 'monthly', interval: 1, byDay: null, startDate: '2026-09-01', endDate: null },
      mode: 'auto_post',
      isSubscription: true,
    });
    expect(runAutoPost(w.ctx, '2026-10-26').created).toBe(2);
    expect(runAutoPost(w.ctx, '2026-10-26').created).toBe(0);
    const rows = w.ctx.db.all<{ recurring_due_date: string }>('SELECT recurring_due_date FROM transactions ORDER BY date');
    expect(rows.map((r) => r.recurring_due_date)).toEqual(['2026-09-01', '2026-10-01']);
    // The database itself refuses a second row for the same rule and due date (UNIQUE constraint).
    const posted = rowToInput(getTx(w.ctx.db, w.ctx.db.get<{ id: string }>('SELECT id FROM transactions LIMIT 1')!.id));
    expect(() => createTx(w.ctx, { ...posted, id: uuidv7() })).toThrow(/UNIQUE constraint failed: transactions.recurring_rule_id, transactions.recurring_due_date/);
    expect(w.count('SELECT count(*) n FROM transactions')).toBe(2);
  });

  it('19. a crash mid-transaction (a thrown error) leaves the database unchanged', () => {
    const w = world();
    w.spend('2026-10-05', 4_000);
    const snapshot = () => ({
      tx: w.ctx.db.all('SELECT * FROM transactions ORDER BY id'),
      acc: w.ctx.db.all('SELECT * FROM accounts ORDER BY id'),
      audit: w.count('SELECT count(*) n FROM audit_log'),
    });
    const before = snapshot();
    expect(() =>
      w.ctx.db.transaction((db) => {
        const c = { ...w.ctx, db };
        createTx(c, { id: w.ctx.newId(), type: 'expense', date: '2026-10-06', amount: 9_000, accountId: w.hdfc, categoryId: w.cat('Snacks') });
        updateAccount(c, w.sbi, { openingBalance: 1 });
        throw new Error('simulated crash');
      }),
    ).toThrow('simulated crash');
    expect(snapshot()).toEqual(before);
  });

  it('20. a corrupt or truncated backup or import is rejected with nothing committed', async () => {
    const src = world();
    src.spend('2026-10-05', 4_000);
    const { bytes } = createBackup(src.ctx, '1.0.0');
    const w = world();
    w.spend('2026-10-06', 1_234);
    const before = w.ctx.db.all('SELECT * FROM transactions');
    expect(() => restoreBackup(w.ctx, parseBackup(bytes.slice(0, bytes.length >> 1)))).toThrow();
    const flipped = bytes.slice();
    flipped[flipped.length >> 1] ^= 0xff;
    expect(() => restoreBackup(w.ctx, parseBackup(flipped))).toThrow();
    // An .xlsx cut short is refused before anything is planned.
    const xlsx = zipSync({ '[Content_Types].xml': strToU8('<Types/>'), 'xl/workbook.xml': strToU8('<workbook/>'.repeat(200)) });
    await expect(readImportFile(xlsx.slice(0, xlsx.length >> 1))).rejects.toThrow();
    expect(w.ctx.db.all('SELECT * FROM transactions')).toEqual(before);
  });

  it('21. an unsaved entry survives the app being killed and can be restored', () => {
    const dir = mkdtempSync(join(tmpdir(), 'finance-draft-'));
    try {
      const path = join(dir, 'finance.db');
      const open = () => {
        const db = openNodeDb(path);
        const ctx = makeCtx(db, { now: () => NOW });
        initDatabase(ctx);
        return { ctx, db };
      };
      const first = open();
      const form = { type: 'expense', expr: '120+45', categoryId: null, note: 'canteen' };
      saveDraft(first.db, 'entry', form, NOW);
      first.db.close(); // killed: no save, no cleanup
      const second = open();
      expect(loadDraft(second.db, 'entry')).toEqual({ value: form, updatedAt: NOW });
      second.db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('22. allowance: the ₹600 example, the last day, a negative remainder, a zero budget, no budget', () => {
    const w = world();
    w.spend('2026-10-05', 600_000);
    expect(getPlan(w.ctx.db, '2026-10-22').total!.allowance).toMatchObject({ daysLeft: 10, perDay: 60_000 });
    expect(getPlan(w.ctx.db, '2026-10-31').total!.allowance).toMatchObject({ daysLeft: 1, perDay: 600_000 });
    const period = periodByKey('2026-10', 1);
    expect(dailyAllowance({ budget: 100_000, spentBeforeToday: 130_000, spentToday: 0, today: '2026-10-20', period })).toMatchObject({ perDay: 0, overBy: 30_000 });
    expect(dailyAllowance({ budget: 0, spentBeforeToday: 0, spentToday: 500, today: '2026-10-20', period })).toMatchObject({ perDay: 0, safeToday: -500 });
    expect(getPlan(world({ monthlyBudget: null }).ctx.db, '2026-10-22').total).toBeNull();
  });

  it(`23. the month-end projection is suppressed below ${PROJECTION_MIN_DAYS} days of data`, () => {
    const w = world();
    for (let d = 1; d <= 7; d++) w.spend(`2026-10-0${d}`, 10_000);
    expect(getPlan(w.ctx.db, '2026-10-06').projection.ready).toBe(false);
    expect(getPlan(w.ctx.db, '2026-10-07').projection.ready).toBe(true);
  });

  it('24. a percent change from a zero base shows "n/a"', () => {
    expect(formatChangePct(change(0, 50_000))).toBe('n/a');
    expect(formatChangePct(change(0, 0))).toBe('—');
    expect(formatChangePct(change(40_000, 50_000))).toBe('+25%');
  });

  it('25. expression amounts: 120+45+30 = 19,500 paise, 0.1+0.2 = 30 paise exactly, 100/3 splits evenly', () => {
    expect(evaluateAmount('120+45+30')).toEqual({ ok: true, value: 19_500 });
    expect(evaluateAmount('0.1+0.2')).toEqual({ ok: true, value: 30 });
    expect(evaluateAmount('100/3')).toEqual({ ok: true, value: 3_333 }); // floored to the paisa
    const parts = splitEvenly(10_000, 3); // ₹100 shared by three

    expect(parts).toEqual([3_334, 3_333, 3_333]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(10_000);
  });
});
