/** The maths behind "Safe to spend today" and the month-end estimate, each term tappable to its rows. */
import { router } from 'expo-router';
import { View } from 'react-native';

import { AppText, Card, Divider, FigureRow, HeaderButton, Screen, SectionHeader } from '../design/components';
import { SPACE } from '../design/tokens';
import { formatINR } from '../domain/money';
import { localToday } from '../domain/period';
import { accountsLabel } from '../features/plan/format';
import { openDrill } from '../features/reports/openDrill';
import { getPlan } from '../services/planQueries';
import { useLiveQuery } from '../state/appDb';

const shortDate = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

function Step({ children }: { children: string }) {
  return (
    <AppText variant="caption" tone="secondary" style={{ paddingVertical: SPACE.xs }}>
      {children}
    </AppText>
  );
}

export default function PlanExplain() {
  const today = localToday();
  const p = useLiveQuery((db) => getPlan(db, today), [today]);
  const t = p.total;
  const a = t?.allowance;
  const pr = p.projection;
  const s = p.spending;
  const names = useLiveQuery((db) => db.all<{ id: string; name: string }>('SELECT id, name FROM accounts'));
  const from = s ? accountsLabel(s.accountIds, (id) => names.find((x) => x.id === id)?.name) : '';

  return (
    <Screen modal title="How it’s worked out" headerRight={<HeaderButton title="Done" onPress={() => router.back()} />}>
      <SectionHeader title="Safe to spend today" />
      {s ? (
        <Card style={{ paddingVertical: SPACE.xs }}>
          <FigureRow label={`${from} at the start of today`} paise={s.startBalance} kind="balance" onPress={() => openDrill(s.startFigure)} testID="explain-start" />
          {s.bills.map((bill) => (
            <FigureRow key={`${bill.ruleId}:${bill.due}`} label={`− ${bill.name}`} paise={bill.amount} caption={bill.due < today ? `Was due ${shortDate(bill.due)}, not recorded yet` : `Due ${shortDate(bill.due)}`} />
          ))}
          {s.minimums.map((m) => (
            <FigureRow key={`min:${m.accountId}`} label={`− ${names.find((x) => x.id === m.accountId)?.name ?? 'Account'} minimum balance`} paise={m.amount} caption="Kept in the account" />
          ))}
          <Divider />
          <FigureRow
            label={s.available < 0 ? `${s.minimumsTotal > 0 ? 'Bills and minimum' : 'Bills'} need more than there is, by` : s.minimumsTotal > 0 ? 'Left after bills and minimum' : 'Left after bills still due'}
            paise={Math.abs(s.available)}
            strong
          />
          <Step>{`÷ ${s.daysLeft} day${s.daysLeft === 1 ? '' : 's'} left, counting today${s.available < 0 ? ' (nothing left to share out)' : ''}`}</Step>
          <FigureRow label="Daily amount" paise={s.perDay} strong caption="Rounded down to the paisa" />
          <FigureRow label={`Money out of ${from} today`} paise={s.outToday} kind="expense" onPress={() => openDrill(s.outFigure)} testID="explain-out" />
          <Divider />
          <FigureRow label={s.safeToday < 0 ? 'Over today by' : 'Safe to spend today'} paise={Math.abs(s.safeToday)} strong />
          <Step>{`Only ${from} count${s.accountIds.length === 1 ? 's' : ''}, as chosen in Settings › Spending accounts. Money coming in today is shared out from tomorrow.`}</Step>
        </Card>
      ) : t && a ? (
        <Card style={{ paddingVertical: SPACE.xs }}>
          <FigureRow label="Monthly budget" paise={t.amount} />
          <FigureRow label={`Spent before today (from ${shortDate(p.period.start)})`} paise={a.spentBeforeToday} kind="expense" onPress={() => openDrill(t.allowanceFigures!.before)} testID="explain-before" />
          <Divider />
          <FigureRow label={a.remaining < 0 ? 'Over budget by' : 'Left for the rest of the month'} paise={Math.abs(a.remaining)} strong />
          <Step>{`÷ ${a.daysLeft} day${a.daysLeft === 1 ? '' : 's'} left, counting today${a.remaining < 0 ? ' (nothing left to share out)' : ''}`}</Step>
          <FigureRow label="Daily allowance" paise={a.perDay} strong caption="Rounded down to the paisa" />
          <FigureRow label="Spent today" paise={a.spentToday} kind="expense" onPress={() => openDrill(t.allowanceFigures!.today)} />
          <Divider />
          <FigureRow label={a.safeToday < 0 ? 'Over today by' : 'Safe to spend today'} paise={Math.abs(a.safeToday)} strong />
          <Step>The daily allowance stays the same all day and is worked out again tomorrow.</Step>
        </Card>
      ) : (
        <Card>
          <AppText variant="callout" tone="secondary">Set a monthly budget to see a daily allowance: what’s left, shared over the days left in the month.</AppText>
        </Card>
      )}

      <SectionHeader title="Month-end estimate" />
      {pr.ready ? (
        <Card style={{ paddingVertical: SPACE.xs }}>
          <FigureRow label={`Spent so far (${shortDate(p.period.start)}–${shortDate(today)})`} paise={pr.spent} kind="expense" onPress={() => openDrill(pr.spentFigure)} testID="explain-spent" />
          <Divider />
          <FigureRow
            label={`Everyday spending, last ${pr.window.days} days`}
            paise={pr.everydaySpent}
            onPress={() => openDrill(pr.everydayFigure)}
            caption={pr.outliers.length ? `Leaves out ${pr.outliers.length} unusually large payment${pr.outliers.length === 1 ? '' : 's'}` : undefined}
            testID="explain-everyday"
          />
          {pr.outliers.length > 0 && (
            <View style={{ paddingBottom: SPACE.xs }}>
              <Step>{`Left out because each is more than 3 × your typical spending day of ${formatINR(pr.medianDay)}:`}</Step>
              {pr.outliers.map((o) => (
                <Step key={o.tx.id}>{`• ${formatINR(o.amount)} on ${shortDate(o.tx.date)}`}</Step>
              ))}
            </View>
          )}
          <Step>{`÷ ${pr.window.days} days`}</Step>
          <FigureRow label="Average everyday spending" paise={pr.ratePerDay} caption="per day" />
          <Step>{`× ${pr.daysAfterToday} day${pr.daysAfterToday === 1 ? '' : 's'} after today = ${formatINR(pr.ratePerDay * pr.daysAfterToday)}`}</Step>
          {pr.fixedRemaining > 0 && <FigureRow label="Recurring payments still due" paise={pr.fixedRemaining} caption="Bills and subscriptions after today" />}
          <Divider />
          <FigureRow label="Estimated spending this month" paise={pr.projected} strong />
          {t && (
            <Step>
              {pr.projected > t.amount
                ? `That’s ${formatINR(pr.projected - t.amount)} over your ${formatINR(t.amount)} budget.`
                : `That’s ${formatINR(t.amount - pr.projected)} under your ${formatINR(t.amount)} budget.`}
            </Step>
          )}
          <Step>An estimate: each day left is assumed to look like a recent average day, plus recurring payments still due.</Step>
        </Card>
      ) : (
        <Card>
          <AppText variant="callout" tone="secondary">
            {`The estimate needs 7 days and 5 expenses this month. So far: day ${pr.daysElapsed}, ${pr.expenseCount} expense${pr.expenseCount === 1 ? '' : 's'}.`}
          </AppText>
        </Card>
      )}
    </Screen>
  );
}
