import { lowBalanceText, saveWarningText, whenText } from '../../src/features/lowBalance/format';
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
  it('the save prompt shows the balance it leaves, unless balances are hidden', () => {
    const w = { accountId: 'h', name: 'HDFC', before: 600_000, after: 400_000, floor: 500_000 };
    expect(saveWarningText(w)).toEqual({ title: 'This leaves HDFC at ₹4,000', message: 'That’s ₹1,000 under its ₹5,000 minimum balance.' });
    const hidden = saveWarningText(w, true);
    expect(hidden).toEqual({ title: 'This takes HDFC below its minimum balance', message: 'Balances are hidden. Save it anyway?' });
    expect(JSON.stringify(hidden)).not.toMatch(/₹/);
    expect(saveWarningText({ ...w, after: -30_000, floor: 0 }, true).title).toBe('This leaves HDFC overdrawn');
  });
});
