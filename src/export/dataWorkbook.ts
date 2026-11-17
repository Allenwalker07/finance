/**
 * The Data Export workbook (Deliverable 7): a short cover, every transaction with every field in
 * `tblTx`, and the reference tables as they are stored. Meant for your own analysis or another app.
 */
import type ExcelJS from 'exceljs';

import type { SqlValue } from '../db/types';
import type { DataModel, ExportRow } from '../services/exportQueries';
import { excel } from './excel';
import { DATE_FORMAT, excelDate, INR_FORMAT, pageSetup, rupees, SIGNED_FORMAT, table, title, TYPE_LABEL, widths } from './xlsx';

export const DATA_TX_COLUMNS = [
  'ID', 'Date', 'Type', 'Amount', 'My share', 'Income', 'Expense', 'Transfer', 'Category', 'Subcategory', 'Account', 'To account',
  'Person', 'Payee', 'Payment method', 'UPI ref', 'Description', 'Notes', 'Essential', 'Tags', 'Space', 'Original currency',
  'Original amount', 'Exchange rate', 'Recurring rule', 'Import batch', 'Flagged', 'Adjustment reason', 'Created', 'Updated', 'Deleted',
] as const;

/** Raw-table columns that hold paise; they are written in rupees like every other money cell. */
const MONEY_COLUMNS = new Set(['opening_balance', 'last_reconciled_balance', 'amount', 'target_amount']);

function txRow(r: ExportRow): unknown[] {
  return [
    r.id, excelDate(r.date), TYPE_LABEL[r.type], rupees(r.amount), r.share == null ? null : rupees(r.share), rupees(r.income), rupees(r.expense),
    rupees(r.transfer), r.category, r.subcategory, r.account, r.toAccount, r.person, r.payee, r.paymentMethod, r.upiRef, r.description,
    r.notes, r.essential, r.tags, r.space, r.origCurrency, r.origAmount == null ? null : r.origAmount / 100,
    r.fxRateMicros == null ? null : r.fxRateMicros / 1e6, r.recurringRuleId, r.importBatchId, r.flagged, r.adjustmentReason, r.createdAt,
    r.updatedAt, false,
  ];
}

function rawSheet(wb: ExcelJS.Workbook, name: string, rows: Record<string, SqlValue>[], footer: string) {
  const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
  if (rows.length === 0) {
    ws.getCell('A1').value = `No ${name.toLowerCase()} yet`;
    return;
  }
  const cols = Object.keys(rows[0]);
  table(ws, `tbl${name}`, 1, 1, cols, rows.map((r) => cols.map((c) => (MONEY_COLUMNS.has(c) && typeof r[c] === 'number' ? rupees(r[c] as number) : r[c]))));
  cols.forEach((c, i) => {
    if (MONEY_COLUMNS.has(c)) ws.getColumn(i + 1).numFmt = SIGNED_FORMAT;
    ws.getColumn(i + 1).width = Math.min(40, Math.max(10, c.length + 2, ...rows.slice(0, 50).map((r) => String(r[c] ?? '').length + 1)));
  });
  pageSetup(ws, footer, true);
}

export async function buildDataWorkbook(m: DataModel): Promise<Uint8Array> {
  const wb = new (excel().Workbook)();
  wb.creator = 'Finance';
  wb.created = new Date(m.generatedAt);
  const what = m.dates ? `${m.dates.start} to ${m.dates.end}` : 'All time';
  const footer = `Finance data · ${what}`;

  const cover = wb.addWorksheet('Cover');
  title(cover, 'Finance — Data export', what);
  const meta: [string, string | number][] = [
    ['Generated', m.generatedAt.replace('T', ' ').slice(0, 19) + ' UTC'],
    ['App version', m.appVersion],
    ['Schema version', m.schemaVersion],
    ['Filters', m.filterText],
    ['Transactions', m.rows.length],
    ['Note', 'Every live transaction (deleted ones are left out). Amounts are in rupees. This is a data file, not a backup: use Backup in the app to keep everything.'],
  ];
  meta.forEach(([k, v], i) => {
    cover.getCell(4 + i, 1).value = k;
    cover.getCell(4 + i, 1).font = { bold: true };
    cover.getCell(4 + i, 2).value = v;
  });
  widths(cover, [18, 100]);

  const tx = wb.addWorksheet('Transactions', { views: [{ state: 'frozen', ySplit: 1 }] });
  table(tx, 'tblTx', 1, 1, [...DATA_TX_COLUMNS], m.rows.map(txRow));
  const c = (name: (typeof DATA_TX_COLUMNS)[number]) => DATA_TX_COLUMNS.indexOf(name) + 1;
  tx.getColumn(c('Date')).numFmt = DATE_FORMAT;
  for (const n of ['Amount', 'Expense'] as const) tx.getColumn(c(n)).numFmt = SIGNED_FORMAT;
  for (const n of ['My share', 'Income', 'Transfer'] as const) tx.getColumn(c(n)).numFmt = INR_FORMAT;
  widths(tx, [38, 13, 14, 13, 12, 12, 12, 12, 22, 20, 16, 16, 14, 18, 15, 16, 28, 24, 10, 16, 10, 10, 12, 12, 38, 38, 8, 24, 26, 26, 8]);
  pageSetup(tx, footer, true);

  for (const [name, rows] of Object.entries(m.tables)) rawSheet(wb, name, rows, footer);
  const buf = await wb.xlsx.writeBuffer();
  return new Uint8Array(buf as ArrayBuffer);
}
