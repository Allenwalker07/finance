/**
 * The Deliverable 9 timing checks that don't need the screen: each runs a few times on the open
 * database and reports the median (the first run warms SQLite's cache, as everyday use would).
 */
import Constants from 'expo-constants';
import { File, Paths } from 'expo-file-system';

import { CryptoDigestAlgorithm, digest } from 'expo-crypto';

import { createBackupAsync } from '../../backup/backup';
import { localToday, periodFor } from '../../domain/period';
import { exportData, exportReport } from '../../export/run';
import { groupByDay, listActivity } from '../../services/activityQueries';
import type { Ctx } from '../../services/context';
import { getHomeSummary } from '../../services/homeQueries';
import { loadReportLedger, startDay } from '../../services/ledgerQueries';
import { getPlan } from '../../services/planQueries';

export interface PerfLine {
  name: string;
  /** Median of the runs, in ms. */
  ms: number;
  /** The Deliverable 9 target, in ms (null: shown for context only). */
  target: number | null;
  /** When the figure isn't milliseconds (e.g. "%"). */
  unit?: string;
  detail?: string;
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

function time(name: string, target: number | null, runs: number, fn: () => string | void): PerfLine {
  const ms: number[] = [];
  let detail: string | void = undefined;
  for (let i = 0; i < runs; i++) {
    const t = performance.now();
    detail = fn();
    ms.push(performance.now() - t);
  }
  return { name, ms: Math.round(median(ms) * 10) / 10, target, detail: detail || undefined };
}

async function timeAsync(name: string, target: number, fn: () => Promise<string>): Promise<PerfLine> {
  const t = performance.now();
  const detail = await fn();
  return { name, ms: Math.round(performance.now() - t), target, detail };
}

/** Lets the screen repaint between steps, so the progress list moves. */
const yieldFrame = () => new Promise<void>((r) => requestAnimationFrame(() => r()));

export async function runDataChecks(ctx: Ctx, push: (l: PerfLine) => void): Promise<void> {
  const db = ctx.db;
  const today = localToday();
  const rows = db.get<{ n: number }>('SELECT count(*) AS n FROM transactions WHERE deleted_at IS NULL')!.n;
  push(time('Load every transaction', null, 5, () => `${loadReportLedger(db).txs.length} rows`));
  await yieldFrame();
  push(time('Dashboard recompute (Home)', 50, 5, () => void getHomeSummary(db, today)));
  await yieldFrame();
  push(time('Plan recompute', 50, 5, () => void getPlan(db, today)));
  await yieldFrame();
  push(time('Search “swiggy”', 150, 5, () => `${groupByDay(listActivity(db, { search: 'swiggy' }, 2000)).length} days`));
  await yieldFrame();
  const food = db.get<{ id: string }>("SELECT id FROM categories WHERE name = 'Food & Dining'")!.id;
  push(time('Filter: Food & Dining', 150, 5, () => `${listActivity(db, { categoryId: food }, 2000).length} rows`));
  await yieldFrame();
  const key = periodFor(today, startDay(db)).key;
  push(await timeAsync('Monthly report export', 2000, async () => {
    const r = await exportReport(db, key, today, ctx.now(), Constants.expoConfig?.version ?? '0');
    if (!r.ok) throw new Error(`Report export failed: ${r.problems.length} problems`);
    return `${r.rows} rows, read back OK`;
  }));
  await yieldFrame();
  push(await timeAsync(`Full data export (${rows} rows)`, 10_000, async () => {
    const r = await exportData(db, { kind: 'all' }, {}, today, ctx.now(), Constants.expoConfig?.version ?? '0');
    if (!r.ok) throw new Error(`Data export failed: ${r.problems.length} problems`);
    return `${r.rows} rows, read back OK`;
  }));
  await yieldFrame();
  push(await timeAsync(`Backup (${rows} rows)`, 3000, async () => {
    const { bytes } = await createBackupAsync(ctx, Constants.expoConfig?.version ?? '0', null, async (b) => new Uint8Array(await digest(CryptoDigestAlgorithm.SHA256, b as Uint8Array<ArrayBuffer>)));
    const f = new File(Paths.cache, 'perf-backup.fbak');
    if (f.exists) f.delete();
    f.create();
    f.write(bytes);
    f.delete();
    return `${Math.round(bytes.length / 1024)} KB written`;
  }));
}

export function writePerfResults(result: unknown): string {
  const f = new File(Paths.document, 'perf-check.json');
  if (f.exists) f.delete();
  f.create();
  f.write(JSON.stringify(result, null, 2));
  return f.uri;
}
