import { emptySplit, planFor } from '../../src/features/entry/splitForm';

describe('split sheet form', () => {
  it('equal split, I paid', () => {
    const r = planFor(60_000, { ...emptySplit(), people: ['r', 'm'] });
    expect(r).toMatchObject({ ok: true, plan: { shareAmount: 20_000, iPaid: true } });
  });
  it('custom parts must add up to the bill', () => {
    const s = { ...emptySplit(), people: ['r', 'm'], mode: 'custom' as const, myShare: '250', parts: { r: '200' } };
    expect(planFor(60_000, s)).toEqual({ ok: false, error: '₹150 still to assign' });
    expect(planFor(60_000, { ...s, parts: { r: '200', m: '150' } })).toMatchObject({ ok: true, plan: { shareAmount: 25_000, lines: [{ personId: 'r', amount: 20_000 }, { personId: 'm', amount: 15_000 }] } });
    expect(planFor(60_000, { ...s, parts: { r: '400', m: '150' } })).toEqual({ ok: false, error: 'Parts add up to ₹200 more than the bill' });
    expect(planFor(60_000, { ...s, parts: { r: 'abc' } })).toEqual({ ok: false, error: 'One of the parts isn’t a valid amount' });
  });
  it('someone else paid: only my share matters', () => {
    expect(planFor(90_000, { ...emptySplit(), people: ['r', 'm'], payer: 'r', mode: 'custom', myShare: '400' })).toMatchObject({ ok: true, plan: { iPaid: false, lines: [{ personId: 'r', amount: 40_000, direction: 'i_owe' }] } });
    expect(planFor(90_000, { ...emptySplit(), people: ['r'], payer: 'r', mode: 'custom', myShare: '' })).toEqual({ ok: false, error: 'Enter your share of the bill' });
  });
  it('needs an amount and people', () => {
    expect(planFor(null, { ...emptySplit(), people: ['r'] })).toEqual({ ok: false, error: 'Enter the amount first' });
    expect(planFor(100, emptySplit())).toEqual({ ok: false, error: 'Choose who shared it' });
  });
});
