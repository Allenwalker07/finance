import { change, convertToPaise, evaluateAmount, formatINR, parseAmount, splitEvenly } from '../../src/domain/money';

const ok = (src: string) => {
  const r = evaluateAmount(src);
  if (!r.ok) throw new Error(`expected ok for "${src}": ${r.error}`);
  return r.value;
};
const err = (src: string) => {
  const r = evaluateAmount(src);
  if (r.ok) throw new Error(`expected error for "${src}", got ${r.value}`);
  return r.error;
};

describe('evaluateAmount', () => {
  it('parses plain amounts into paise', () => {
    expect(ok('80')).toBe(8000);
    expect(ok('125.50')).toBe(12550);
    expect(ok('125.5')).toBe(12550);
    expect(ok('₹1,25,000')).toBe(12_500_000);
    expect(ok(' 0.01 ')).toBe(1);
  });

  it('evaluates calculator expressions exactly', () => {
    expect(ok('120+45+30')).toBe(19500);
    expect(ok('0.1+0.2')).toBe(30); // no floating-point drift
    expect(ok('600/3')).toBe(20000);
    expect(ok('2×45')).toBe(9000);
    expect(ok('250-50')).toBe(20000);
    expect(ok('(100+20)*2')).toBe(24000);
    expect(ok('10÷4')).toBe(250);
  });

  it('rounds division half-up to the paise', () => {
    expect(ok('100/3')).toBe(3333);
    expect(ok('200/3')).toBe(6667);
    expect(ok('0.05/2')).toBe(3); // 2.5 paise → 3
  });

  it('rejects invalid input with a reason', () => {
    expect(err('')).toMatch(/Enter/);
    expect(err('0')).toMatch(/greater than zero/);
    expect(err('50-80')).toMatch(/greater than zero/);
    expect(err('10/0')).toMatch(/divide by zero/);
    expect(err('12.345')).toMatch(/2 decimal/);
    expect(err('12+')).toMatch(/incomplete/);
    expect(err('abc')).toMatch(/Unexpected/);
    expect(err('(1+2')).toMatch(/Missing/);
  });
});

describe('parseAmount', () => {
  it('allows zero and negatives for opening balances', () => {
    expect(parseAmount('0')).toEqual({ ok: true, value: 0 });
    expect(parseAmount('-1,500.25')).toEqual({ ok: true, value: -150025 });
    expect(parseAmount('').ok).toBe(false);
    expect(parseAmount('1+1').ok).toBe(false);
  });
});

describe('formatINR', () => {
  it('uses Indian digit grouping', () => {
    expect(formatINR(12_500_000)).toBe('₹1,25,000');
    expect(formatINR(1_000_000_000)).toBe('₹1,00,00,000');
    expect(formatINR(99_900)).toBe('₹999');
    expect(formatINR(100_000)).toBe('₹1,000');
    expect(formatINR(12550)).toBe('₹125.50');
    expect(formatINR(0)).toBe('₹0');
  });
  it('shows signs explicitly', () => {
    expect(formatINR(-8000)).toBe('−₹80');
    expect(formatINR(200000, { plusSign: true })).toBe('+₹2,000');
    expect(formatINR(8000, { decimals: 'always' })).toBe('₹80.00');
  });
  it('refuses non-integer paise', () => {
    expect(() => formatINR(1.5)).toThrow();
  });
});

describe('splitEvenly', () => {
  it('always sums to the total', () => {
    expect(splitEvenly(10000, 3)).toEqual([3334, 3333, 3333]);
    expect(splitEvenly(60000, 3)).toEqual([20000, 20000, 20000]);
    expect(splitEvenly(1, 4)).toEqual([1, 0, 0, 0]);
    for (let total = 0; total < 500; total += 7)
      for (let n = 1; n < 7; n++) expect(splitEvenly(total, n).reduce((a, b) => a + b, 0)).toBe(total);
  });
});

describe('convertToPaise', () => {
  it('converts foreign minor units with a micro-rate', () => {
    expect(convertToPaise(1000, 22_750_000)).toBe(22750); // AED 10.00 @ 22.75
    expect(convertToPaise(333, 22_754_321)).toBe(7577); // 75.7719 → 75.77
  });
});

describe('change', () => {
  it('never invents a percentage from a zero baseline', () => {
    expect(change(0, 0)).toEqual({ kind: 'none' });
    expect(change(0, 5000)).toEqual({ kind: 'new', abs: 5000 });
    expect(change(400000, 500000)).toEqual({ kind: 'pct', abs: 100000, pct: 0.25 });
    expect(change(500000, 400000)).toEqual({ kind: 'pct', abs: -100000, pct: -0.2 });
  });
});
