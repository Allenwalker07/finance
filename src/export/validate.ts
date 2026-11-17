/**
 * Export validation (Deliverable 7): the generated file is parsed back (with our own reader, not
 * the library that wrote it; see xlsxReader.ts) and every figure is recomputed from the sheet rows.
 * Anything that differs from the app by even one paisa is reported, and the export screen refuses
 * to share the file.
 */
import type { TxType } from '../domain/ledger';
import type { DataModel, ExportRow, ReportModel } from '../services/exportQueries';
import { DATA_TX_COLUMNS } from './dataWorkbook';
import { COVER_LABELS, SHEETS, TX_COLUMNS } from './reportWorkbook';
import { toPaise, TYPE_FROM_LABEL } from './xlsx';
import { cellAt, eachRow, readXlsx, type XlsxBook, type XlsxSheet } from './xlsxReader';

export interface Discrepancy {
  what: string;
  app: string;
  file: string;
}

const rs = (p: number) => (Number.isNaN(p) ? 'not a number' : `₹${(p / 100).toFixed(2)}`);

function headerOf(ws: XlsxSheet, rowNo = 1): string[] {
  const row = ws.rows.get(rowNo);
  return row ? [...row.entries()].sort((a, b) => a[0] - b[0]).map(([, v]) => String(v)) : [];
}

export interface SheetRow {
  id: string;
  date: unknown;
  type: TxType | undefined;
  cells: Record<string, unknown>;
}

/** The transaction rows of a sheet whose header is in row `headerRowNo`, keyed by column name. */
export function readRows(ws: XlsxSheet, headerRowNo = 1): SheetRow[] {
  const header = new Map<number, string>();
  for (const [i, v] of ws.rows.get(headerRowNo) ?? []) header.set(i, String(v));
  const out: SheetRow[] = [];
  eachRow(ws, (row, n) => {
    if (n <= headerRowNo) return;
    const cells: Record<string, unknown> = {};
    for (const [i, h] of header) cells[h] = row.get(i) ?? null;
    if (!cells.ID) return;
    out.push({ id: String(cells.ID), date: cells.Date, type: TYPE_FROM_LABEL[String(cells.Type)], cells });
  });
  return out;
}

/** Account effects from sheet cells, by account name (mirrors ledger.accountEffects). */
function effects(r: SheetRow): [string, number][] {
  const amt = toPaise(r.cells.Amount);
  const a = String(r.cells.Account ?? '');
  switch (r.type) {
    case 'expense':
      return a ? [[a, -amt]] : [];
    case 'income':
    case 'borrow':
    case 'repay_in':
    case 'adjustment':
      return [[a, amt]];
    case 'lend':
    case 'repay_out':
      return [[a, -amt]];
    case 'transfer':
      return [
        [a, -amt],
        [String(r.cells['To account'] ?? ''), amt],
      ];
    default:
      return [];
  }
}

function checkRows(rows: SheetRow[], expected: readonly ExportRow[], out: Discrepancy[]) {
  if (rows.length !== expected.length) out.push({ what: 'Number of transactions', app: String(expected.length), file: String(rows.length) });
  const ids = new Set(rows.map((r) => r.id));
  if (ids.size !== rows.length) out.push({ what: 'Duplicate transaction IDs', app: '0', file: String(rows.length - ids.size) });
  const want = new Set(expected.map((r) => r.id));
  const missing = [...want].filter((id) => !ids.has(id)).length;
  const extra = [...ids].filter((id) => !want.has(id)).length;
  if (missing || extra) out.push({ what: 'Transactions missing / unexpected', app: '0 / 0', file: `${missing} / ${extra}` });
  for (const r of rows) {
    if (!(r.date instanceof Date)) out.push({ what: `Date of ${r.id}`, app: 'a date', file: typeof r.date });
    if (!r.type) out.push({ what: `Type of ${r.id}`, app: 'a known type', file: String(r.cells.Type) });
  }
  const byType = new Map<string, [number, number]>();
  for (const r of expected) byType.set(r.type, [(byType.get(r.type)?.[0] ?? 0) + r.amount, 0]);
  for (const r of rows) if (r.type) byType.set(r.type, [byType.get(r.type)?.[0] ?? 0, (byType.get(r.type)?.[1] ?? 0) + toPaise(r.cells.Amount)]);
  for (const [t, [app, file]] of byType) if (app !== file) out.push({ what: `Total of ${t} amounts`, app: rs(app), file: rs(file) });
}

/** Validate a Monthly Report workbook against the model it was built from. Empty means valid. */
export async function validateReport(bytes: Uint8Array, m: ReportModel): Promise<Discrepancy[]> {
  const out: Discrepancy[] = [];
  let wb: XlsxBook;
  let tx: XlsxSheet | undefined;
  try {
    wb = readXlsx(bytes);
    tx = wb.sheet(SHEETS.tx);
  } catch (e) {
    return [{ what: 'Opening the file', app: 'a valid .xlsx', file: String(e) }];
  }
  for (const name of Object.values(SHEETS)) {
    if (name === SHEETS.debts && m.debts.length === 0) continue;
    if (!wb.sheetNames.includes(name)) out.push({ what: `Sheet "${name}"`, app: 'present', file: 'missing' });
  }
  if (!tx) return out;
  const header = headerOf(tx);
  if (header.join('|') !== TX_COLUMNS.join('|')) out.push({ what: 'Transactions columns', app: TX_COLUMNS.join(', '), file: header.join(', ') });

  const rows = readRows(tx);
  checkRows(rows, m.rows, out);
  const s = m.report.summary;
  const sum = (c: string) => rows.reduce((t, r) => t + toPaise(r.cells[c] ?? 0), 0);
  const openingAdded = s.otherBreakdown.openingBalances ?? 0;
  for (const [what, app, file] of [
    ['Income (sum of the Income column)', s.income, sum('Income')],
    ['Expenses (sum of the Expense column)', s.expenses, sum('Expense')],
    ['Other movements (Other column + opening balances added)', s.otherMovements, sum('Other movement') + openingAdded],
  ] as const)
    if (app !== file) out.push({ what, app: rs(app), file: rs(file) });

  // Cover totals, found by label.
  const cover = wb.sheet(SHEETS.cover);
  const coverValue = (label: string) => {
    let v: unknown;
    eachRow(cover, (row) => {
      if (row.get(1) === label) v = row.get(2) ?? null;
    });
    return v;
  };
  for (const [k, app] of [
    ['opening', s.openingCombined],
    ['income', s.income],
    ['expenses', s.expenses],
    ['net', s.netCashFlow],
    ['other', s.otherMovements],
    ['closing', s.closingCombined],
  ] as const) {
    const file = toPaise(coverValue(COVER_LABELS[k]));
    if (file !== app) out.push({ what: `Cover: ${COVER_LABELS[k]}`, app: rs(app), file: rs(file) });
  }
  if (coverValue(COVER_LABELS.integrity) !== '✔ OK') out.push({ what: 'Cover: integrity check', app: '✔ OK', file: String(coverValue(COVER_LABELS.integrity)) });
  // Opening + net + other = closing, recomputed from the file alone.
  const fileOpening = toPaise(coverValue(COVER_LABELS.opening));
  const fileClosing = toPaise(coverValue(COVER_LABELS.closing));
  if (fileOpening + sum('Income') - sum('Expense') + sum('Other movement') + openingAdded !== fileClosing)
    out.push({ what: 'Opening + income − expenses + other = closing (from the file)', app: rs(fileClosing), file: rs(fileOpening + sum('Income') - sum('Expense') + sum('Other movement') + openingAdded) });

  // Accounts: the sheet's numbers equal the app's, and opening + this month's rows = closing.
  const acc = wb.sheet(SHEETS.accounts);
  const moved = new Map<string, number>();
  for (const r of rows) for (const [a, d] of effects(r)) moved.set(a, (moved.get(a) ?? 0) + d);
  const sheetAccounts = new Map<string, { opening: number; closing: number }>();
  eachRow(acc, (row, n) => {
    if (n <= 3 || !row.get(1) || typeof row.get(4) !== 'number') return;
    sheetAccounts.set(String(row.get(1)), { opening: toPaise(row.get(4)), closing: toPaise(cellAt(acc, n, 10)) });
  });
  for (const a of m.accounts) {
    const f = sheetAccounts.get(a.name);
    if (!f) {
      out.push({ what: `Account ${a.name}`, app: 'listed', file: 'missing' });
      continue;
    }
    if (f.opening !== a.opening) out.push({ what: `${a.name}: opening`, app: rs(a.opening), file: rs(f.opening) });
    if (f.closing !== a.closing) out.push({ what: `${a.name}: closing`, app: rs(a.closing), file: rs(f.closing) });
    const fromRows = f.opening + a.openedInPeriod + (moved.get(a.name) ?? 0);
    if (fromRows !== f.closing) out.push({ what: `${a.name}: opening + this month's rows`, app: rs(f.closing), file: rs(fromRows) });
  }
  return out;
}

/** Validate a Data Export workbook: same rows, same ids, same totals per type and column. */
export async function validateData(bytes: Uint8Array, m: DataModel): Promise<Discrepancy[]> {
  const out: Discrepancy[] = [];
  let wb: XlsxBook;
  let tx: XlsxSheet | undefined;
  try {
    wb = readXlsx(bytes);
    tx = wb.sheet('Transactions');
  } catch (e) {
    return [{ what: 'Opening the file', app: 'a valid .xlsx', file: String(e) }];
  }
  if (!tx) return [{ what: 'Sheet "Transactions"', app: 'present', file: 'missing' }];
  const header = headerOf(tx);
  if (header.join('|') !== DATA_TX_COLUMNS.join('|')) out.push({ what: 'Transactions columns', app: DATA_TX_COLUMNS.join(', '), file: header.join(', ') });
  const rows = readRows(tx);
  checkRows(rows, m.rows, out);
  const sum = (c: string) => rows.reduce((t, r) => t + toPaise(r.cells[c] ?? 0), 0);
  for (const [what, app, file] of [
    ['Sum of Income', m.rows.reduce((t, r) => t + r.income, 0), sum('Income')],
    ['Sum of Expense', m.rows.reduce((t, r) => t + r.expense, 0), sum('Expense')],
    ['Sum of Transfer', m.rows.reduce((t, r) => t + r.transfer, 0), sum('Transfer')],
  ] as const)
    if (app !== file) out.push({ what, app: rs(app), file: rs(file) });
  for (const name of Object.keys(m.tables)) if (!wb.sheetNames.includes(name)) out.push({ what: `Sheet "${name}"`, app: 'present', file: 'missing' });
  return out;
}
