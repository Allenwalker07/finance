/**
 * C5 Cash wallet: cash is an ordinary account of type "cash". An ATM withdrawal is a transfer from the
 * bank to the wallet, so it is never income or expense and the combined balance doesn't move; spending
 * the cash later is the expense. (There is no separate ATM button: it's saved from the Transfer tab,
 * and the demo data and import template label such rows "ATM withdrawal".)
 */
import { getHomeSummary } from '../../src/services/homeQueries';
import { getAccount } from '../../src/services/accountService';
import { world } from './world';

describe('cash wallet (C5)', () => {
  it('an ATM withdrawal moves money into Cash without income, expense or a change to the total', () => {
    const w = world();
    expect(getAccount(w.ctx.db, w.cash).type).toBe('cash');
    w.add({ type: 'transfer', date: '2026-10-06', amount: 200_000, accountId: w.hdfc, toAccountId: w.cash, description: 'ATM withdrawal' });
    let t = w.totals();
    expect([t.bal.byAccount.get(w.hdfc), t.bal.byAccount.get(w.cash), t.bal.combined]).toEqual([800_000, 250_000, 1_550_000]);
    expect([t.sum.income, t.sum.expenses, t.sum.otherMovements]).toEqual([0, 0, 0]);

    w.spend('2026-10-07', 4_000, w.cash, 'Snacks');
    w.spend('2026-10-08', 6_000, w.cash, 'Bus');
    t = w.totals();
    expect([t.bal.byAccount.get(w.cash), t.sum.expenses, t.bal.combined]).toEqual([240_000, 10_000, 1_540_000]);
    const home = getHomeSummary(w.ctx.db, '2026-10-20');
    expect([home.expenses, home.combined, home.accounts.find((a) => a.id === w.cash)!.balance]).toEqual([10_000, 1_540_000, 240_000]);
  });
});
