import { balances, summarize, validateTx, type LedgerAccount, type LedgerTx } from '../../src/domain/ledger';

const acc = (id: string, opening: number, openingDate = '2026-09-01', includeInTotal = true): LedgerAccount => ({
  id,
  openingBalance: opening,
  openingDate,
  includeInTotal,
});

let n = 0;
const tx = (p: Partial<LedgerTx> & Pick<LedgerTx, 'type' | 'amount'>): LedgerTx => ({
  id: `t${++n}`,
  date: '2026-10-05',
  shareAmount: null,
  accountId: 'A',
  toAccountId: null,
  incomeClass: p.type === 'income' ? 'allowance' : null,
  ...p,
});

const A = acc('A', 1_000_000); // ₹10,000
const B = acc('B', 500_000); // ₹5,000
const accounts = [A, B];
const accMap = new Map(accounts.map((a) => [a.id, a]));

describe('mandatory scenario (spec §17A)', () => {
  const txs = [
    tx({ type: 'income', amount: 200_000 }),
    tx({ type: 'expense', amount: 100_000 }),
    tx({ type: 'transfer', amount: 300_000, toAccountId: 'B' }),
  ];

  it('produces the expected balances', () => {
    const b = balances(accounts, txs);
    expect(b.byAccount.get('A')).toBe(800_000);
    expect(b.byAccount.get('B')).toBe(800_000);
    expect(b.combined).toBe(1_600_000);
  });

  it('produces the expected totals; transfers are not income or expense', () => {
    const s = summarize(accounts, txs, '2026-10-01', '2026-10-31');
    expect(s.income).toBe(200_000);
    expect(s.expenses).toBe(100_000);
    expect(s.netCashFlow).toBe(100_000);
    expect(s.openingCombined).toBe(1_500_000);
    expect(s.closingCombined).toBe(1_600_000);
    expect(s.otherMovements).toBe(0);
    const a = s.accounts.find((x) => x.accountId === 'A')!;
    expect(a).toMatchObject({ opening: 1_000_000, income: 200_000, expenses: 100_000, transfersOut: 300_000, transfersIn: 0, other: 0, closing: 800_000 });
    const b = s.accounts.find((x) => x.accountId === 'B')!;
    expect(b).toMatchObject({ opening: 500_000, transfersIn: 300_000, other: 0, closing: 800_000 });
  });
});

describe('special transactions never distort income/expenses', () => {
  const period = ['2026-10-01', '2026-10-31'] as const;

  it('lend and repayment: no income, receivable explained in other movements', () => {
    const txs = [
      tx({ type: 'lend', amount: 100_000, personId: 'p1' }),
      tx({ type: 'repay_in', amount: 50_000, personId: 'p1', date: '2026-10-20' }),
    ];
    const s = summarize(accounts, txs, ...period);
    expect(s.income).toBe(0);
    expect(s.expenses).toBe(0);
    expect(s.closingCombined).toBe(1_450_000);
    expect(s.otherBreakdown).toEqual({ lent: -100_000, repaymentsIn: 50_000 });
  });

  it('split expense counts only my share; cash reflects full payment', () => {
    // I paid ₹600 for a taxi shared by 3: my share ₹200.
    const txs = [tx({ type: 'expense', amount: 60_000, shareAmount: 20_000 })];
    const s = summarize(accounts, txs, ...period);
    expect(s.expenses).toBe(20_000);
    expect(s.closingCombined).toBe(1_500_000 - 60_000);
    expect(s.otherBreakdown).toEqual({ splitsAndShared: -40_000 });
  });

  it('someone paid for me: expense counted, no cash moved', () => {
    const txs = [tx({ type: 'expense', amount: 30_000, shareAmount: 30_000, accountId: null })];
    const s = summarize(accounts, txs, ...period);
    expect(s.expenses).toBe(30_000);
    expect(s.closingCombined).toBe(1_500_000);
    expect(s.otherBreakdown).toEqual({ splitsAndShared: 30_000 });
  });

  it('refunds reduce expenses and are not income', () => {
    const txs = [tx({ type: 'expense', amount: 100_000 }), tx({ type: 'income', amount: 40_000, incomeClass: 'refund' })];
    const s = summarize(accounts, txs, ...period);
    expect(s.income).toBe(0);
    expect(s.expenses).toBe(60_000);
    expect(s.otherMovements).toBe(0);
  });

  it('adjustments are explicit and separate', () => {
    const txs = [tx({ type: 'adjustment', amount: -2_000, adjustmentReason: 'Bank statement mismatch' })];
    const s = summarize(accounts, txs, ...period);
    expect(s.netCashFlow).toBe(0);
    expect(s.otherBreakdown).toEqual({ adjustments: -2_000 });
  });

  it('write-off turns a receivable into an expense without moving cash', () => {
    const txs = [tx({ type: 'write_off', amount: 20_000, accountId: null, personId: 'p1' })];
    const s = summarize(accounts, txs, ...period);
    expect(s.expenses).toBe(20_000);
    expect(s.closingCombined).toBe(1_500_000);
  });

  it('transfer to an account excluded from totals is visible, not hidden', () => {
    const accs = [A, acc('S', 0, '2026-09-01', false)];
    const txs = [tx({ type: 'transfer', amount: 100_000, toAccountId: 'S' })];
    const s = summarize(accs, txs, ...period);
    expect(s.expenses).toBe(0);
    expect(s.otherBreakdown).toEqual({ excludedAccounts: -100_000 });
  });
});

describe('edge cases', () => {
  it('empty month', () => {
    const s = summarize(accounts, [], '2026-10-01', '2026-10-31');
    expect(s).toMatchObject({ income: 0, expenses: 0, netCashFlow: 0, openingCombined: 1_500_000, closingCombined: 1_500_000, transactionCount: 0 });
  });

  it('opening balance set during the month is explained, not counted as income', () => {
    const late = acc('C', 80_000, '2026-10-11');
    const s = summarize([A, late], [], '2026-10-01', '2026-10-31');
    expect(s.income).toBe(0);
    expect(s.openingCombined).toBe(1_000_000);
    expect(s.closingCombined).toBe(1_080_000);
    expect(s.otherBreakdown).toEqual({ openingBalances: 80_000 });
  });

  it('negative balances are allowed and exact', () => {
    const b = balances([acc('A', 1_000)], [tx({ type: 'expense', amount: 5_000 })]);
    expect(b.byAccount.get('A')).toBe(-4_000);
  });

  it('identical amounts on the same date are both counted', () => {
    const txs = [tx({ type: 'expense', amount: 8_000 }), tx({ type: 'expense', amount: 8_000 })];
    expect(summarize(accounts, txs, '2026-10-01', '2026-10-31').expenses).toBe(16_000);
  });

  it('a transaction from a previous month changes only that month and later balances', () => {
    const txs = [tx({ type: 'expense', amount: 10_000, date: '2026-09-15' })];
    const sep = summarize(accounts, txs, '2026-09-01', '2026-09-30');
    const oct = summarize(accounts, txs, '2026-10-01', '2026-10-31');
    expect(sep.expenses).toBe(10_000);
    expect(oct.expenses).toBe(0);
    expect(oct.openingCombined).toBe(1_490_000);
  });

  it('leap day transactions land in February', () => {
    const accs = [acc('A', 0, '2028-01-01')];
    const txs = [tx({ type: 'income', amount: 1_000, date: '2028-02-29' })];
    expect(summarize(accs, txs, '2028-02-01', '2028-02-29').income).toBe(1_000);
    expect(summarize(accs, txs, '2028-03-01', '2028-03-31').income).toBe(0);
  });
});

describe('validateTx', () => {
  const v = (p: Partial<LedgerTx> & Pick<LedgerTx, 'type' | 'amount'>) => validateTx(tx(p), accMap);
  it('accepts valid rows', () => {
    expect(v({ type: 'expense', amount: 100 })).toEqual([]);
    expect(v({ type: 'transfer', amount: 100, toAccountId: 'B' })).toEqual([]);
  });
  it('rejects bad rows with readable reasons', () => {
    expect(v({ type: 'expense', amount: 0 })).toContain('Amount must be greater than zero');
    expect(v({ type: 'expense', amount: 1.5 })).toContain('Amount must be a whole number of paise');
    expect(v({ type: 'transfer', amount: 100, toAccountId: 'A' })).toContain('Choose two different accounts for a transfer');
    expect(v({ type: 'transfer', amount: 100 })).toContain('Choose the account to transfer to');
    expect(v({ type: 'adjustment', amount: 100 })).toContain('An adjustment needs a reason');
    expect(v({ type: 'lend', amount: 100 })).toContain('Choose a person');
    expect(v({ type: 'expense', amount: 100, date: '2026-08-01' })[0]).toMatch(/before the account's opening/);
    expect(v({ type: 'expense', amount: 100, accountId: 'nope' })).toContain('Account not found');
    expect(v({ type: 'expense', amount: 100, shareAmount: 200 })).toContain('Your share cannot exceed the amount you paid');
  });
});
