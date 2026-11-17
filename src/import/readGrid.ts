/**
 * File bytes → a grid of cells for the importer. CSV is parsed by `src/domain/csv.ts`;
 * XLSX is read with ExcelJS (verified on Hermes in the Phase 0 spike). No database, no Expo
 * APIs, so it runs the same in tests.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import ExcelJS from 'exceljs';
import { strFromU8 } from 'fflate';

import { parseCsv } from '../domain/csv';
import { ImportFormatError, parseSheet, type Cell, type Grid, type ParsedSheet } from '../domain/importer';

export function fileSha256(bytes: Uint8Array): string {
  return bytesToHex(sha256(bytes));
}

const isXlsx = (bytes: Uint8Array) => bytes[0] === 0x50 && bytes[1] === 0x4b; // "PK": a zip container

function excelCell(v: ExcelJS.CellValue): Cell {
  if (v == null) return null;
  if (typeof v === 'number' || typeof v === 'string') return v;
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (v instanceof Date) {
    // ExcelJS gives date cells as UTC midnight of the calendar date.
    return Number.isNaN(v.getTime()) ? null : { date: v.toISOString().slice(0, 10) };
  }
  if (typeof v === 'object') {
    if ('result' in v) return excelCell((v as { result?: ExcelJS.CellValue }).result ?? null); // formula
    if ('richText' in v) return (v as ExcelJS.CellRichTextValue).richText.map((t) => t.text).join('');
    if ('text' in v) return String((v as { text: unknown }).text);
    if ('error' in v) return null;
  }
  return String(v);
}

async function xlsxGrids(bytes: Uint8Array): Promise<{ name: string; grid: Grid }[]> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  } catch {
    throw new ImportFormatError('This file could not be opened as an Excel workbook. It may be damaged or password-protected.');
  }
  const out: { name: string; grid: Grid }[] = [];
  wb.eachSheet((ws) => {
    const grid: Grid = [];
    ws.eachRow({ includeEmpty: true }, (row, n) => {
      const cells: Cell[] = [];
      for (let c = 1; c <= Math.max(ws.columnCount, row.cellCount); c++) cells.push(excelCell(row.getCell(c).value));
      grid[n - 1] = cells;
    });
    for (let i = 0; i < grid.length; i++) grid[i] ??= [];
    out.push({ name: ws.name, grid });
  });
  return out;
}

export interface ReadResult {
  sheet: ParsedSheet;
  /** The worksheet used, for workbooks. */
  sheetName: string | null;
  sha256: string;
}

/** Read a CSV or XLSX file. For a workbook, the first worksheet with a recognisable header is used. */
export async function readImportFile(bytes: Uint8Array): Promise<ReadResult> {
  if (bytes.length === 0) throw new ImportFormatError('The file is empty.');
  const digest = fileSha256(bytes);
  if (!isXlsx(bytes)) {
    let text: string;
    try {
      text = strFromU8(bytes);
    } catch {
      throw new ImportFormatError('This file is not a text CSV file.');
    }
    return { sheet: parseSheet(parseCsv(text)), sheetName: null, sha256: digest };
  }
  let firstError: unknown = null;
  for (const { name, grid } of await xlsxGrids(bytes)) {
    try {
      return { sheet: parseSheet(grid), sheetName: name, sha256: digest };
    } catch (e) {
      firstError ??= e;
    }
  }
  throw firstError ?? new ImportFormatError('The workbook has no worksheets.');
}
