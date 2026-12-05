/**
 * "Can I afford this?" against the real services: what it predicts for later days must be what
 * the app actually shows tomorrow once the purchase is recorded, in both safe-to-spend modes.
 */
import { affordBase, canAfford } from '../../src/domain/budget';
import { addDays } from '../../src/domain/period';
import { completeOnboarding } from '../../src/services/onboardingService';
import { getPlan } from '../../src/services/planQueries';
import { setSpendingAccounts } from '../../src/services/spendingService';
import { createTx } from '../../src/services/transactionService';
import { categoryId, testCtx } from '../helpers/setup';

const TODAY = '2026-10-21'; // 11 days left in October, counting today

function seeded() {
  const ctx = testCtx();
  completeOnboarding(ctx, {
    displayName: 'Alex',
    accounts: [
      { name: 'HDFC', type: 'bank', openingBalance: 900_000, openingDate: '2026-10-01' },
      { name: 'SBI', type: 'bank', openingBalance: 650_000, openingDate: '2026-10-01' },
    ],
    monthlyBudget: 1_200_000,
  });
  const hdfc = ctx.db.get<{ id: string }>('SELECT id FROM accounts WHERE name = ?', ['HDFC'])!.id;
  const snacks = categoryId(ctx, 'Snacks');
  const spend = (date: string, amount: number) => {
    createTx(ctx, { id: ctx.newId(), type: 'expense', date, amount, accountId: hdfc, categoryId: snacks });
    ctx.tick();
  };
  spend('2026-10-05', 300_000);
  spend(TODAY, 12_000);
  return { ctx, hdfc, spend };
}

function baseFor(ctx: ReturnType<typeof testCtx>, today: string) {
  const p = getPlan(ctx.db, today);
  return affordBase(p.spending, p.total?.allowance ?? null)!;
}

describe('can I afford this? with the services', () => {
  it.each(['budget', 'accounts'] as const)('%s: tomorrow’s daily amount is the one predicted', (mode) => {
    const { ctx, hdfc, spend } = seeded();
    if (mode === 'accounts') setSpendingAccounts(ctx, [hdfc]);
    const base = baseFor(ctx, TODAY);
    expect(base.source).toBe(mode);
    // Budget: ₹12,000 − ₹3,000 − ₹120 today. HDFC: ₹9,000 − ₹3,000 − ₹120 today.
    expect(base.left).toBe(mode === 'budget' ? 888_000 : 588_000);

    const amount = base.safeToday + 150_000; // more than today's share
    const c = canAfford(base, amount);
    expect(c.verdict).toBe('month');

    spend(TODAY, amount);
    const tomorrow = baseFor(ctx, addDays(TODAY, 1));
    expect(tomorrow.perDay).toBe(c.perDayAfter);
    expect(tomorrow.left).toBe(c.leftAfter);
  });

  it('nothing is saved by checking', () => {
    const { ctx } = seeded();
    const before = ctx.db.get<{ n: number }>('SELECT count(*) AS n FROM transactions')!.n;
    canAfford(baseFor(ctx, TODAY), 5_000_000);
    expect(ctx.db.get<{ n: number }>('SELECT count(*) AS n FROM transactions')!.n).toBe(before);
  });
});
