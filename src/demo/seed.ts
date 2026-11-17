/**
 * Demo dataset (Deliverable J4). Three full months before `today`'s month plus the current month up
 * to `today`, modelled on a student's spending. Everything is written through the
 * services, so the demo obeys the same rules as real data.
 *
 * Deterministic: each month's rows come from a PRNG seeded by its month key and its position (the
 * second full month has the family gift, the third goes over the Food budget), so the totals for a
 * given `today` never change. tests/fixtures/demo_expected.json pins them.
 *
 * Only ever run against a separate database file (demo.db); never the real one.
 */
import { convertToPaise } from '../domain/money';
import { addDays, daysInMonth, isoWeekday, makeDate, parseDate, type ISODate } from '../domain/period';
import { equalSplit } from '../domain/split';
import { saveBudgets } from '../services/budgetService';
import type { Ctx } from '../services/context';
import { markNoSpendDay } from '../services/notifyQueries';
import { completeOnboarding } from '../services/onboardingService';
import { ensurePerson, recordDebt } from '../services/peopleService';
import { appBalanceOn, reconcile } from '../services/reconcileService';
import { confirmReminder, createRule, runAutoPost } from '../services/recurringService';
import { setSetting } from '../services/setupService';
import { createTx, type PaymentMethod } from '../services/transactionService';

/** mulberry32: small, fast, and the same sequence on every platform. */
function prng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    /** Whole rupees from `min` to `max` inclusive, in paise. */
    rupees: (min: number, max: number) => (min + Math.floor(next() * (max - min + 1))) * 100,
    chance: (p: number) => next() < p,
    pick: <T>(xs: readonly T[]) => xs[Math.floor(next() * xs.length)],
  };
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** The month keys the demo covers: three full months, then the current month. */
export function demoMonths(today: ISODate): { key: string; first: ISODate; last: ISODate; full: boolean }[] {
  const { y, m } = parseDate(today);
  const out = [];
  for (let back = 3; back >= 0; back--) {
    const yy = m - back < 1 ? y - 1 : y;
    const mm = ((m - back - 1 + 12) % 12) + 1;
    const first = makeDate(yy, mm, 1);
    out.push({ key: first.slice(0, 7), first, last: back === 0 ? today : makeDate(yy, mm, daysInMonth(yy, mm)), full: back > 0 });
  }
  return out;
}

/** Days with no spending at all in each full month (the no-spend streak feature has something to show). */
const NO_SPEND_DAY = [9, 17, 23];

export function seedDemo(ctx: Ctx, today: ISODate): void {
  const months = demoMonths(today);
  const start = months[0].first;
  ctx.db.transaction((db) => {
    const c = { ...ctx, db };
    const cat = (name: string) => db.get<{ id: string }>('SELECT id FROM categories WHERE name = ?', [name])!.id;
    completeOnboarding(c, {
      displayName: 'Demo',
      accounts: [
        { name: 'HDFC', type: 'bank', openingBalance: 1_800_000, openingDate: start },
        { name: 'SBI', type: 'bank', openingBalance: 650_000, openingDate: start },
        { name: 'Cash', type: 'cash', openingBalance: 80_000, openingDate: start },
      ],
      monthlyBudget: 1_200_000,
    });
    setSetting(db, 'demo', true);
    const acct = (name: string) => db.get<{ id: string }>('SELECT id FROM accounts WHERE name = ?', [name])!.id;
    const HDFC = acct('HDFC');
    const SBI = acct('SBI');
    const CASH = acct('Cash');
    saveBudgets(c, months[0].key, 'every', [
      { scope: 'total', targetId: null, amount: 1_200_000 },
      { scope: 'category', targetId: cat('Food & Dining'), amount: 450_000 },
      { scope: 'category', targetId: cat('Transport'), amount: 120_000 },
    ]);

    const spend = (date: ISODate, amount: number, category: string, payee: string, method: PaymentMethod = 'upi', extra: Partial<Parameters<typeof createTx>[1]> = {}) =>
      createTx(c, { id: c.newId(), type: 'expense', date, amount, accountId: method === 'cash' ? CASH : HDFC, categoryId: cat(category), payee, paymentMethod: method, ...extra });
    const earn = (date: ISODate, amount: number, category: string, payee: string, accountId = HDFC) =>
      createTx(c, { id: c.newId(), type: 'income', date, amount, accountId, categoryId: cat(category), payee, paymentMethod: 'netbanking' });
    const transfer = (date: ISODate, amount: number, from: string, to: string, description: string) =>
      createTx(c, { id: c.newId(), type: 'transfer', date, amount, accountId: from, toAccountId: to, description });

    const jio = createRule(c, {
      template: { type: 'expense', amount: 29_900, accountId: HDFC, categoryId: cat('Mobile recharge'), payee: 'Jio' },
      recurrence: { freq: 'monthly', interval: 1, byDay: 5, startDate: addDays(start, 4), endDate: null },
      mode: 'remind',
      isSubscription: true,
    });
    createRule(c, {
      template: { type: 'expense', amount: 9_900, accountId: HDFC, categoryId: cat('Software subscriptions'), payee: 'Apple' },
      recurrence: { freq: 'monthly', interval: 1, byDay: 12, startDate: addDays(start, 11), endDate: null },
      mode: 'auto_post',
      isSubscription: true,
    });
    const rahul = ensurePerson(c, 'Rahul');
    const meera = ensurePerson(c, 'Meera');
    const arjun = ensurePerson(c, 'Arjun');

    months.forEach((mo, index) => {
      const r = prng(hash(`${mo.key}#${index}`));
      const lastDay = parseDate(mo.last).d;
      const day = (d: number) => makeDate(parseDate(mo.first).y, parseDate(mo.first).m, d);
      const noSpend = mo.full ? NO_SPEND_DAY[index] : -1;
      const overFood = index === 2;

      earn(mo.first, 1_200_000, 'Allowance', 'Dad');
      if (index === 1 && lastDay >= 20) earn(day(20), 200_000, 'From family', 'Grandma', SBI);
      if (mo.full) confirmReminder(c, jio, day(5));

      for (let d = 1; d <= lastDay; d++) {
        if (d === noSpend) continue;
        const date = day(d);
        const weekday = isoWeekday(date) <= 5;
        if (weekday) spend(date, r.rupees(40, 90), 'College meals', 'Canteen');
        if (r.chance(0.6)) spend(date, r.rupees(10, 60), 'Snacks', r.pick(['Tea stall', 'Bakery', 'Juice corner']), r.chance(0.4) ? 'cash' : 'upi');
        if (r.chance(overFood ? 0.45 : 0.15)) spend(date, r.rupees(180, 360), 'Food delivery', r.pick(['Swiggy', 'Zomato']));
        if (weekday && r.chance(0.7)) spend(date, r.rupees(10, 25), 'Bus', 'BMTC', 'cash');
        if (r.chance(0.3)) spend(date, r.rupees(40, 120), 'Auto-rickshaw', r.pick(['Namma Yatri', 'Rapido']));
        if (isoWeekday(date) === 6) spend(date, r.rupees(150, 400), 'Supermarket', 'Blinkit');
        if (isoWeekday(date) === 7 && r.chance(0.5)) spend(date, r.rupees(120, 300), 'Cafes', 'Third Wave Coffee');
      }

      // One-off events, each in a fixed month so every month has something different to look at.
      if (index === 0) {
        transfer(day(6), 100_000, HDFC, CASH, 'ATM withdrawal');
        const plan = equalSplit(60_000, [rahul, meera]);
        createTx(c, { id: c.newId(), type: 'expense', date: day(14), amount: plan.amount, shareAmount: plan.shareAmount, accountId: HDFC, categoryId: cat('Restaurants'), payee: 'Truffles', paymentMethod: 'upi', splits: plan.lines });
        // Two identical rows on the same day: both are real, both are kept.
        spend(day(20), 2_000, 'Snacks', 'Tea stall', 'cash');
        spend(day(20), 2_000, 'Snacks', 'Tea stall', 'cash');
      }
      if (index === 1) {
        recordDebt(c, { id: c.newId(), kind: 'repay_in', personId: rahul, amount: 20_000, accountId: HDFC, date: day(3), description: 'Truffles dinner' });
        recordDebt(c, { id: c.newId(), kind: 'lend', personId: arjun, amount: 100_000, accountId: HDFC, date: day(8), description: 'Concert ticket' });
        transfer(day(15), 200_000, HDFC, SBI, 'Savings');
        spend(day(22), 129_900, 'Clothing', 'Myntra');
        earn(day(27), 49_900, 'Refunds & cashback', 'Myntra');
      }
      if (index === 2) {
        transfer(day(4), 150_000, HDFC, CASH, 'ATM withdrawal');
        recordDebt(c, { id: c.newId(), kind: 'repay_in', personId: arjun, amount: 50_000, accountId: HDFC, date: day(10), description: 'Half of the ticket' });
        // Bought abroad: AED 25.00 at a fixed ₹22.75.
        spend(day(18), convertToPaise(2_500, 22_750_000), 'Personal purchases', 'Dubai Duty Free', 'debit_card', { origCurrency: 'AED', origAmount: 2_500, fxRateMicros: 22_750_000 });
      }
      if (mo.full) markNoSpendDay(c, day(noSpend));
      if (index === 2) {
        // The bank says ₹20 less than the app: an unlogged vending machine purchase.
        const app = appBalanceOn(db, HDFC, mo.last);
        reconcile(c, { accountId: HDFC, date: mo.last, statementBalance: app - 2_000, adjustmentReason: 'Vending machine, not logged' });
      }
    });

    runAutoPost(c, today);
  });
}
