/** Compare any two months: totals, then the categories that moved the most ("why it changed"). */
import { ScrollView, View } from 'react-native';

import { AppText, Bar, Card, Chip, Divider, EmptyState, FigureRow, Money, SectionHeader } from '../../design/components';
import { useTheme } from '../../design/ThemeProvider';
import { SPACE } from '../../design/tokens';
import { formatChangePct, type CompareLine } from '../../domain/compare';
import { formatINR } from '../../domain/money';
import type { Period } from '../../domain/period';
import { getComparison } from '../../services/reportQueries';
import { useLiveQuery } from '../../state/appDb';
import { keepsOwnSwipe } from '../nav/useTabSwipe';
import { monthLabel } from './MonthReportView';
import { openDrill } from './openDrill';

function MonthChips({ months, value, onChange, label }: { months: Period[]; value: string; onChange: (k: string) => void; label: string }) {
  return (
    <View style={{ gap: SPACE.xs }}>
      <AppText variant="caption" tone="secondary">{label}</AppText>
      <ScrollView horizontal {...keepsOwnSwipe} showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SPACE.sm }}>
        {[...months].reverse().map((m) => (
          <Chip key={m.key} label={monthLabel(m.start, { short: true })} selected={m.key === value} onPress={() => onChange(m.key)} />
        ))}
      </ScrollView>
    </View>
  );
}

function changeText(l: CompareLine) {
  const abs = l.cur - l.base;
  return `${abs === 0 ? 'no change' : formatINR(abs, { plusSign: true })} · ${formatChangePct(l.change)}`;
}

export function CompareView({
  months,
  baseKey,
  curKey,
  onBase,
  onCur,
  today,
}: {
  months: Period[];
  baseKey: string;
  curKey: string;
  onBase: (k: string) => void;
  onCur: (k: string) => void;
  today: string;
}) {
  const { colors } = useTheme();
  const data = useLiveQuery((db) => getComparison(db, baseKey, curKey, today), [baseKey, curKey, today]);
  const { comparison: c, base, cur, categories } = data;
  const b = monthLabel(base.period.start, { short: true });
  const n = monthLabel(cur.period.start, { short: true });
  const max = Math.max(1, ...c.categories.map((l) => Math.max(Math.abs(l.base), Math.abs(l.cur))));
  const P = { start: cur.period.start, end: cur.period.end };

  return (
    <View style={{ gap: SPACE.md }}>
      <MonthChips months={months} value={baseKey} onChange={onBase} label="Compare" />
      <MonthChips months={months} value={curKey} onChange={onCur} label="with" />

      <Card style={{ paddingVertical: SPACE.xs }}>
        {(
          [
            ['Income', c.income, 'income'],
            ['Expenses', c.expenses, 'expenses'],
            ['Net cash flow', c.net, 'net'],
            ['Average per day', c.averageDaily, null],
          ] as const
        ).map(([label, l, kind], i) => (
          <View key={label}>
            {i > 0 && <Divider />}
            <FigureRow
              label={label}
              caption={`${b} ${formatINR(l.base)} → ${n} ${formatINR(l.cur)} · ${changeText(l)}`}
              paise={l.cur}
              kind={kind === 'net' ? 'balance' : 'plain'}
              onPress={kind ? () => openDrill({ kind, ...P }) : undefined}
            />
          </View>
        ))}
      </Card>

      <SectionHeader title="What changed" />
      {c.categories.length === 0 ? (
        <EmptyState icon="chart.bar" title="No spending in either month" body="Pick two months that have transactions." />
      ) : (
        <Card style={{ gap: SPACE.md }}>
          {c.categories.map((l) => {
            const info = l.key ? categories.get(l.key) : undefined;
            return (
              <View key={String(l.key)} style={{ gap: SPACE.xs }}>
                <FigureRow
                  label={info?.name ?? 'No category'}
                  caption={changeText(l)}
                  paise={l.cur}
                  onPress={l.key ? () => openDrill({ kind: 'expenses', ...P, categoryId: l.key! }) : undefined}
                />
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm }}>
                  <AppText variant="caption" tone="tertiary" style={{ width: 64 }}>{b}</AppText>
                  <Bar fraction={Math.abs(l.base) / max} color={colors.textTertiary} height={5} style={{ flex: 1 }} />
                  <Money paise={l.base} variant="caption" style={{ width: 80, textAlign: 'right' }} />
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm }}>
                  <AppText variant="caption" tone="secondary" style={{ width: 64 }}>{n}</AppText>
                  <Bar fraction={Math.abs(l.cur) / max} color={info?.color ?? colors.accent} height={5} style={{ flex: 1 }} />
                  <Money paise={l.cur} variant="caption" style={{ width: 80, textAlign: 'right' }} />
                </View>
              </View>
            );
          })}
        </Card>
      )}
      <AppText variant="caption" tone="secondary">
        n/a means the earlier month was zero.
      </AppText>
    </View>
  );
}
