import { createCategory, listCategoryTree, setCategoryArchived, updateCategory } from '../../src/services/categoryService';
import { completeOnboarding } from '../../src/services/onboardingService';
import { closePeriod } from '../../src/services/periodService';
import { getMonthReport } from '../../src/services/reportQueries';
import { createTx } from '../../src/services/transactionService';
import { categoryId, testCtx } from '../helpers/setup';

function setup() {
  const ctx = testCtx();
  completeOnboarding(ctx, { displayName: '', accounts: [{ name: 'HDFC', type: 'bank', openingBalance: 500_000, openingDate: '2026-09-01' }], monthlyBudget: null });
  const hdfc = ctx.db.get<{ id: string }>('SELECT id FROM accounts')!.id;
  return { ctx, hdfc };
}

describe('managing categories', () => {
  it('creates, renames with an emoji icon, and archives; history keeps the name', () => {
    const { ctx, hdfc } = setup();
    const rent = createCategory(ctx, { kind: 'expense', name: 'Rent paid', icon: '🤑', isEssential: true });
    createTx(ctx, { id: ctx.newId(), type: 'expense', date: '2026-10-11', amount: 866_700, accountId: hdfc, categoryId: rent });
    updateCategory(ctx, categoryId(ctx, 'Food & Dining'), { name: 'Food', icon: '🍜' });
    expect(listCategoryTree(ctx.db, 'expense').map((c) => [c.name, c.icon]).slice(-1)).toEqual([['Rent paid', '🤑']]);
    expect(listCategoryTree(ctx.db, 'expense').find((c) => c.name === 'Food')?.icon).toBe('🍜');

    setCategoryArchived(ctx, rent, true);
    expect(listCategoryTree(ctx.db, 'expense').some((c) => c.name === 'Rent paid')).toBe(false);
    const r = getMonthReport(ctx.db, '2026-10', '2026-10-29');
    expect(r.report.categories.map((c) => r.categories.get(c.categoryId!)?.name)).toEqual(['Rent paid']); // still in reports
    expect(ctx.db.get<{ n: number }>("SELECT count(*) AS n FROM audit_log WHERE entity = 'category'")!.n).toBe(3);
  });

  it('archiving a top-level category takes its subcategories with it', () => {
    const { ctx } = setup();
    const food = categoryId(ctx, 'Food & Dining');
    setCategoryArchived(ctx, food, true);
    expect(ctx.db.get<{ n: number }>('SELECT count(*) AS n FROM categories WHERE parent_id = ? AND archived_at IS NULL', [food])!.n).toBe(0);
    setCategoryArchived(ctx, food, false);
    expect(ctx.db.get<{ n: number }>('SELECT count(*) AS n FROM categories WHERE parent_id = ? AND archived_at IS NOT NULL', [food])!.n).toBe(0);
  });

  it('refuses duplicates, nameless and kind-less categories', () => {
    const { ctx } = setup();
    expect(() => createCategory(ctx, { kind: 'expense', name: ' groceries ' })).toThrow('already a category called “groceries”');
    expect(() => createCategory(ctx, { kind: 'expense', name: '  ' })).toThrow('Give the category a name');
    expect(() => createCategory(ctx, { kind: 'income', name: 'Pocket money' })).toThrow('what kind of income');
    expect(() => updateCategory(ctx, categoryId(ctx, 'Groceries'), { name: 'Transport' })).toThrow('already a category called');
    // An archived name can be used again.
    setCategoryArchived(ctx, categoryId(ctx, 'Gifts'), true);
    expect(() => createCategory(ctx, { kind: 'expense', name: 'Gifts' })).not.toThrow();
  });

  it('turning an income category into refunds changes past figures, so a closed month blocks it', () => {
    const { ctx, hdfc } = setup();
    const other = categoryId(ctx, 'Other income');
    createTx(ctx, { id: ctx.newId(), type: 'income', date: '2026-09-20', amount: 21_000, accountId: hdfc, categoryId: other });
    expect(getMonthReport(ctx.db, '2026-09', '2026-10-29').report.summary.income).toBe(21_000);
    closePeriod(ctx, '2026-09', '2026-10-29');
    expect(() => updateCategory(ctx, other, { incomeClass: 'refund' })).toThrow('2026-09 is closed');
    expect(() => updateCategory(ctx, other, { name: 'Other', icon: '💰' })).not.toThrow(); // names don't change figures
  });

  it('a refund category reduces spending instead of counting as income', () => {
    const { ctx, hdfc } = setup();
    const payBack = categoryId(ctx, 'Refunds & cashback');
    updateCategory(ctx, payBack, { name: 'pay back', icon: '⏪' });
    createTx(ctx, { id: ctx.newId(), type: 'expense', date: '2026-10-11', amount: 54_000, accountId: hdfc, categoryId: categoryId(ctx, 'Food & Dining') });
    createTx(ctx, { id: ctx.newId(), type: 'income', date: '2026-10-11', amount: 21_000, accountId: hdfc, categoryId: payBack });
    const s = getMonthReport(ctx.db, '2026-10', '2026-10-29').report.summary;
    expect([s.income, s.expenses]).toEqual([0, 33_000]);
  });
});
