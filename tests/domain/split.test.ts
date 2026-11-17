import { debtEffects, expenseOf, summarize, validateTx, type LedgerAccount, type LedgerTx } from '../../src/domain/ledger';
import { formatINR } from '../../src/domain/money';
import { customSplit, equalSplit, reminderText, unassigned } from '../../src/domain/split';
import { debtsByPerson } from '../../src/domain/summary';

const A: LedgerAccount = { id: 'A', openingBalance: 1_000_000, openingDate: '2026-01-01', includeInTotal: true };
const accounts = new Map([['A', A]]);
const expense = (p: Partial<LedgerTx>): LedgerTx => ({ id: 'x', type: 'expense', date: '2026-10-12', amount: 60_000, shareAmount: null, accountId: 'A', toAccountId: null, incomeClass: null, ...p });

describe('splitting ₹600 three ways (Deliverable 9 scenario)', () => {
  it('my expense is ₹200, ₹400 is owed to me, and the friend settling is not income', () => {
    const plan = equalSplit(60_000, ['rahul', 'meera']);
    expect(plan).toEqual({
      amount: 60_000,
      shareAmount: 20_000,
      iPaid: true,
      lines: [
        { personId: 'rahul', amount: 20_000, direction: 'owed_to_me' },
        { personId: 'meera', amount: 20_000, direction: 'owed_to_me' },
      ],
    });
    const tx = expense({ shareAmount: plan.shareAmount, splits: plan.lines });
    expect(validateTx(tx, accounts)).toEqual([]);
    expect(expenseOf(tx)).toBe(20_000);
    const repay: LedgerTx = { id: 'r', type: 'repay_in', date: '2026-10-14', amount: 20_000, shareAmount: null, accountId: 'A', toAccountId: null, personId: 'rahul', incomeClass: null };
    const s = summarize([A], [tx, repay], '2026-10-01', '2026-10-31');
    expect([s.income, s.expenses]).toEqual([0, 20_000]);
    expect(s.closingCombined).toBe(1_000_000 - 60_000 + 20_000);
    const debts = Object.fromEntries(debtsByPerson([tx, repay], '2026-10-01', '2026-10-31').map((d) => [d.personId, d.outstanding]));
    expect(debts).toEqual({ rahul: 0, meera: 20_000 });
  });

  it('₹100 three ways: ₹33.34 for me, ₹33.33 each for them, exactly ₹100', () => {
    const plan = equalSplit(10_000, ['a', 'b']);
    expect([plan.shareAmount, ...plan.lines.map((l) => l.amount)]).toEqual([3_334, 3_333, 3_333]);
  });

  it('someone else paid: no cash moves, my share is my expense and I owe it to them', () => {
    const plan = equalSplit(90_000, ['rahul', 'meera'], { kind: 'person', personId: 'rahul' });
    expect(plan.lines).toEqual([{ personId: 'rahul', amount: 30_000, direction: 'i_owe' }]);
    const tx = expense({ amount: 90_000, accountId: null, shareAmount: plan.shareAmount, splits: plan.lines });
    expect(validateTx(tx, accounts)).toEqual([]);
    expect(debtEffects(tx)).toEqual([{ personId: 'rahul', delta: -30_000 }]);
    const s = summarize([A], [tx], '2026-10-01', '2026-10-31');
    expect([s.expenses, s.closingCombined]).toEqual([30_000, 1_000_000]);
  });

  it('a split that doesn’t add up is refused', () => {
    const bad = expense({ shareAmount: 20_000, splits: [{ personId: 'r', amount: 30_000, direction: 'owed_to_me' }] });
    expect(validateTx(bad, accounts).join(' ')).toContain('add up to 500, not the 600 paid');
    expect(validateTx(expense({ shareAmount: 30_000, splits: [{ personId: 'r', amount: 30_000, direction: 'i_owe' }] }), accounts).join(' ')).toContain('everyone else owes you');
    expect(validateTx(expense({ shareAmount: 30_000, splits: [{ personId: 'r', amount: 15_000, direction: 'owed_to_me' }, { personId: 'r', amount: 15_000, direction: 'owed_to_me' }] }), accounts).join(' ')).toContain('only once');
    expect(validateTx({ ...expense({}), type: 'income', incomeClass: 'other', splits: [{ personId: 'r', amount: 1, direction: 'owed_to_me' }] }, accounts)).toContain('Only expenses can be split');
  });

  it('custom parts and what is left to assign', () => {
    expect(unassigned(60_000, 25_000, [{ amount: 20_000 }, { amount: 10_000 }])).toBe(5_000);
    expect(customSplit(60_000, 30_000, [{ personId: 'a', amount: 30_000 }, { personId: 'b', amount: 0 }]).lines).toEqual([{ personId: 'a', amount: 30_000, direction: 'owed_to_me' }]);
  });

  it('a friendly reminder', () => {
    expect(reminderText('Rahul Sharma', 20_000, 'Taxi on 12 Oct', formatINR)).toBe('Hi Rahul, a reminder about ₹200 for Taxi on 12 Oct. You can UPI me whenever it suits you. Thanks!');
  });
});

describe('lend → partial repay → full repay (Deliverable 9 scenario)', () => {
  it('income never changes and the balance comes back exactly', () => {
    const base = { shareAmount: null, accountId: 'A', toAccountId: null, personId: 'rahul', incomeClass: null } as const;
    const txs: LedgerTx[] = [
      { ...base, id: 'l', type: 'lend', date: '2026-10-02', amount: 100_000 },
      { ...base, id: 'r1', type: 'repay_in', date: '2026-10-10', amount: 50_000 },
      { ...base, id: 'r2', type: 'repay_in', date: '2026-10-20', amount: 50_000 },
    ];
    for (let n = 1; n <= 3; n++) {
      const s = summarize([A], txs.slice(0, n), '2026-10-01', '2026-10-31');
      expect([s.income, s.expenses]).toEqual([0, 0]);
      expect(debtsByPerson(txs.slice(0, n), '2026-10-01', '2026-10-31')[0].outstanding).toBe([100_000, 50_000, 0][n - 1]);
    }
    expect(summarize([A], txs, '2026-10-01', '2026-10-31').closingCombined).toBe(1_000_000);
  });
});
