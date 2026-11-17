import { percentText, pieSlices } from '../../src/domain/chart';

const sum = (xs: { tenths: number }[]) => xs.reduce((s, x) => s + x.tenths, 0);

describe('pieSlices', () => {
  it('splits a month by category, to one decimal, adding up to exactly 100.0%', () => {
    const p = pieSlices([
      { key: 'food', amount: 294_000 },
      { key: 'transport', amount: 108_000 },
      { key: 'shopping', amount: 89_000 },
      { key: 'bills', amount: 79_800 },
      { key: 'rest', amount: 74_400 },
    ]);
    expect(p.total).toBe(645_200);
    expect(p.slices.map((s) => percentText(s.tenths))).toEqual(['45.6%', '16.7%', '13.8%', '12.4%', '11.5%']);
    expect(sum(p.slices)).toBe(1000);
    expect(p.slices[0].start).toBe(0);
    expect(p.slices.at(-1)!.end).toBe(1);
    for (let i = 1; i < p.slices.length; i++) expect(p.slices[i].start).toBe(p.slices[i - 1].end);
  });

  it('three equal parts are 33.4 + 33.3 + 33.3, not 33.3 × 3 = 99.9', () => {
    const p = pieSlices([
      { key: 'a', amount: 100 },
      { key: 'b', amount: 100 },
      { key: 'c', amount: 100 },
    ]);
    expect(p.slices.map((s) => percentText(s.tenths))).toEqual(['33.4%', '33.3%', '33.3%']);
  });

  it('many small slices still add up', () => {
    const items = [{ key: 'big', amount: 99_000 }, ...Array.from({ length: 7 }, (_, i) => ({ key: `s${i}`, amount: 150 }))];
    const p = pieSlices(items);
    expect(sum(p.slices)).toBe(1000);
    expect(percentText(p.slices[0].tenths)).toBe('99.0%'); // 98.95% has the largest remainder
  });

  it('leaves out zero and negative amounts (more refunds than spending), and says how much', () => {
    const p = pieSlices([
      { key: 'food', amount: 50_000 },
      { key: 'clothes', amount: -20_000 },
      { key: 'none', amount: 0 },
    ]);
    expect(p.slices.map((s) => [s.key, s.tenths, s.start, s.end])).toEqual([['food', 1000, 0, 1]]);
    expect(p.total).toBe(50_000);
    expect(p.leftOut).toBe(20_000);
  });

  it('nothing spent: no slices', () => {
    expect(pieSlices([])).toEqual({ slices: [], total: 0, leftOut: 0 });
    expect(pieSlices([{ key: 'x', amount: -5 }])).toEqual({ slices: [], total: 0, leftOut: 5 });
  });

  it('percentText', () => {
    expect([percentText(1000), percentText(289), percentText(5), percentText(0)]).toEqual(['100.0%', '28.9%', '0.5%', '0.0%']);
  });
});
