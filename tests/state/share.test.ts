import { shareEqual } from '../../src/state/share';

describe('shareEqual (live query results)', () => {
  it('returns the previous value when nothing changed, at any depth', () => {
    const prev = { total: 100, rows: [{ id: 'a', amount: 1 }, { id: 'b', amount: 2 }], when: null };
    const next = { total: 100, rows: [{ id: 'a', amount: 1 }, { id: 'b', amount: 2 }], when: null };
    expect(shareEqual(prev, next)).toBe(prev);
  });

  it('keeps unchanged rows and replaces changed ones', () => {
    const prev = { total: 100, rows: [{ id: 'a', amount: 1 }, { id: 'b', amount: 2 }] };
    const next = { total: 101, rows: [{ id: 'a', amount: 1 }, { id: 'b', amount: 3 }] };
    const out = shareEqual(prev, next);
    expect(out).not.toBe(prev);
    expect(out).toEqual(next);
    expect(out.rows[0]).toBe(prev.rows[0]);
    expect(out.rows[1]).not.toBe(prev.rows[1]);
    expect(out.rows[1].amount).toBe(3);
  });

  it('notices added, removed and reordered entries and keys', () => {
    const a = { id: 'a' };
    const b = { id: 'b' };
    expect(shareEqual([a, b], [{ id: 'a' }])).toEqual([{ id: 'a' }]);
    expect(shareEqual([a], [{ id: 'a' }, { id: 'b' }])).toEqual([a, b]);
    const swapped = shareEqual([a, b], [{ id: 'b' }, { id: 'a' }]);
    expect(swapped).toEqual([b, a]);
    expect(swapped[0]).not.toBe(a);
    expect(shareEqual({ x: 1 }, { y: 1 })).toEqual({ y: 1 });
    expect(shareEqual({ x: 1, y: undefined }, { x: 1, z: undefined })).toEqual({ x: 1, z: undefined });
    expect(shareEqual({ x: 1 }, { x: 1, y: undefined })).toEqual({ x: 1, y: undefined });
  });

  it('works on null-prototype rows (node:sqlite) and leaves other objects alone', () => {
    const row = () => Object.assign(Object.create(null), { id: 'a', amount: 5 });
    const prev = [row()];
    expect(shareEqual(prev, [row()])).toBe(prev);
    const d1 = new Date(0);
    const d2 = new Date(0);
    expect(shareEqual({ d: d1 }, { d: d2 }).d).toBe(d2); // compared by identity only
    expect(shareEqual(0, -0)).toBe(-0);
    expect(shareEqual(NaN, NaN)).toBeNaN();
  });
});
