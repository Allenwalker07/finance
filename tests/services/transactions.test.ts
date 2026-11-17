import { balances, summarize } from '../../src/domain/ledger';
import { createAccount, setAccountArchived, updateAccount } from '../../src/services/accountService';
import { PeriodClosedError, ValidationError } from '../../src/services/context';
import { createTx, deleteTx, duplicateTx, getTx, loadLedger, restoreTx, updateTx, type TxInput } from '../../src/services/transactionService';
import { categoryId, testCtx } from '../helpers/setup';

type T = ReturnType<typeof testCtx>;

function setup() {
  const ctx = testCtx();
  const A = createAccount(ctx, { name: 'Account A', type: 'bank', openingBalance: 1_000_000, openingDate: '2026-09-01' });
  const B = createAccount(ctx, { name: 'Account B', type: 'bank', openingBalance: 500_000, openingDate: '2026-09-01' });
  const food = categoryId(ctx, 'Food & Dining');
  const allowance = categoryId(ctx, 'Allowance');
  const refund = categoryId(ctx, 'Refunds & cashback');
  return { ctx, A, B, food, allowance, refund };
}

const input = (ctx: T, p: Omit<TxInput, 'id'>): TxInput => ({ id: ctx.newId(), ...p });

function totals(ctx: T, start = '2026-10-01', end = '2026-10-31') {
  const { accounts, txs } = loadLedger(ctx.db);
  return { bal: balances(accounts, txs), sum: summarize(accounts, txs, start, end) };
}

describe('mandatory scenario through the database (spec §17A)', () => {
  it('A = ₹8,000, B = ₹8,000, combined ₹16,000, income ₹2,000, expenses ₹1,000, net ₹1,000', () => {
    const { ctx, A, B, food, allowance } = setup();
    createTx(ctx, input(ctx, { type: 'income', date: '2026-10-02', amount: 200_000, accountId: A, categoryId: allowance }));
    createTx(ctx, input(ctx, { type: 'expense', date: '2026-10-03', amount: 100_000, accountId: A, categoryId: food }));
    createTx(ctx, input(ctx, { type: 'transfer', date: '2026-10-04', amount: 300_000, accountId: A, toAccountId: B }));

    const { bal, sum } = totals(ctx);
    expect(bal.byAccount.get(A)).toBe(800_000);
    expect(bal.byAccount.get(B)).toBe(800_000);
    expect(bal.combined).toBe(1_600_000);
    expect(sum.income).toBe(200_000);
    expect(sum.expenses).toBe(100_000);
    expect(sum.netCashFlow).toBe(100_000);
    expect(sum.otherMovements).toBe(0);
    expect(sum.transactionCount).toBe(3);
  });
});

describe('integrity', () => {
  it('saving the same form twice creates exactly one row', () => {
    const { ctx, A, food } = setup();
    const tx = input(ctx, { type: 'expense', date: '2026-10-05', amount: 8_000, accountId: A, categoryId: food });
    expect(createTx(ctx, tx)).toEqual({ created: true });
    expect(createTx(ctx, tx)).toEqual({ created: false });
    const n = ctx.db.get<{ n: number }>('SELECT count(*) n FROM transactions');
    expect(n!.n).toBe(1);
  });

  it('an error mid-write leaves the database unchanged', () => {
    const { ctx, A, food } = setup();
    expect(() => ctx.db.transaction((db) => {
        const c = { ...ctx, db };
        createTx(c, input(ctx, { type: 'expense', date: '2026-10-05', amount: 8_000, accountId: A, categoryId: food }));
        throw new Error('simulated crash');
      }),).toThrow('simulated crash');
    expect((ctx.db.get<{ n: number }>('SELECT count(*) n FROM transactions'))!.n).toBe(0);
    expect((ctx.db.get<{ n: number }>("SELECT count(*) n FROM audit_log WHERE entity = 'transaction'"))!.n).toBe(0);
  });

  it('refuses an async transaction callback and rolls back', () => {
    const { ctx, A, food } = setup();
    expect(() =>
      ctx.db.transaction((db) => {
        createTx({ ...ctx, db }, input(ctx, { type: 'expense', date: '2026-10-05', amount: 1_000, accountId: A, categoryId: food }));
        return Promise.resolve();
      }),
    ).toThrow(/must be synchronous/);
    expect(ctx.db.get<{ n: number }>('SELECT count(*) n FROM transactions')!.n).toBe(0);
  });

  it('rejects invalid transactions with readable reasons and writes nothing', () => {
    const { ctx, A, food, allowance } = setup();
    const bad = (p: Omit<TxInput, 'id'>) => {
      let e: unknown;
      try {
        createTx(ctx, input(ctx, p));
      } catch (x) {
        e = x;
      }
      expect(e).toBeInstanceOf(ValidationError);
      return (e as ValidationError).errors;
    };
    expect(bad({ type: 'transfer', date: '2026-10-05', amount: 100, accountId: A, toAccountId: A })).toContain(
      'Choose two different accounts for a transfer',
    );
    expect(bad({ type: 'expense', date: '2026-10-05', amount: 100, accountId: A, categoryId: allowance })).toContain(
      'Choose an expense category',
    );
    expect(bad({ type: 'expense', date: '2026-10-05', amount: 100, accountId: A })).toContain('Choose a category');
    expect((bad({ type: 'expense', date: '2026-08-31', amount: 100, accountId: A, categoryId: food }))[0]).toMatch(/opening/);
    expect((ctx.db.get<{ n: number }>('SELECT count(*) n FROM transactions'))!.n).toBe(0);
  });
});

describe('edits and deletes keep every figure consistent', () => {
  it('moving a transaction to the wrong-then-right account fixes both balances', () => {
    const { ctx, A, B, food } = setup();
    const tx = input(ctx, { type: 'expense', date: '2026-10-05', amount: 50_000, accountId: A, categoryId: food });
    createTx(ctx, tx);
    updateTx(ctx, tx.id, { accountId: B });
    const { bal } = totals(ctx);
    expect(bal.byAccount.get(A)).toBe(1_000_000);
    expect(bal.byAccount.get(B)).toBe(450_000);
  });

  it('editing and deleting a transfer updates both sides and never touches income/expense', () => {
    const { ctx, A, B } = setup();
    const t = input(ctx, { type: 'transfer', date: '2026-10-05', amount: 200_000, accountId: A, toAccountId: B });
    createTx(ctx, t);
    updateTx(ctx, t.id, { amount: 250_000 });
    let r = totals(ctx);
    expect([r.bal.byAccount.get(A), r.bal.byAccount.get(B), r.bal.combined]).toEqual([750_000, 750_000, 1_500_000]);
    expect([r.sum.income, r.sum.expenses]).toEqual([0, 0]);
    updateTx(ctx, t.id, { accountId: B, toAccountId: A }); // reverse direction
    r = totals(ctx);
    expect([r.bal.byAccount.get(A), r.bal.byAccount.get(B)]).toEqual([1_250_000, 250_000]);
    deleteTx(ctx, t.id);
    r = totals(ctx);
    expect([r.bal.byAccount.get(A), r.bal.byAccount.get(B)]).toEqual([1_000_000, 500_000]);
  });

  it('delete then undo restores everything; the audit log records each step', () => {
    const { ctx, A, food } = setup();
    const t = input(ctx, { type: 'expense', date: '2026-10-05', amount: 8_000, accountId: A, categoryId: food });
    createTx(ctx, t);
    ctx.tick();
    deleteTx(ctx, t.id);
    expect((totals(ctx)).sum.expenses).toBe(0);
    ctx.tick();
    restoreTx(ctx, t.id);
    expect((totals(ctx)).sum.expenses).toBe(8_000);
    const log = ctx.db.all<{ action: string }>("SELECT action FROM audit_log WHERE entity_id = ? ORDER BY at", [t.id]);
    expect(log.map((l) => l.action)).toEqual(['create', 'delete', 'restore']);
  });

  it('editing an old transaction in a previous month changes that month and later balances only', () => {
    const { ctx, A, food } = setup();
    const t = input(ctx, { type: 'expense', date: '2026-09-10', amount: 10_000, accountId: A, categoryId: food });
    createTx(ctx, t);
    updateTx(ctx, t.id, { amount: 30_000 });
    const sep = (totals(ctx, '2026-09-01', '2026-09-30')).sum;
    const oct = (totals(ctx)).sum;
    expect(sep.expenses).toBe(30_000);
    expect(oct.expenses).toBe(0);
    expect(oct.openingCombined).toBe(1_470_000);
  });

  it('changing type clears fields that no longer apply', () => {
    const { ctx, A, B, food } = setup();
    const t = input(ctx, { type: 'transfer', date: '2026-10-05', amount: 5_000, accountId: A, toAccountId: B });
    createTx(ctx, t);
    updateTx(ctx, t.id, { type: 'expense', categoryId: food });
    const row = getTx(ctx.db, t.id);
    expect(row.to_account_id).toBeNull();
    expect((totals(ctx)).sum.expenses).toBe(5_000);
  });

  it('duplicate produces an unsaved copy with a new id', () => {
    const { ctx, A, food } = setup();
    const t = input(ctx, { type: 'expense', date: '2026-10-05', amount: 8_000, accountId: A, categoryId: food, description: 'Canteen' });
    createTx(ctx, t);
    const copy = duplicateTx(ctx, t.id, '2026-10-06');
    expect(copy.id).not.toBe(t.id);
    expect(copy).toMatchObject({ amount: 8_000, description: 'Canteen', date: '2026-10-06' });
    createTx(ctx, copy);
    expect((totals(ctx)).sum.expenses).toBe(16_000);
  });
});

describe('accounts', () => {
  it('changing an opening balance shifts balances and is audited', () => {
    const { ctx, A } = setup();
    updateAccount(ctx, A, { openingBalance: 1_200_000 });
    expect((totals(ctx)).bal.byAccount.get(A)).toBe(1_200_000);
    const log = ctx.db.all<{ before_json: string }>("SELECT before_json FROM audit_log WHERE entity_id = ? AND action = 'update'", [A]);
    expect(JSON.parse(log[0].before_json).opening_balance).toBe(1_000_000);
  });

  it('refuses to move the opening date after existing transactions', () => {
    const { ctx, A, food } = setup();
    createTx(ctx, input(ctx, { type: 'expense', date: '2026-09-05', amount: 1_000, accountId: A, categoryId: food }));
    expect(() => updateAccount(ctx, A, { openingDate: '2026-10-01' })).toThrow(ValidationError);
  });

  it('archived accounts keep their history and balance but take no new transactions', () => {
    const { ctx, A, food } = setup();
    createTx(ctx, input(ctx, { type: 'expense', date: '2026-10-05', amount: 1_000, accountId: A, categoryId: food }));
    setAccountArchived(ctx, A, true);
    const { bal, sum } = totals(ctx);
    expect(bal.byAccount.get(A)).toBe(999_000);
    expect(sum.expenses).toBe(1_000);
    expect(() => createTx(ctx, input(ctx, { type: 'expense', date: '2026-10-06', amount: 1_000, accountId: A, categoryId: food })),).toThrow(ValidationError);
  });
});

describe('closed months', () => {
  it('blocks edits to and into a closed month', () => {
    const { ctx, A, food } = setup();
    const t = input(ctx, { type: 'expense', date: '2026-10-05', amount: 1_000, accountId: A, categoryId: food });
    createTx(ctx, t);
    ctx.db.run("INSERT INTO periods (period_key, start_date, end_date, status) VALUES ('2026-09','2026-09-01','2026-09-30','closed')");
    expect(() => createTx(ctx, input(ctx, { type: 'expense', date: '2026-09-20', amount: 1_000, accountId: A, categoryId: food })),).toThrow(PeriodClosedError);
    expect(() => updateTx(ctx, t.id, { date: '2026-09-20' })).toThrow(PeriodClosedError);
  });
});

describe('special income classes', () => {
  it('a refund lowers expenses and is not income', () => {
    const { ctx, A, food, refund } = setup();
    createTx(ctx, input(ctx, { type: 'expense', date: '2026-10-05', amount: 50_000, accountId: A, categoryId: food }));
    createTx(ctx, input(ctx, { type: 'income', date: '2026-10-07', amount: 20_000, accountId: A, categoryId: refund }));
    const { sum } = totals(ctx);
    expect([sum.income, sum.expenses, sum.otherMovements]).toEqual([0, 30_000, 0]);
  });
});
