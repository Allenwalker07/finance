import { FlashList } from '@shopify/flash-list';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, Pressable, ScrollView, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AddButton, AppText, Chip, DemoBanner, EmptyState, Icon, Money } from '../../design/components';
import { useTheme } from '../../design/ThemeProvider';
import { PAGE as MARGIN, RADIUS, SPACE, TOUCH, TYPE } from '../../design/tokens';
import type { TxType } from '../../domain/ledger';
import { formatINR } from '../../domain/money';
import { localToday } from '../../domain/period';
import { keepsOwnSwipe } from '../../features/nav/useTabSwipe';
import { dayHeading } from '../../features/transactions/format';
import { TxListRow } from '../../features/transactions/TxListRow';
import { groupByDay, listActivity, type ActivityRow } from '../../services/activityQueries';
import { startDay } from '../../services/reportQueries';
import { activeFilterCount, deleteSavedFilter, EMPTY_FILTER, listSavedFilters, resolveFilter } from '../../services/savedFilterService';
import { deletedCount } from '../../services/trashService';
import { setActivityFilter, useActivityFilter } from '../../state/activityFilter';
import { getCtx, useLiveQuery } from '../../state/appDb';
import { useDataSet } from '../../state/dataSet';
import { TabPage } from '../../features/nav/TabPage';

const QUICK: { label: string; types: TxType[] }[] = [
  { label: 'All', types: [] },
  { label: 'Expenses', types: ['expense'] },
  { label: 'Income', types: ['income'] },
  { label: 'Transfers', types: ['transfer'] },
];

type Item = { kind: 'header'; date: string; expenses: number; income: number } | { kind: 'row'; row: ActivityRow };

/**
 * Rows loaded at a time. The list re-queries after every save, and at 10,000 rows loading 2,000 each
 * time made a save take ~190 ms on the phone; more load as you scroll.
 */
const PAGE = 300;

export default function Activity() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const demo = useDataSet() !== 'real';
  const { focus } = useLocalSearchParams<{ focus?: string }>();
  const searchField = useRef<TextInput>(null);
  // The "Search" Home Screen quick action lands here with the keyboard up.
  useEffect(() => {
    if (focus !== 'search') return;
    searchField.current?.focus();
    router.setParams({ focus: undefined });
  }, [focus]);
  const today = localToday();
  const f = useActivityFilter();
  const key = JSON.stringify(f);
  const [page, setPage] = useState({ key, limit: PAGE });
  const limit = page.key === key ? page.limit : PAGE; // a new search or filter starts from the first page
  const loaded = useLiveQuery((db) => listActivity(db, resolveFilter(f, today, startDay(db)), limit), [key, today, limit]);
  const more = loaded.length === limit;
  // The last day may be cut off by the page: hold it back until the next page, so no day total is partial.
  const rows = useMemo(() => {
    if (!more) return loaded;
    const cut = loaded.filter((r) => r.date !== loaded[loaded.length - 1].date);
    return cut.length ? cut : loaded;
  }, [loaded, more]);
  const trash = useLiveQuery((db) => deletedCount(db));
  const saved = useLiveQuery((db) => listSavedFilters(db));
  const filters = activeFilterCount(f);
  const filtering = filters > 0 || !!f.search.trim();
  // The count and total of everything that matches, not just the loaded page.
  const matched = useLiveQuery(
    (db) => {
      if (!filtering) return null;
      const all = groupByDay(listActivity(db, resolveFilter(f, today, startDay(db)), 100_000));
      return { count: all.reduce((n, d) => n + d.rows.length, 0), spent: all.reduce((n, d) => n + d.expenses, 0) };
    },
    [key, today, filtering],
  );

  const sections = useMemo(() => groupByDay(rows), [rows]);
  const items: Item[] = useMemo(
    () => sections.flatMap((s) => [{ kind: 'header' as const, date: s.date, expenses: s.expenses, income: s.income }, ...s.rows.map((row) => ({ kind: 'row' as const, row }))]),
    [sections],
  );
  const quickIdx = QUICK.findIndex((q) => q.types.join(',') === f.types.join(','));

  const removeSaved = (id: string, name: string) =>
    Alert.alert(`Delete “${name}”?`, 'Only the saved filter is removed; no transactions change.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => deleteSavedFilter(getCtx(), id) },
    ]);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <TabPage route="/activity">
        <DemoBanner top={insets.top + SPACE.sm} />
        <View style={{ paddingTop: demo ? SPACE.lg : insets.top + SPACE.lg, paddingHorizontal: MARGIN, gap: SPACE.md }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <AppText variant="title" accessibilityRole="header">Activity</AppText>
            {trash > 0 && (
              <Pressable onPress={() => router.push('/deleted')} accessibilityRole="button" accessibilityLabel={`Recently deleted, ${trash}`} style={{ minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', gap: SPACE.xs }}>
                <Icon name="trash" size={18} color={colors.textSecondary} />
                <AppText variant="label" tone="secondary">{String(trash)}</AppText>
              </Pressable>
            )}
          </View>
          <View style={{ flexDirection: 'row', gap: SPACE.sm }}>
            <View style={{ flex: 1, backgroundColor: colors.surfaceSunken, borderRadius: RADIUS.md, borderCurve: 'continuous', flexDirection: 'row', alignItems: 'center', paddingHorizontal: SPACE.md }}>
              <Icon name="magnifyingglass" size={16} color={colors.textSecondary} />
              <TextInput
                ref={searchField}
                value={f.search}
                onChangeText={(search) => setActivityFilter((cur) => ({ ...cur, search }))}
                placeholder="Search notes, payees, tags, amounts"
                placeholderTextColor={colors.textTertiary}
                accessibilityLabel="Search transactions"
                autoCorrect={false}
                returnKeyType="search"
                clearButtonMode="while-editing"
                testID="activity-search"
                style={[TYPE.body, { flex: 1, minHeight: TOUCH, marginLeft: SPACE.sm, color: colors.text }]}
              />
            </View>
            <Pressable
              onPress={() => router.push('/filters')}
              accessibilityRole="button"
              accessibilityLabel={filters ? `Filters, ${filters} on` : 'Filters'}
              testID="activity-filters"
              style={{ minWidth: TOUCH, minHeight: TOUCH, paddingHorizontal: SPACE.md, borderRadius: RADIUS.md, borderCurve: 'continuous', backgroundColor: filters ? colors.accent : colors.surfaceSunken, flexDirection: 'row', alignItems: 'center', gap: SPACE.xs }}
            >
              <Icon name="line.3.horizontal.decrease" size={16} color={filters ? colors.onAccent : colors.text} />
              {filters > 0 && <AppText variant="label" style={{ color: colors.onAccent }}>{String(filters)}</AppText>}
            </Pressable>
          </View>
          <ScrollView horizontal {...keepsOwnSwipe} showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SPACE.sm, paddingBottom: SPACE.sm }}>
            {/* First, so it's never scrolled out of sight while filters are on. */}
            {filters > 0 && <Chip label="Clear filters" icon="xmark" onPress={() => setActivityFilter({ ...EMPTY_FILTER, search: f.search })} />}
            {QUICK.map((q, i) => (
              <Chip key={q.label} label={q.label} selected={quickIdx === i} onPress={() => setActivityFilter((cur) => ({ ...cur, types: q.types }))} />
            ))}
            {saved.map((s) => (
              <Chip
                key={s.id}
                label={s.name}
                icon="bookmark"
                selected={JSON.stringify({ ...s.filter, search: f.search }) === key}
                onPress={() => setActivityFilter({ ...s.filter, search: f.search })}
                onLongPress={() => removeSaved(s.id, s.name)}
                hint="Long-press to delete this saved filter"
              />
            ))}
          </ScrollView>
          {matched && (
            <AppText variant="caption" tone="secondary">
              {`${matched.count} transaction${matched.count === 1 ? '' : 's'}${matched.spent ? ` · spent ${formatINR(matched.spent)}` : ''}`}
            </AppText>
          )}
        </View>

        {items.length === 0 ? (
          <EmptyState
            icon={filtering ? 'magnifyingglass' : 'list.bullet.rectangle'}
            title={filtering ? 'No matches' : 'No transactions yet'}
            body={filtering ? 'Try a different word, or clear the filters.' : 'Tap + to log your first expense.'}
          />
        ) : (
          <FlashList
            data={items}
            keyExtractor={(it) => (it.kind === 'header' ? `h-${it.date}` : it.row.id)}
            getItemType={(it) => it.kind}
            onEndReached={() => more && setPage({ key, limit: limit + PAGE })}
            onEndReachedThreshold={1.5}
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
            contentInsetAdjustmentBehavior="never"
            automaticallyAdjustContentInsets={false}
            contentContainerStyle={{ paddingHorizontal: MARGIN, paddingBottom: insets.bottom + 140 }}
            renderItem={({ item }) =>
              item.kind === 'header' ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: SPACE.sm, justifyContent: 'space-between', alignItems: 'center', paddingTop: SPACE.lg, paddingBottom: SPACE.xs }} accessibilityRole="header">
                  <AppText variant="eyebrow" tone="secondary">{dayHeading(item.date).toUpperCase()}</AppText>
                  {item.expenses !== 0 && <Money paise={item.expenses} kind="expense" variant="label" />}
                </View>
              ) : (
                <TxListRow row={item.row} />
              )
            }
          />
        )}
      </TabPage>
      <AddButton onPress={() => router.push('/entry')} />
    </View>
  );
}
