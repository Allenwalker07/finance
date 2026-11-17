/** Timing check at 10,000 rows (Deliverable 9 targets) in Node. Run: npm run test:perf. On the phone: scripts/perf.sh */
import { createBackup } from '../../src/backup/backup';
import { seedPerf } from '../../src/demo/perf';
import { exportData, exportReport } from '../../src/export/run';
import { completeOnboarding } from '../../src/services/onboardingService';
import { categoryId, testCtx } from '../helpers/setup';

it('10k rows: monthly report, full data export and backup', async () => {
  const ctx = testCtx();
  completeOnboarding(ctx, { displayName: '', accounts: [{ name: 'HDFC', type: 'bank', openingBalance: 100_000_000, openingDate: '2024-01-01' }], monthlyBudget: 1_200_000 });
  const hdfc = ctx.db.get<{ id: string }>('SELECT id FROM accounts')!.id;
  const cat = categoryId(ctx, 'Snacks');
  const now = ctx.now();
  ctx.db.transaction((db) => {
    for (let i = 0; i < 10_000; i++) {
      const d = new Date(Date.UTC(2024, 0, 1) + Math.floor(i / 10_000 * 1000) * 86_400_000).toISOString().slice(0, 10);
      db.run("INSERT INTO transactions (id, type, date, amount, account_id, category_id, created_at, updated_at) VALUES (?, 'expense', ?, ?, ?, ?, ?, ?)", [`t${i}`, d, 1_000 + (i % 500), hdfc, cat, now, now]);
    }
  });
  let t = Date.now();
  const r = await exportReport(ctx.db, '2025-06', '2026-10-26', now, '1');
  const reportMs = Date.now() - t;
  t = Date.now();
  const all = await exportData(ctx.db, { kind: 'all' }, {}, '2026-10-26', now, '1');
  const dataMs = Date.now() - t;
  t = Date.now();
  createBackup(ctx, '1');
  const backupMs = Date.now() - t;
  console.log(JSON.stringify({ reportRows: r.model.rows.length, reportMs, dataRows: all.model.rows.length, dataMs, backupMs }));
  expect(r.ok && all.ok).toBe(true);
}, 120_000);

it('seeding the 10,000-row timing database', () => {
  const ctx = testCtx();
  const t = Date.now();
  seedPerf(ctx, '2026-10-26');
  console.log(JSON.stringify({ seedMs: Date.now() - t, rows: ctx.db.get<{ n: number }>('SELECT count(*) AS n FROM transactions')!.n }));
}, 120_000);
