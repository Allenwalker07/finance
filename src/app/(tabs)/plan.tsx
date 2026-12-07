import { router } from 'expo-router';
import { Pressable, View } from 'react-native';

import { AddButton, AppText, Bar, Button, Card, Chip, EmptyState, FigureRow, Icon, Money, Screen, SectionHeader, spokenAmount } from '../../design/components';
import { useTheme } from '../../design/ThemeProvider';
import { SPACE, TOUCH } from '../../design/tokens';
import { DEFAULT_ALERT_THRESHOLDS } from '../../domain/budget';
import { formatINR } from '../../domain/money';
import { daysElapsedInclusive, localToday, periodLength } from '../../domain/period';
import { aheadOfPace, alertText, budgetStatusText, percent, safeToSpendView } from '../../features/plan/format';
import { ruleName } from '../../features/recurring/format';
import { openDrill } from '../../features/reports/openDrill';
import { dismissAlerts, setAlertThresholds } from '../../services/budgetAlertService';
import { copyBudgetsFromPrevious } from '../../services/budgetService';
import { getPlan, type PlanLine, type PlanView } from '../../services/planQueries';
import { listRules } from '../../services/recurringService';
import { getCtx, useLiveQuery } from '../../state/appDb';
import { showToast } from '../../state/toast';
import { TabPage } from '../../features/nav/TabPage';

const monthName = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { month: 'long' });
const shortDate = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

export default function Plan() {
  const today = localToday();
  const p = useLiveQuery((db) => getPlan(db, today), [today]);
  const hasBudgets = !!p.total || p.byType.length > 0 || p.categories.length > 0;
  const daysLeft = periodLength(p.period) - daysElapsedInclusive(today, p.period) + 1;

  return (
    <View style={{ flex: 1 }}>
      <TabPage route="/plan">
        <Screen
          title="Plan"
          subtitle={`${monthName(p.period.start)} · ${daysLeft} day${daysLeft === 1 ? '' : 's'} left`}
          headerRight={hasBudgets ? <EditLink /> : undefined}
        >
          {p.alerts.length > 0 && <AlertsCard p={p} />}

          {(p.spending || p.total?.allowance) && <SafeToSpend p={p} />}
          {!p.total && p.spending && !hasBudgets && (
            <Card onPress={() => router.push('/budget-edit')} accessibilityLabel="Add budgets, optional" style={{ marginTop: SPACE.md }}>
              <AppText variant="callout" tone="accent">Add budgets to track spending by category (optional) →</AppText>
            </Card>
          )}
          {!p.total && !p.spending && (
            <Card>
              <EmptyState
                icon="target"
                title="Set a monthly budget"
                body="Plan then shows what’s safe to spend each day."
                action={<Button title="Set a budget" onPress={() => router.push('/budget-edit')} />}
              />
            </Card>
          )}

          <ProjectionCard p={p} />
          <ComingUp p={p} />

          {hasBudgets && (
            <>
              <SectionHeader title="Budgets" action={<EditLink />} />
              <View style={{ gap: SPACE.sm }}>
                {[p.total, ...p.byType, ...p.categories].map((l) => (l ? <BudgetCard key={l.key} line={l} p={p} today={today} /> : null))}
              </View>
              {p.total && p.categories.length > 0 && p.categoryBudgetSum > p.total.amount && (
                <AppText variant="caption" tone="warning" style={{ marginTop: SPACE.sm }}>
                  {`⚠ Category budgets add up to ${formatINR(p.categoryBudgetSum)}, more than your ${formatINR(p.total.amount)} total.`}
                </AppText>
              )}
              {p.copyChanges > 0 && (
                <Button
                  title="Use last month’s budgets"
                  variant="ghost"
                  icon="arrow.uturn.backward"
                  onPress={() => {
                    copyBudgetsFromPrevious(getCtx(), p.period.key);
                    showToast(`Copied last month’s budgets to ${monthName(p.period.start)}`);
                  }}
                  style={{ marginTop: SPACE.sm }}
                />
              )}
              <AlertLevels thresholds={p.thresholds} />
            </>
          )}
        </Screen>
      </TabPage>
      <AddButton onPress={() => router.push('/entry')} />
    </View>
  );
}

function ComingUp({ p }: { p: PlanView }) {
  const { colors } = useTheme();
  const hasRules = useLiveQuery((db) => listRules(db).length > 0);
  return (
    <>
      <SectionHeader
        title="Coming up"
        action={
          <Pressable onPress={() => router.push('/recurring')} accessibilityRole="button" style={{ minHeight: TOUCH, justifyContent: 'center' }}>
            <AppText variant="label" tone="accent">Recurring</AppText>
          </Pressable>
        }
      />
      <Card onPress={() => router.push('/recurring')} accessibilityLabel={p.upcoming.length ? `Coming up: ${p.upcoming.map((u) => `${ruleName(u.rule)} ${spokenAmount(u.rule.template.amount)}`).join(', ')}` : 'Recurring payments'} style={{ gap: SPACE.xs }}>
        {p.dueCount > 0 && (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: 32 }}>
            <Icon name="bell.badge" size={16} color={colors.warning} />
            <AppText variant="callout" tone="warning">{`${p.dueCount} payment${p.dueCount === 1 ? '' : 's'} to confirm`}</AppText>
          </View>
        )}
        {p.upcoming.length === 0 && p.dueCount === 0 && (
          <AppText variant="callout" tone={hasRules ? 'secondary' : 'accent'}>{hasRules ? 'No bills in the next 7 days.' : 'Add rent, phone or subscriptions to see them here →'}</AppText>
        )}
        {p.upcoming.map((u) => (
          <View key={`${u.rule.id}-${u.due}`} style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: 32 }}>
            <AppText variant="caption" tone="secondary" style={{ width: 64 }}>{shortDate(u.due)}</AppText>
            <AppText variant="callout" style={{ flex: 1 }} numberOfLines={1}>{ruleName(u.rule)}</AppText>
            <Money paise={u.rule.template.amount} variant="callout" />
          </View>
        ))}
      </Card>
    </>
  );
}

function EditLink() {
  return (
    <Pressable onPress={() => router.push('/budget-edit')} accessibilityRole="button" accessibilityLabel="Edit budgets" testID="plan-edit" style={{ minHeight: TOUCH, minWidth: TOUCH, alignItems: 'flex-end', justifyContent: 'center' }}>
      <AppText variant="label" tone="accent">Edit</AppText>
    </Pressable>
  );
}

function SafeToSpend({ p }: { p: PlanView }) {
  const { colors } = useTheme();
  const names = useLiveQuery((db) => db.all<{ id: string; name: string }>('SELECT id, name FROM accounts'));
  const safe = safeToSpendView(p.spending, p.total, (id) => names.find((a) => a.id === id)?.name);
  if (!safe) return null;
  const overToday = safe.safeToday < 0;
  const outFigure = p.spending ? p.spending.outFigure : p.total!.allowanceFigures!.today;
  return (
    <Card style={{ gap: SPACE.sm }}>
      <AppText variant="label" tone="secondary">Safe to spend today</AppText>
      <View accessible accessibilityLabel={overToday ? `${spokenAmount(-safe.safeToday)} over today` : `Safe to spend today, ${spokenAmount(safe.safeToday)}`} testID="plan-safe-today">
        {overToday ? (
          <AppText variant="hero" tone="warning" tabular>{`${formatINR(-safe.safeToday)} over`}</AppText>
        ) : (
          <Money paise={safe.safeToday} variant="hero" countUp />
        )}
      </View>
      <AppText variant="callout" tone={safe.tone}>{safe.sentence}</AppText>
      <FigureRow label={safe.outLabel} paise={safe.outToday} kind="expense" onPress={() => openDrill(outFigure)} testID="plan-spent-today" />
      <Pressable onPress={() => router.push('/plan-explain')} accessibilityRole="button" testID="plan-explain" style={{ minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', gap: SPACE.xs }}>
        <Icon name="questionmark.circle" size={16} color={colors.accent} />
        <AppText variant="callout" tone="accent">How is this worked out?</AppText>
      </Pressable>
      <Button title="Can I afford this?" variant="secondary" icon="cart" onPress={() => router.push('/afford')} />
    </Card>
  );
}

function ProjectionCard({ p }: { p: PlanView }) {
  const pr = p.projection;
  const total = p.total?.amount;
  return (
    <>
      <SectionHeader title="Month-end estimate" />
      {pr.ready ? (
        <Card onPress={() => router.push('/plan-explain')} accessibilityLabel={`Estimated spending by ${shortDate(p.period.end)}: ${spokenAmount(pr.projected)}`} style={{ gap: SPACE.xs }}>
          <View style={{ flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' }}>
            <Money paise={pr.projected} variant="heading" />
            <AppText variant="caption" tone="secondary">ESTIMATE</AppText>
          </View>
          <AppText variant="callout" tone={total != null && pr.projected > total ? 'warning' : 'secondary'}>
            {total == null
              ? `On pace to spend this by ${shortDate(p.period.end)}.`
              : pr.projected > total
                ? `On pace to go ${formatINR(pr.projected - total)} over budget by ${shortDate(p.period.end)}.`
                : `On pace to finish ${formatINR(total - pr.projected)} under budget.`}
          </AppText>
          <AppText variant="caption" tone="secondary">{`Based on ${formatINR(pr.ratePerDay)} a day · see the maths`}</AppText>
        </Card>
      ) : (
        <Card>
          <AppText variant="callout" tone="secondary">After a week of spending, you’ll see where the month is heading.</AppText>
        </Card>
      )}
    </>
  );
}

function BudgetCard({ line: l, p, today }: { line: PlanLine; p: PlanView; today: string }) {
  const { colors } = useTheme();
  const status = budgetStatusText(l, p.timing);
  const elapsed = daysElapsedInclusive(today, p.period) / periodLength(p.period);
  const warn = l.left < 0 || aheadOfPace(l, elapsed);
  return (
    <Card
      onPress={() => openDrill(l.spentFigure)}
      accessibilityLabel={`${l.name}${l.source === 'month' ? ' (this month only)' : ''}: spent ${spokenAmount(l.spent)} of ${spokenAmount(l.amount)}, ${status.text}`}
      style={{ gap: SPACE.sm }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm }}>
        <Icon name={l.icon ?? (l.scope === 'total' ? 'target' : l.scope === 'essential' ? 'checkmark.seal' : 'sparkles')} size={18} color={l.color ?? colors.accent} />
        <AppText variant="bodyStrong" style={{ flex: 1 }} numberOfLines={1}>{l.name}</AppText>
        {l.source === 'month' && <AppText variant="caption" tone="secondary">this month only</AppText>}
        <Icon name="chevron.right" size={12} color={colors.textTertiary} />
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <AppText variant="callout" tone="secondary" tabular>{`${formatINR(l.spent)} of ${formatINR(l.amount)}`}</AppText>
        <AppText variant="callout" tone={warn ? 'warning' : 'secondary'} tabular>{percent(l.used)}</AppText>
      </View>
      <Bar fraction={l.used} color={warn ? colors.warning : (l.color ?? colors.accent)} />
      <AppText variant="caption" tone={status.tone}>{`${status.text}${warn && l.left >= 0 ? ' · ahead of pace' : ''}`}</AppText>
    </Card>
  );
}

function AlertsCard({ p }: { p: PlanView }) {
  const { colors } = useTheme();
  return (
    <Card style={{ gap: SPACE.sm, marginBottom: SPACE.md }}>
      {p.alerts.map((a) => (
        <View key={a.key} style={{ flexDirection: 'row', gap: SPACE.sm, alignItems: 'center' }}>
          <Icon name="exclamationmark.triangle" size={16} color={colors.warning} />
          <AppText variant="callout" tone="warning" style={{ flex: 1 }}>{alertText(a)}</AppText>
        </View>
      ))}
      <Pressable onPress={() => dismissAlerts(getCtx())} accessibilityRole="button" accessibilityLabel="Dismiss budget alerts" style={{ minHeight: TOUCH, justifyContent: 'center', alignSelf: 'flex-start' }}>
        <AppText variant="label" tone="accent">Dismiss</AppText>
      </Pressable>
    </Card>
  );
}

function AlertLevels({ thresholds }: { thresholds: number[] }) {
  const toggle = (t: number) => {
    const next = thresholds.includes(t) ? thresholds.filter((x) => x !== t) : [...thresholds, t];
    setAlertThresholds(getCtx(), next);
  };
  return (
    <>
      <SectionHeader title="Alerts" />
      <Card style={{ gap: SPACE.sm }}>
        <AppText variant="callout" tone="secondary">Tell me when a budget reaches:</AppText>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm }}>
          {DEFAULT_ALERT_THRESHOLDS.map((t) => (
            <Chip key={t} label={`${t}%`} selected={thresholds.includes(t)} onPress={() => toggle(t)} hint={thresholds.includes(t) ? 'Turns this alert off' : 'Turns this alert on'} />
          ))}
        </View>
        <AppText variant="caption" tone="secondary">Each alert shows once a month.</AppText>
      </Card>
    </>
  );
}
