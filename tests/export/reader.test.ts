/** The read-back reader sees exactly what ExcelJS sees, on every cell of every sheet. */
import ExcelJS from 'exceljs';

import { seedDemo } from '../../src/demo/seed';
import { buildDataWorkbook } from '../../src/export/dataWorkbook';
import { buildReportWorkbook } from '../../src/export/reportWorkbook';
import { readXlsx } from '../../src/export/xlsxReader';
import { getDataModel, getReportModel } from '../../src/services/exportQueries';
import { testCtx } from '../helpers/setup';

async function compare(bytes: Uint8Array) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
  const mine = readXlsx(bytes);
  expect(mine.sheetNames).toEqual(wb.worksheets.map((w) => w.name));
  let cells = 0;
  for (const ws of wb.worksheets) {
    const sheet = mine.sheet(ws.name)!;
    const theirs: string[] = [];
    const noResult = new Set<string>(); // formulas saved without a cached result: Excel computes them on open
    ws.eachRow((row, r) =>
      row.eachCell((c, col) => {
        let v = c.value as unknown;
        if (v && typeof v === 'object' && 'formula' in v && !('result' in v)) return void noResult.add(`${r},${col}`);
        if (v && typeof v === 'object' && 'result' in v) v = (v as ExcelJS.CellFormulaValue).result;
        if (v && typeof v === 'object' && 'richText' in v) v = (v as ExcelJS.CellRichTextValue).richText.map((t) => t.text).join('');
        if (v == null || v === '') return;
        theirs.push(`${ws.name}!${r},${col}=${v instanceof Date ? v.toISOString() : JSON.stringify(v)}`);
      }),
    );
    const ours: string[] = [];
    for (const [r, row] of sheet.rows)
      for (const [col, v] of row) if (v !== '' && !noResult.has(`${r},${col}`)) ours.push(`${ws.name}!${r},${col}=${v instanceof Date ? v.toISOString() : JSON.stringify(v)}`);
    expect(ours.sort()).toEqual(theirs.sort());
    cells += ours.length;
  }
  return cells;
}

it('matches ExcelJS on a full Monthly Report and a Data export', async () => {
  const ctx = testCtx();
  seedDemo(ctx, '2026-10-15');
  expect(await compare(await buildReportWorkbook(getReportModel(ctx.db, '2026-09', '2026-10-15', ctx.now(), 't')))).toBeGreaterThan(1000);
  expect(await compare(await buildDataWorkbook(getDataModel(ctx.db, { kind: 'all' }, {}, ctx.now(), 't')))).toBeGreaterThan(5000);
}, 60_000);

it('rejects a file that is not an xlsx', () => {
  expect(() => readXlsx(new Uint8Array([1, 2, 3]))).toThrow();
});
