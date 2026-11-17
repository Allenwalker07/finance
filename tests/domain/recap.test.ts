import type { LedgerAccount, TxType } from '../../src/domain/ledger';
import { buildRecap } from '../../src/domain/recap';
import { buildReport, type ReportTx } from '../../src/domain/summary';

const A: LedgerAccount = { id: 'A', openingBalance: 1_000_000, openingDate: '2026-01-01', includeInTotal: true };
const OCT = { key: '2026-10', start: '2026-10-01', end: '2026-10-31' };
const SEP = { key: '2026-09', start: '2026-09-01', end: '2026-09-30' };
let n = 0;
const tx = (date: string, amount: number, cat = 'food', type: TxType = 'expense'): ReportTx => ({
  id: `t${++n}`, type, date, amount, shareAmount: null, accountId: 'A', toAccountId: null, personId: null,
  incomeClass: type === 'income' ? 'allowance' : null, categoryId: cat, topCategoryId: cat, essential: false,
});

describe('monthly recap', () => {
  const txs = [
    tx('2026-09-10', 50_000),
    tx('2026-10-01', 1_200_000, 'allowance', 'income'),
    tx('2026-10-02', 30_000, 'food'),
    tx('2026-10-02', 10_000, 'transport'),
    tx('2026-10-05', 80_000, 'shopping'),
    tx('2026-10-09', 20_000, 'food'),
    tx('2026-10-20', 5_000, 'snacks'),
  ];
  const report = buildReport([A], txs, OCT, '2026-11-02');
  const prev = buildReport([A], txs, SEP, '2026-11-02');

  it('headline, top three, biggest day, no-spend days and the change from last month', () => {
    const r = buildRecap(report, prev, { amount: 1_200_000, spent: 145_000 }, '2026-11-02');
    expect(r.headline).toBe('₹10,550 under budget');
    expect(r.simple).toBe(false);
    expect(r.topCategories.map((c) => [c.categoryId, c.amount])).toEqual([['shopping', 80_000], ['food', 50_000], ['transport', 10_000]]);
    expect(r.biggestDay).toEqual({ date: '2026-10-05', expenses: 80_000 });
    expect(r.noSpendDays).toBe(31 - 4);
    expect(r.vsLastMonth).toEqual({ kind: 'pct', abs: 95_000, pct: (145_000 - 50_000) / 50_000 });
  });

  it('mid-month counts only the days so far; without a budget the headline is what was kept', () => {
    const r = buildRecap(buildReport([A], txs, OCT, '2026-10-10'), prev, null, '2026-10-10');
    expect(r.daysCounted).toBe(10);
    expect(r.noSpendDays).toBe(10 - 3);
    expect(r.headline).toBe('Kept ₹10,550');
  });

  it('a quiet month gets the simple card', () => {
    const quiet = buildReport([A], [tx('2026-10-02', 1_000)], OCT, '2026-11-02');
    const r = buildRecap(quiet, prev, { amount: 500, spent: 1_000 }, '2026-11-02');
    expect(r).toMatchObject({ simple: true, headline: '₹5 over budget' });
  });
});
