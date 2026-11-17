/** Monthly Recap (spec D.3): a card for the month, shared as an image (the share sheet offers "Save Image"). */
import * as Sharing from 'expo-sharing';
import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { View } from 'react-native';
import { captureRef } from 'react-native-view-shot';

import { AppText, Bar, Button, HeaderButton, Icon, Money, Screen } from '../design/components';
import { useTheme } from '../design/ThemeProvider';
import { RADIUS, SPACE } from '../design/tokens';
import { formatChangePct } from '../domain/compare';
import { formatINR } from '../domain/money';
import { localToday, periodFor, previousPeriod } from '../domain/period';
import { startDay } from '../services/ledgerQueries';
import { getRecap } from '../services/reportQueries';
import { getCtx, useLiveQuery } from '../state/appDb';

const longDay = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'short' });

export default function RecapScreen() {
  const params = useLocalSearchParams<{ key?: string }>();
  const { colors } = useTheme();
  const today = localToday();
  const [key] = useState(() => {
    if (params.key) return params.key;
    const sd = startDay(getCtx().db);
    return previousPeriod(periodFor(today, sd), sd).key;
  });
  const v = useLiveQuery((db) => getRecap(db, key, today), [key, today]);
  const card = useRef<View>(null);
  const [busy, setBusy] = useState(false);
  const r = v.recap;
  const month = new Date(`${v.period.start}T00:00:00`).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  const catName = (id: string | null) => (id ? (v.categories.get(id)?.name ?? '—') : 'No category');

  const share = async () => {
    setBusy(true);
    try {
      const uri = await captureRef(card, { format: 'png', quality: 1, result: 'tmpfile', fileName: `Finance_Recap_${key}` });
      await Sharing.shareAsync(uri, { mimeType: 'image/png', UTI: 'public.png', dialogTitle: `${month} recap` });
    } finally {
      setBusy(false);
    }
  };

  const stat = (label: string, value: string, tone: 'primary' | 'warning' | 'income' = 'primary') => (
    <View style={{ flex: 1, gap: 2 }}>
      <AppText variant="caption" tone="secondary">{label}</AppText>
      <AppText variant="bodyStrong" tone={tone} tabular>{value}</AppText>
    </View>
  );

  return (
    <Screen modal title="Monthly recap" headerRight={<HeaderButton title="Done" onPress={() => router.back()} />}>
      <View ref={card} collapsable={false} style={{ backgroundColor: colors.surface, borderRadius: RADIUS.lg, padding: SPACE.xl, gap: SPACE.lg, borderWidth: 1, borderColor: colors.border }}>
        <View>
          <AppText variant="label" tone="accent">{`${v.displayName ? `${v.displayName}’s ` : ''}${month}`.toUpperCase()}</AppText>
          <AppText variant="title" style={{ marginTop: SPACE.xs }}>{r.headline}</AppText>
        </View>

        {r.budget && r.budget.amount > 0 && (
          <View style={{ gap: SPACE.xs }}>
            <Bar fraction={r.budget.spent / r.budget.amount} color={r.budget.spent > r.budget.amount ? colors.warning : colors.accent} height={10} />
            <AppText variant="caption" tone="secondary" tabular>{`${formatINR(r.budget.spent)} of ${formatINR(r.budget.amount)} budget`}</AppText>
          </View>
        )}

        <View style={{ flexDirection: 'row', gap: SPACE.md }}>
          {stat('Spent', formatINR(r.spent))}
          {stat('Came in', formatINR(r.income), 'income')}
          {stat('Kept', formatINR(r.net), r.net < 0 ? 'warning' : 'primary')}
        </View>

        {!r.simple && (
          <>
            <View style={{ gap: SPACE.sm }}>
              <AppText variant="label" tone="secondary">WHERE IT WENT</AppText>
              {r.topCategories.map((c) => {
                const info = c.categoryId ? v.categories.get(c.categoryId) : undefined;
                return (
                  <View key={String(c.categoryId)} style={{ gap: 4 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm }}>
                      <Icon name={info?.icon ?? 'circle'} size={16} color={info?.color ?? colors.textSecondary} />
                      <AppText variant="callout" style={{ flex: 1 }}>{catName(c.categoryId)}</AppText>
                      <Money paise={c.amount} variant="callout" />
                    </View>
                    <Bar fraction={c.share} color={info?.color ?? colors.textTertiary} height={6} />
                  </View>
                );
              })}
            </View>
            <View style={{ flexDirection: 'row', gap: SPACE.md }}>
              {stat('A typical day', formatINR(r.averageDaily))}
              {stat('No-spend days', `${r.noSpendDays} of ${r.daysCounted}`, r.noSpendDays > 0 ? 'income' : 'primary')}
            </View>
            {r.biggestDay && (
              <AppText variant="caption" tone="secondary">{`Biggest day: ${longDay(r.biggestDay.date)}, ${formatINR(r.biggestDay.expenses)}`}</AppText>
            )}
            {r.vsLastMonth.kind !== 'none' && (
              <AppText variant="caption" tone="secondary">
                {r.vsLastMonth.kind === 'new'
                  ? 'Nothing was spent the month before.'
                  : `${formatChangePct(r.vsLastMonth)} spending compared with last month.`}
              </AppText>
            )}
          </>
        )}
        {r.simple && (
          <AppText variant="caption" tone="secondary">{`${r.transactionCount} transaction${r.transactionCount === 1 ? '' : 's'} this month. Log a few more for the full recap.`}</AppText>
        )}
        <AppText variant="caption" tone="tertiary">Made with Finance · private, on my phone</AppText>
      </View>

      <Button title="Share image" icon="square.and.arrow.up" onPress={share} loading={busy} style={{ marginTop: SPACE.xl }} />
      <AppText variant="caption" tone="secondary" style={{ marginTop: SPACE.sm, textAlign: 'center' }}>
        Choose “Save Image” in the share sheet to keep it in Photos.
      </AppText>
    </Screen>
  );
}
