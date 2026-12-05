import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { AddButton, AppText, Button, EmptyState, Icon, Screen, Segmented } from '../../design/components';
import { useTheme } from '../../design/ThemeProvider';
import { SPACE, TOUCH } from '../../design/tokens';
import { localToday } from '../../domain/period';
import { CompareView } from '../../features/reports/CompareView';
import { MonthReport, monthLabel } from '../../features/reports/MonthReportView';
import { availableMonths, getMonthReport } from '../../services/reportQueries';
import { useLiveQuery } from '../../state/appDb';
import { TabPage } from '../../features/nav/TabPage';

export default function Reports() {
  const { colors } = useTheme();
  const today = localToday();
  const months = useLiveQuery((db) => availableMonths(db, today), [today]);
  const current = months[months.length - 1];
  const [key, setKey] = useState(current.key);
  const [mode, setMode] = useState<'month' | 'compare'>('month');
  const idx = Math.max(0, months.findIndex((m) => m.key === key));
  // Unpicked, Compare uses the month before the one shown, so it never defaults to comparing a month with itself.
  const [pickedBase, setBaseKey] = useState<string | null>(null);
  const baseKey = pickedBase ?? months[idx > 0 ? idx - 1 : Math.min(1, months.length - 1)].key;
  const view = useLiveQuery((db) => getMonthReport(db, months[idx].key, today), [months[idx].key, today]);

  const arrow = (dir: -1 | 1) => {
    const target = months[idx + dir];
    return (
      <Pressable
        disabled={!target}
        onPress={() => target && setKey(target.key)}
        accessibilityRole="button"
        accessibilityLabel={dir < 0 ? 'Previous month' : 'Next month'}
        accessibilityState={{ disabled: !target }}
        testID={dir < 0 ? 'month-prev' : 'month-next'}
        style={{ width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center', opacity: target ? 1 : 0.3 }}
      >
        <Icon name={dir < 0 ? 'chevron.left' : 'chevron.right'} size={18} color={colors.accent} />
      </Pressable>
    );
  };

  return (
    <View style={{ flex: 1 }}>
      <TabPage route="/reports">
        <Screen
          title="Reports"
          headerRight={
            <Pressable onPress={() => router.push('/import')} accessibilityRole="button" accessibilityLabel="Import from a spreadsheet" style={{ width: TOUCH, height: TOUCH, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="square.and.arrow.down" size={22} color={colors.textSecondary} />
            </Pressable>
          }
        >
          <Segmented
            options={[
              { value: 'month', label: 'Month' },
              { value: 'compare', label: 'Compare' },
            ]}
            value={mode}
            onChange={setMode}
          />
          <View style={{ height: SPACE.lg }} />
          {mode === 'month' ? (
            <>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: SPACE.md }}>
                {arrow(-1)}
                <View style={{ alignItems: 'center' }}>
                  <AppText variant="heading" accessibilityRole="header" testID="report-month">
                    {monthLabel(view.report.period.start)}
                  </AppText>
                  {view.isCurrent && <AppText variant="caption" tone="secondary">So far this month</AppText>}
                </View>
                {arrow(1)}
              </View>
              <MonthReport v={view} />
            </>
          ) : months.length < 2 ? (
            <EmptyState
              icon="chart.bar"
              title="Compare needs two months"
              body={`Your records start in ${monthLabel(months[0].start)}. You can compare once next month begins, or import older months from a spreadsheet.`}
              action={<Button title="Import older months" variant="secondary" onPress={() => router.push('/import')} />}
            />
          ) : (
            <CompareView months={months} baseKey={baseKey} curKey={key} onBase={setBaseKey} onCur={setKey} today={today} />
          )}
        </Screen>
      </TabPage>
      <AddButton onPress={() => router.push('/entry')} />
    </View>
  );
}
