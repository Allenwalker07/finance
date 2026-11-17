/** Shared ExcelJS helpers: money and date formats, styles, page setup and column labels. */
import type ExcelJS from 'exceljs';

import type { TxType } from '../domain/ledger';

/** Indian grouping for amounts that are never negative (Excel allows only two conditions). */
export const INR_FORMAT = '[>=10000000]"₹"##\\,##\\,##\\,##0.00;[>=100000]"₹"##\\,##\\,##0.00;"₹"#,##0.00';
/**
 * Columns that can be negative: Western grouping (see Risks in docs/PLAN.md). One section only, so
 * Excel and Numbers both add the minus themselves; an explicit negative section showed "--₹305" in Numbers.
 */
export const SIGNED_FORMAT = '"₹"#,##0.00';
export const DATE_FORMAT = 'dd-mmm-yyyy';
export const PCT_FORMAT = '0.0%';

export const ACCENT = 'FF2B7671';
export const ACCENT_LIGHT = 'FFE3F0EE';
export const OK_FILL = 'FFDDF0E1';
export const NEAR_FILL = 'FFFDF1D8';
export const OVER_FILL = 'FFFBE0DE';

export const TYPE_LABEL: Record<TxType, string> = {
  expense: 'Expense',
  income: 'Income',
  transfer: 'Transfer',
  adjustment: 'Adjustment',
  lend: 'Lent',
  borrow: 'Borrowed',
  repay_in: 'Repayment in',
  repay_out: 'Repayment out',
  write_off: 'Write-off',
};
export const TYPE_FROM_LABEL = Object.fromEntries(Object.entries(TYPE_LABEL).map(([k, v]) => [v, k])) as Record<string, TxType>;

/** Paise → rupees. Exact: every paise value divided by 100 is the nearest double to the decimal. */
export const rupees = (paise: number) => paise / 100;
/** Rupees read back from a cell → paise. */
export const toPaise = (v: unknown) => (typeof v === 'number' ? Math.round(v * 100) : NaN);

/** 'YYYY-MM-DD' → a JS Date at UTC midnight, which ExcelJS writes as the exact Excel date serial. */
export function excelDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

/** A1-style column letter for a 1-based index. */
export function col(n: number): string {
  let s = '';
  for (; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

export function pageSetup(ws: ExcelJS.Worksheet, footer: string, landscape = false) {
  ws.pageSetup = { paperSize: 9, orientation: landscape ? 'landscape' : 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0 };
  ws.headerFooter = { oddFooter: `&L${footer.replace(/&/g, '&&')}&RPage &P of &N` };
}

export function title(ws: ExcelJS.Worksheet, text: string, sub?: string) {
  ws.getCell('A1').value = text;
  ws.getCell('A1').font = { size: 16, bold: true, color: { argb: ACCENT } };
  if (sub) {
    ws.getCell('A2').value = sub;
    ws.getCell('A2').font = { color: { argb: 'FF666666' } };
  }
}

/** A bold header row with the accent fill, for blocks that aren't Excel tables. */
export function headerRow(ws: ExcelJS.Worksheet, row: number, labels: string[], startCol = 1) {
  labels.forEach((l, i) => {
    const c = ws.getCell(row, startCol + i);
    c.value = l;
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ACCENT } };
  });
}

export function money(c: ExcelJS.Cell, paise: number, signed = false) {
  c.value = rupees(paise);
  c.numFmt = signed || paise < 0 ? SIGNED_FORMAT : INR_FORMAT;
}

/** A formula cell with its cached result, so viewers that don't recalculate still show the value. */
export function formula(c: ExcelJS.Cell, f: string, result: number | string, numFmt?: string) {
  c.value = { formula: f, result } as ExcelJS.CellFormulaValue;
  if (numFmt) c.numFmt = numFmt;
}

export function widths(ws: ExcelJS.Worksheet, w: number[]) {
  w.forEach((width, i) => (ws.getColumn(i + 1).width = width));
}

/** Excel tables need at least one data row; an empty table becomes a plain header row instead. */
export function table(ws: ExcelJS.Worksheet, name: string, row: number, startCol: number, columns: string[], rows: unknown[][]) {
  if (rows.length === 0) {
    headerRow(ws, row, columns, startCol);
    return;
  }
  ws.addTable({
    name,
    ref: `${col(startCol)}${row}`,
    headerRow: true,
    style: { theme: 'TableStyleMedium6', showRowStripes: true }, // teal in ExcelJS's default theme
    columns: columns.map((n) => ({ name: n, filterButton: true })),
    rows,
  });
}
