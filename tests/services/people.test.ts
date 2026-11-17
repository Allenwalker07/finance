import { ValidationError } from '../../src/services/context';
import { completeOnboarding } from '../../src/services/onboardingService';
import {
  balanceWith,
  ensurePerson,
  listPeople,
  owedTotals,
  personHistory,
  recordDebt,
  renamePerson,
  setPersonArchived,
  settleUp,
  writeOff,
} from '../../src/services/peopleService';
import { getHomeSummary } from '../../src/services/homeQueries';
import { createTx, deleteTx, getSplits, restoreTx, updateTx } from '../../src/services/transactionService';
import { runChecks } from '../../src/services/verifyService';
import { equalSplit } from '../../src/domain/split';
import { categoryId, testCtx } from '../helpers/setup';

function setup() {
  const ctx = testCtx();
  completeOnboarding(ctx, {
    displayName: 'Alex',
    accounts: [{ name: 'HDFC', type: 'bank', openingBalance: 1_000_000, openingDate: '2026-09-01' }],
    monthlyBudget: 1_200_000,
  });
  const hdfc = ctx.db.get<{ id: string }>('SELECT id FROM accounts')!.id;
  const rahul = ensurePerson(ctx, 'Rahul');
  const meera = ensurePerson(ctx, ' meera ');
  return { ctx, hdfc, rahul, meera };
}

describe('people', () => {
  it('names are unique regardless of case, and can be renamed', () => {
    const { ctx, rahul } = setup();
    expect(ensurePerson(ctx, 'RAHUL')).toBe(rahul);
    expect(() => renamePerson(ctx, rahul, 'Meera')).toThrow('already someone called Meera');
    renamePerson(ctx, rahul, 'Rahul S');
    expect(listPeople(ctx.db).map((p) => p.name)).toEqual(['meera', 'Rahul S']);
  });
});

describe('split at entry, through the database', () => {
  it('₹600 taxi three ways: ₹200 my expense, ₹400 owed, friends settle; income untouched', () => {
    const { ctx, hdfc, rahul, meera } = setup();
    const plan = equalSplit(60_000, [rahul, meera]);
    const id = ctx.newId();
    createTx(ctx, { id, type: 'expense', date: '2026-10-12', amount: plan.amount, shareAmount: plan.shareAmount, accountId: hdfc, categoryId: categoryId(ctx, 'Taxi'), splits: plan.lines });
    expect(getSplits(ctx.db, id)).toHaveLength(2);
    expect(owedTotals(ctx.db)).toEqual({ owedToMe: 40_000, iOwe: 0, people: 2 });
    let h = getHomeSummary(ctx.db, '2026-10-20');
    expect([h.income, h.expenses, h.combined]).toEqual([0, 20_000, 940_000]);

    settleUp(ctx, { id: ctx.newId(), personId: rahul, amount: 20_000, accountId: hdfc, date: '2026-10-14' });
    expect(balanceWith(ctx.db, rahul)).toBe(0);
    h = getHomeSummary(ctx.db, '2026-10-20');
    expect([h.income, h.expenses, h.combined]).toEqual([0, 20_000, 960_000]);
    expect(personHistory(ctx.db, meera).map((l) => [l.delta, l.balance])).toEqual([[20_000, 20_000]]);
    expect(runChecks(ctx.db, '2026-10-20').filter((c) => !c.ok)).toEqual([]);
  });

  it('a split must add up, editing replaces the lines, and deleting the expense clears what is owed', () => {
    const { ctx, hdfc, rahul } = setup();
    const id = ctx.newId();
    expect(() =>
      createTx(ctx, { id, type: 'expense', date: '2026-10-12', amount: 60_000, shareAmount: 20_000, accountId: hdfc, categoryId: categoryId(ctx, 'Taxi'), splits: [{ personId: rahul, amount: 30_000, direction: 'owed_to_me' }] }),
    ).toThrow(ValidationError);
    createTx(ctx, { id, type: 'expense', date: '2026-10-12', amount: 60_000, shareAmount: 30_000, accountId: hdfc, categoryId: categoryId(ctx, 'Taxi'), splits: [{ personId: rahul, amount: 30_000, direction: 'owed_to_me' }] });
    updateTx(ctx, id, { amount: 80_000, shareAmount: 40_000, splits: [{ personId: rahul, amount: 40_000, direction: 'owed_to_me' }] });
    expect(balanceWith(ctx.db, rahul)).toBe(40_000);
    expect(() => updateTx(ctx, id, { amount: 90_000 })).toThrow('add up'); // lines kept, so the total no longer matches
    deleteTx(ctx, id);
    expect(balanceWith(ctx.db, rahul)).toBe(0);
    restoreTx(ctx, id);
    expect(balanceWith(ctx.db, rahul)).toBe(40_000);
    updateTx(ctx, id, { type: 'income', categoryId: categoryId(ctx, 'Allowance'), shareAmount: null });
    expect(getSplits(ctx.db, id)).toEqual([]); // an income can't be split
  });

  it('someone else paid: no cash moves and I owe them my share', () => {
    const { ctx, rahul, meera } = setup();
    const plan = equalSplit(90_000, [rahul, meera], { kind: 'person', personId: meera });
    createTx(ctx, { id: ctx.newId(), type: 'expense', date: '2026-10-12', amount: plan.amount, shareAmount: plan.shareAmount, accountId: null, categoryId: categoryId(ctx, 'Restaurants'), splits: plan.lines });
    expect(balanceWith(ctx.db, meera)).toBe(-30_000);
    expect(getHomeSummary(ctx.db, '2026-10-20').combined).toBe(1_000_000);
  });
});

describe('lending (Deliverable 9: lend → partial repay → full repay)', () => {
  it('income stays ₹0 throughout and the balance comes back', () => {
    const { ctx, hdfc, rahul } = setup();
    recordDebt(ctx, { id: ctx.newId(), kind: 'lend', personId: rahul, amount: 100_000, accountId: hdfc, date: '2026-10-02' });
    expect(getHomeSummary(ctx.db, '2026-10-20').combined).toBe(900_000);
    settleUp(ctx, { id: ctx.newId(), personId: rahul, amount: 50_000, accountId: hdfc, date: '2026-10-10' });
    expect(balanceWith(ctx.db, rahul)).toBe(50_000);
    expect(() => settleUp(ctx, { id: ctx.newId(), personId: rahul, amount: 60_000, accountId: hdfc, date: '2026-10-11' })).toThrow('500 or less');
    settleUp(ctx, { id: ctx.newId(), personId: rahul, amount: 50_000, accountId: hdfc, date: '2026-10-20' });
    const h = getHomeSummary(ctx.db, '2026-10-20');
    expect([h.income, h.expenses, h.combined]).toEqual([0, 0, 1_000_000]);
    expect(() => settleUp(ctx, { id: ctx.newId(), personId: rahul, amount: 1, accountId: hdfc, date: '2026-10-21' })).toThrow('Nothing is owed');
  });

  it('borrowing and paying back; repayments in the wrong direction are refused', () => {
    const { ctx, hdfc, meera } = setup();
    expect(() => recordDebt(ctx, { id: ctx.newId(), kind: 'repay_out', personId: meera, amount: 100, accountId: hdfc, date: '2026-10-02' })).toThrow('don’t owe them');
    recordDebt(ctx, { id: ctx.newId(), kind: 'borrow', personId: meera, amount: 50_000, accountId: hdfc, date: '2026-10-02' });
    expect(balanceWith(ctx.db, meera)).toBe(-50_000);
    expect(settleUp(ctx, { id: ctx.newId(), personId: meera, amount: 50_000, accountId: hdfc, date: '2026-10-05' })).toBe('repay_out');
    expect(owedTotals(ctx.db)).toEqual({ owedToMe: 0, iOwe: 0, people: 0 });
  });

  it('writing off: it becomes an expense (gift or bad debt), no cash moves, and archiving needs a zero balance', () => {
    const { ctx, hdfc, rahul } = setup();
    recordDebt(ctx, { id: ctx.newId(), kind: 'lend', personId: rahul, amount: 30_000, accountId: hdfc, date: '2026-10-02' });
    expect(() => setPersonArchived(ctx, rahul, true)).toThrow('Settle up');
    writeOff(ctx, { id: ctx.newId(), personId: rahul, amount: 30_000, date: '2026-10-25', as: 'bad_debt' });
    const h = getHomeSummary(ctx.db, '2026-10-26');
    expect([h.expenses, h.combined]).toEqual([30_000, 970_000]);
    expect(h.topCategories.map((c) => c.name)).toEqual(['Bad debt']);
    setPersonArchived(ctx, rahul, true);
    expect(listPeople(ctx.db).map((p) => p.name)).toEqual(['meera']);
    expect(runChecks(ctx.db, '2026-10-26').filter((c) => !c.ok)).toEqual([]);
  });
});
