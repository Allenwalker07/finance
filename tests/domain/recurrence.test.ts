import { describe as describeRule, monthlyCost, nextOccurrence, occurrences, type Recurrence } from '../../src/domain/recurrence';

const rule = (p: Partial<Recurrence>): Recurrence => ({ freq: 'monthly', interval: 1, byDay: null, startDate: '2026-01-31', endDate: null, ...p });

describe('recurrence', () => {
  it('monthly on the 31st lands on the last day of shorter months, leap years included', () => {
    expect(occurrences(rule({}), '2026-01-01', '2026-05-31')).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31']);
    expect(occurrences(rule({ startDate: '2028-01-31' }), '2028-02-01', '2028-02-29')).toEqual(['2028-02-29']);
  });
  it('weekly on a chosen weekday, every 2 weeks', () => {
    // 1 Oct 2026 is a Thursday; Mondays every 2 weeks from the first Monday after it.
    expect(occurrences(rule({ freq: 'weekly', interval: 2, byDay: 1, startDate: '2026-10-01' }), '2026-10-01', '2026-11-10')).toEqual(['2026-10-05', '2026-10-19', '2026-11-02']);
  });
  it('yearly on 29 Feb falls on 28 Feb in other years; daily; end dates; start bound', () => {
    expect(occurrences(rule({ freq: 'yearly', startDate: '2028-02-29' }), '2028-01-01', '2030-12-31')).toEqual(['2028-02-29', '2029-02-28', '2030-02-28']);
    expect(occurrences(rule({ freq: 'daily', interval: 3, startDate: '2026-10-01', endDate: '2026-10-08' }), '2026-09-01', '2026-12-31')).toEqual(['2026-10-01', '2026-10-04', '2026-10-07']);
    expect(occurrences(rule({ startDate: '2026-10-15', byDay: 1 }), '2026-10-01', '2026-12-31')).toEqual(['2026-11-01', '2026-12-01']); // the 1st, from mid-October on
  });
  it('the next due date, and none after the end', () => {
    expect(nextOccurrence(rule({ startDate: '2026-10-01' }), '2026-10-02')).toBe('2026-11-01');
    expect(nextOccurrence(rule({ startDate: '2026-10-01', endDate: '2026-10-31' }), '2026-10-02')).toBeNull();
  });
  it('monthly cost and a readable description', () => {
    expect(monthlyCost(29_900, 'monthly', 1)).toBe(29_900);
    expect(monthlyCost(119_900, 'yearly', 1)).toBe(9_992);
    expect(monthlyCost(10_000, 'weekly', 1)).toBe(43_333);
    expect(describeRule(rule({ startDate: '2026-10-01' }))).toBe('Every month on the 1st');
    expect(describeRule(rule({ freq: 'weekly', interval: 2, byDay: 7 }))).toBe('Every 2 weeks on Sunday');
    expect(describeRule(rule({ freq: 'yearly', startDate: '2027-02-14' }))).toBe('Every year on 14 Feb');
  });
});
