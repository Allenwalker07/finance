import { DEFAULT_NOTIFY, diffPlan, fingerprint, planNotifications, type NotifyInput } from '../../src/domain/notify';

const input = (p: Partial<NotifyInput> = {}): NotifyInput => ({
  now: '2026-10-26T12:00',
  handledDays: new Set(),
  week: { spent: 184_000, usual: 210_000, left: 520_000, daysLeft: 6, perDay: 86_666 },
  month: { key: '2026-10', name: 'October', lastDay: '2026-10-31', closed: false },
  bills: [{ ruleId: 'jio', due: '2026-10-28', payee: 'Jio', amount: 29_900, remind: true }],
  ...p,
});
const on = { ...DEFAULT_NOTIFY, enabled: true };

describe('notification plan', () => {
  it('a week of evening nudges, the Sunday check-in, the month-end reminder and bills, in time order', () => {
    const plan = planNotifications(on, input());
    expect(plan.map((p) => p.id)).toEqual([
      'daily:2026-10-26', 'daily:2026-10-27', 'bill:jio:2026-10-28', 'daily:2026-10-28', 'daily:2026-10-29', 'daily:2026-10-30',
      'monthEnd:2026-10', 'daily:2026-10-31', 'weekly:2026-11-01', 'daily:2026-11-01',
    ]);
    expect(plan.find((p) => p.kind === 'weekly')!.body).toBe('This week ₹1,840 vs your usual ₹2,100. ₹5,200 left for 6 days (₹866.66/day).');
    expect(plan.find((p) => p.kind === 'bill')).toMatchObject({ at: '2026-10-28T09:00', title: 'Jio ₹299 due' });
  });

  it('skips days already logged (or marked no-spend), past times, a closed month, and everything when off', () => {
    const plan = planNotifications(on, input({ now: '2026-10-26T22:00', handledDays: new Set(['2026-10-27']), month: { key: '2026-10', name: 'October', lastDay: '2026-10-31', closed: true } }));
    expect(plan.some((p) => p.id === 'daily:2026-10-26' || p.id === 'daily:2026-10-27' || p.kind === 'monthEnd')).toBe(false);
    expect(planNotifications(DEFAULT_NOTIFY, input())).toEqual([]);
    expect(planNotifications({ ...on, daily: { ...on.daily, on: false }, bills: { ...on.bills, on: false } }, input()).map((p) => p.kind)).toEqual(['monthEnd', 'weekly']);
  });

  it('rescheduling is idempotent: the same plan again changes nothing; a change replaces only what changed', () => {
    const plan = planNotifications(on, input());
    const pending = plan.map((p) => ({ id: p.id, fingerprint: fingerprint(p) }));
    expect(diffPlan(pending, planNotifications(on, input()))).toEqual({ cancel: [], schedule: [] });

    const next = planNotifications(on, input({ handledDays: new Set(['2026-10-26']), week: { spent: 200_000, usual: 210_000, left: 500_000, daysLeft: 6, perDay: 83_333 } }));
    const d = diffPlan(pending, next);
    expect(d.cancel.sort()).toEqual(['daily:2026-10-26', 'weekly:2026-11-01']);
    expect(d.schedule.map((p) => p.id)).toEqual(['weekly:2026-11-01']);
  });

  it('never more than iOS allows', () => {
    const bills = Array.from({ length: 80 }, (_, i) => ({ ruleId: `r${i}`, due: '2026-10-27', payee: 'X', amount: 100, remind: false }));
    expect(planNotifications(on, input({ bills })).length).toBe(60);
  });
});
