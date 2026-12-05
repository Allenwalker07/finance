import { lowBalanceText, whenText } from '../../src/features/lowBalance/format';
import type { LowBalanceItem } from '../../src/services/lowBalanceService';

const item = (p: Partial<LowBalanceItem>): LowBalanceItem => ({
  accountId: 'h', name: 'HDFC', floor: 0, start: 100_000, already: false, date: '2026-12-06', balance: -20_000, short: 20_000, cause: null, steps: [], causeName: null, ...p,
});

describe('low-balance wording', () => {
  it('says today, tomorrow, or the date', () => {
    expect(whenText('2026-12-05', '2026-12-05', '2026-12-06')).toBe('today');
    expect(whenText('2026-12-06', '2026-12-05', '2026-12-06')).toBe('tomorrow');
    expect(whenText('2027-01-02', '2026-12-05', '2026-12-06')).toBe('on 2 Jan');
  });
  it('without a minimum it talks about being overdrawn; the cause is optional', () => {
    expect(lowBalanceText(item({}), '2026-12-05', '2026-12-06', false)).toBe('⚠ HDFC could be overdrawn by ₹200 tomorrow');
    expect(lowBalanceText(item({ causeName: 'Jio' }), '2026-12-05', '2026-12-06', true)).toBe('⚠ HDFC could be overdrawn tomorrow (Jio)');
    expect(lowBalanceText(item({ already: true, date: '2026-12-05' }), '2026-12-05', '2026-12-06', true)).toBe('⚠ HDFC is overdrawn');
  });
});
