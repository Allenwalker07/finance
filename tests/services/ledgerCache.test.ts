/**
 * The in-memory ledger (services/ledgerCache.ts) must always equal a fresh read of the database:
 * after every kind of write, after rollbacks, and when read inside a transaction.
 */
import { equalSplit } from '../../src/domain/split';
import { createTx, deleteTx, restoreTx, updateTx } from '../../src/services/transactionService';
import { liveTransactions } from '../../src/services/ledgerCache';
import { ensurePerson } from '../../src/services/peopleService';
import { completeOnboarding } from '../../src/services/onboardingService';
import { setSetting } from '../../src/services/setupService';
import { openNodeDb } from '../helpers/nodeDb';
import { categoryId, testCtx } from '../helpers/setup';

function fresh(ctx: ReturnType<typeof testCtx>) {
  // An untracked connection to the same data can't use the cache: it reads every row.
  const copy = openNodeDb();
  const tables = ['categories', 'accounts', 'people', 'transactions', 'splits'];
  for (const t of tables) {
    const cols = ctx.db.all<{ name: string; type: string }>(`PRAGMA table_info(${t})`);
    copy.exec(`CREATE TABLE ${t} (${cols.map((c) => `"${c.name}" ${c.type}`).join(', ')})`);
    for (const r of ctx.db.all<Record<string, string | number | null>>(`SELECT * FROM ${t}`)) {
      const keys = Object.keys(r);
      copy.run(`INSERT INTO ${t} (${keys.map((k) => `"${k}"`).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`, keys.map((k) => r[k]));
    }
  }
  return liveTransactions(copy);
}

/** Small deterministic PRNG so failures reproduce. */
function rng(seed: number) {
  return () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
}

it('equals a full reload after random writes, rollbacks and category changes', () => {
  const ctx = testCtx();
  completeOnboarding(ctx, { displayName: '', accounts: [{ name: 'HDFC', type: 'bank', openingBalance: 100_000, openingDate: '2026-01-01' }], monthlyBudget: null });
  const hdfc = ctx.db.get<{ id: string }>('SELECT id FROM accounts')!.id;
  const cats = ['Snacks', 'Bus', 'Cafes', 'Groceries'].map((n) => categoryId(ctx, n));
  const people = [ensurePerson(ctx, 'Rahul'), ensurePerson(ctx, 'Meera')];
  const ids: string[] = [];
  const r = rng(7);
  const pick = <T>(xs: T[]) => xs[Math.floor(r() * xs.length)];
  const date = () => `2026-0${1 + Math.floor(r() * 9)}-1${Math.floor(r() * 9)}`;

  for (let step = 0; step < 400; step++) {
    ctx.tick(Math.floor(r() * 3)); // sometimes the same created_at: order must still match
    const op = r();
    if (op < 0.4 || ids.length === 0) {
      const id = ctx.newId();
      if (r() < 0.2) {
        const plan = equalSplit(30_000, people);
        createTx(ctx, { id, type: 'expense', date: date(), amount: plan.amount, shareAmount: plan.shareAmount, accountId: hdfc, categoryId: pick(cats), splits: plan.lines });
      } else createTx(ctx, { id, type: 'expense', date: date(), amount: 100 + Math.floor(r() * 5000), accountId: hdfc, categoryId: pick(cats) });
      ids.push(id);
    } else if (op < 0.6) {
      try {
        updateTx(ctx, pick(ids), { date: date(), amount: 100 + Math.floor(r() * 5000) });
      } catch {
        // deleted rows, or split rows whose lines no longer add up: refused, nothing changed
      }
    } else if (op < 0.7) {
      try {
        deleteTx(ctx, pick(ids));
      } catch {
        // already deleted
      }
    } else if (op < 0.78) {
      try {
        restoreTx(ctx, pick(ids));
      } catch {
        // not deleted
      }
    } else if (op < 0.88) {
      // A write inside a transaction that then fails: the cache must not keep what was read inside.
      expect(() =>
        ctx.db.transaction(() => {
          createTx(ctx, { id: ctx.newId(), type: 'expense', date: date(), amount: 999, accountId: hdfc, categoryId: pick(cats) });
          expect(liveTransactions(ctx.db).some((t) => t.amount === 999)).toBe(true);
          throw new Error('rolled back');
        }),
      ).toThrow('rolled back');
    } else if (op < 0.92) {
      // Moving a subcategory changes every row's top-level category.
      ctx.db.run('UPDATE categories SET parent_id = ? WHERE id = ?', [pick([categoryId(ctx, 'Food & Dining'), categoryId(ctx, 'Transport')]), pick(cats)]);
    }
    if (step % 10 === 0 || step === 399) expect(liveTransactions(ctx.db)).toEqual(fresh(ctx));
  }
  expect(liveTransactions(ctx.db).length).toBeGreaterThan(50);
});

it('returns the same array until something changes', () => {
  const ctx = testCtx();
  completeOnboarding(ctx, { displayName: '', accounts: [{ name: 'HDFC', type: 'bank', openingBalance: 0, openingDate: '2026-01-01' }], monthlyBudget: null });
  const a = liveTransactions(ctx.db);
  setSetting(ctx.db, 'privacy_mode', true); // not a ledger change
  expect(liveTransactions(ctx.db)).toBe(a);
});
