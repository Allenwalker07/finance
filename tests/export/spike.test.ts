import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { buildSpikeWorkbook, readBackSpike, type SpikeRow } from '../../src/export/spikeWorkbook';

const rows: SpikeRow[] = [
  { id: 'T1', date: '2026-10-02', type: 'income', amountPaise: 200_000, category: 'Allowance', account: 'A' },
  { id: 'T2', date: '2026-10-03', type: 'expense', amountPaise: 100_000, category: 'Food & Dining', account: 'A' },
  { id: 'T3', date: '2026-10-04', type: 'transfer', amountPaise: 300_000, category: '', account: 'A → B' },
  { id: 'T4', date: '2028-02-29', type: 'expense', amountPaise: 12_550_050, category: 'Shopping', account: 'B' },
  { id: 'T5', date: '2026-10-05', type: 'expense', amountPaise: 3, category: 'Snacks', account: 'B' },
];

describe('ExcelJS spike (Node)', () => {
  it('writes a genuine xlsx whose read-back matches the source exactly', async () => {
    const bytes = await buildSpikeWorkbook(rows);
    expect(Array.from(bytes.slice(0, 2))).toEqual([0x50, 0x4b]); // "PK" zip signature, not CSV
    const back = await readBackSpike(bytes);
    expect(back).toEqual({ rows: 5, uniqueIds: 5, expensePaise: 100_000 + 12_550_050 + 3, datesAreDates: true, amountsAreNumbers: true });
    const out = process.env.SPIKE_XLSX_DIR;
    if (out) {
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, 'spike.xlsx'), bytes);
    }
  });
});
