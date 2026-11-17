import { balances, summarize, type LedgerAccount, type OtherBucket, type TxType } from '../../src/domain/ledger';
import { addDays } from '../../src/domain/period';
import { buildReport, divRound, drillDown, type Figure, type ReportTx } from '../../src/domain/summary';

const A: LedgerAccount = { id: 'A', openingBalance: 1_000_000, openingDate: '2026-09-01', includeInTotal: true };
const B: LedgerAccount = { id: 'B', openingBalance: 500_000, openingDate: '2026-09-01', includeInTotal: true };
const X: LedgerAccount = { id: 'X', openingBalance: 0, openingDate: '2026-01-01', includeInTotal: false }; // e.g. imported history
const N: LedgerAccount = { id: 'N', openingBalance: 30_000, openingDate: '2026-10-12', includeInTotal: true }; // opened mid-month
const accounts = [A, B, X, N];
const OCT = { key: '2026-10', start: '2026-10-01', end: '2026-10-31' };

let seq = 0;
function tx(p: Partial<ReportTx> & { type: TxType; amount: number; date: string }): ReportTx {
  return {
    id: `t${++seq}`,
    shareAmount: null,
    accountId: 'A',
    toAccountId: null,
    personId: null,
    incomeClass: null,
    categoryId: null,
    topCategoryId: null,
    essential: null,
    ...p,
  };
}

/** Deterministic PRNG (mulberry32) so failures are reproducible. */
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomLedger(seed: number, n: number): ReportTx[] {
  const r = rng(seed);
  const pick = <T,>(xs: readonly T[]) => xs[Math.floor(r() * xs.length)];
  const cats = [
    { categoryId: 'food', topCategoryId: 'food', essential: false },
    { categoryId: 'snacks', topCategoryId: 'food', essential: false },
    { categoryId: 'bus', topCategoryId: 'transport', essential: true },
    { categoryId: 'misc', topCategoryId: 'misc', essential: null },
  ];
  const out: ReportTx[] = [];
  for (let i = 0; i < n; i++) {
    const date = addDays('2026-09-20', Math.floor(r() * 45)); // spans Sep, Oct and Nov
    const amount = 1 + Math.floor(r() * 500_000);
    const acc = date >= N.openingDate ? pick(['A', 'B', 'X', 'N']) : pick(['A', 'B', 'X']);
    const type = pick(['expense', 'expense', 'expense', 'income', 'transfer', 'adjustment', 'lend', 'borrow', 'repay_in', 'repay_out', 'write_off'] as const);
    switch (type) {
      case 'expense': {
        const split = r() < 0.25;
        const others = r() < 0.1;
        out.push(tx({ type, date, amount, accountId: others ? null : acc, shareAmount: others ? amount : split ? Math.floor(amount / 3) : null, ...pick(cats) }));
        break;
      }
      case 'income':
        out.push(tx({ type, date, amount, accountId: acc, incomeClass: pick(['allowance', 'refund', 'gift'] as const), categoryId: 'inc', topCategoryId: 'inc' }));
        break;
      case 'transfer':
        out.push(tx({ type, date, amount, accountId: acc, toAccountId: acc === 'A' ? 'B' : 'A' }));
        break;
      case 'adjustment':
        out.push(tx({ type, date, amount: r() < 0.5 ? -amount : amount, accountId: acc }));
        break;
      case 'write_off':
        out.push(tx({ type, date, amount, accountId: null, personId: 'p', categoryId: 'gifts', topCategoryId: 'gifts', essential: false }));
        break;
      default:
        out.push(tx({ type, date, amount, accountId: acc, personId: 'p' }));
    }
  }
  return out;
}

const sumDrill = (f: Figure, txs: ReportTx[]) => drillDown(f, accounts, txs).total;

describe('every report figure equals the sum of its drill-down rows', () => {
  for (const seed of [1, 2, 3, 42, 1234]) {
    it(`random ledger #${seed}`, () => {
      const txs = randomLedger(seed, 300);
      const today = '2026-10-16';
      const rep = buildReport(accounts, txs, OCT, today);
      const s = rep.summary;
      const P = { start: OCT.start, end: OCT.end };

      expect(sumDrill({ kind: 'income', ...P }, txs)).toBe(s.income);
      expect(sumDrill({ kind: 'expenses', ...P }, txs)).toBe(s.expenses);
      expect(sumDrill({ kind: 'net', ...P }, txs)).toBe(s.netCashFlow);
      expect(sumDrill({ kind: 'other', ...P }, txs)).toBe(s.otherMovements);
      for (const [bucket, v] of Object.entries(s.otherBreakdown)) {
        expect(sumDrill({ kind: 'other', ...P, bucket: bucket as OtherBucket }, txs)).toBe(v);
      }
      expect(sumDrill({ kind: 'balance', asOf: OCT.end }, txs)).toBe(s.closingCombined);
      expect(sumDrill({ kind: 'balance', asOf: addDays(OCT.start, -1) }, txs)).toBe(s.openingCombined);
      const now = balances(accounts, txs);
      expect(sumDrill({ kind: 'balance' }, txs)).toBe(now.combined);

      for (const a of s.accounts) {
        expect(sumDrill({ kind: 'balance', accountId: a.accountId, asOf: OCT.end }, txs)).toBe(a.closing);
        for (const flow of ['income', 'expenses', 'transfersIn', 'transfersOut', 'other'] as const) {
          expect(sumDrill({ kind: 'account', accountId: a.accountId, flow, ...P }, txs)).toBe(a[flow]);
        }
      }

      // Category lines (and their subcategories) add up to total expenses, and each drills down exactly.
      expect(rep.categories.reduce((n, c) => n + c.amount, 0)).toBe(s.expenses);
      for (const c of rep.categories) {
        if (c.categoryId) expect(sumDrill({ kind: 'expenses', ...P, categoryId: c.categoryId }, txs)).toBe(c.amount);
        expect(c.children.reduce((n, x) => n + x.amount, 0)).toBe(c.amount);
        for (const ch of c.children) if (ch.categoryId && ch.categoryId !== c.categoryId) expect(sumDrill({ kind: 'expenses', ...P, categoryId: ch.categoryId }, txs)).toBe(ch.amount);
      }
      // Essential + non-essential + refunds = expenses.
      const sc = rep.spendClass;
      expect(sc.essential + sc.non_essential + sc.refunds).toBe(s.expenses);
      for (const k of ['essential', 'non_essential', 'refunds'] as const) expect(sumDrill({ kind: 'expenses', ...P, spendClass: k }, txs)).toBe(sc[k]);
      // Daily bars add up and each bar drills down.
      expect(rep.daily.reduce((n, d) => n + d.expenses, 0)).toBe(s.expenses);
      for (const d of rep.daily) expect(sumDrill({ kind: 'expenses', ...P, day: d.date }, txs)).toBe(d.expenses);
      // Closing = opening + net + other.
      expect(s.openingCombined + s.netCashFlow + s.otherMovements).toBe(s.closingCombined);
    });
  }
});

describe('monthly report', () => {
  it('mandatory scenario: transfers add nothing to income or expenses', () => {
    const A0: LedgerAccount = { id: 'A', openingBalance: 1_000_000, openingDate: '2026-09-30', includeInTotal: true };
    const B0: LedgerAccount = { id: 'B', openingBalance: 500_000, openingDate: '2026-09-30', includeInTotal: true };
    const txs = [
      tx({ type: 'income', date: '2026-10-02', amount: 200_000, incomeClass: 'allowance', categoryId: 'inc', topCategoryId: 'inc' }),
      tx({ type: 'expense', date: '2026-10-03', amount: 100_000, categoryId: 'food', topCategoryId: 'food' }),
      tx({ type: 'transfer', date: '2026-10-04', amount: 300_000, toAccountId: 'B' }),
    ];
    const rep = buildReport([A0, B0], txs, OCT, '2026-10-16');
    expect(rep.summary).toMatchObject({ income: 200_000, expenses: 100_000, netCashFlow: 100_000, otherMovements: 0, closingCombined: 1_600_000 });
    expect(rep.categories).toEqual([{ categoryId: 'food', amount: 100_000, count: 1, children: [{ categoryId: 'food', amount: 100_000, count: 1 }] }]);
    expect(drillDown({ kind: 'income', start: OCT.start, end: OCT.end }, [A0, B0], txs).lines.map((l) => l.amount)).toEqual([200_000]);
  });

  it('refunds reduce spending as a negative line; the drill-down shows the minus', () => {
    const txs = [
      tx({ type: 'expense', date: '2026-10-03', amount: 60_000, categoryId: 'taxi', topCategoryId: 'transport', essential: true }),
      tx({ type: 'income', date: '2026-10-04', amount: 40_000, incomeClass: 'refund', categoryId: 'refunds', topCategoryId: 'refunds' }),
    ];
    const rep = buildReport([A], txs, OCT, '2026-10-16');
    expect(rep.summary.income).toBe(0);
    expect(rep.summary.expenses).toBe(20_000);
    expect(rep.categories.map((c) => [c.categoryId, c.amount])).toEqual([
      ['transport', 60_000],
      ['refunds', -40_000],
    ]);
    expect(rep.spendClass).toEqual({ essential: 60_000, non_essential: 0, refunds: -40_000 });
    const d = drillDown({ kind: 'expenses', start: OCT.start, end: OCT.end }, [A], txs);
    expect(d.lines.map((l) => l.amount)).toEqual([-40_000, 60_000]); // newest first
  });

  it('empty month: zeros, no highest day, no average', () => {
    const rep = buildReport([A], [], OCT, '2026-10-16');
    expect(rep.summary.expenses).toBe(0);
    expect(rep.highestDay).toBeNull();
    expect(rep.averageDaily).toBe(0);
    expect(rep.daily).toHaveLength(31);
  });

  it('average daily spend uses days elapsed this month, all days for a past month', () => {
    const txs = [tx({ type: 'expense', date: '2026-10-02', amount: 16_000, categoryId: 'f', topCategoryId: 'f' })];
    expect(buildReport([A], txs, OCT, '2026-10-16').averageDaily).toBe(1_000); // 16,000 / 16 days
    expect(buildReport([A], txs, OCT, '2026-11-05').daysCounted).toBe(31);
    expect(buildReport([A], txs, OCT, '2026-11-05').highestDay).toEqual({ date: '2026-10-02', expenses: 16_000 });
  });

  it('largest transactions are by my share, not the cash paid', () => {
    const txs = [
      tx({ type: 'expense', date: '2026-10-02', amount: 90_000, shareAmount: 30_000, categoryId: 'f', topCategoryId: 'f' }),
      tx({ type: 'expense', date: '2026-10-03', amount: 50_000, categoryId: 'f', topCategoryId: 'f' }),
    ];
    expect(buildReport([A], txs, OCT, '2026-10-16').largest.map((l) => l.amount)).toEqual([50_000, 30_000]);
  });

  it('history account rows count as spending but not in the combined balance', () => {
    const txs = [tx({ type: 'expense', date: '2026-10-05', amount: 12_000, accountId: 'X', categoryId: 'f', topCategoryId: 'f' })];
    const s = summarize([A, X], txs, OCT.start, OCT.end);
    expect(s.expenses).toBe(12_000);
    expect(s.closingCombined).toBe(s.openingCombined);
    expect(s.otherBreakdown).toEqual({ excludedAccounts: 12_000 });
  });

  it('divRound rounds half away from zero', () => {
    expect([divRound(5, 2), divRound(4, 3), divRound(-5, 2), divRound(7, 0)]).toEqual([3, 1, -3, 0]);
  });
});
