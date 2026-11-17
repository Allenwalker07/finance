/**
 * The 10,000-row timing dataset (Deliverable 9 performance targets). Like the demo, it lives in its
 * own database file (perf.db) and is only opened by a launch argument, never over real data.
 * Rows go through createTx (with audit entries), so the database looks like years of real use.
 */
import { addDays, type ISODate } from '../domain/period';
import { saveBudgets } from '../services/budgetService';
import type { Ctx } from '../services/context';
import { completeOnboarding } from '../services/onboardingService';
import { setSetting } from '../services/setupService';
import { createTx } from '../services/transactionService';

const SPEND: [category: string, payees: string[], min: number, max: number][] = [
  ['College meals', ['Canteen', 'Mess'], 40, 90],
  ['Snacks', ['Tea stall', 'Bakery', 'Juice corner', 'Vending machine'], 10, 60],
  ['Food delivery', ['Swiggy', 'Zomato'], 180, 360],
  ['Cafes', ['Third Wave Coffee', 'Blue Tokai'], 120, 300],
  ['Bus', ['BMTC'], 10, 25],
  ['Auto-rickshaw', ['Namma Yatri', 'Rapido'], 40, 120],
  ['Metro', ['Namma Metro'], 20, 60],
  ['Supermarket', ['Blinkit', 'Zepto', 'DMart'], 150, 400],
  ['Stationery', ['Sapna Book House'], 20, 200],
  ['Printing', ['Xerox shop'], 5, 50],
  ['Toiletries', ['Apollo Pharmacy'], 60, 250],
  ['Movies', ['PVR', 'BookMyShow'], 150, 450],
];

export function seedPerf(ctx: Ctx, today: ISODate, rows = 10_000): void {
  const perDay = 14;
  const days = Math.ceil(rows / perDay);
  const start = addDays(today, -days + 1);
  ctx.db.transaction((db) => {
    const c = { ...ctx, db };
    completeOnboarding(c, {
      displayName: 'Perf',
      accounts: [
        { name: 'HDFC', type: 'bank', openingBalance: 5_000_000, openingDate: start },
        { name: 'SBI', type: 'bank', openingBalance: 2_000_000, openingDate: start },
        { name: 'Cash', type: 'cash', openingBalance: 100_000, openingDate: start },
      ],
      monthlyBudget: 1_200_000,
    });
    setSetting(db, 'perf_dataset', true);
    const id = (table: string, name: string) => db.get<{ id: string }>(`SELECT id FROM ${table} WHERE name = ?`, [name])!.id;
    const [HDFC, SBI, CASH] = ['HDFC', 'SBI', 'Cash'].map((n) => id('accounts', n));
    const cats = SPEND.map(([name]) => id('categories', name));
    saveBudgets(c, start.slice(0, 7), 'every', [
      { scope: 'total', targetId: null, amount: 1_200_000 },
      { scope: 'category', targetId: id('categories', 'Food & Dining'), amount: 450_000 },
      { scope: 'category', targetId: id('categories', 'Transport'), amount: 120_000 },
    ]);
    const allowance = id('categories', 'Allowance');

    let n = 0;
    for (let d = 0; n < rows; d++) {
      const date = addDays(start, d);
      if (date.endsWith('-01')) {
        createTx(c, { id: c.newId(), type: 'income', date, amount: 1_200_000, accountId: HDFC, categoryId: allowance, payee: 'Dad' });
        n++;
      }
      if (date.endsWith('-15') && n < rows) {
        createTx(c, { id: c.newId(), type: 'transfer', date, amount: 100_000, accountId: HDFC, toAccountId: CASH, description: 'ATM withdrawal' });
        n++;
      }
      for (let k = 0; k < perDay && n < rows; k++, n++) {
        // Deterministic spread: every category, payee, account and amount varies with the row number.
        const i = (n * 7 + k) % SPEND.length;
        const [, payees, min, max] = SPEND[i];
        const amount = (min + ((n * 37) % (max - min + 1))) * 100;
        const account = n % 9 === 0 ? CASH : n % 5 === 0 ? SBI : HDFC;
        createTx(c, { id: c.newId(), type: 'expense', date, amount, accountId: account, categoryId: cats[i], payee: payees[n % payees.length], paymentMethod: account === CASH ? 'cash' : 'upi' });
      }
    }
  });
}
