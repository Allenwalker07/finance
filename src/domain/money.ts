/**
 * Money is always an integer number of paise (₹1 = 100 paise).
 * Nothing in this module uses floating-point arithmetic on money values.
 */

export type Paise = number;

export function isPaise(v: unknown): v is Paise {
  return typeof v === 'number' && Number.isSafeInteger(v);
}

export function assertPaise(v: unknown, label = 'amount'): asserts v is Paise {
  if (!isPaise(v)) throw new Error(`${label} must be an integer number of paise, got ${String(v)}`);
}

export type ParseResult = { ok: true; value: Paise } | { ok: false; error: string };

// ---------------------------------------------------------------------------
// Exact rational arithmetic (BigInt) used by the expression evaluator.
// ---------------------------------------------------------------------------

type Rational = { n: bigint; d: bigint }; // d > 0, value in rupees

function gcd(a: bigint, b: bigint): bigint {
  a = a < 0n ? -a : a;
  b = b < 0n ? -b : b;
  while (b) [a, b] = [b, a % b];
  return a || 1n;
}
function norm(n: bigint, d: bigint): Rational {
  if (d < 0n) [n, d] = [-n, -d];
  const g = gcd(n, d);
  return { n: n / g, d: d / g };
}
const add = (a: Rational, b: Rational) => norm(a.n * b.d + b.n * a.d, a.d * b.d);
const sub = (a: Rational, b: Rational) => norm(a.n * b.d - b.n * a.d, a.d * b.d);
const mul = (a: Rational, b: Rational) => norm(a.n * b.n, a.d * b.d);
function div(a: Rational, b: Rational): Rational {
  if (b.n === 0n) throw new ExprError('Cannot divide by zero');
  return norm(a.n * b.d, a.d * b.n);
}

class ExprError extends Error {}

/** Round a rupee rational to paise, half away from zero. */
function toPaise(r: Rational): bigint {
  const scaled = r.n * 100n;
  const q = scaled / r.d;
  const rem = scaled % r.d;
  const twice = (rem < 0n ? -rem : rem) * 2n;
  if (twice >= r.d) return scaled < 0n ? q - 1n : q + 1n;
  return q;
}

/** Parse a decimal literal like "1,250.5" into an exact rational (rupees). */
function parseDecimal(lit: string): Rational {
  const clean = lit.replace(/,/g, '');
  const m = /^(\d+)(?:\.(\d{0,2}))?$/.exec(clean);
  if (!m) {
    if (/^\d*\.\d{3,}$/.test(clean)) throw new ExprError('Use at most 2 decimal places');
    throw new ExprError(`Invalid number "${lit}"`);
  }
  const frac = m[2] ?? '';
  const n = BigInt(m[1] + frac.padEnd(2, '0'));
  return norm(n, 100n);
}

type Token = { t: 'num'; v: Rational } | { t: 'op'; v: '+' | '-' | '*' | '/' } | { t: '(' } | { t: ')' };

function tokenize(src: string): Token[] {
  const s = src.replace(/[₹\s]/g, '').replace(/[×xX]/g, '*').replace(/÷/g, '/').replace(/[−–]/g, '-');
  const out: Token[] = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/[\d.,]/.test(c)) {
      let j = i;
      while (j < s.length && /[\d.,]/.test(s[j])) j++;
      out.push({ t: 'num', v: parseDecimal(s.slice(i, j)) });
      i = j;
    } else if (c === '+' || c === '-' || c === '*' || c === '/') {
      out.push({ t: 'op', v: c });
      i++;
    } else if (c === '(' || c === ')') {
      out.push({ t: c });
      i++;
    } else {
      throw new ExprError(`Unexpected character "${c}"`);
    }
  }
  return out;
}

/** Recursive-descent parser: expr := term (('+'|'-') term)*, term := factor (('*'|'/') factor)*, factor := '-'? (num | '(' expr ')') */
function parseExpr(tokens: Token[]): Rational {
  let pos = 0;
  const peek = () => tokens[pos];
  function factor(): Rational {
    const tok = peek();
    if (!tok) throw new ExprError('Expression is incomplete');
    if (tok.t === 'op' && tok.v === '-') {
      pos++;
      const f = factor();
      return norm(-f.n, f.d);
    }
    if (tok.t === 'num') {
      pos++;
      return tok.v;
    }
    if (tok.t === '(') {
      pos++;
      const v = expr();
      if (peek()?.t !== ')') throw new ExprError('Missing ")"');
      pos++;
      return v;
    }
    throw new ExprError('Expression is incomplete');
  }
  function term(): Rational {
    let v = factor();
    for (let tok = peek(); tok && tok.t === 'op' && (tok.v === '*' || tok.v === '/'); tok = peek()) {
      pos++;
      v = tok.v === '*' ? mul(v, factor()) : div(v, factor());
    }
    return v;
  }
  function expr(): Rational {
    let v = term();
    for (let tok = peek(); tok && tok.t === 'op' && (tok.v === '+' || tok.v === '-'); tok = peek()) {
      pos++;
      v = tok.v === '+' ? add(v, term()) : sub(v, term());
    }
    return v;
  }
  const result = expr();
  if (pos !== tokens.length) throw new ExprError('Unexpected input after expression');
  return result;
}

/**
 * Evaluate an amount expression typed in the amount field, e.g. "120+45+30" or "600/3".
 * Numbers are rupees with up to 2 decimals; the result is rounded half-up to paise.
 * Only positive results are valid amounts.
 */
export function evaluateAmount(src: string): ParseResult {
  if (!src.trim()) return { ok: false, error: 'Enter an amount' };
  try {
    const paise = toPaise(parseExpr(tokenize(src)));
    if (paise > BigInt(Number.MAX_SAFE_INTEGER)) return { ok: false, error: 'Amount is too large' };
    if (paise <= 0n) return { ok: false, error: 'Amount must be greater than zero' };
    return { ok: true, value: Number(paise) };
  } catch (e) {
    if (e instanceof ExprError) return { ok: false, error: e.message };
    throw e;
  }
}

/** Parse a plain amount (no operators), e.g. "1,25,000.50". Allows zero and negatives (for opening balances). */
export function parseAmount(src: string): ParseResult {
  const s = src.replace(/[₹\s]/g, '').replace(/[−–]/g, '-');
  const neg = s.startsWith('-');
  const body = neg ? s.slice(1) : s;
  if (!body) return { ok: false, error: 'Enter an amount' };
  try {
    const p = toPaise(parseDecimal(body));
    if (p > BigInt(Number.MAX_SAFE_INTEGER)) return { ok: false, error: 'Amount is too large' };
    const v = Number(p);
    return { ok: true, value: neg ? -v : v };
  } catch (e) {
    if (e instanceof ExprError) return { ok: false, error: e.message };
    throw e;
  }
}

// ---------------------------------------------------------------------------
// Formatting (Indian digit grouping: 1,25,000)
// ---------------------------------------------------------------------------

function groupIndian(intDigits: string): string {
  if (intDigits.length <= 3) return intDigits;
  const last3 = intDigits.slice(-3);
  const rest = intDigits.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ',');
  return `${rest},${last3}`;
}

export type FormatOptions = {
  /** 'auto' hides ".00"; 'always' always shows 2 decimals. */
  decimals?: 'auto' | 'always';
  /** Prefix "+" for positive values (minus is always shown for negatives). */
  plusSign?: boolean;
  symbol?: boolean;
};

export function formatINR(paise: Paise, opts: FormatOptions = {}): string {
  assertPaise(paise);
  const { decimals = 'auto', plusSign = false, symbol = true } = opts;
  const neg = paise < 0;
  const abs = Math.abs(paise);
  const rupees = Math.floor(abs / 100);
  const frac = abs % 100;
  const fracStr = decimals === 'always' || frac !== 0 ? `.${String(frac).padStart(2, '0')}` : '';
  const sign = neg ? '−' : plusSign && paise > 0 ? '+' : '';
  return `${sign}${symbol ? '₹' : ''}${groupIndian(String(rupees))}${fracStr}`;
}

/** Paise → rupees as a JS number for display layers that need one (e.g. Excel cells). Exact to 2 decimals. */
export function paiseToRupeesNumber(paise: Paise): number {
  assertPaise(paise);
  return paise / 100;
}

// ---------------------------------------------------------------------------
// Splitting and foreign currency
// ---------------------------------------------------------------------------

/** Split `total` into `n` parts that sum exactly to total; earlier parts receive the extra paise. */
export function splitEvenly(total: Paise, n: number): Paise[] {
  assertPaise(total);
  if (!Number.isInteger(n) || n < 1) throw new Error('n must be a positive integer');
  const base = Math.trunc(total / n);
  let rem = total - base * n;
  const step = rem >= 0 ? 1 : -1;
  return Array.from({ length: n }, () => {
    if (rem !== 0) {
      rem -= step;
      return base + step;
    }
    return base;
  });
}

/**
 * Convert an amount in a foreign currency's minor units into paise.
 * `rateMicros` is INR per 1 unit of the foreign currency × 1,000,000 (e.g. AED→INR 22.75 → 22_750_000).
 * Assumes the foreign currency also has 2 minor digits (true for AED, USD, EUR, GBP…).
 */
export function convertToPaise(origMinor: number, rateMicros: number): Paise {
  assertPaise(origMinor, 'original amount');
  assertPaise(rateMicros, 'rate');
  if (rateMicros <= 0) throw new Error('rate must be positive');
  return Number(toPaise(norm(BigInt(origMinor) * BigInt(rateMicros), 100_000_000n)));
}

// ---------------------------------------------------------------------------
// Percentage change with honest handling of zero baselines
// ---------------------------------------------------------------------------

export type Change =
  | { kind: 'none' } // both zero
  | { kind: 'new'; abs: Paise } // baseline zero, current non-zero: % is undefined ("n/a")
  | { kind: 'pct'; abs: Paise; pct: number }; // pct as a fraction, e.g. 0.25 = +25%

export function change(base: Paise, cur: Paise): Change {
  assertPaise(base);
  assertPaise(cur);
  if (base === 0 && cur === 0) return { kind: 'none' };
  if (base === 0) return { kind: 'new', abs: cur };
  return { kind: 'pct', abs: cur - base, pct: (cur - base) / Math.abs(base) };
}
