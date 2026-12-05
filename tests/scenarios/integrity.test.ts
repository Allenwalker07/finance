/**
 * §3B Integrity: no double insert, every write audited, a crash rolls back, undo restores.
 */
import { setAccountArchived, updateAccount } from '../../src/services/accountService';
import { ValidationError } from '../../src/services/context';
import { createTx, deleteTx, restoreTx, updateTx, type TxInput } from '../../src/services/transactionService';
import { world } from './world';

describe('integrity (§3B)', () => {
  it('a double tap on Save (the same form id twice) gives one row and one audit entry', () => {
    const w = world();
    const tx: TxInput = { id: w.ctx.newId(), type: 'expense', date: '2026-10-05', amount: 4_000, accountId: w.hdfc, categoryId: w.cat('Snacks') };
    expect(createTx(w.ctx, tx)).toEqual({ created: true });
    expect(createTx(w.ctx, tx)).toEqual({ created: false });
    expect(createTx(w.ctx, { ...tx, amount: 9_999 })).toEqual({ created: false }); // a late second tap never overwrites
    expect(w.count('SELECT count(*) n FROM transactions')).toBe(1);
    expect(w.count('SELECT count(*) n FROM audit_log WHERE entity_id = ?', [tx.id])).toBe(1);
    expect(w.totals().sum.expenses).toBe(4_000);
  });

  it('every write leaves exactly one audit entry with the before and after', () => {
    const w = world();
    const id = w.spend('2026-10-05', 4_000);
    updateTx(w.ctx, id, { amount: 5_000 });
    deleteTx(w.ctx, id);
    restoreTx(w.ctx, id);
    const log = w.ctx.db.all<{ action: string; before_json: string | null; after_json: string | null }>(
      'SELECT action, before_json, after_json FROM audit_log WHERE entity_id = ? ORDER BY at',
      [id],
    );
    expect(log.map((l) => l.action)).toEqual(['create', 'update', 'delete', 'restore']);
    const update = log[1];
    expect(JSON.parse(update.before_json!).amount).toBe(4_000);
    expect(JSON.parse(update.after_json!).amount).toBe(5_000);
  });

  it('a crash after several writes rolls all of them back', () => {
    const w = world();
    const before = { tx: w.ctx.db.all('SELECT * FROM transactions'), acc: w.ctx.db.all('SELECT * FROM accounts'), audit: w.count('SELECT count(*) n FROM audit_log') };
    expect(() =>
      w.ctx.db.transaction((db) => {
        const c = { ...w.ctx, db };
        createTx(c, { id: w.ctx.newId(), type: 'income', date: '2026-10-01', amount: 500_000, accountId: w.sbi, categoryId: w.cat('Allowance') });
        updateAccount(c, w.hdfc, { name: 'HDFC Savings' });
        setAccountArchived(c, w.cash, true);
        throw new Error('app killed');
      }),
    ).toThrow('app killed');
    expect({ tx: w.ctx.db.all('SELECT * FROM transactions'), acc: w.ctx.db.all('SELECT * FROM accounts'), audit: w.count('SELECT count(*) n FROM audit_log') }).toEqual(before);
  });

  it('an invalid row is refused with a reason and writes nothing, not even an audit entry', () => {
    const w = world();
    const audit = w.count('SELECT count(*) n FROM audit_log');
    expect(() => w.add({ type: 'transfer', date: '2026-10-05', amount: 1_000, accountId: w.hdfc, toAccountId: w.hdfc })).toThrow(ValidationError);
    expect(() => w.add({ type: 'expense', date: '2026-10-05', amount: 10.5, accountId: w.hdfc, categoryId: w.cat('Snacks') })).toThrow(ValidationError);
    expect(w.count('SELECT count(*) n FROM transactions')).toBe(0);
    expect(w.count('SELECT count(*) n FROM audit_log')).toBe(audit);
  });
});
