/**
 * Drill-down: the rows behind any figure, with what each row adds. The rows always sum to the
 * figure (tests/services/drilldown.test.ts), and the screen says so.
 */
import { FlashList } from '@shopify/flash-list';
import { router, useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppText, Card, DemoBanner, EmptyState, FigureRow, HeaderButton, Money } from '../design/components';
import { useTheme } from '../design/ThemeProvider';
import { PAGE, SPACE } from '../design/tokens';
import type { Figure } from '../domain/summary';
import { figureTitle } from '../features/reports/figureMap';
import { dayHeading } from '../features/transactions/format';
import { TxListRow } from '../features/transactions/TxListRow';
import type { ActivityRow } from '../services/activityQueries';
import { categoryInfo, getDrillDown } from '../services/reportQueries';
import { useLiveQuery } from '../state/appDb';

type Item = { kind: 'header'; date: string; sum: number } | { kind: 'row'; row: ActivityRow; amount: number };

export default function Drill() {
  const { f } = useLocalSearchParams<{ f: string }>();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const figure = useMemo(() => JSON.parse(f) as Figure, [f]);
  const data = useLiveQuery(
    (db) => {
      const d = getDrillDown(db, figure);
      const cats = categoryInfo(db);
      const names = new Map(db.all<{ id: string; name: string }>('SELECT id, name FROM accounts').map((a) => [a.id, a.name]));
      return { d, title: figureTitle(figure, { category: (id) => cats.get(id)?.name, account: (id) => names.get(id) }) };
    },
    [f],
  );
  const { d, title } = data;

  const items: Item[] = useMemo(() => {
    const out: Item[] = [];
    let day: Extract<Item, { kind: 'header' }> | null = null;
    for (const l of d.lines) {
      if (!day || day.date !== l.row.date) out.push((day = { kind: 'header', date: l.row.date, sum: 0 }));
      day.sum += l.amount;
      out.push({ kind: 'row', row: l.row, amount: l.amount });
    }
    return out;
  }, [d]);

  const isBalance = figure.kind === 'balance';
  const header = (
    <View style={{ gap: SPACE.md, paddingBottom: SPACE.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: SPACE.md }}>
        <AppText variant="heading" accessibilityRole="header" style={{ flex: 1 }}>
          {title}
        </AppText>
        <HeaderButton title="Done" onPress={() => router.back()} />
      </View>
      <Card style={{ gap: SPACE.xs }}>
        <Money paise={d.total} kind={isBalance ? 'balance' : 'plain'} variant="hero" />
        <AppText variant="callout" tone="secondary">
          {d.lines.length === 0
            ? d.openingPart !== 0
              ? 'Opening balance only; no transactions'
              : 'No transactions'
            : `${d.openingPart !== 0 ? 'Opening balance plus ' : ''}${d.lines.length} transaction${d.lines.length === 1 ? '' : 's'}${d.minimumsPart !== 0 ? ', less the minimum balance' : ''} · ✓ they add up to this amount`}
        </AppText>
        {d.openingPart !== 0 && <FigureRow label="Opening balance" paise={d.openingPart} kind="balance" />}
        {d.minimumsPart !== 0 && <FigureRow label="Minimum balance kept" paise={-d.minimumsPart} kind="balance" />}
      </Card>
      {d.lines.length > 0 && (
        <AppText variant="caption" tone="secondary">
          What each transaction adds to the total.
        </AppText>
      )}
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: SPACE.xl }}>
      <DemoBanner top={0} />
      {d.lines.length === 0 ? (
        <View style={{ paddingHorizontal: PAGE }}>
          {header}
          <EmptyState icon="tray" title="Nothing here" body="No transactions make up this amount." />
        </View>
      ) : (
        <FlashList
          data={items}
          ListHeaderComponent={header}
          keyExtractor={(it) => (it.kind === 'header' ? `h-${it.date}` : it.row.id)}
          getItemType={(it) => it.kind}
          contentContainerStyle={{ paddingHorizontal: PAGE, paddingBottom: insets.bottom + SPACE.xl }}
          renderItem={({ item }) =>
            item.kind === 'header' ? (
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingTop: SPACE.lg, paddingBottom: SPACE.xs }} accessibilityRole="header">
                <AppText variant="label" tone="secondary">
                  {dayHeading(item.date).toUpperCase()}
                </AppText>
                <Money paise={item.sum} kind="delta" variant="label" />
              </View>
            ) : (
              <TxListRow row={item.row} contribution={item.amount} />
            )
          }
        />
      )}
    </View>
  );
}
