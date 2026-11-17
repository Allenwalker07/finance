/**
 * The Monthly Report workbook (Deliverable 7): 12 sheets written only from a `ReportModel`.
 * Money cells hold rupees as numbers, dates are real Excel dates, totals that Excel can compute are
 * formulas with their cached results, and the cover has an integrity check cell.
 */
import type ExcelJS from 'exceljs';

import { formatChangePct } from '../domain/compare';
import type { Change } from '../domain/money';
import { isoWeekday } from '../domain/period';
import type { ExportRow, ReportModel } from '../services/exportQueries';
import { excel } from './excel';
import {
  col,
  DATE_FORMAT,
  excelDate,
  formula,
  headerRow,
  INR_FORMAT,
  money,
  NEAR_FILL,
  OK_FILL,
  OVER_FILL,
  PCT_FORMAT,
  pageSetup,
  rupees,
  SIGNED_FORMAT,
  table,
  title,
  TYPE_LABEL,
  widths,
} from './xlsx';

export const SHEETS = {
  cover: 'Cover',
  overview: 'Overview',
  tx: 'Transactions',
  expenses: 'Expenses',
  income: 'Income',
  accounts: 'Accounts',
  categories: 'Category Analysis',
  budget: 'Budget vs Actual',
  daily: 'Daily Spending',
  comparison: 'Month Comparison',
  debts: 'Lent & Borrowed',
  notes: 'Notes & Adjustments',
} as const;

/** Transactions sheet columns, in order. Validation reads the sheet by these names. */
export const TX_COLUMNS = [
  'ID', 'Date', 'Type', 'Amount', 'Income', 'Expense', 'Transfer', 'Other movement', 'Category', 'Subcategory',
  'Account', 'To account', 'Person', 'Payee', 'Payment method', 'UPI ref', 'Description', 'Notes', 'Essential',
  'Tags', 'Space', 'Original amount', 'Adjustment reason', 'Created', 'Updated',
] as const;
const TXC = Object.fromEntries(TX_COLUMNS.map((c, i) => [c, i + 1])) as Record<(typeof TX_COLUMNS)[number], number>;

export const COVER_LABELS = {
  opening: 'Opening balance',
  income: 'Income',
  expenses: 'Expenses',
  net: 'Net cash flow',
  other: 'Other money movements',
  openingAdded: 'of which opening balances added',
  closing: 'Closing balance',
  integrity: 'Integrity check',
} as const;

const fmtDate = (iso: string) => excelDate(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const monthName = (iso: string) => excelDate(iso).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

function txRow(r: ExportRow): unknown[] {
  return [
    r.id, excelDate(r.date), TYPE_LABEL[r.type], rupees(r.amount), rupees(r.income), rupees(r.expense), rupees(r.transfer), rupees(r.other),
    r.category, r.subcategory, r.account, r.toAccount, r.person, r.payee, r.paymentMethod, r.upiRef, r.description, r.notes, r.essential,
    r.tags, r.space, r.original, r.adjustmentReason, r.createdAt, r.updatedAt,
  ];
}

const pctCell = (c: ExcelJS.Cell, ch: Change) => {
  if (ch.kind === 'pct') {
    c.value = ch.pct;
    c.numFmt = PCT_FORMAT;
  } else c.value = formatChangePct(ch);
};

export async function buildReportWorkbook(m: ReportModel): Promise<Uint8Array> {
  const wb = new (excel().Workbook)();
  wb.creator = 'Finance';
  wb.created = new Date(m.generatedAt);
  const s = m.report.summary;
  const P = m.period;
  const footer = `Finance · ${monthName(P.start)}`;
  const n = m.rows.length;
  const last = Math.max(n + 1, 2); // last data row of tblTx (row 1 is the header)
  const txRange = (c: number) => `'${SHEETS.tx}'!$${col(c)}$2:$${col(c)}$${last}`;
  const catName = (id: string | null) => (id ? (m.categories.get(id)?.name ?? 'Deleted category') : 'No category');
  const catColor = (id: string | null) => (id ? m.categories.get(id)?.color : null) ?? null;

  // ------------------------------------------------------------------ 1. Cover
  const cover = wb.addWorksheet(SHEETS.cover);
  title(cover, 'Finance — Monthly Report', `${monthName(P.start)} (${fmtDate(P.start)} – ${fmtDate(P.end)})`);
  const meta: [string, string | number][] = [
    ['Generated', m.generatedAt.replace('T', ' ').slice(0, 19) + ' UTC'],
    ['App version', m.appVersion],
    ['Schema version', m.schemaVersion],
    ['Transactions', n],
    ['Data fingerprint', m.fingerprint],
    ['Previous export', m.previousExport ? `${m.previousExport.at.slice(0, 10)} · fingerprint ${m.previousExport.fingerprint}${m.previousExport.fingerprint === m.fingerprint ? ' (unchanged)' : ' (changed since)'}` : 'None'],
    ['Month status', m.closeStatus],
  ];
  meta.forEach(([k, v], i) => {
    cover.getCell(4 + i, 1).value = k;
    cover.getCell(4 + i, 1).font = { bold: true };
    cover.getCell(4 + i, 2).value = v;
  });
  headerRow(cover, 12, ['Totals (as the app shows them)', '']);
  const openingAdded = s.otherBreakdown.openingBalances ?? 0;
  const totals: [keyof typeof COVER_LABELS, number][] = [
    ['opening', s.openingCombined],
    ['income', s.income],
    ['expenses', s.expenses],
    ['net', s.netCashFlow],
    ['other', s.otherMovements],
    ['openingAdded', openingAdded],
    ['closing', s.closingCombined],
  ];
  const at: Record<string, string> = {};
  totals.forEach(([k, v], i) => {
    const r = 13 + i;
    cover.getCell(r, 1).value = COVER_LABELS[k];
    money(cover.getCell(r, 2), v, true);
    at[k] = `B${r}`;
  });
  cover.getCell(13 + 6, 1).font = { bold: true };
  const checkRow = 21;
  cover.getCell(checkRow, 1).value = COVER_LABELS.integrity;
  cover.getCell(checkRow, 1).font = { bold: true };
  const close = (a: string, b: string) => `ABS(${a}-(${b}))<0.005`;
  formula(
    cover.getCell(checkRow, 2),
    `IF(AND(${close(`SUM(${txRange(TXC.Income)})`, at.income)},${close(`SUM(${txRange(TXC.Expense)})`, at.expenses)},` +
      `${close(`SUM(${txRange(TXC['Other movement'])})+${at.openingAdded}`, at.other)},${close(`${at.opening}+${at.income}-${at.expenses}+${at.other}`, at.closing)}),"✔ OK","✖ MISMATCH")`,
    '✔ OK',
  );
  cover.getCell(checkRow, 2).font = { bold: true, size: 13 };
  cover.getCell(checkRow + 1, 1).value =
    'Recomputes income, expenses and other movements from the Transactions sheet, and checks Opening + Income − Expenses + Other = Closing.';
  cover.getCell(checkRow + 1, 1).font = { italic: true, color: { argb: 'FF666666' } };
  cover.getCell(checkRow + 2, 1).value = 'Transfers between your accounts are neither income nor spending. Repayments and lending are "other money movements".';
  cover.getCell(checkRow + 2, 1).font = { italic: true, color: { argb: 'FF666666' } };
  widths(cover, [34, 60]);
  pageSetup(cover, footer);

  // ------------------------------------------------------------------ 3. Transactions (written early: other sheets refer to it)
  const overview = wb.addWorksheet(SHEETS.overview);
  const tx = wb.addWorksheet(SHEETS.tx, { views: [{ state: 'frozen', ySplit: 1 }] });
  table(tx, 'tblTx', 1, 1, [...TX_COLUMNS], m.rows.map(txRow));
  tx.getColumn(TXC.Date).numFmt = DATE_FORMAT;
  for (const c of [TXC.Amount, TXC.Expense, TXC['Other movement']]) tx.getColumn(c).numFmt = SIGNED_FORMAT;
  for (const c of [TXC.Income, TXC.Transfer]) tx.getColumn(c).numFmt = INR_FORMAT;
  widths(tx, [38, 13, 14, 13, 13, 13, 13, 15, 22, 20, 16, 16, 14, 18, 15, 16, 28, 24, 10, 16, 10, 16, 24, 26, 26]);
  pageSetup(tx, footer, true);

  // ------------------------------------------------------------------ 2. Overview
  title(overview, `Overview · ${monthName(P.start)}`);
  headerRow(overview, 3, ['Month', 'Amount']);
  const total = m.budgets.find((b) => b.scope === 'total');
  const ov: [string, number | null][] = [
    ['Opening balance', s.openingCombined],
    ['Income', s.income],
    ['Expenses', s.expenses],
    ['Net cash flow', s.netCashFlow],
    ['Closing balance', s.closingCombined],
    ['Budget', total?.amount ?? null],
    ['Budget remaining', total ? total.left : null],
  ];
  ov.forEach(([k, v], i) => {
    overview.getCell(4 + i, 1).value = k;
    if (v == null) overview.getCell(4 + i, 2).value = 'No budget set';
    else money(overview.getCell(4 + i, 2), v, true);
  });
  let r = 13;
  headerRow(overview, r, ['Category', 'Spent', '% of expenses']);
  for (const c of m.report.categories) {
    r++;
    const name = catName(c.categoryId);
    overview.getCell(r, 1).value = name;
    formula(overview.getCell(r, 2), `SUMIFS(${txRange(TXC.Expense)},${txRange(TXC.Category)},A${r})`, rupees(c.amount), SIGNED_FORMAT);
    formula(overview.getCell(r, 3), s.expenses ? `B${r}/B6` : '0', s.expenses ? c.amount / s.expenses : 0, PCT_FORMAT);
  }
  r += 2;
  headerRow(overview, r, ['Spending type', 'Spent']);
  for (const [label, key, v] of [
    ['Essential', 'Yes', m.report.spendClass.essential],
    ['Non-essential', 'No', m.report.spendClass.non_essential],
  ] as const) {
    r++;
    overview.getCell(r, 1).value = label;
    formula(overview.getCell(r, 2), `SUMIFS(${txRange(TXC.Expense)},${txRange(TXC.Essential)},"${key}")`, rupees(v), SIGNED_FORMAT);
  }
  if (m.report.spendClass.refunds) {
    r++;
    overview.getCell(r, 1).value = 'Refunds (not classified)';
    money(overview.getCell(r, 2), m.report.spendClass.refunds, true);
  }
  r += 2;
  headerRow(overview, r, ['Account', 'Closing balance']);
  for (const a of m.accounts) {
    r++;
    overview.getCell(r, 1).value = a.includeInTotal ? a.name : `${a.name} (not in total)`;
    money(overview.getCell(r, 2), a.closing, true);
  }
  r += 2;
  headerRow(overview, r, ['Compared with last month', 'Last month', 'This month', 'Change', '% change']);
  for (const [label, line] of [
    ['Income', m.comparison.income],
    ['Expenses', m.comparison.expenses],
    ['Net cash flow', m.comparison.net],
    ['Average daily spending', m.comparison.averageDaily],
  ] as const) {
    r++;
    overview.getCell(r, 1).value = label;
    money(overview.getCell(r, 2), line.base, true);
    money(overview.getCell(r, 3), line.cur, true);
    formula(overview.getCell(r, 4), `C${r}-B${r}`, rupees(line.cur - line.base), SIGNED_FORMAT);
    pctCell(overview.getCell(r, 5), line.change);
  }
  widths(overview, [32, 16, 16, 14, 12]);
  pageSetup(overview, footer);

  // ------------------------------------------------------------------ 4. Expenses
  const exp = wb.addWorksheet(SHEETS.expenses, { views: [{ state: 'frozen', ySplit: 1 }] });
  const expRows = m.rows.filter((x) => x.expense !== 0);
  const expCols = ['ID', 'Date', 'Type', 'Category', 'Subcategory', 'Expense', 'Paid', 'Account', 'Payee', 'Description', 'Essential', 'Tags'];
  table(exp, 'tblExp', 1, 1, expCols, expRows.map((x) => [x.id, excelDate(x.date), TYPE_LABEL[x.type], x.category, x.subcategory, rupees(x.expense), rupees(x.amount), x.account, x.payee, x.description, x.essential, x.tags]));
  exp.getColumn(2).numFmt = DATE_FORMAT;
  exp.getColumn(6).numFmt = SIGNED_FORMAT;
  exp.getColumn(7).numFmt = SIGNED_FORMAT;
  const sc = expCols.length + 2; // summary block to the right
  headerRow(exp, 1, ['', 'Category', 'Subcategory', 'Spent', '% of expenses', 'Transactions'], sc);
  r = 1;
  for (const c of m.report.categories) {
    for (const ch of c.children.length > 1 || c.children[0]?.categoryId !== c.categoryId ? [null, ...c.children] : [null]) {
      r++;
      const isTop = ch === null;
      const color = catColor(isTop ? c.categoryId : ch.categoryId);
      if (color) exp.getCell(r, sc).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${color.replace('#', '').toUpperCase()}` } };
      exp.getCell(r, sc + 1).value = isTop ? catName(c.categoryId) : '';
      exp.getCell(r, sc + 2).value = isTop ? '' : ch.categoryId === c.categoryId ? '(directly)' : catName(ch.categoryId);
      const amount = isTop ? c.amount : ch.amount;
      money(exp.getCell(r, sc + 3), amount, true);
      formula(exp.getCell(r, sc + 4), s.expenses ? `${col(sc + 3)}${r}/${rupees(s.expenses)}` : '0', s.expenses ? amount / s.expenses : 0, PCT_FORMAT);
      exp.getCell(r, sc + 5).value = isTop ? c.count : ch.count;
      if (isTop) for (let k = 1; k <= 5; k++) exp.getCell(r, sc + k).font = { bold: true };
    }
  }
  widths(exp, [38, 13, 12, 22, 20, 13, 13, 16, 18, 28, 10, 16, 2, 3, 22, 22, 13, 13, 12]);
  pageSetup(exp, footer, true);

  // ------------------------------------------------------------------ 5. Income
  const inc = wb.addWorksheet(SHEETS.income, { views: [{ state: 'frozen', ySplit: 1 }] });
  const incRows = m.rows.filter((x) => x.income !== 0);
  table(inc, 'tblInc', 1, 1, ['ID', 'Date', 'Category', 'Income', 'Account', 'Payee', 'Description'], incRows.map((x) => [x.id, excelDate(x.date), x.subcategory || x.category, rupees(x.income), x.account, x.payee, x.description]));
  inc.getColumn(2).numFmt = DATE_FORMAT;
  inc.getColumn(4).numFmt = INR_FORMAT;
  const group = (rows: ExportRow[], key: (x: ExportRow) => string, value: (x: ExportRow) => number) => {
    const g = new Map<string, number>();
    for (const x of rows) g.set(key(x) || '(none)', (g.get(key(x) || '(none)') ?? 0) + value(x));
    return [...g].sort((a, b) => b[1] - a[1]);
  };
  r = 1;
  for (const [heading, rows] of [
    ['By category', group(incRows, (x) => x.subcategory || x.category, (x) => x.income)],
    ['By source (payee)', group(incRows, (x) => x.payee, (x) => x.income)],
    ['By account', group(incRows, (x) => x.account, (x) => x.income)],
  ] as const) {
    headerRow(inc, r, [heading, 'Income'], 9);
    for (const [k, v] of rows) {
      r++;
      inc.getCell(r, 9).value = k;
      money(inc.getCell(r, 10), v);
    }
    r += 2;
  }
  const refunds = m.rows.filter((x) => x.type === 'income' && x.expense < 0);
  headerRow(inc, r, ['Refunds (reduce spending, not income)', 'Amount', 'Date'], 9);
  for (const x of refunds) {
    r++;
    inc.getCell(r, 9).value = x.description || x.payee || x.subcategory || x.category;
    money(inc.getCell(r, 10), -x.expense);
    inc.getCell(r, 11).value = excelDate(x.date);
    inc.getCell(r, 11).numFmt = DATE_FORMAT;
  }
  widths(inc, [38, 13, 20, 13, 16, 18, 28, 2, 34, 14, 13]);
  pageSetup(inc, footer, true);

  // ------------------------------------------------------------------ 6. Accounts
  const acc = wb.addWorksheet(SHEETS.accounts, { views: [{ state: 'frozen', ySplit: 3 }] });
  title(acc, `Accounts · ${monthName(P.start)}`);
  const accCols = ['Account', 'Type', 'In total', 'Opening', 'Income', 'Expenses', 'Transfers in', 'Transfers out', 'Other', 'Closing', 'Closing (app)', 'Check', 'Last reconciled'];
  headerRow(acc, 3, accCols);
  m.accounts.forEach((a, i) => {
    const row = 4 + i;
    acc.getCell(row, 1).value = a.name;
    acc.getCell(row, 2).value = a.type;
    acc.getCell(row, 3).value = a.includeInTotal ? 'Yes' : 'No';
    money(acc.getCell(row, 4), a.opening, true);
    money(acc.getCell(row, 5), a.income);
    money(acc.getCell(row, 6), a.expenses);
    money(acc.getCell(row, 7), a.transfersIn);
    money(acc.getCell(row, 8), a.transfersOut);
    money(acc.getCell(row, 9), a.other, true);
    formula(acc.getCell(row, 10), `D${row}+E${row}-F${row}+G${row}-H${row}+I${row}`, rupees(a.closing), SIGNED_FORMAT);
    money(acc.getCell(row, 11), a.closing, true);
    formula(acc.getCell(row, 12), `IF(ABS(J${row}-K${row})<0.005,"✔","✖")`, '✔');
    acc.getCell(row, 13).value = a.lastReconciled ? excelDate(a.lastReconciled) : 'Never';
    if (a.lastReconciled) acc.getCell(row, 13).numFmt = DATE_FORMAT;
  });
  acc.getCell(5 + m.accounts.length, 1).value = 'Expenses here are cash paid from the account; your share of split bills is on the Expenses sheet.';
  acc.getCell(5 + m.accounts.length, 1).font = { italic: true, color: { argb: 'FF666666' } };
  widths(acc, [22, 9, 9, 14, 14, 14, 14, 14, 14, 14, 14, 7, 15]);
  pageSetup(acc, footer, true);

  // ------------------------------------------------------------------ 7. Category Analysis
  const ca = wb.addWorksheet(SHEETS.categories, { views: [{ state: 'frozen', ySplit: 3 }] });
  title(ca, `Category analysis · ${monthName(P.start)} vs ${monthName(m.previous.period.start)}`);
  headerRow(ca, 3, ['Category', 'Spent', '% of expenses', 'Last month', 'Change', '% change', 'Budget', 'Variance']);
  const budgetByCat = new Map(m.budgets.filter((b) => b.scope === 'category').map((b) => [b.targetId, b]));
  const prevByCat = new Map(m.comparison.categories.map((c) => [c.key, c]));
  m.comparison.categories
    .filter((c) => c.cur !== 0 || c.base !== 0)
    .sort((a, b) => b.cur - a.cur)
    .forEach((c, i) => {
      const row = 4 + i;
      const line = prevByCat.get(c.key)!;
      ca.getCell(row, 1).value = catName(c.key);
      money(ca.getCell(row, 2), c.cur, true);
      formula(ca.getCell(row, 3), s.expenses ? `B${row}/${rupees(s.expenses)}` : '0', s.expenses ? c.cur / s.expenses : 0, PCT_FORMAT);
      money(ca.getCell(row, 4), c.base, true);
      formula(ca.getCell(row, 5), `B${row}-D${row}`, rupees(c.cur - c.base), SIGNED_FORMAT);
      pctCell(ca.getCell(row, 6), line.change);
      const b = c.key ? budgetByCat.get(c.key) : undefined;
      if (b) {
        money(ca.getCell(row, 7), b.amount);
        formula(ca.getCell(row, 8), `G${row}-B${row}`, rupees(b.amount - c.cur), SIGNED_FORMAT);
      }
    });
  widths(ca, [26, 14, 13, 14, 14, 11, 14, 14]);
  pageSetup(ca, footer, true);

  // ------------------------------------------------------------------ 8. Budget vs Actual
  const bva = wb.addWorksheet(SHEETS.budget, { views: [{ state: 'frozen', ySplit: 3 }] });
  title(bva, `Budget vs actual · ${monthName(P.start)}`, m.budgets.length ? 'Green below 75%, amber from 75% to under 100%, red at 100% or more.' : 'No budgets were set for this month.');
  headerRow(bva, 3, ['Budget', 'Applies', 'Budget amount', 'Spent', 'Remaining', '% used', 'Status']);
  m.budgets.forEach((b, i) => {
    const row = 4 + i;
    bva.getCell(row, 1).value = b.name;
    bva.getCell(row, 2).value = b.source === 'month' ? 'This month only' : 'Every month';
    money(bva.getCell(row, 3), b.amount);
    money(bva.getCell(row, 4), b.spent, true);
    formula(bva.getCell(row, 5), `C${row}-D${row}`, rupees(b.left), SIGNED_FORMAT);
    formula(bva.getCell(row, 6), `IF(C${row}=0,IF(D${row}>0,1,0),D${row}/C${row})`, b.amount ? b.spent / b.amount : b.spent > 0 ? 1 : 0, PCT_FORMAT);
    const used = b.amount ? b.spent / b.amount : b.spent > 0 ? 1 : 0;
    formula(bva.getCell(row, 7), `IF(F${row}>=1,"✖ Over",IF(F${row}>=0.75,"⚠ Near","✓ Under"))`, used >= 1 ? '✖ Over' : used >= 0.75 ? '⚠ Near' : '✓ Under');
  });
  if (m.budgets.length) {
    const ref = `F4:G${3 + m.budgets.length}`;
    bva.addConditionalFormatting({
      ref,
      rules: [
        { type: 'expression', priority: 1, formulae: ['$F4>=1'], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: OVER_FILL } } } },
        { type: 'expression', priority: 2, formulae: ['$F4>=0.75'], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: NEAR_FILL } } } },
        { type: 'expression', priority: 3, formulae: ['$F4<0.75'], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: OK_FILL } } } },
      ],
    });
  }
  widths(bva, [30, 16, 15, 14, 14, 9, 11]);
  pageSetup(bva, footer);

  // ------------------------------------------------------------------ 9. Daily Spending
  const daily = wb.addWorksheet(SHEETS.daily, { views: [{ state: 'frozen', ySplit: 3 }] });
  title(daily, `Daily spending · ${monthName(P.start)}`);
  headerRow(daily, 3, ['Date', 'Day', 'Spent']);
  m.report.daily.forEach((d, i) => {
    const row = 4 + i;
    daily.getCell(row, 1).value = excelDate(d.date);
    daily.getCell(row, 1).numFmt = DATE_FORMAT;
    daily.getCell(row, 2).value = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][isoWeekday(d.date) - 1];
    money(daily.getCell(row, 3), d.expenses, true);
  });
  const dLast = 3 + m.report.daily.length;
  daily.getCell(dLast + 1, 2).value = 'Total';
  daily.getCell(dLast + 1, 2).font = { bold: true };
  formula(daily.getCell(dLast + 1, 3), `SUM(C4:C${dLast})`, rupees(s.expenses), SIGNED_FORMAT);
  daily.getCell(dLast + 1, 3).font = { bold: true };
  headerRow(daily, 3, ['Week (Mon–Sun)', 'From', 'To', 'Spent'], 5);
  m.weeks.forEach((w, i) => {
    const row = 4 + i;
    daily.getCell(row, 5).value = `Week ${i + 1}`;
    daily.getCell(row, 6).value = excelDate(w.start);
    daily.getCell(row, 7).value = excelDate(w.end);
    daily.getCell(row, 6).numFmt = DATE_FORMAT;
    daily.getCell(row, 7).numFmt = DATE_FORMAT;
    formula(daily.getCell(row, 8), `SUMIFS(C$4:C$${dLast},A$4:A$${dLast},">="&F${row},A$4:A$${dLast},"<="&G${row})`, rupees(w.expenses), SIGNED_FORMAT);
  });
  widths(daily, [14, 7, 14, 3, 16, 14, 14, 14]);
  pageSetup(daily, footer);

  // ------------------------------------------------------------------ 10. Month Comparison
  const cmp = wb.addWorksheet(SHEETS.comparison);
  title(cmp, 'Month comparison', 'Where the baseline is zero, the % change is n/a.');
  const ly = m.lastYear;
  headerRow(cmp, 3, ['', monthName(m.previous.period.start), monthName(P.start), 'Change', '% change', ...(ly ? [monthName(ly.period.start), 'Change vs last year'] : [])]);
  const lyComp = ly ? new Map([['income', ly.summary.income], ['expenses', ly.summary.expenses], ['net', ly.summary.netCashFlow], ['averageDaily', ly.averageDaily]]) : null;
  r = 3;
  for (const [label, line] of [
    ['Income', m.comparison.income],
    ['Expenses', m.comparison.expenses],
    ['Net cash flow', m.comparison.net],
    ['Average daily spending', m.comparison.averageDaily],
  ] as const) {
    r++;
    cmp.getCell(r, 1).value = label;
    money(cmp.getCell(r, 2), line.base, true);
    money(cmp.getCell(r, 3), line.cur, true);
    formula(cmp.getCell(r, 4), `C${r}-B${r}`, rupees(line.cur - line.base), SIGNED_FORMAT);
    pctCell(cmp.getCell(r, 5), line.change);
    if (lyComp) {
      const v = lyComp.get(line.key!)!;
      money(cmp.getCell(r, 6), v, true);
      formula(cmp.getCell(r, 7), `C${r}-F${r}`, rupees(line.cur - v), SIGNED_FORMAT);
    }
  }
  r += 2;
  headerRow(cmp, r, ['Category', monthName(m.previous.period.start), monthName(P.start), 'Change', '% change']);
  for (const c of m.comparison.categories) {
    r++;
    cmp.getCell(r, 1).value = catName(c.key);
    money(cmp.getCell(r, 2), c.base, true);
    money(cmp.getCell(r, 3), c.cur, true);
    formula(cmp.getCell(r, 4), `C${r}-B${r}`, rupees(c.cur - c.base), SIGNED_FORMAT);
    pctCell(cmp.getCell(r, 5), c.change);
  }
  widths(cmp, [26, 16, 16, 14, 11, 16, 16]);
  pageSetup(cmp, footer, true);

  // ------------------------------------------------------------------ 11. Lent & Borrowed
  if (m.debts.length) {
    const debts = wb.addWorksheet(SHEETS.debts);
    title(debts, 'Lent & borrowed', 'Positive: they owe you. Negative: you owe them.');
    headerRow(debts, 3, ['Person', 'Before this month', 'New this month', 'Repaid / written off', 'Outstanding']);
    m.debts.forEach((d, i) => {
      const row = 4 + i;
      debts.getCell(row, 1).value = d.name;
      money(debts.getCell(row, 2), d.opening, true);
      money(debts.getCell(row, 3), d.added, true);
      money(debts.getCell(row, 4), d.settled, true);
      formula(debts.getCell(row, 5), `B${row}+C${row}+D${row}`, rupees(d.outstanding), SIGNED_FORMAT);
    });
    widths(debts, [22, 17, 15, 19, 14]);
    pageSetup(debts, footer);
  }

  // ------------------------------------------------------------------ 12. Notes & Adjustments
  const notes = wb.addWorksheet(SHEETS.notes);
  title(notes, 'Notes & adjustments');
  r = 3;
  headerRow(notes, r, ['Balance adjustments', 'Date', 'Account', 'Amount', 'Reason']);
  if (m.adjustments.length === 0) notes.getCell(++r, 1).value = 'None this month';
  for (const a of m.adjustments) {
    r++;
    notes.getCell(r, 2).value = excelDate(a.date);
    notes.getCell(r, 2).numFmt = DATE_FORMAT;
    notes.getCell(r, 3).value = a.account;
    money(notes.getCell(r, 4), a.amount, true);
    notes.getCell(r, 5).value = a.adjustmentReason;
  }
  r += 2;
  headerRow(notes, r, ['Reconciliations', 'Date', 'Account', 'Bank said', 'App said', 'Note']);
  if (m.reconciliations.length === 0) notes.getCell(++r, 1).value = 'None this month';
  for (const x of m.reconciliations) {
    r++;
    notes.getCell(r, 2).value = excelDate(x.date);
    notes.getCell(r, 2).numFmt = DATE_FORMAT;
    notes.getCell(r, 3).value = x.account;
    money(notes.getCell(r, 4), x.statement, true);
    money(notes.getCell(r, 5), x.app, true);
    notes.getCell(r, 6).value = x.note;
  }
  r += 2;
  headerRow(notes, r, [m.previousExport ? `Edits since the last export (${m.previousExport.at.slice(0, 10)}, fingerprint ${m.previousExport.fingerprint})` : 'Edits since the last export', 'When (UTC)', 'Change']);
  if (!m.previousExport) notes.getCell(++r, 1).value = 'This month has not been exported before';
  else if (m.edits.length === 0) notes.getCell(++r, 1).value = 'No changes';
  for (const e of m.edits) {
    r++;
    notes.getCell(r, 2).value = e.at.replace('T', ' ').slice(0, 19);
    notes.getCell(r, 3).value = e.summary;
  }
  widths(notes, [44, 20, 40, 14, 14, 30]);
  pageSetup(notes, footer, true);

  const buf = await wb.xlsx.writeBuffer();
  return new Uint8Array(buf as ArrayBuffer);
}
