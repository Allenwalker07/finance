import { balances } from '../../src/domain/ledger';
import { getDefaultTotalBudget } from '../../src/services/budgetService';
import { ValidationError } from '../../src/services/context';
import { completeOnboarding, isOnboarded } from '../../src/services/onboardingService';
import { getSetting } from '../../src/services/setupService';
import { loadLedger } from '../../src/services/transactionService';
import { testCtx } from '../helpers/setup';

const input = {
  displayName: ' Alex ',
  accounts: [
    { name: 'HDFC', type: 'bank' as const, openingBalance: 1_840_000, openingDate: '2026-10-11' },
    { name: 'SBI', type: 'bank' as const, openingBalance: 650_000, openingDate: '2026-10-11' },
    { name: 'Cash', type: 'cash' as const, openingBalance: 80_000, openingDate: '2026-10-11' },
  ],
  monthlyBudget: 1_200_000,
};

describe('onboarding', () => {
  it('creates accounts, budget and profile atomically', () => {
    const ctx = testCtx();
    expect(isOnboarded(ctx.db)).toBe(false);
    completeOnboarding(ctx, input);
    expect(isOnboarded(ctx.db)).toBe(true);
    expect(getSetting(ctx.db, 'display_name', '')).toBe('Alex');
    expect(getDefaultTotalBudget(ctx.db)).toBe(1_200_000);
    const { accounts, txs } = loadLedger(ctx.db);
    expect(accounts).toHaveLength(3);
    expect(balances(accounts, txs).combined).toBe(2_570_000);
  });

  it('allows skipping the budget and negative/zero opening balances', () => {
    const ctx = testCtx();
    completeOnboarding(ctx, { ...input, monthlyBudget: null, accounts: [{ ...input.accounts[0], openingBalance: -5_000 }, { ...input.accounts[2], openingBalance: 0 }] });
    expect(getDefaultTotalBudget(ctx.db)).toBeNull();
    const { accounts, txs } = loadLedger(ctx.db);
    expect(balances(accounts, txs).combined).toBe(-5_000);
  });

  it('rejects bad input without saving anything', () => {
    const ctx = testCtx();
    const bad = { ...input, accounts: [input.accounts[0], { ...input.accounts[1], name: 'hdfc' }] };
    expect(() => completeOnboarding(ctx, bad)).toThrow(ValidationError);
    expect(() => completeOnboarding(ctx, { ...input, accounts: [] })).toThrow(/at least one account/);
    expect(isOnboarded(ctx.db)).toBe(false);
    expect(ctx.db.get<{ n: number }>('SELECT count(*) n FROM accounts')!.n).toBe(0);
  });

  it('cannot run twice', () => {
    const ctx = testCtx();
    completeOnboarding(ctx, input);
    expect(() => completeOnboarding(ctx, input)).toThrow(/already/);
    expect(ctx.db.get<{ n: number }>('SELECT count(*) n FROM accounts')!.n).toBe(3);
  });
});
