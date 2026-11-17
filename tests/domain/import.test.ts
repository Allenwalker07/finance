import { compareReports, formatChangePct } from '../../src/domain/compare';
import { parseCsv } from '../../src/domain/csv';
import {
  checkFileTotal,
  duplicateKey,
  markDuplicates,
  parseImportAmount,
  parseImportDate,
  parseSheet,
  ruleForSourceCategory,
  type Grid,
} from '../../src/domain/importer';
import { buildReport, type ReportTx } from '../../src/domain/summary';
import { normalizePayee, pickSuggestion, suggestionReason } from '../../src/domain/suggest';

describe('csv', () => {
  it('handles quotes, doubled quotes, CRLF, BOM and a missing final newline', () => {
    expect(parseCsv('﻿a,b\r\n"x, y","he said ""hi"""\r\n1,2')).toEqual([
      ['a', 'b'],
      ['x, y', 'he said "hi"'],
      ['1', '2'],
    ]);
  });
  it('detects semicolons and keeps empty fields', () => {
    expect(parseCsv('date;amount;note\n01/04/26;20;\n')).toEqual([
      ['date', 'amount', 'note'],
      ['01/04/26', '20', ''],
    ]);
  });
  it('rejects a file cut off inside a quote', () => {
    expect(() => parseCsv('a,b\n"unterminated,2')).toThrow(/truncated/);
  });
});

describe('dates and amounts', () => {
  it('reads dates day-first, as written in India', () => {
    expect(parseImportDate('05/04/26')).toBe('2026-04-05');
    expect(parseImportDate('5/4/2026')).toBe('2026-04-05');
    expect(parseImportDate('2026-04-05')).toBe('2026-04-05');
    expect(parseImportDate('05-Apr-26')).toBe('2026-04-05');
    expect(parseImportDate('5 April 2026')).toBe('2026-04-05');
    expect(parseImportDate({ date: '2026-02-01' })).toBe('2026-02-01');
    expect(parseImportDate(46054)).toBe('2026-02-01'); // Excel serial
    expect(parseImportDate('31/02/26')).toBeNull();
    expect(parseImportDate('29/02/28')).toBe('2028-02-29');
    expect(parseImportDate('TOTAL')).toBeNull();
  });
  it('reads amounts exactly, never through floating point', () => {
    expect(parseImportAmount('₹1,250.50')).toEqual({ ok: true, value: 125_050 });
    expect(parseImportAmount('Rs. 20')).toEqual({ ok: true, value: 2_000 });
    expect(parseImportAmount('(250)')).toEqual({ ok: true, value: -25_000 });
    expect(parseImportAmount(0.1 + 0.2)).toEqual({ ok: true, value: 30 });
    expect(parseImportAmount(19.99)).toEqual({ ok: true, value: 1_999 });
    expect(parseImportAmount(1.005)).toMatchObject({ ok: false });
    expect(parseImportAmount('12.345')).toMatchObject({ ok: false });
    expect(parseImportAmount('')).toBeNull();
  });
});

// A synthetic sheet in the same shape as Alex's April CSV (the real file is tested in services/import).
const APRIL_LIKE = `DATE,PLACE,AMOUNT,ACCOUNT,CATEGORY\r
01/04/26,RAVI KUMAR,150,HDFC  1234,UNKNOWN\r
01/04/26,CORNERBAKERY,10,HDFC  1234,BAKERY\r
01/04/26,CORNERBAKERY,10,HDFC  1234,BAKERY\r
02/04/26,JUSTVEND PRIVATE LIMITED,40,HDFC  1234,VENDING MACHINE\r
03/04/26,BLINKIT,284,HDFC  1234,GROCERIES\r
12/04/26,PRIYA.N2000@OKAXIS,220,HDFC  1234,CREDIT\r
13/04/26,KARAN.M30@OKAXIS,,HDFC  1234,CREDIT\r
14/04/26,RAPIDO,90,HDFC  1234,TAXI SPLIT\r
TOTAL,,494,,`;

describe('parseSheet', () => {
  it('detects the expense-sheet layout and every row', () => {
    const s = parseSheet(parseCsv(APRIL_LIKE));
    expect(s.preset).toBe('expense-sheet');
    expect(s.headerLine).toBe(1);
    expect(s.rows).toHaveLength(8);
    expect(s.rows[0]).toMatchObject({ line: 2, date: '2026-04-01', amount: 15_000, payee: 'RAVI KUMAR', sourceAccount: 'HDFC  1234', sourceCategory: 'UNKNOWN', kind: null, errors: [] });
    expect(s.rows[6]).toMatchObject({ line: 8, amount: null, errors: ['Amount is missing'] });
    expect(s.fileTotal).toEqual({ line: 10, amount: 49_400 });
  });

  it('explains a TOTAL row that only sums the first rows', () => {
    const s = parseSheet(parseCsv(APRIL_LIKE));
    // 150+10+10+40+284 = 494: the TOTAL formula stopped before the CREDIT and TAXI rows.
    expect(checkFileTotal(s)).toEqual({ kind: 'mismatch', fileTotal: 49_400, rowsTotal: 80_400, prefixRows: 5 });
  });

  it('skips title rows above the header (the Feb workbook has "EXPENSE REPORT" on row 1)', () => {
    const grid: Grid = [
      ['EXPENSE REPORT', 'EXPENSE REPORT', null, null, null],
      ['DATE', 'TIME', 'PLACE', 'AMOUNT', 'CATEGORY'],
      [{ date: '2026-02-01' }, 0.456, 'SUNNY CORNER BAKERY', 25, 'FOOD & DRINKS'],
      ['TOTAL', 'TOTAL', null, 25, null],
    ];
    const s = parseSheet(grid);
    expect(s.headerLine).toBe(2);
    expect(s.rows).toHaveLength(1);
    expect(checkFileTotal(s)).toEqual({ kind: 'match', total: 2_500 });
  });

  it('reads the app template, including types, transfers and tags', () => {
    const s = parseSheet(
      parseCsv(
        'date,type,amount,account,to account,category,subcategory,payee,note,tags\n' +
          '2026-10-01,expense,80,HDFC,,Food & Dining,Cafes,Third Wave,,coffee;work\n' +
          '2026-10-02,transfer,500,HDFC,Cash,,,,ATM,\n' +
          '2026-10-03,salary,1,HDFC,,,,,,\n' +
          '2026-10-04,income,-5,HDFC,,,,,,',
      ),
    );
    expect(s.preset).toBe('template');
    expect(s.rows[0]).toMatchObject({ kind: 'expense', sourceCategory: 'Food & Dining', sourceSubcategory: 'Cafes', tags: ['coffee', 'work'] });
    expect(s.rows[1]).toMatchObject({ kind: 'transfer', sourceAccount: 'HDFC', sourceToAccount: 'Cash', note: 'ATM' });
    expect(s.rows[2].errors).toEqual(['Type "salary" must be expense, income or transfer']);
    expect(s.rows[3].errors[0]).toMatch(/must be positive/);
  });

  it('refuses a file without date and amount headers', () => {
    expect(() => parseSheet(parseCsv('foo,bar\n1,2'))).toThrow(/No header row/);
  });
});

describe('category rules for free-text categories', () => {
  const t = (s: string) => ruleForSourceCategory(s);
  it('maps Alex’s categories', () => {
    expect(t('CREDIT').target).toEqual({ kind: 'income', parent: 'Refunds & cashback' });
    expect(t('UNKNOWN').target).toEqual({ kind: 'auto' });
    expect(t('BAKERY').target).toEqual({ kind: 'expense', parent: 'Food & Dining', child: 'Snacks' });
    expect(t('VENDING MACHINE').target).toEqual({ kind: 'expense', parent: 'Food & Dining', child: 'Snacks' });
    expect(t('FOOD & DRINKS').target).toEqual({ kind: 'expense', parent: 'Food & Dining' });
    expect(t('TAXI SPLIT')).toEqual({ target: { kind: 'expense', parent: 'Transport', child: 'Taxi' }, tags: ['split'] });
    expect(t('AUTO SHARE')).toEqual({ target: { kind: 'expense', parent: 'Transport', child: 'Auto-rickshaw' }, tags: ['split'] });
    expect(t('BLINKIT ORDER SPLIT').target).toEqual({ kind: 'expense', parent: 'Groceries' });
    expect(t('JAM ROOM SHARE + FOOD').target).toEqual({ kind: 'expense', parent: 'Entertainment' });
    expect(t('PRINTING SHOP').target).toEqual({ kind: 'expense', parent: 'Education', child: 'Printing' });
    expect(t('WASHING MACHINE').target).toEqual({ kind: 'expense', parent: 'Health & Personal Care', child: 'Laundry' });
    expect(t('Competition Registration').target).toEqual({ kind: 'expense', parent: 'Education', child: 'Other education' });
    expect(t('something new').target).toEqual({ kind: 'auto' });
  });
});

describe('duplicates', () => {
  it('matches by count, so repeated identical rows on a day are each accounted for', () => {
    const k = duplicateKey('2026-04-01', 'expense', 1_000, 'Cornerbakery ');
    expect(k).toBe(duplicateKey('2026-04-01', 'expense', 1_000, 'CORNERBAKERY'));
    expect(markDuplicates([k, k, k], new Map([[k, 2]]))).toEqual([true, true, false]);
  });
});

describe('suggestions', () => {
  it('suggests a clear habit and states why', () => {
    const s = pickSuggestion([
      { categoryId: 'snacks', count: 5, lastDate: '2026-10-01' },
      { categoryId: 'food', count: 2, lastDate: '2026-10-05' },
    ]);
    expect(s).toEqual({ categoryId: 'snacks', count: 5, total: 7 });
    expect(suggestionReason(s!, 'Sunny Corner Bakery')).toBe("based on 5 of 7 'Sunny Corner Bakery' entries");
  });
  it('stays quiet when there is no majority, and ignores Uncategorised', () => {
    expect(pickSuggestion([{ categoryId: 'a', count: 1, lastDate: '2026-01-01' }, { categoryId: 'b', count: 1, lastDate: '2026-01-02' }])).toBeNull();
    expect(pickSuggestion([{ categoryId: 'unc', count: 9, lastDate: '2026-01-01' }, { categoryId: 'b', count: 1, lastDate: '2026-01-02' }], new Set(['unc']))).toEqual({
      categoryId: 'b',
      count: 1,
      total: 1,
    });
  });
  it('normalises payees', () => {
    expect(normalizePayee('  Sunny  Corner BAKERY. ')).toBe('sunny corner bakery');
  });
});

describe('compare months', () => {
  const A = { id: 'A', openingBalance: 0, openingDate: '2026-01-01', includeInTotal: true };
  const mk = (id: string, date: string, amount: number, cat: string): ReportTx => ({
    id, type: 'expense', date, amount, shareAmount: null, accountId: 'A', toAccountId: null, incomeClass: null, categoryId: cat, topCategoryId: cat, essential: null,
  });
  it('lists categories by biggest movement, with n/a for a zero baseline', () => {
    const txs = [mk('1', '2026-09-03', 10_000, 'food'), mk('2', '2026-10-03', 15_000, 'food'), mk('3', '2026-10-04', 40_000, 'travel')];
    const sep = buildReport([A], txs, { key: '2026-09', start: '2026-09-01', end: '2026-09-30' }, '2026-10-16');
    const oct = buildReport([A], txs, { key: '2026-10', start: '2026-10-01', end: '2026-10-31' }, '2026-10-16');
    const c = compareReports(sep, oct);
    expect(c.expenses).toMatchObject({ base: 10_000, cur: 55_000 });
    expect(formatChangePct(c.expenses.change)).toBe('+450%');
    expect(c.categories.map((l) => [l.key, formatChangePct(l.change)])).toEqual([
      ['travel', 'n/a'],
      ['food', '+50%'],
    ]);
    expect(formatChangePct(c.income.change)).toBe('—');
  });
});
