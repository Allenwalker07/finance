import { evaluateAmount } from '../../src/domain/money';
import { applyKey, exprFromPaise, hasOperator, type KeypadKey } from '../../src/features/entry/keypadLogic';

const type = (keys: string, start = '') =>
  [...keys].reduce((e, k) => applyKey(e, (k === '<' ? 'back' : k) as KeypadKey), start);

describe('keypad', () => {
  it('builds numbers and expressions', () => {
    expect(type('120+45+30')).toBe('120+45+30');
    expect(evaluateAmount(type('120+45+30'))).toEqual({ ok: true, value: 19500 });
    expect(type('600÷3')).toBe('600÷3');
  });
  it('never allows two operators in a row: the new one replaces the old', () => {
    expect(type('10+×5')).toBe('10×5');
    expect(type('10.−5')).toBe('10−5');
  });
  it('limits decimals to two and one point per number', () => {
    expect(type('12.345')).toBe('12.34');
    expect(type('1.2.3')).toBe('1.23');
    expect(type('.5')).toBe('0.5');
    expect(type('5+.5')).toBe('5+0.5');
  });
  it('drops leading zeros and cannot start with an operator', () => {
    expect(type('007')).toBe('7');
    expect(type('+5')).toBe('5');
    expect(type('10+05')).toBe('10+5');
  });
  it('backspace and length cap', () => {
    expect(type('123<<')).toBe('1');
    expect(type('1'.repeat(40))).toHaveLength(24);
  });
  it('detects expressions and pre-fills from paise', () => {
    expect(hasOperator('120')).toBe(false);
    expect(hasOperator('120+5')).toBe(true);
    expect([exprFromPaise(8000), exprFromPaise(12550), exprFromPaise(12505), exprFromPaise(1)]).toEqual(['80', '125.5', '125.05', '0.01']);
  });
});
