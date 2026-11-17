/** Recurring payments: what's due to confirm, what's coming, subscriptions, and every rule. */
import { router } from 'expo-router';
import { Pressable, View } from 'react-native';

import { AppText, Button, Card, Divider, EmptyState, HeaderButton, Icon, Money, Screen, SectionHeader } from '../design/components';
import { useTheme } from '../design/ThemeProvider';
import { SPACE, TOUCH } from '../design/tokens';
import { localToday } from '../domain/period';
import { describe } from '../domain/recurrence';
import { askReopen } from '../features/close/reopen';
import { ruleName } from '../features/recurring/format';
import { PeriodClosedError } from '../services/context';
import { confirmReminder, listRules, pendingReminders, skipReminder, subscriptions, upcoming, type Rule } from '../services/recurringService';
import { getCtx, useLiveQuery } from '../state/appDb';
import { showToast } from '../state/toast';

const shortDay = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });

export default function Recurring() {
  const { colors } = useTheme();
  const today = localToday();
  const v = useLiveQuery((db) => ({ due: pendingReminders(db, today), next: upcoming(db, today, 14), subs: subscriptions(db, today), rules: listRules(db) }), [today]);

  const confirm = (rule: Rule, due: string) => {
    const run = () => {
      confirmReminder(getCtx(), rule.id, due);
      showToast(`Recorded ${ruleName(rule)} for ${shortDay(due)}`);
    };
    try {
      run();
    } catch (e) {
      if (e instanceof PeriodClosedError) askReopen(e, run);
      else showToast(String(e), { tone: 'error' });
    }
  };

  return (
    <Screen modal title="Recurring payments" subtitle="Bills, subscriptions and regular income" headerRight={<HeaderButton title="Done" onPress={() => router.back()} />}>
      {v.due.length > 0 && (
        <>
          <SectionHeader title="Waiting for you" />
          <View style={{ gap: SPACE.sm }}>
            {v.due.map((d) => (
              <Card key={d.rule.id} style={{ gap: SPACE.sm }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm }}>
                  <Icon name="bell" size={18} color={colors.warning} />
                  <AppText variant="bodyStrong" style={{ flex: 1 }}>{ruleName(d.rule)}</AppText>
                  <Money paise={d.rule.template.amount} kind={d.rule.template.type === 'income' ? 'income' : d.rule.template.type === 'transfer' ? 'transfer' : 'expense'} variant="bodyStrong" />
                </View>
                <AppText variant="caption" tone="secondary">{`Due ${shortDay(d.due)}${d.more ? ` · ${d.more} more after this` : ''}`}</AppText>
                <View style={{ flexDirection: 'row', gap: SPACE.sm }}>
                  <Button title="Paid: record it" onPress={() => confirm(d.rule, d.due)} style={{ flex: 1 }} />
                  <Button title="Skip" variant="ghost" onPress={() => skipReminder(getCtx(), d.rule.id, d.due)} style={{ flex: 1 }} />
                </View>
              </Card>
            ))}
          </View>
        </>
      )}

      <SectionHeader title="Next 2 weeks" />
      <Card style={{ paddingVertical: SPACE.xs }}>
        {v.next.length === 0 && <AppText variant="callout" tone="secondary" style={{ paddingVertical: SPACE.md }}>Nothing due.</AppText>}
        {v.next.map((u, i) => (
          <View key={`${u.rule.id}-${u.due}`}>
            {i > 0 && <Divider />}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: TOUCH }}>
              <AppText variant="caption" tone="secondary" style={{ width: 92 }}>{shortDay(u.due)}</AppText>
              <AppText variant="callout" style={{ flex: 1 }} numberOfLines={1}>{ruleName(u.rule)}</AppText>
              <Money paise={u.rule.template.amount} variant="callout" />
            </View>
          </View>
        ))}
      </Card>

      {v.subs.list.length > 0 && (
        <>
          <SectionHeader title="Subscriptions" />
          <Card style={{ gap: SPACE.sm }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <AppText variant="bodyStrong">{`${v.subs.list.length} subscription${v.subs.list.length === 1 ? '' : 's'}, per month`}</AppText>
              <Money paise={v.subs.perMonth} variant="bodyStrong" />
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <AppText variant="caption" tone="secondary">Per year</AppText>
              <Money paise={v.subs.perYear} variant="caption" />
            </View>
            <Divider />
            {v.subs.list.map((s) => (
              <View key={s.rule.id} style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: TOUCH }}>
                <AppText variant="callout" style={{ flex: 1 }} numberOfLines={1}>{ruleName(s.rule)}</AppText>
                <AppText variant="caption" tone="secondary">{s.next ? `next ${shortDay(s.next)}` : 'ended'}</AppText>
                <Money paise={s.perMonth} variant="callout" />
              </View>
            ))}
          </Card>
        </>
      )}

      <SectionHeader title="All recurring payments" />
      {v.rules.length === 0 ? (
        <EmptyState icon="repeat" title="None yet" body="Add rent, a recharge, an allowance or a subscription." />
      ) : (
        <Card style={{ paddingVertical: SPACE.xs }}>
          {v.rules.map((r, i) => (
            <View key={r.id}>
              {i > 0 && <Divider />}
              <Pressable
                onPress={() => router.push({ pathname: '/recurring-edit', params: { id: r.id } })}
                accessibilityRole="button"
                style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: TOUCH + 12 }}
              >
                <View style={{ flex: 1 }}>
                  <AppText variant="callout" tone={r.paused ? 'secondary' : 'primary'} numberOfLines={1}>{ruleName(r)}</AppText>
                  <AppText variant="caption" tone="secondary">
                    {`${describe(r.recurrence)} · ${r.mode === 'auto_post' ? 'records itself' : 'reminds you'}${r.paused ? ' · paused' : r.recurrence.endDate && r.recurrence.endDate < today ? ' · ended' : ''}`}
                  </AppText>
                </View>
                <Money paise={r.template.amount} variant="callout" />
                <Icon name="chevron.right" size={12} color={colors.textTertiary} />
              </Pressable>
            </View>
          ))}
        </Card>
      )}
      <Button title="New recurring payment" icon="plus" variant="secondary" onPress={() => router.push('/recurring-edit')} style={{ marginTop: SPACE.lg }} />
    </Screen>
  );
}
