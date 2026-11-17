import { completeOnboarding } from '../../src/services/onboardingService';
import { closePeriod } from '../../src/services/periodService';
import { getPlan } from '../../src/services/planQueries';
import {
  confirmReminder,
  createRule,
  endRule,
  fixedRemaining,
  pendingReminders,
  runAutoPost,
  setRulePaused,
  skipReminder,
  subscriptions,
  upcoming,
  type RuleInput,
} from '../../src/services/recurringService';
import { deleteTx } from '../../src/services/transactionService';
import { categoryId, testCtx } from '../helpers/setup';

function setup() {
  const ctx = testCtx();
  completeOnboarding(ctx, { displayName: '', accounts: [{ name: 'HDFC', type: 'bank', openingBalance: 1_000_000, openingDate: '2026-08-01' }], monthlyBudget: 1_200_000 });
  const hdfc = ctx.db.get<{ id: string }>('SELECT id FROM accounts')!.id;
  const jio = (p: Partial<RuleInput> = {}): RuleInput => ({
    template: { type: 'expense', amount: 29_900, accountId: hdfc, categoryId: categoryId(ctx, 'Mobile recharge'), payee: 'Jio' },
    recurrence: { freq: 'monthly', interval: 1, byDay: null, startDate: '2026-09-01', endDate: null },
    mode: 'auto_post',
    isSubscription: true,
    ...p,
  });
  const rows = () => ctx.db.all<{ date: string; recurring_due_date: string; deleted_at: string | null }>('SELECT date, recurring_due_date, deleted_at FROM transactions ORDER BY date');
  return { ctx, hdfc, jio, rows };
}

describe('auto-posting (Deliverable 9: run twice, one row per due date)', () => {
  it('posts each due date once, however often it runs', () => {
    const { ctx, jio, rows } = setup();
    createRule(ctx, jio());
    expect(runAutoPost(ctx, '2026-10-26')).toEqual({ created: 2, skippedClosed: 0 });
    expect(runAutoPost(ctx, '2026-10-26')).toEqual({ created: 0, skippedClosed: 0 });
    expect(runAutoPost(ctx, '2026-10-27')).toEqual({ created: 0, skippedClosed: 0 });
    expect(rows().map((r) => r.recurring_due_date)).toEqual(['2026-09-01', '2026-10-01']);
    expect(runAutoPost(ctx, '2026-11-01').created).toBe(1);
  });

  it('a deleted auto-posted row stays deleted (it isn’t posted again)', () => {
    const { ctx, jio, rows } = setup();
    createRule(ctx, jio({ recurrence: { freq: 'monthly', interval: 1, byDay: null, startDate: '2026-10-01', endDate: null } }));
    runAutoPost(ctx, '2026-10-26');
    const id = ctx.db.get<{ id: string }>('SELECT id FROM transactions')!.id;
    deleteTx(ctx, id);
    ctx.db.run('UPDATE recurring_rules SET last_generated_through = NULL'); // even if the pointer were lost
    runAutoPost(ctx, '2026-10-26');
    expect(rows()).toHaveLength(1);
  });

  it('never posts into a closed month; paused and ended rules post nothing', () => {
    const { ctx, jio, rows } = setup();
    closePeriod(ctx, '2026-09', '2026-10-01');
    const id = createRule(ctx, jio());
    expect(runAutoPost(ctx, '2026-10-26')).toEqual({ created: 1, skippedClosed: 1 });
    expect(rows().map((r) => r.recurring_due_date)).toEqual(['2026-10-01']);
    setRulePaused(ctx, id, true);
    expect(runAutoPost(ctx, '2026-12-26').created).toBe(0);
    setRulePaused(ctx, id, false);
    endRule(ctx, id, '2026-11-15');
    expect(runAutoPost(ctx, '2026-12-26').created).toBe(1); // only 1 Nov
  });
});

describe('reminders', () => {
  it('oldest first, confirm (amount can differ) or skip, and nothing is offered twice', () => {
    const { ctx, jio, rows } = setup();
    const id = createRule(ctx, jio({ mode: 'remind' }));
    expect(runAutoPost(ctx, '2026-10-26').created).toBe(0);
    expect(pendingReminders(ctx.db, '2026-10-26').map((r) => [r.due, r.more])).toEqual([['2026-09-01', 1]]);
    skipReminder(ctx, id, '2026-09-01');
    expect(pendingReminders(ctx.db, '2026-10-26').map((r) => r.due)).toEqual(['2026-10-01']);
    confirmReminder(ctx, id, '2026-10-01', { amount: 34_900, date: '2026-10-02' });
    expect(pendingReminders(ctx.db, '2026-10-26')).toEqual([]);
    expect(() => confirmReminder(ctx, id, '2026-10-01')).toThrow('Already recorded');
    expect(ctx.db.all<{ amount: number; date: string }>('SELECT amount, date FROM transactions')).toEqual([{ amount: 34_900, date: '2026-10-02' }]);
    expect(rows()).toHaveLength(1);
  });
});

describe('upcoming, subscriptions and the projection', () => {
  it('lists what’s due next, what subscriptions cost, and adds recurring bills to the month-end estimate', () => {
    const { ctx, jio, hdfc } = setup();
    createRule(ctx, jio({ recurrence: { freq: 'monthly', interval: 1, byDay: 28, startDate: '2026-10-28', endDate: null } }));
    createRule(ctx, {
      template: { type: 'expense', amount: 119_900, accountId: hdfc, categoryId: categoryId(ctx, 'Streaming'), payee: 'Spotify' },
      recurrence: { freq: 'yearly', interval: 1, byDay: null, startDate: '2027-02-14', endDate: null },
      mode: 'remind',
      isSubscription: true,
    });
    expect(upcoming(ctx.db, '2026-10-26', 7).map((u) => [u.rule.template.payee, u.due])).toEqual([['Jio', '2026-10-28']]);
    const subs = subscriptions(ctx.db, '2026-10-26');
    expect(subs.list.map((s) => [s.rule.template.payee, s.perMonth, s.next])).toEqual([
      ['Jio', 29_900, '2026-10-28'],
      ['Spotify', 9_992, '2027-02-14'],
    ]);
    expect(subs.perMonth).toBe(39_892);
    const oct = { key: '2026-10', start: '2026-10-01', end: '2026-10-31' };
    expect(fixedRemaining(ctx.db, oct, '2026-10-26')).toBe(29_900);
    expect(fixedRemaining(ctx.db, oct, '2026-10-28')).toBe(0); // due today: not "still to come"
    const p = getPlan(ctx.db, '2026-10-26').projection;
    expect(p.ready).toBe(false); // no spending yet, but the term is wired: see the domain tests for the arithmetic
  });

  it('a rule must make sense', () => {
    const { ctx, jio } = setup();
    expect(() => createRule(ctx, jio({ template: { ...jio().template, amount: 0 } }))).toThrow('more than zero');
    expect(() => createRule(ctx, jio({ recurrence: { ...jio().recurrence, interval: 0 } }))).toThrow('1 to 99');
    expect(() => createRule(ctx, jio({ recurrence: { ...jio().recurrence, endDate: '2026-01-01' } }))).toThrow('before the start');
  });
});
