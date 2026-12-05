import { affordBase, canAfford, dailyAllowance, type AffordBase } from '../../src/domain/budget';
import { affordView } from '../../src/features/plan/format';

const OCT = { key: '2026-10', start: '2026-10-01', end: '2026-10-31' };

// Budget ₹12,000, ₹6,000 spent before today, 10 days left → ₹600 a day; ₹100 spent today → ₹500 safe.
const allowance = dailyAllowance({ budget: 1_200_000, spentBeforeToday: 600_000, spentToday: 10_000, today: '2026-10-22', period: OCT });
const base = affordBase(null, allowance)!;

describe('can I afford this? (§6.4c)', () => {
  it('takes what is left after today’s spending from the budget', () => {
    expect(base).toEqual({ source: 'budget', daysLeft: 10, perDay: 60_000, safeToday: 50_000, left: 590_000 });
  });

  it('within today’s safe to spend: fits today, later days are not lowered', () => {
    const c = canAfford(base, 50_000);
    expect(c.verdict).toBe('today');
    expect(c.leftAfter).toBe(540_000);
    expect(c.perDayAfter).toBe(60_000); // ₹5,400 ÷ 9
    expect(c.perDayAfter!).toBeGreaterThanOrEqual(c.perDay);
  });

  it('more than today but within the month: later days get less', () => {
    const c = canAfford(base, 140_000);
    expect(c.verdict).toBe('month');
    expect(c.leftAfter).toBe(450_000);
    expect(c.daysAfter).toBe(9);
    expect(c.perDayAfter).toBe(50_000);
  });

  it('exactly everything left still fits; one paisa more does not', () => {
    expect(canAfford(base, 590_000)).toMatchObject({ verdict: 'month', leftAfter: 0, perDayAfter: 0, short: 0 });
    expect(canAfford(base, 590_001)).toMatchObject({ verdict: 'no', short: 1 });
  });

  it('floors the later daily amount to the paisa', () => {
    expect(canAfford(base, 100_000).perDayAfter).toBe(Math.floor(490_000 / 9)); // 54,444
  });

  it('on the last day there are no later days: it fits today or not at all', () => {
    const last = affordBase(null, dailyAllowance({ budget: 100_000, spentBeforeToday: 70_000, spentToday: 5_000, today: '2026-10-31', period: OCT }))!;
    expect(last).toMatchObject({ daysLeft: 1, safeToday: 25_000, left: 25_000 });
    expect(canAfford(last, 25_000)).toMatchObject({ verdict: 'today', perDayAfter: null });
    expect(canAfford(last, 25_001)).toMatchObject({ verdict: 'no', perDayAfter: null, short: 1 });
  });

  it('already over today: anything is a "later days get less" or a no', () => {
    const over: AffordBase = { source: 'budget', daysLeft: 5, perDay: 20_000, safeToday: -5_000, left: 75_000 };
    expect(canAfford(over, 1).verdict).toBe('month');
  });

  it('over budget already: nothing fits', () => {
    const b = affordBase(null, dailyAllowance({ budget: 100_000, spentBeforeToday: 130_000, spentToday: 0, today: '2026-10-22', period: OCT }))!;
    expect(b.left).toBe(-30_000);
    expect(canAfford(b, 100)).toMatchObject({ verdict: 'no', short: 30_100 });
  });

  it('property: "fits today" never lowers later days, and the verdicts agree with what is left', () => {
    let seed = 7;
    const rnd = (n: number) => ((seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31), seed % n);
    for (let i = 0; i < 2_000; i++) {
      const day = 1 + rnd(31);
      const b = affordBase(null, dailyAllowance({ budget: rnd(2_000_000), spentBeforeToday: rnd(2_000_000), spentToday: rnd(200_000), today: `2026-10-${String(day).padStart(2, '0')}`, period: OCT }))!;
      const c = canAfford(b, 1 + rnd(1_000_000));
      if (c.verdict === 'today') {
        expect(c.leftAfter).toBeGreaterThanOrEqual(0);
        if (c.perDayAfter != null) expect(c.perDayAfter).toBeGreaterThanOrEqual(c.perDay);
      }
      expect(c.verdict === 'no').toBe(c.leftAfter < 0);
      expect(c.leftAfter + c.amount).toBe(b.left);
    }
  });

  it('spending accounts take priority over the budget', () => {
    const spending = {
      accountIds: ['H'],
      startBalance: 900_000,
      startFigure: { kind: 'balance' as const, accountIds: ['H'], startOf: '2026-10-22' },
      bills: [],
      billsTotal: 100_000,
      minimums: [],
      minimumsTotal: 0,
      available: 800_000,
      daysLeft: 10,
      perDay: 80_000,
      outToday: 30_000,
      outFigure: { kind: 'outflow' as const, accountIds: ['H'], day: '2026-10-22' },
      safeToday: 50_000,
      short: 0,
    };
    expect(affordBase(spending, allowance)).toEqual({ source: 'accounts', daysLeft: 10, perDay: 80_000, safeToday: 50_000, left: 770_000 });
    expect(affordBase(null, null)).toBeNull();
  });
});

describe('afford wording', () => {
  it('says which way it went, with the numbers', () => {
    expect(affordView(canAfford(base, 20_000), 'HDFC')).toMatchObject({
      headline: 'Yes, it fits today',
      sentence: 'It’s within today’s ₹500 safe to spend, leaving ₹300 for the rest of today.',
      tone: 'income',
    });
    expect(affordView(canAfford(base, 140_000), 'HDFC')).toMatchObject({
      headline: 'Yes, but later days get less',
      sentence: 'It’s more than today’s ₹500. The 9 days after today would get ₹500 a day instead of ₹600.',
      tone: 'warning',
    });
    expect(affordView(canAfford(base, 600_000), 'HDFC')).toMatchObject({
      headline: 'Not this month',
      sentence: 'It’s ₹100 more than the ₹5,900 left in your budget this month.',
      tone: 'expense',
    });
    expect(affordView(canAfford({ ...base, source: 'accounts' }, 600_000), 'HDFC').sentence).toBe('It’s ₹100 more than the ₹5,900 left in HDFC this month.');
    expect(affordView(canAfford({ ...base, perDay: 0, safeToday: 0, left: -30_000 }, 100), 'HDFC').sentence).toBe('Nothing is left in your budget this month: it’s already ₹300 short.');
  });
});
