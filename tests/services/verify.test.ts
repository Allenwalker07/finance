import { completeOnboarding } from '../../src/services/onboardingService';
import { closePeriod } from '../../src/services/periodService';
import { createTx } from '../../src/services/transactionService';
import { runChecks } from '../../src/services/verifyService';
import { categoryId, testCtx } from '../helpers/setup';

function setup() {
  const ctx = testCtx();
  completeOnboarding(ctx, {
    displayName: 'Alex',
    accounts: [
      { name: 'HDFC', type: 'bank', openingBalance: 1_000_000, openingDate: '2026-09-01' },
      { name: 'Cash', type: 'cash', openingBalance: 50_000, openingDate: '2026-09-01' },
    ],
    monthlyBudget: 1_200_000,
  });
  const [hdfc, cash] = ['HDFC', 'Cash'].map((n) => ctx.db.get<{ id: string }>('SELECT id FROM accounts WHERE name = ?', [n])!.id);
  createTx(ctx, { id: ctx.newId(), type: 'expense', date: '2026-09-12', amount: 10_000, accountId: hdfc, categoryId: categoryId(ctx, 'Snacks') });
  createTx(ctx, { id: ctx.newId(), type: 'transfer', date: '2026-10-02', amount: 200_000, accountId: hdfc, toAccountId: cash });
  createTx(ctx, { id: ctx.newId(), type: 'income', date: '2026-10-03', amount: 500_000, accountId: hdfc, categoryId: categoryId(ctx, 'Allowance') });
  return { ctx, hdfc };
}

const failing = (checks: ReturnType<typeof runChecks>) => checks.filter((c) => !c.ok).map((c) => c.id);

describe('Verify my data', () => {
  it('a healthy database passes every check', () => {
    const { ctx } = setup();
    closePeriod(ctx, '2026-09', '2026-10-05');
    const checks = runChecks(ctx.db, '2026-10-26');
    expect(checks.map((c) => c.id)).toEqual(['integrity', 'links', 'rules', 'balances', 'months', 'snapshots']);
    expect(failing(checks)).toEqual([]);
    expect(checks.find((c) => c.id === 'snapshots')!.detail).toEqual(['1 closed month matches its snapshot']);
  });

  it('catches a row changed behind the app’s back in a closed month', () => {
    const { ctx } = setup();
    closePeriod(ctx, '2026-09', '2026-10-05');
    ctx.db.run("UPDATE transactions SET amount = 12000 WHERE date = '2026-09-12'"); // bypasses the services
    const snap = runChecks(ctx.db, '2026-10-26').find((c) => c.id === 'snapshots')!;
    expect(snap.ok).toBe(false);
    expect(snap.detail).toContain('2026-09: expenses was ₹100.00, now ₹120.00');
  });

  it('catches rows that break the rules or point nowhere', () => {
    const { ctx, hdfc } = setup();
    ctx.db.exec('PRAGMA foreign_keys = OFF');
    ctx.db.run(
      "INSERT INTO transactions (id, type, date, amount, account_id, category_id, created_at, updated_at) VALUES ('bad', 'expense', '2026-08-01', 500, ?, 'no-such-category', 'x', 'x')",
      [hdfc],
    );
    ctx.db.exec('PRAGMA foreign_keys = ON');
    const checks = runChecks(ctx.db, '2026-10-26');
    expect(failing(checks)).toEqual(expect.arrayContaining(['links', 'rules']));
    expect(checks.find((c) => c.id === 'rules')!.detail[0]).toContain('before the account');
  });
});
