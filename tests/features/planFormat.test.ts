import { budgetStatus } from '../../src/domain/budget';
import { aheadOfPace, alertText, budgetStatusText, percent } from '../../src/features/plan/format';

const OCT = { key: '2026-10', start: '2026-10-01', end: '2026-10-31' };
const budget = (amount: number) => ({ id: 'b', key: 'total', scope: 'total' as const, targetId: null, amount, source: 'every' as const });

describe('plan wording', () => {
  it('alerts say how much is used, or how far over', () => {
    expect(alertText({ name: 'Food & Dining', threshold: 90, spent: 46_000, budget: budget(50_000) })).toBe('Food & Dining: 90% of ₹500 used');
    expect(alertText({ name: 'Food & Dining', threshold: 100, spent: 50_000, budget: budget(50_000) })).toBe('Food & Dining: budget of ₹500 used up');
    expect(alertText({ name: 'Total spending', threshold: 100, spent: 53_000, budget: budget(50_000) })).toBe('Over your Total spending budget by ₹30');
  });

  it('status lines for this month, a past month and over budget', () => {
    const tx = { id: 't', type: 'expense' as const, date: '2026-10-05', amount: 600_000, shareAmount: null, accountId: 'A', toAccountId: null, incomeClass: null, categoryId: null, topCategoryId: null, essential: null };
    const line = { scope: 'total' as const, targetId: null, amount: 1_200_000 };
    expect(budgetStatusText(budgetStatus(line, [tx], OCT, '2026-10-22'), 'current').text).toBe('₹6,000 left · ₹600/day');
    expect(budgetStatusText(budgetStatus(line, [tx], OCT, '2026-11-02'), 'past').text).toBe('₹6,000 under');
    const over = budgetStatusText(budgetStatus({ ...line, amount: 500_000 }, [tx], OCT, '2026-10-22'), 'current');
    expect(over).toEqual({ text: 'Over by ₹1,000', tone: 'warning' });
  });

  it('pace and percentages', () => {
    const s = budgetStatus({ scope: 'total', targetId: null, amount: 100 }, [], OCT, '2026-10-10');
    expect(aheadOfPace({ ...s, used: 0.5, left: 50 }, 10 / 31)).toBe(true);
    expect(aheadOfPace({ ...s, used: 0.4, left: 60 }, 10 / 31)).toBe(false);
    expect(percent(0.904)).toBe('90%');
    expect(percent(Infinity)).toBe('—');
  });
});
