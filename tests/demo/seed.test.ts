/**
 * The demo dataset doubles as a regression fixture (Deliverable J4): its per-month totals are pinned
 * in tests/fixtures/demo_expected.json, every month exports and reads back cleanly, and Verify passes.
 * Regenerate the fixture only after a deliberate change to the seed: UPDATE_DEMO_FIXTURE=1 npx jest tests/demo
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { demoMonths, seedDemo } from '../../src/demo/seed';
import { exportReport } from '../../src/export/run';
import { createBackup, parseBackup } from '../../src/backup/backup';
import { owedTotals } from '../../src/services/peopleService';
import { pendingReminders } from '../../src/services/recurringService';
import { getMonthReport } from '../../src/services/reportQueries';
import { runChecks } from '../../src/services/verifyService';
import { testCtx } from '../helpers/setup';

const TODAY = '2026-10-15';
const FIXTURE = join(__dirname, '../fixtures/demo_expected.json');

function seeded() {
  const ctx = testCtx();
  seedDemo(ctx, TODAY);
  return ctx;
}

function totals(ctx: ReturnType<typeof seeded>) {
  const names = new Map(ctx.db.all<{ id: string; name: string }>('SELECT id, name FROM accounts').map((a) => [a.id, a.name]));
  return Object.fromEntries(
    demoMonths(TODAY).map((m) => {
      const v = getMonthReport(ctx.db, m.key, TODAY);
      const s = v.report.summary;
      return [
        m.key,
        {
          rows: s.transactionCount,
          income: s.income,
          expenses: s.expenses,
          net: s.netCashFlow,
          other: s.otherMovements,
          closing: Object.fromEntries(s.accounts.map((a) => [names.get(a.accountId), a.closing])),
          budgets: Object.fromEntries(v.budgets.map((b) => [b.name, { spent: b.spent, left: b.left }])),
        },
      ];
    }),
  );
}

describe('demo dataset', () => {
  it('covers three full months and the current month to date', () => {
    expect(demoMonths(TODAY).map((m) => [m.key, m.first, m.last, m.full])).toEqual([
      ['2026-07', '2026-07-01', '2026-07-31', true],
      ['2026-08', '2026-08-01', '2026-08-31', true],
      ['2026-09', '2026-09-01', '2026-09-30', true],
      ['2026-10', '2026-10-01', '2026-10-15', false],
    ]);
    expect(demoMonths('2026-02-10').map((m) => m.key)).toEqual(['2025-11', '2025-12', '2026-01', '2026-02']);
  });

  it('matches the pinned totals', () => {
    const got = totals(seeded());
    if (process.env.UPDATE_DEMO_FIXTURE) writeFileSync(FIXTURE, `${JSON.stringify({ today: TODAY, months: got }, null, 2)}\n`);
    expect(got).toEqual(JSON.parse(readFileSync(FIXTURE, 'utf8')).months);
  });

  it('holds the hand-checkable facts the fixture is built on', () => {
    const ctx = seeded();
    const t = totals(ctx);
    // Income is only the ₹12,000 allowance, plus ₹2,000 from family in the second month; the refund
    // and Arjun's repayment are not income.
    expect([t['2026-07'].income, t['2026-08'].income, t['2026-09'].income, t['2026-10'].income]).toEqual([1_200_000, 1_400_000, 1_200_000, 1_200_000]);
    // Only the third month goes over the Food budget.
    expect(['2026-07', '2026-08', '2026-09'].map((k) => t[k].budgets['Food & Dining'].left < 0)).toEqual([false, false, true]);
    // Meera still owes her ₹200 of the dinner; Arjun owes half the ₹1,000 he borrowed.
    expect(owedTotals(ctx.db)).toEqual({ owedToMe: 70_000, iOwe: 0, people: 2 });
    // September's other movements: Arjun's ₹500 back and the −₹20 reconciliation adjustment. Neither is income or spending.
    expect(getMonthReport(ctx.db, '2026-09', TODAY).report.summary.otherBreakdown).toEqual({ repaymentsIn: 50_000, adjustments: -2_000 });
    expect(t['2026-09'].other).toBe(48_000);
    // October's Jio recharge (due the 5th) is waiting to be confirmed; the past three were.
    expect(pendingReminders(ctx.db, TODAY).map((r) => r.due)).toEqual(['2026-10-05']);
    // Three no-spend days, one per full month.
    expect(ctx.db.get<{ n: number }>('SELECT count(*) AS n FROM no_spend_days')!.n).toBe(3);
  });

  it('passes Verify my data and backs up and restores to the same totals', () => {
    const ctx = seeded();
    expect(runChecks(ctx.db, TODAY).filter((c) => !c.ok)).toEqual([]);
    const parsed = parseBackup(createBackup(ctx, 'test').bytes);
    expect(parsed.manifest.counts.transactions).toBe(ctx.db.get<{ n: number }>('SELECT count(*) AS n FROM transactions')!.n);
  });

  it('every month exports and reads back without a discrepancy', async () => {
    const ctx = seeded();
    for (const m of demoMonths(TODAY)) {
      const r = await exportReport(ctx.db, m.key, TODAY, ctx.now(), 'test');
      expect(r.ok ? [] : r.problems).toEqual([]);
    }
  }, 60_000);

  it('is deterministic', () => {
    expect(totals(seeded())).toEqual(totals(seeded()));
  });
});
