import {
  budgetStatus,
  dailyAllowance,
  newThresholds,
  project,
  spentAgainst,
  type BudgetLine,
} from '../../src/domain/budget';
import type { LedgerAccount, TxType } from '../../src/domain/ledger';
import { addDays, eachDay } from '../../src/domain/period';
import { drillDown, type ReportTx } from '../../src/domain/summary';

const OCT = { key: '2026-10', start: '2026-10-01', end: '2026-10-31' };
const A: LedgerAccount = { id: 'A', openingBalance: 10_000_000, openingDate: '2026-01-01', includeInTotal: true };

let seq = 0;
function tx(p: Partial<ReportTx> & { amount: number; date: string; type?: TxType }): ReportTx {
  return {
    id: `t${++seq}`,
    type: 'expense',
    shareAmount: null,
    accountId: 'A',
    toAccountId: null,
    personId: null,
    incomeClass: null,
    categoryId: 'food',
    topCategoryId: 'food',
    essential: false,
    ...p,
  };
}

describe('daily allowance (§6.4)', () => {
  it('the spec example: ₹12,000 budget, ₹6,000 spent before today, 10 days left → ₹600/day', () => {
    const a = dailyAllowance({ budget: 1_200_000, spentBeforeToday: 600_000, spentToday: 0, today: '2026-10-22', period: OCT });
    expect(a.daysLeft).toBe(10);
    expect(a.perDay).toBe(60_000);
    expect(a.safeToday).toBe(60_000);
    expect(a.overBy).toBe(0);
  });

  it('spending today lowers safe-to-spend but not the allowance, and can go negative', () => {
    const a = dailyAllowance({ budget: 1_200_000, spentBeforeToday: 600_000, spentToday: 72_000, today: '2026-10-22', period: OCT });
    expect(a.perDay).toBe(60_000);
    expect(a.safeToday).toBe(-12_000); // "₹120 over today"
  });

  it('on the last day D = 1, so the whole remainder is today’s', () => {
    const a = dailyAllowance({ budget: 1_200_000, spentBeforeToday: 1_150_000, spentToday: 0, today: '2026-10-31', period: OCT });
    expect(a.daysLeft).toBe(1);
    expect(a.perDay).toBe(50_000);
  });

  it('a negative remainder gives ₹0 a day and says how far over', () => {
    const a = dailyAllowance({ budget: 1_200_000, spentBeforeToday: 1_250_000, spentToday: 1_000, today: '2026-10-20', period: OCT });
    expect(a.perDay).toBe(0);
    expect(a.remaining).toBe(-50_000);
    expect(a.overBy).toBe(50_000);
    expect(a.safeToday).toBe(-1_000);
  });

  it('a zero budget gives ₹0 a day', () => {
    const a = dailyAllowance({ budget: 0, spentBeforeToday: 0, spentToday: 0, today: '2026-10-05', period: OCT });
    expect(a.perDay).toBe(0);
    expect(a.overBy).toBe(0);
  });

  it('floors to the paisa, never rounds up', () => {
    // ₹1,000 over 3 days = 33,333.33… paise → 33,333
    const a = dailyAllowance({ budget: 100_000, spentBeforeToday: 0, spentToday: 0, today: '2026-10-29', period: OCT });
    expect(a.perDay).toBe(33_333);
    expect(Number.isInteger(a.perDay)).toBe(true);
  });

  it('committed spending is deducted when supplied', () => {
    const a = dailyAllowance({ budget: 1_200_000, spentBeforeToday: 600_000, spentToday: 0, committed: 100_000, today: '2026-10-22', period: OCT });
    expect(a.perDay).toBe(50_000);
  });

  it('handles February and a non-calendar month', () => {
    const feb = { key: '2028-02', start: '2028-02-01', end: '2028-02-29' }; // leap year
    expect(dailyAllowance({ budget: 290_000, spentBeforeToday: 0, spentToday: 0, today: '2028-02-01', period: feb }).perDay).toBe(10_000);
    const p15 = { key: '2026-10', start: '2026-10-15', end: '2026-11-14' };
    expect(dailyAllowance({ budget: 310_000, spentBeforeToday: 0, spentToday: 0, today: '2026-10-15', period: p15 }).daysLeft).toBe(31);
  });
});

describe('budget status', () => {
  const total: BudgetLine = { scope: 'total', targetId: null, amount: 1_200_000 };
  const txs = [
    tx({ date: '2026-10-01', amount: 300_000 }),
    tx({ date: '2026-10-21', amount: 300_000 }),
    tx({ date: '2026-10-22', amount: 20_000 }), // today
    tx({ date: '2026-10-25', amount: 99_999 }), // future-dated: waits for its day
    tx({ date: '2026-09-30', amount: 50_000 }), // last month
  ];

  it('counts spending through today; future-dated rows count once their date arrives', () => {
    const s = budgetStatus(total, txs, OCT, '2026-10-22');
    expect(s.spent).toBe(620_000);
    expect(s.left).toBe(580_000);
    expect(s.allowance!.perDay).toBe(60_000);
    expect(s.allowance!.safeToday).toBe(40_000);
    expect(budgetStatus(total, txs, OCT, '2026-10-25').spent).toBe(719_999);
  });

  it('a past month shows its final result and no allowance', () => {
    const s = budgetStatus(total, txs, OCT, '2026-11-03');
    expect(s.allowance).toBeNull();
    expect(s.spent).toBe(719_999);
  });

  it('a future month has spent nothing yet', () => {
    const nov = { key: '2026-11', start: '2026-11-01', end: '2026-11-30' };
    expect(budgetStatus(total, txs, nov, '2026-10-22')).toMatchObject({ spent: 0, allowance: null });
  });

  it('every figure drills down to rows that sum to it', () => {
    const s = budgetStatus(total, txs, OCT, '2026-10-22');
    const sum = (f: Parameters<typeof drillDown>[0]) => drillDown(f, [A], txs).total;
    expect(sum(s.spentFigure)).toBe(s.spent);
    expect(sum(s.allowanceFigures!.before)).toBe(600_000);
    expect(sum(s.allowanceFigures!.today)).toBe(s.allowance!.spentToday);
  });

  it('on the first day "spent before today" is an empty range worth ₹0', () => {
    const s = budgetStatus(total, txs, OCT, '2026-10-01');
    expect(s.allowance!.perDay).toBe(Math.floor(1_200_000 / 31));
    expect(drillDown(s.allowanceFigures!.before, [A], txs).total).toBe(0);
  });
});

describe('what counts toward each kind of budget', () => {
  const txs = [
    tx({ date: '2026-10-02', amount: 10_000, categoryId: 'cafes', topCategoryId: 'food' }),
    tx({ date: '2026-10-03', amount: 20_000, categoryId: 'food', topCategoryId: 'food' }),
    tx({ date: '2026-10-03', amount: 60_000, shareAmount: 20_000, categoryId: 'taxi', topCategoryId: 'transport', essential: true }),
    tx({ date: '2026-10-04', amount: 5_000, type: 'income', incomeClass: 'refund', categoryId: 'refunds', topCategoryId: 'refunds', essential: null }),
    tx({ date: '2026-10-04', amount: 100_000, type: 'transfer', toAccountId: 'B', categoryId: null, topCategoryId: null }),
    tx({ date: '2026-10-05', amount: 30_000, type: 'lend', personId: 'p', categoryId: null, topCategoryId: null }),
    tx({ date: '2026-10-06', amount: 8_000, type: 'write_off', accountId: null, personId: 'p', categoryId: 'gifts', topCategoryId: 'gifts', essential: false }),
  ];
  const sum = (b: Omit<BudgetLine, 'amount'>) => spentAgainst(b, txs, OCT.start, OCT.end);

  it('total: my share, minus refunds, plus write-offs; transfers and lending never count', () => {
    expect(sum({ scope: 'total', targetId: null })).toBe(10_000 + 20_000 + 20_000 - 5_000 + 8_000);
  });
  it('a category budget includes its subcategories', () => {
    expect(sum({ scope: 'category', targetId: 'food' })).toBe(30_000);
    expect(sum({ scope: 'category', targetId: 'cafes' })).toBe(10_000);
  });
  it('essential and non-essential split classified spending (refunds belong to neither)', () => {
    expect(sum({ scope: 'essential', targetId: null })).toBe(20_000);
    expect(sum({ scope: 'non_essential', targetId: null })).toBe(38_000);
  });
  it('and each matches its drill-down', () => {
    for (const b of [
      { scope: 'total', targetId: null },
      { scope: 'category', targetId: 'food' },
      { scope: 'essential', targetId: null },
      { scope: 'non_essential', targetId: null },
    ] as const) {
      const s = budgetStatus({ ...b, amount: 1 }, txs, OCT, '2026-11-01');
      expect([b.scope, drillDown(s.spentFigure, [A], txs).total]).toEqual([b.scope, s.spent]);
    }
  });
});

describe('alert thresholds', () => {
  const T = [50, 75, 90, 100];
  it('fires each threshold once', () => {
    expect(newThresholds(4_999, 10_000, T, new Set())).toEqual([]);
    expect(newThresholds(5_000, 10_000, T, new Set())).toEqual([50]);
    expect(newThresholds(9_000, 10_000, T, new Set([50]))).toEqual([75, 90]);
    expect(newThresholds(9_000, 10_000, T, new Set([50, 75, 90]))).toEqual([]);
    expect(newThresholds(12_000, 10_000, T, new Set([50, 75, 90]))).toEqual([100]);
  });
  it('a ₹0 budget is used up by any spending; no spending fires nothing', () => {
    expect(newThresholds(1, 0, T, new Set())).toEqual(T);
    expect(newThresholds(0, 0, T, new Set())).toEqual([]);
  });
  it('uses exact integer comparison', () => {
    expect(newThresholds(33_333, 66_667, [50], new Set())).toEqual([]); // 49.9998%
    expect(newThresholds(33_334, 66_667, [50], new Set())).toEqual([50]);
  });
});

describe('projection (§6.5)', () => {
  const daily = (from: string, to: string, amount: number) => eachDay(from, to).map((date) => tx({ date, amount }));

  it('needs 7 days and 5 expenses', () => {
    expect(project(daily('2026-10-01', '2026-10-06', 10_000), OCT, '2026-10-06')).toMatchObject({ ready: false, daysElapsed: 6, expenseCount: 6 });
    expect(project(daily('2026-10-01', '2026-10-04', 10_000), OCT, '2026-10-10')).toMatchObject({ ready: false, daysElapsed: 10, expenseCount: 4 });
    expect(project(daily('2026-10-01', '2026-10-07', 10_000), OCT, '2026-10-07').ready).toBe(true);
  });

  it('spent + rate × days after today', () => {
    const p = project(daily('2026-10-01', '2026-10-10', 10_000), OCT, '2026-10-10');
    if (!p.ready) throw new Error('not ready');
    expect(p.spent).toBe(100_000);
    expect(p.ratePerDay).toBe(10_000);
    expect(p.daysAfterToday).toBe(21);
    expect(p.projected).toBe(100_000 + 21 * 10_000);
  });

  it('leaves one-off big rows out of the rate but keeps them in spent', () => {
    const txs = [...daily('2026-10-01', '2026-10-10', 10_000), tx({ date: '2026-10-05', amount: 4_000_000 })];
    const p = project(txs, OCT, '2026-10-10');
    if (!p.ready) throw new Error('not ready');
    expect(p.outliers.map((o) => o.amount)).toEqual([4_000_000]);
    expect(p.ratePerDay).toBe(10_000);
    expect(p.spent).toBe(4_100_000);
    expect(drillDown(p.everydayFigure, [A], txs).total).toBe(p.everydaySpent);
    expect(drillDown(p.spentFigure, [A], txs).total).toBe(p.spent);
  });

  it('a student who spends on few days: the median is over spending days, so nothing normal is an outlier', () => {
    const txs = ['2026-10-02', '2026-10-05', '2026-10-09', '2026-10-12', '2026-10-14'].map((date) => tx({ date, amount: 30_000 }));
    const p = project(txs, OCT, '2026-10-14');
    if (!p.ready) throw new Error('not ready');
    expect(p.medianDay).toBe(30_000);
    expect(p.outliers).toEqual([]);
    expect(p.ratePerDay).toBe(divRoundRef(150_000, 14));
  });

  it('averages only the last 28 days and ignores recurring rows', () => {
    const big = { key: '2026-10', start: '2026-10-15', end: '2026-12-14' }; // a long custom period
    const txs = [
      ...daily('2026-10-15', '2026-10-24', 50_000), // more than 28 days ago
      ...daily('2026-10-25', '2026-11-21', 10_000),
      tx({ date: '2026-11-01', amount: 9_900, recurring: true }),
    ];
    const p = project(txs, big, '2026-11-21');
    if (!p.ready) throw new Error('not ready');
    expect(p.window).toEqual({ start: addDays('2026-11-21', -27), end: '2026-11-21', days: 28 });
    expect(p.ratePerDay).toBe(10_000);
    expect(drillDown(p.everydayFigure, [A], txs).total).toBe(p.everydaySpent);
  });

  it('adds recurring bills still due (Fixed_remaining) on top of the everyday rate', () => {
    const p = project(daily('2026-10-01', '2026-10-10', 10_000), OCT, '2026-10-10', 29_900);
    if (!p.ready) throw new Error('not ready');
    expect(p.fixedRemaining).toBe(29_900);
    expect(p.projected).toBe(100_000 + 29_900 + 21 * 10_000);
  });

  it('is integer paise throughout', () => {
    const txs = daily('2026-10-01', '2026-10-09', 3_333);
    const p = project(txs, OCT, '2026-10-09');
    if (!p.ready) throw new Error('not ready');
    for (const v of [p.ratePerDay, p.projected, p.everydaySpent]) expect(Number.isSafeInteger(v)).toBe(true);
  });
});

function divRoundRef(n: number, d: number) {
  return Math.round(n / d);
}
