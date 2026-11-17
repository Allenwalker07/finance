/**
 * Month Close wizard (spec D.1): reconcile, review, debts, recurring, budget result, then lock.
 * Progress is saved, so it can be done in pieces; skipped steps are recorded in the month's snapshot.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, Share, View } from 'react-native';

import { AppText, Bar, Button, Card, Divider, HeaderButton, Icon, Money, Screen } from '../design/components';
import { useTheme } from '../design/ThemeProvider';
import { SPACE, TOUCH } from '../design/tokens';
import { formatINR } from '../domain/money';
import { localToday, periodFor } from '../domain/period';
import { writeLocalBackup } from '../features/backup/files';
import { monthOfKey } from '../features/close/reopen';
import { openDrill } from '../features/reports/openDrill';
import { copyBudgetsFromPrevious } from '../services/budgetService';
import { ValidationError } from '../services/context';
import { startDay } from '../services/ledgerQueries';
import { CLOSE_STEPS, closeCandidate, closePeriod, getCloseView, reopenPeriod, setCloseStep, type CloseStep } from '../services/periodService';
import { getCtx, useLiveQuery } from '../state/appDb';
import { showToast } from '../state/toast';

const shortDay = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

const TITLES: Record<CloseStep, string> = {
  reconcile: 'Check your balances',
  review: 'Review uncategorised entries',
  debts: 'Money owed',
  recurring: 'Recurring payments',
  budget: 'Budget result',
  lock: 'Close the month',
};

export default function Close() {
  const params = useLocalSearchParams<{ key?: string }>();
  const { colors } = useTheme();
  const today = localToday();
  // Without a month: the one waiting to be closed, else this month (its checks can be done early).
  const [key] = useState(() => {
    const db = getCtx().db;
    return params.key ?? (closeCandidate(db, today) ?? periodFor(today, startDay(db))).key;
  });
  const v = useLiveQuery((db) => getCloseView(db, key, today), [key, today]);
  const [error, setError] = useState<string | null>(null);
  const month = monthOfKey(key);
  const short = month.split(' ')[0];
  const closed = v.row?.status === 'closed';
  const done = (s: CloseStep) => v.progress.done.includes(s);
  const skipped = (s: CloseStep) => v.progress.skipped.includes(s);
  const finished = CLOSE_STEPS.slice(0, 5).filter((s) => done(s) || skipped(s)).length;
  const mark = (s: CloseStep, state: 'done' | 'skipped' | 'open') => setCloseStep(getCtx().db, key, s, state);

  const close = async () => {
    setError(null);
    try {
      const ctx = getCtx();
      closePeriod(ctx, key, today, v.progress.skipped);
      let backedUp = true;
      try {
        await writeLocalBackup(ctx, 'month_close');
      } catch (e) {
        backedUp = false;
        console.warn('Month-close backup failed', e);
      }
      mark('lock', 'done');
      showToast(backedUp ? `${month} is closed and backed up` : `${month} is closed (no backup was made)`);
    } catch (e) {
      setError(e instanceof ValidationError ? e.errors.join('\n') : String(e));
    }
  };

  const step = (s: CloseStep, n: number, body: React.ReactNode, opts: { canFinish?: boolean } = {}) => {
    const isDone = done(s) || (s === 'lock' && closed);
    const isSkipped = skipped(s);
    return (
      <Card key={s} style={{ gap: SPACE.sm, marginTop: SPACE.md, opacity: isDone || isSkipped ? 0.85 : 1 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm }}>
          <Icon name={isDone ? 'checkmark.circle.fill' : isSkipped ? 'forward.circle' : `${n}.circle`} size={22} color={isDone ? colors.income : isSkipped ? colors.textTertiary : colors.accent} />
          <AppText variant="bodyStrong" style={{ flex: 1 }}>{TITLES[s]}</AppText>
          {isSkipped && <AppText variant="caption" tone="secondary">skipped</AppText>}
        </View>
        {body}
        {s !== 'lock' && !closed && (
          <View style={{ flexDirection: 'row', gap: SPACE.sm }}>
            {isDone || isSkipped ? (
              <Button title="Undo" variant="ghost" onPress={() => mark(s, 'open')} style={{ flex: 1 }} />
            ) : (
              <>
                <Button title="Mark done" variant="secondary" onPress={() => mark(s, 'done')} disabled={opts.canFinish === false} style={{ flex: 1 }} />
                <Button title="Skip" variant="ghost" onPress={() => mark(s, 'skipped')} style={{ flex: 1 }} />
              </>
            )}
          </View>
        )}
      </Card>
    );
  };

  return (
    <Screen modal title={`Close ${short}`} subtitle={closed ? `Closed ${shortDay(v.row!.closed_at!.slice(0, 10))}` : `${finished} of 5 checks done · about 4 minutes`} headerRight={<HeaderButton title="Done" onPress={() => router.back()} />}>
      {!closed && <Bar fraction={finished / 5} height={6} />}

      {step(
        'reconcile',
        1,
        <>
          <AppText variant="caption" tone="secondary">{`Compare each balance at the end of ${shortDay(v.period.end)} with your bank app.`}</AppText>
          {v.accounts.map((a, i) => (
            <View key={a.id}>
              {i > 0 && <Divider />}
              <Pressable
                onPress={() => router.push({ pathname: '/reconcile', params: { accountId: a.id, date: v.period.end } })}
                accessibilityRole="button"
                accessibilityLabel={`${a.name}, ${a.verified ? `verified on ${shortDay(a.verified)}` : 'not checked yet'}`}
                style={{ flexDirection: 'row', alignItems: 'center', minHeight: TOUCH, gap: SPACE.sm }}
              >
                <AppText variant="callout" style={{ flex: 1 }}>{a.name}</AppText>
                <AppText variant="caption" tone={a.verified ? 'income' : 'secondary'}>{a.verified ? `Verified ✓ ${shortDay(a.verified)}` : 'Check'}</AppText>
                <Icon name="chevron.right" size={12} color={colors.textTertiary} />
              </Pressable>
            </View>
          ))}
        </>,
      )}

      {step(
        'review',
        2,
        v.uncategorised.count === 0 ? (
          <AppText variant="caption" tone="secondary">Everything has a category. Nice.</AppText>
        ) : (
          <Pressable
            onPress={() => v.uncategorised.categoryId && openDrill({ kind: 'expenses', start: v.period.start, end: v.period.end, categoryId: v.uncategorised.categoryId })}
            accessibilityRole="button"
            style={{ minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm }}
          >
            <AppText variant="callout" tone="warning" style={{ flex: 1 }}>{`${v.uncategorised.count} entr${v.uncategorised.count === 1 ? 'y' : 'ies'} without a category. Tap to fix them.`}</AppText>
            <Icon name="chevron.right" size={12} color={colors.textTertiary} />
          </Pressable>
        ),
      )}

      {step(
        'debts',
        3,
        v.debts.length === 0 ? (
          <AppText variant="caption" tone="secondary">No one owes anything 🎉</AppText>
        ) : (
          v.debts.map((d) => (
            <View key={d.personId} style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: TOUCH }}>
              <AppText variant="callout" style={{ flex: 1 }}>{d.outstanding > 0 ? `${d.name} owes you` : `You owe ${d.name}`}</AppText>
              <Money paise={Math.abs(d.outstanding)} variant="callout" />
              {d.outstanding > 0 && (
                <Pressable
                  onPress={() => Share.share({ message: `Hi ${d.name}, just a reminder about the ${formatINR(d.outstanding)} from ${month}. Thanks!` })}
                  accessibilityRole="button"
                  accessibilityLabel={`Send ${d.name} a reminder`}
                  style={{ minWidth: TOUCH, minHeight: TOUCH, alignItems: 'center', justifyContent: 'center' }}
                >
                  <Icon name="square.and.arrow.up" size={16} color={colors.accent} />
                </Pressable>
              )}
            </View>
          ))
        ),
      )}

      {step(
        'recurring',
        4,
        v.recurringDue > 0 ? (
          <Pressable onPress={() => router.push('/recurring')} accessibilityRole="button" style={{ minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm }}>
            <AppText variant="callout" tone="warning" style={{ flex: 1 }}>{`${v.recurringDue} recurring payment${v.recurringDue === 1 ? '' : 's'} to confirm or skip. Tap to review.`}</AppText>
            <Icon name="chevron.right" size={12} color={colors.textTertiary} />
          </Pressable>
        ) : (
          <AppText variant="caption" tone="secondary">
            {v.recurringRules ? 'Every recurring payment due this month is recorded or skipped.' : 'No recurring payments set up.'}
          </AppText>
        ),
      )}

      {step(
        'budget',
        5,
        v.budget ? (
          <>
            <AppText variant="callout" tone={v.budget.spent > v.budget.amount ? 'warning' : 'primary'}>
              {v.budget.spent > v.budget.amount
                ? `${formatINR(v.budget.spent)} of ${formatINR(v.budget.amount)}: over by ${formatINR(v.budget.spent - v.budget.amount)}`
                : `${formatINR(v.budget.spent)} of ${formatINR(v.budget.amount)}: ${formatINR(v.budget.amount - v.budget.spent)} to spare`}
            </AppText>
            <Bar fraction={v.budget.amount ? v.budget.spent / v.budget.amount : 1} color={v.budget.spent > v.budget.amount ? colors.warning : colors.accent} />
            <Button title={`See ${short}’s recap`} variant="ghost" icon="sparkles" onPress={() => router.push({ pathname: '/recap', params: { key } })} />
          </>
        ) : (
          <Button title={`See ${short}’s recap`} variant="ghost" icon="sparkles" onPress={() => router.push({ pathname: '/recap', params: { key } })} />
        ),
      )}

      {step(
        'lock',
        6,
        closed ? (
          <>
            <AppText variant="caption" tone="secondary">{`${month} is locked: its entries can’t change unless you reopen it. A backup was saved.`}</AppText>
            <Button title="Export the report" icon="tablecells" onPress={() => router.push({ pathname: '/export', params: { key } })} />
            <Button
              title={`Reopen ${short}`}
              variant="ghost"
              onPress={() => {
                reopenPeriod(getCtx(), key);
                showToast(`${month} reopened`);
              }}
            />
          </>
        ) : (
          <>
            {v.nextMonth.copyChanges > 0 && (
              <Button
                title={`Use ${short}’s budgets next month too`}
                variant="secondary"
                onPress={() => {
                  copyBudgetsFromPrevious(getCtx(), v.nextMonth.key);
                  showToast(`${monthOfKey(v.nextMonth.key)} now uses ${short}’s budgets`);
                }}
              />
            )}
            <AppText variant="caption" tone="secondary">
              {today < v.canCloseFrom
                ? `You can close ${short} from its last day, ${shortDay(v.canCloseFrom)}.`
                : `Locks ${month}, saves a snapshot of its totals and makes a backup.${v.progress.skipped.length ? ` Skipped checks are noted in the snapshot.` : ''}`}
            </AppText>
            {error && <AppText variant="callout" tone="expense">{`⚠ ${error}`}</AppText>}
            <Button title={`Close ${month}`} icon="lock" onPress={close} disabled={today < v.canCloseFrom} />
          </>
        ),
      )}
    </Screen>
  );
}
