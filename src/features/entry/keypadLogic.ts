/**
 * Calculator keypad editing for the amount field. Pure and tested: the expression can never hold
 * two operators in a row, more than two decimals in a number, or a leading-zero number. It is
 * evaluated with exact paise arithmetic by evaluateAmount (src/domain/money.ts).
 */
import { formatINR } from '../../domain/money';

export const OPERATORS = ['+', '−', '×', '÷'] as const;
export type KeypadKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '.' | (typeof OPERATORS)[number] | 'back' | 'clear';

const MAX_LENGTH = 24;
const isOp = (c: string | undefined) => !!c && (OPERATORS as readonly string[]).includes(c);

function currentNumber(expr: string): string {
  let i = expr.length;
  while (i > 0 && !isOp(expr[i - 1])) i--;
  return expr.slice(i);
}

export function applyKey(expr: string, key: KeypadKey): string {
  if (key === 'clear') return '';
  if (key === 'back') return expr.slice(0, -1);
  if (expr.length >= MAX_LENGTH) return expr;
  const num = currentNumber(expr);
  const last = expr[expr.length - 1];

  if (isOp(key)) {
    if (!expr) return expr; // can't start with an operator
    if (isOp(last)) return expr.slice(0, -1) + key; // replace operator
    if (last === '.') return expr.slice(0, -1) + key;
    return expr + key;
  }
  if (key === '.') {
    if (num.includes('.')) return expr;
    return expr + (num === '' ? '0.' : '.');
  }
  // digit
  const dot = num.indexOf('.');
  if (dot >= 0 && num.length - dot > 2) return expr; // already 2 decimals
  if (num === '0') return expr.slice(0, -1) + key; // no leading zeros
  return expr + key;
}

export function hasOperator(expr: string): boolean {
  return [...expr].some((c, i) => i > 0 && isOp(c));
}

/** Pre-fill the keypad from a saved amount (editing): 12550 → "125.5" */
export function exprFromPaise(paise: number): string {
  const r = Math.floor(paise / 100);
  const p = paise % 100;
  return p ? `${r}.${String(p).padStart(2, '0').replace(/0$/, '')}` : String(r);
}

/** The amount as typed, grouped Indian-style: "1250.5" → "₹1,250.5"; an expression is shown as is. */
export function displayAmount(expr: string): string {
  if (!expr) return '₹0';
  if (hasOperator(expr)) return expr;
  const [int, dec] = expr.split('.');
  const grouped = formatINR(Number(int || '0') * 100);
  return expr.includes('.') ? `${grouped}.${dec}` : grouped;
}
