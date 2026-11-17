/** The timing dataset seeds the exact number of rows asked for, and the result is a valid ledger. */
import { seedPerf } from '../../src/demo/perf';
import { runChecks } from '../../src/services/verifyService';
import { testCtx } from '../helpers/setup';

it('seeds exactly the requested rows and passes Verify', () => {
  const ctx = testCtx();
  seedPerf(ctx, '2026-10-15', 600);
  expect(ctx.db.get<{ n: number }>('SELECT count(*) AS n FROM transactions')!.n).toBe(600);
  expect(ctx.db.get<{ n: number }>("SELECT count(*) AS n FROM transactions WHERE type = 'income'")!.n).toBeGreaterThan(0);
  expect(runChecks(ctx.db, '2026-10-15').filter((c) => !c.ok)).toEqual([]);
});
