import { balanceAsOf, type LedgerAccount, type LedgerTx } from '../../src/domain/ledger';
import { balanceAfterSaving, lowBalanceForecast, type PlannedMove } from '../../src/domain/lowBalance';

const acct = (id: string, openingBalance: number, minBalance = 0): LedgerAccount => ({ id, openingBalance, openingDate: '2026-09-01', includeInTotal: true, minBalance });
const base = { shareAmount: null, toAccountId: null, incomeClass: null } as const;
const expense = (id: string, date: string, amount: number, accountId = 'H'): LedgerTx => ({ ...base, id, type: 'expense', date, amount, accountId });
const bill = (date: string, delta: number, accountId = 'H', ruleId = 'rent'): PlannedMove => ({ date, accountId, delta, ruleId });

const TODAY = '2026-12-05';
const UNTIL = '2027-01-04';

describe('lowBalanceForecast', () => {
  it('finds the first day a recurring bill takes the account under its minimum', () => {
    const H = acct('H', 1_000_000, 500_000);
    const w = lowBalanceForecast([H], [expense('e1', '2026-12-01', 100_000)], [bill('2026-12-10', -300_000, 'H', 'phone'), bill('2026-12-28', -200_000)], TODAY, UNTIL);
    expect(w).toEqual([
      expect.objectContaining({ accountId: 'H', floor: 500_000, start: 900_000, already: false, date: '2026-12-28', balance: 400_000, short: 100_000, cause: { kind: 'planned', ruleId: 'rent', delta: -200_000 } }),
    ]);
    // The parts add up: start + every step = the balance on that day.
    expect(w[0].start + w[0].steps.reduce((s, x) => s + x.cause.delta, 0)).toBe(w[0].balance);
  });

  it('without a minimum the floor is ₹0', () => {
    const w = lowBalanceForecast([acct('H', 100_000)], [], [bill('2026-12-07', -150_000)], TODAY, UNTIL);
    expect(w[0]).toMatchObject({ floor: 0, balance: -50_000, short: 50_000, date: '2026-12-07' });
  });

  it('counts recorded future-dated rows, and income that arrives before the bill', () => {
    const H = acct('H', 300_000, 200_000);
    const txs = [expense('later', '2026-12-20', 150_000)];
    expect(lowBalanceForecast([H], txs, [], TODAY, UNTIL)[0]).toMatchObject({ date: '2026-12-20', cause: { kind: 'row', txId: 'later', delta: -150_000 } });
    expect(lowBalanceForecast([H], txs, [bill('2026-12-15', 100_000, 'H', 'allowance')], TODAY, UNTIL)).toEqual([]);
  });

  it('on the same day, money out is counted before money in, and the biggest payment is named', () => {
    const H = acct('H', 100_000);
    const w = lowBalanceForecast([H], [], [bill('2026-12-10', 500_000, 'H', 'salary'), bill('2026-12-10', -30_000, 'H', 'jio'), bill('2026-12-10', -120_000)], TODAY, UNTIL);
    expect(w[0]).toMatchObject({ date: '2026-12-10', balance: -50_000, cause: { ruleId: 'rent' } });
  });

  it('a bill that was due before today and never recorded counts as due today', () => {
    const w = lowBalanceForecast([acct('H', 100_000)], [], [bill('2026-12-01', -150_000)], TODAY, UNTIL);
    expect(w[0]).toMatchObject({ date: TODAY, already: false });
  });

  it('ignores anything after the horizon, and an account already under is reported as such', () => {
    expect(lowBalanceForecast([acct('H', 100_000)], [], [bill('2027-01-05', -150_000)], TODAY, UNTIL)).toEqual([]);
    const w = lowBalanceForecast([acct('C', 10_000)], [expense('x', '2026-12-02', 40_000, 'C')], [], TODAY, UNTIL);
    expect(w[0]).toMatchObject({ already: true, date: TODAY, balance: -30_000, short: 30_000, cause: null });
  });

  it('property: never warns when the balance stays at or above the floor on every day', () => {
    let seed = 7;
    const rand = (n: number) => ((seed = (seed * 1_103_515_245 + 12_345) % 2 ** 31), seed % n);
    for (let run = 0; run < 500; run++) {
      const H = acct('H', rand(500_000), rand(3) ? rand(200_000) : 0);
      const planned = Array.from({ length: rand(6) }, (_, i) => bill(`2026-12-${String(6 + rand(20)).padStart(2, '0')}`, rand(200_000) - 120_000, 'H', `r${i}`));
      const w = lowBalanceForecast([H], [], planned, TODAY, UNTIL);
      // Brute force: end-of-day balances, with each day's outgoing money first.
      const days = [...new Set(planned.map((p) => p.date))].sort();
      let bal = balanceAsOf(H, [], TODAY);
      let first: string | null = bal < (H.minBalance ?? 0) ? TODAY : null;
      for (const d of days) {
        if (first) break;
        const out = planned.filter((p) => p.date === d && p.delta < 0).reduce((s, p) => s + p.delta, 0);
        const inn = planned.filter((p) => p.date === d && p.delta >= 0).reduce((s, p) => s + p.delta, 0);
        if (bal + out < (H.minBalance ?? 0)) first = d;
        bal += out + inn;
      }
      expect(w[0]?.date ?? null).toBe(first);
    }
  });
});

describe('balanceAfterSaving', () => {
  const H = acct('H', 100_000, 50_000);
  it('warns when a new row takes the account under its minimum', () => {
    expect(balanceAfterSaving([H], [], expense('n', '2026-12-05', 60_000))).toEqual({ accountId: 'H', before: 100_000, after: 40_000, floor: 50_000 });
    expect(balanceAfterSaving([H], [], expense('n', '2026-12-05', 50_000))).toBeNull(); // exactly at the minimum is fine
  });
  it('an edit is compared with the row it replaces; an edit that helps never warns', () => {
    const old = expense('n', '2026-12-05', 70_000);
    expect(balanceAfterSaving([H], [old], { ...old, amount: 80_000 })).toMatchObject({ before: 30_000, after: 20_000 });
    expect(balanceAfterSaving([H], [old], { ...old, amount: 60_000 })).toBeNull();
  });
  it('money coming in, and accounts it isn’t given, never warn', () => {
    expect(balanceAfterSaving([H], [], { ...base, id: 'i', type: 'income', date: '2026-12-05', amount: 1, accountId: 'H' })).toBeNull();
    expect(balanceAfterSaving([H], [], expense('n', '2026-12-05', 900_000, 'X'))).toBeNull();
  });
  it('a transfer warns about the account it leaves', () => {
    const S = acct('S', 0);
    const t: LedgerTx = { ...base, id: 't', type: 'transfer', date: '2026-12-05', amount: 80_000, accountId: 'H', toAccountId: 'S' };
    expect(balanceAfterSaving([H, S], [], t)).toMatchObject({ accountId: 'H', after: 20_000 });
  });
});
