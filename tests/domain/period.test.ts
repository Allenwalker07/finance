import {
  addDays,
  daysElapsedInclusive,
  daysRemainingInclusive,
  diffDays,
  eachDay,
  isoWeekday,
  isValidDate,
  nextPeriod,
  periodByKey,
  periodFor,
  periodLength,
  previousPeriod,
} from '../../src/domain/period';

describe('date arithmetic', () => {
  it('handles month, year and leap boundaries', () => {
    expect(addDays('2026-01-31', 1)).toBe('2026-02-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(diffDays('2026-10-01', '2026-10-31')).toBe(30);
  });
  it('validates dates strictly', () => {
    expect(isValidDate('2028-02-29')).toBe(true);
    expect(isValidDate('2027-02-29')).toBe(false);
    expect(isValidDate('2100-02-29')).toBe(false);
    expect(isValidDate('2000-02-29')).toBe(true);
    expect(isValidDate('2026-13-01')).toBe(false);
    expect(isValidDate('26-10-01')).toBe(false);
  });
  it('knows weekdays', () => {
    expect(isoWeekday('2026-10-11')).toBe(7); // Sunday
    expect(isoWeekday('2026-10-12')).toBe(1); // Monday
  });
});

describe('financial periods, start day 1 (calendar months)', () => {
  it('maps dates to calendar months', () => {
    expect(periodFor('2026-10-11', 1)).toEqual({ key: '2026-10', start: '2026-10-01', end: '2026-10-31' });
    expect(periodFor('2028-02-29', 1)).toEqual({ key: '2028-02', start: '2028-02-01', end: '2028-02-29' });
    expect(periodFor('2027-02-28', 1).end).toBe('2027-02-28');
    expect(periodFor('2026-12-31', 1).key).toBe('2026-12');
  });
  it('navigates between periods', () => {
    const oct = periodByKey('2026-10', 1);
    expect(previousPeriod(oct, 1).key).toBe('2026-09');
    expect(nextPeriod(oct, 1).key).toBe('2026-11');
    expect(nextPeriod(periodByKey('2026-12', 1), 1).key).toBe('2027-01');
  });
});

describe('financial periods, custom start days', () => {
  it('start day 5', () => {
    expect(periodFor('2026-10-04', 5)).toEqual({ key: '2026-09', start: '2026-09-05', end: '2026-10-04' });
    expect(periodFor('2026-10-05', 5)).toEqual({ key: '2026-10', start: '2026-10-05', end: '2026-11-04' });
  });
  it('start day 31 clamps to short months', () => {
    expect(periodByKey('2027-02', 31)).toEqual({ key: '2027-02', start: '2027-02-28', end: '2027-03-30' });
    expect(periodByKey('2028-02', 31).start).toBe('2028-02-29');
    expect(periodByKey('2026-01', 31)).toEqual({ key: '2026-01', start: '2026-01-31', end: '2026-02-27' });
    expect(periodByKey('2026-04', 31)).toEqual({ key: '2026-04', start: '2026-04-30', end: '2026-05-30' });
  });
  it.each([1, 15, 28, 29, 30, 31])('start day %i: periods tile the calendar with no gaps or overlaps', (startDay) => {
    for (const year of [2027, 2028]) {
      let p = periodFor(`${year}-01-15`, startDay);
      for (let i = 0; i < 14; i++) {
        const n = nextPeriod(p, startDay);
        expect(n.start).toBe(addDays(p.end, 1));
        expect(periodLength(p)).toBeGreaterThanOrEqual(28);
        for (const d of [p.start, p.end]) expect(periodFor(d, startDay)).toEqual(p);
        p = n;
      }
    }
  });
});

describe('days remaining / elapsed', () => {
  const oct = periodByKey('2026-10', 1);
  it('counts today as a remaining day', () => {
    expect(daysRemainingInclusive('2026-10-22', oct)).toBe(10);
    expect(daysRemainingInclusive('2026-10-31', oct)).toBe(1);
    expect(daysRemainingInclusive('2026-10-01', oct)).toBe(31);
    expect(daysRemainingInclusive('2026-11-01', oct)).toBe(0);
    expect(daysRemainingInclusive('2026-09-30', oct)).toBe(31);
  });
  it('counts elapsed days including today', () => {
    expect(daysElapsedInclusive('2026-10-11', oct)).toBe(11);
    expect(daysElapsedInclusive('2026-09-01', oct)).toBe(0);
    expect(daysElapsedInclusive('2026-12-01', oct)).toBe(31);
  });
  it('lists every day', () => {
    expect(eachDay('2028-02-27', '2028-03-01')).toEqual(['2028-02-27', '2028-02-28', '2028-02-29', '2028-03-01']);
  });
});
