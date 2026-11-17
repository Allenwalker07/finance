/**
 * Phase 0 spike: proves ExcelJS can produce a genuine, styled .xlsx (real dates, numeric money,
 * Indian number format, an Excel table with filters, frozen header, a formula, conditional
 * formatting) — on Hermes on the iPhone and in Node. Replaced by the real report in Phase 5.
 */
import { excel } from './excel';

export const INR_FORMAT = '[>=10000000]"₹"##\\,##\\,##\\,##0.00;[>=100000]"₹"##\\,##\\,##0.00;"₹"#,##0.00';

export type SpikeRow = { id: string; date: string; type: string; amountPaise: number; category: string; account: string };

/** 'YYYY-MM-DD' → a JS Date at UTC midnight, which ExcelJS writes as the exact Excel date serial. */
export function excelDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export async function buildSpikeWorkbook(rows: SpikeRow[]): Promise<Uint8Array> {
  const wb = new (excel().Workbook)();
  wb.creator = 'Finance';
  wb.created = new Date(Date.UTC(2026, 9, 11));
  const ws = wb.addWorksheet('Transactions', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = [
    { key: 'id', width: 14 },
    { key: 'date', width: 14 },
    { key: 'type', width: 12 },
    { key: 'amount', width: 16 },
    { key: 'category', width: 20 },
    { key: 'account', width: 16 },
  ];
  ws.addTable({
    name: 'tblTx',
    ref: 'A1',
    headerRow: true,
    totalsRow: false,
    style: { theme: 'TableStyleMedium2', showRowStripes: true },
    columns: ['ID', 'Date', 'Type', 'Amount', 'Category', 'Account'].map((name) => ({ name, filterButton: true })),
    rows: rows.map((r) => [r.id, excelDate(r.date), r.type, r.amountPaise / 100, r.category, r.account]),
  });
  ws.getColumn(2).numFmt = 'dd-mmm-yyyy';
  ws.getColumn(4).numFmt = INR_FORMAT;

  const last = rows.length + 1;
  const sum = ws.getCell(`D${last + 2}`);
  ws.getCell(`C${last + 2}`).value = 'Expenses';
  sum.value = { formula: `SUMIFS(D2:D${last},C2:C${last},"expense")`, result: rows.filter((r) => r.type === 'expense').reduce((s, r) => s + r.amountPaise, 0) / 100 };
  sum.numFmt = INR_FORMAT;
  sum.font = { bold: true };
  ws.addConditionalFormatting({
    ref: `D2:D${last}`,
    rules: [{ type: 'cellIs', operator: 'greaterThan', priority: 1, formulae: ['1000'], style: { fill: { type: 'pattern', pattern: 'solid', bgColor: { argb: 'FFFDE2E1' } } } }],
  });
  ws.pageSetup = { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0 };

  const buf = await wb.xlsx.writeBuffer();
  return new Uint8Array(buf as ArrayBuffer);
}

/** Read the workbook back and recompute what the app expects — the export validation pattern. */
export async function readBackSpike(bytes: Uint8Array) {
  const wb = new (excel().Workbook)();
  await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  const ws = wb.getWorksheet('Transactions');
  if (!ws) throw new Error('Transactions sheet missing');
  const ids = new Set<string>();
  let rows = 0;
  let expensePaise = 0;
  let datesAreDates = true;
  let amountsAreNumbers = true;
  ws.eachRow((row, n) => {
    if (n === 1 || !row.getCell(1).value || row.getCell(1).value === null) return;
    const id = String(row.getCell(1).value);
    const date = row.getCell(2).value;
    const amount = row.getCell(4).value;
    if (!id || typeof row.getCell(3).value !== 'string') return; // summary rows
    ids.add(id);
    rows++;
    if (!(date instanceof Date)) datesAreDates = false;
    if (typeof amount !== 'number') amountsAreNumbers = false;
    else if (row.getCell(3).value === 'expense') expensePaise += Math.round(amount * 100);
  });
  return { rows, uniqueIds: ids.size, expensePaise, datesAreDates, amountsAreNumbers };
}
