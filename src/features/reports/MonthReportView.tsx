/** The month view of Reports: every card's figures open their drill-down. */
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { chartColor, LegendLine, PieChart } from '../../design/charts';
import { AppText, Bar, Button, Card, Divider, EmptyState, FigureRow, Icon, SectionHeader, spokenAmount } from '../../design/components';
import { useTheme } from '../../design/ThemeProvider';
import { RADIUS, SPACE, TOUCH } from '../../design/tokens';
import { percentText, pieSlices } from '../../domain/chart';
import { formatINR } from '../../domain/money';
import type { OtherBucket } from '../../domain/ledger';
import type { MonthReportView as View_ } from '../../services/reportQueries';
import { budgetStatusText } from '../plan/format';
import { TxListRow } from '../transactions/TxListRow';
import { listActivityByIds } from '../../services/activityQueries';
import { useLiveQuery } from '../../state/appDb';
import { BUCKET_LABEL, reportFigures } from './figureMap';
import { openDrill } from './openDrill';

export function monthLabel(start: string, opts: { short?: boolean } = {}) {
  return new Date(`${start}T00:00:00`).toLocaleDateString('en-IN', { month: opts.short ? 'short' : 'long', year: 'numeric' });
}

export function MonthReport({ v }: { v: View_ }) {
  const { colors } = useTheme();
  const { report: r } = v;
  const s = r.summary;
  const figures = new Map(reportFigures(v).map((f) => [f.key, f.figure]));
  const drill = (key: string) => () => openDrill(figures.get(key)!);
  const [showOther, setShowOther] = useState(false);
  const [statement, setStatement] = useState(false); // opening, other movements and closing balance
  const [open, setOpen] = useState<string | null>(null);
  const [slice, setSlice] = useState<string | null>(null); // the donut slice picked
  const name = (id: string | null) => (id ? v.categories.get(id)?.name : undefined) ?? 'No category';
  const largestRows = useLiveQuery((db) => listActivityByIds(db, r.largest.map((l) => l.tx.id)), [r.largest.map((l) => l.tx.id).join(',')]);
  const largest = r.largest.map((l) => ({ ...l, row: largestRows.find((x) => x.id === l.tx.id) })).filter((l) => l.row);

  if (s.transactionCount === 0 && s.openingCombined === 0 && s.closingCombined === 0) {
    return (
      <EmptyState
        icon="calendar"
        title={`No transactions in ${monthLabel(r.period.start, { short: true })}`}
        body="Old spending can be brought in from a spreadsheet."
        action={<Button title="Import from a spreadsheet" variant="secondary" icon="square.and.arrow.down" onPress={() => router.push('/import')} />}
      />
    );
  }

  const maxCat = Math.max(1, ...r.categories.map((c) => Math.abs(c.amount)));
  const pie = pieSlices(r.categories.map((c) => ({ key: `cat:${c.categoryId}`, amount: c.amount })));
  const pct = new Map(pie.slices.map((x) => [x.key, percentText(x.tenths)]));
  // Chart colours by size (largest first), the same in the pie and the list; more refunds than spending: no slice.
  const rank = new Map(pie.slices.map((x, i) => [x.key, i]));
  const catColor = (id: string | null) => (rank.has(`cat:${id}`) ? chartColor(rank.get(`cat:${id}`)!, colors.textTertiary) : colors.income);
  const maxDay = Math.max(1, ...r.daily.map((d) => d.expenses));
  const sc = r.spendClass;
  const classTotal = sc.essential + sc.non_essential;

  return (
    <View>
      {r.categories.length > 0 && (
        <>
          <SectionHeader title="By category" />
          <Card style={{ gap: SPACE.xs }}>
            {pie.slices.length > 0 && (
              <PieChart
                total={pie.total}
                caption={pie.leftOut > 0 ? 'spent, before refunds' : 'spent'}
                selected={slice}
                onSelect={setSlice}
                slices={pie.slices.map((x) => {
                  const id = x.key.slice(4) === 'null' ? null : x.key.slice(4);
                  return { ...x, color: catColor(id), label: name(id), icon: id ? v.categories.get(id)?.icon : null, onPress: drill(x.key) };
                })}
              />
            )}
            {r.categories.map((c) => {
              const info = c.categoryId ? v.categories.get(c.categoryId) : undefined;
              const subs = c.children.filter((ch) => ch.categoryId !== c.categoryId || c.children.length > 1);
              const expanded = open === c.categoryId;
              return (
                <View key={String(c.categoryId)}>
                  <Pressable
                    onPress={drill(`cat:${c.categoryId}`)}
                    accessibilityRole="button"
                    accessibilityLabel={`${name(c.categoryId)}, ${spokenAmount(c.amount)}${pct.has(`cat:${c.categoryId}`) ? `, ${pct.get(`cat:${c.categoryId}`)}` : ''}, ${c.count} transactions`}
                    style={({ pressed }) => [
                      { minHeight: TOUCH, justifyContent: 'center', gap: SPACE.xs, opacity: pressed ? 0.6 : 1, marginHorizontal: -SPACE.sm, paddingHorizontal: SPACE.sm, paddingVertical: SPACE.xs, borderRadius: RADIUS.sm, borderCurve: 'continuous' },
                      slice === `cat:${c.categoryId}` && { backgroundColor: colors.surfaceSunken },
                    ]}
                  >
                    <LegendLine
                      marker={<Icon name={info?.icon ?? 'circle'} size={16} color={catColor(c.categoryId)} />}
                      label={name(c.categoryId)}
                      percent={pct.get(`cat:${c.categoryId}`) ?? null}
                      amount={c.amount}
                    />
                    <Bar fraction={Math.abs(c.amount) / maxCat} color={catColor(c.categoryId)} height={6} />
                  </Pressable>
                  {subs.length > 1 && (
                    <Pressable onPress={() => setOpen(expanded ? null : c.categoryId)} accessibilityRole="button" accessibilityLabel={`${expanded ? 'Hide' : 'Show'} subcategories of ${name(c.categoryId)}`} style={{ minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', gap: SPACE.xs }}>
                      <Icon name={expanded ? 'chevron.up' : 'chevron.down'} size={11} color={colors.accent} />
                      <AppText variant="caption" tone="accent">{`${subs.length} subcategories`}</AppText>
                    </Pressable>
                  )}
                  {expanded &&
                    subs.map((ch) => (
                      <View key={String(ch.categoryId)} style={{ paddingLeft: SPACE.xl }}>
                        <FigureRow
                          label={ch.categoryId === c.categoryId ? `${name(c.categoryId)} (general)` : name(ch.categoryId)}
                          paise={ch.amount}
                          onPress={ch.categoryId && ch.categoryId !== c.categoryId ? drill(`sub:${ch.categoryId}`) : undefined}
                        />
                      </View>
                    ))}
                </View>
              );
            })}
          </Card>
        </>
      )}

      {/* Summary: Income − Expenses = Net; with the statement open, Opening + Net + Other = Closing */}
      <SectionHeader title="Money in and out" />
      <Card style={{ paddingVertical: SPACE.xs }}>
        {statement && (
          <>
            <FigureRow label="Opening balance" paise={s.openingCombined} kind="balance" onPress={drill('opening')} testID="rep-opening" />
            <Divider />
          </>
        )}
        <FigureRow label="Income" paise={s.income} kind="income" onPress={drill('income')} testID="rep-income" />
        <FigureRow label="Expenses" paise={s.expenses} kind="expense" onPress={drill('expenses')} testID="rep-expenses" />
        <FigureRow label="Net cash flow" paise={s.netCashFlow} kind="balance" strong onPress={drill('net')} testID="rep-net" />
        {statement && s.otherMovements !== 0 && (
          <>
            <FigureRow
              label="Other money movements"
              caption={showOther ? undefined : 'Not income or spending.'}
              paise={s.otherMovements}
              kind="balance"
              onPress={drill('other')}
            />
            <Pressable onPress={() => setShowOther((x) => !x)} accessibilityRole="button" accessibilityLabel={showOther ? 'Hide details' : 'Show details'} style={{ minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', gap: SPACE.xs }}>
              <Icon name={showOther ? 'chevron.up' : 'chevron.down'} size={12} color={colors.accent} />
              <AppText variant="caption" tone="accent">{showOther ? 'Hide details' : 'What are these?'}</AppText>
            </Pressable>
            {showOther &&
              (Object.entries(s.otherBreakdown) as [OtherBucket, number][]).map(([b, val]) => (
                <View key={b} style={{ paddingLeft: SPACE.lg }}>
                  <FigureRow label={BUCKET_LABEL[b]} paise={val} kind="balance" onPress={drill(`other:${b}`)} />
                </View>
              ))}
          </>
        )}
        {statement && (
          <>
            <Divider />
            <FigureRow label="Closing balance" paise={s.closingCombined} kind="balance" strong onPress={drill('closing')} testID="rep-closing" />
          </>
        )}
        <Pressable
          onPress={() => setStatement((x) => !x)}
          accessibilityRole="button"
          testID="rep-statement"
          style={{ minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', gap: SPACE.xs }}
        >
          <Icon name={statement ? 'chevron.up' : 'chevron.down'} size={12} color={colors.accent} />
          <AppText variant="caption" tone="accent">{statement ? 'Hide opening and closing balance' : 'Show opening and closing balance'}</AppText>
        </Pressable>
      </Card>
      <AppText variant="caption" tone="secondary" style={{ marginTop: SPACE.sm }}>
        {`${s.transactionCount} transaction${s.transactionCount === 1 ? '' : 's'}`}
      </AppText>

      {v.budgets.length > 0 && (
        <>
          <SectionHeader title={v.isCurrent ? 'Budget vs actual so far' : 'Budget vs actual'} />
          <Card style={{ gap: SPACE.md }}>
            {v.budgets.map((l) => {
              const status = budgetStatusText(l, v.isCurrent ? 'current' : 'past');
              return (
                <Pressable
                  key={l.key}
                  onPress={drill(`budget:${l.key}`)}
                  accessibilityRole="button"
                  accessibilityLabel={`${l.name}: spent ${spokenAmount(l.spent)} of ${spokenAmount(l.amount)}, ${status.text}`}
                  style={({ pressed }) => ({ gap: SPACE.xs, minHeight: TOUCH, justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}
                >
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: SPACE.sm }}>
                    <AppText variant="callout" style={{ flex: 1 }} numberOfLines={1}>{l.name}</AppText>
                    <AppText variant="callout" tone="secondary" tabular>{`${formatINR(l.spent)} of ${formatINR(l.amount)}`}</AppText>
                  </View>
                  <Bar fraction={l.used} color={l.left < 0 ? colors.warning : (l.color ?? colors.accent)} height={6} />
                  <AppText variant="caption" tone={status.tone}>{`${status.text}${l.left < 0 ? ' ⚠' : ''}`}</AppText>
                </Pressable>
              );
            })}
          </Card>
        </>
      )}

      {classTotal > 0 && (
        <>
          <SectionHeader title="Essential vs non-essential" />
          <Card style={{ gap: SPACE.sm }}>
            <View style={{ flexDirection: 'row', height: 10, borderRadius: RADIUS.pill, overflow: 'hidden', backgroundColor: colors.surfaceSunken }} accessible={false}>
              <View style={{ flex: Math.max(0, sc.essential), backgroundColor: colors.accent }} />
              <View style={{ flex: Math.max(0, sc.non_essential), backgroundColor: colors.textTertiary }} />
            </View>
            <FigureRow label={`Essential · ${Math.round((sc.essential / classTotal) * 100)}%`} paise={sc.essential} onPress={drill('essential')} />
            <FigureRow label={`Non-essential · ${Math.round((sc.non_essential / classTotal) * 100)}%`} paise={sc.non_essential} onPress={drill('non_essential')} />
            {sc.refunds !== 0 && <FigureRow label="Refunds (reduce spending)" paise={sc.refunds} onPress={drill('refunds')} />}
          </Card>
        </>
      )}

      {s.expenses !== 0 && (
        <>
          <SectionHeader title="Daily spending" />
          <Card style={{ gap: SPACE.sm }}>
            <View style={{ height: 120, flexDirection: 'row', alignItems: 'flex-end' }}>
              {r.daily.map((d) => {
                const isTop = r.highestDay?.date === d.date;
                return (
                  <Pressable
                    key={d.date}
                    disabled={d.expenses === 0}
                    onPress={drill(`day:${d.date}`)}
                    accessibilityRole="button"
                    accessibilityLabel={`${new Date(`${d.date}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'long' })}, spent ${spokenAmount(d.expenses)}`}
                    style={{ flex: 1, height: '100%', justifyContent: 'flex-end', paddingHorizontal: 1 }}
                  >
                    <View style={{ height: `${Math.max(0, d.expenses / maxDay) * 100}%`, minHeight: d.expenses > 0 ? 2 : 0, borderTopLeftRadius: 2, borderTopRightRadius: 2, backgroundColor: isTop ? colors.warning : colors.accent }} />
                  </Pressable>
                );
              })}
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <AppText variant="caption" tone="tertiary">{r.period.start.slice(8).replace(/^0/, '')}</AppText>
              <AppText variant="caption" tone="tertiary">{r.period.end.slice(8).replace(/^0/, '')}</AppText>
            </View>
            {/* An average isn't a sum of rows, so it shows its working instead of a drill-down. */}
            <FigureRow label="Average per day" caption={`${formatINR(s.expenses)} ÷ ${r.daysCounted} days${v.isCurrent ? ' so far' : ''}`} paise={r.averageDaily} />
            {r.highestDay && (
              <FigureRow
                label={`Highest · ${new Date(`${r.highestDay.date}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}`}
                paise={r.highestDay.expenses}
                onPress={drill(`day:${r.highestDay.date}`)}
              />
            )}
          </Card>
        </>
      )}

      {largest.length > 0 && (
        <>
          <SectionHeader title="Largest" />
          <Card style={{ paddingVertical: SPACE.xs }}>
            {largest.map((l) => (
              <TxListRow key={l.tx.id} row={l.row!} />
            ))}
          </Card>
        </>
      )}

      {v.accounts.length > 0 && (
        <>
          <SectionHeader title="Accounts" />
          <Card style={{ gap: SPACE.xs }}>
            {v.accounts.map((a, i) => (
              <View key={a.id} style={{ gap: SPACE.xs }}>
                {i > 0 && <Divider />}
                <AppText variant="bodyStrong" style={{ marginTop: SPACE.xs }}>
                  {a.name}
                </AppText>
                {a.history_of && (
                  <AppText variant="caption" tone="secondary">Imported history · not part of your combined balance</AppText>
                )}
                <FigureRow label="Opening" paise={a.opening} kind="balance" onPress={drill(`acc-open:${a.id}`)} />
                {(['income', 'expenses', 'transfersIn', 'transfersOut', 'other'] as const).map((flow) => {
                  const val = s.accounts.find((x) => x.accountId === a.id)![flow];
                  if (val === 0) return null;
                  const label = { income: 'Income', expenses: 'Paid out', transfersIn: 'Transfers in', transfersOut: 'Transfers out', other: 'Other movements' }[flow];
                  const kind = flow === 'income' || flow === 'transfersIn' ? 'income' : flow === 'other' ? 'balance' : 'expense';
                  return <FigureRow key={flow} label={label} paise={val} kind={kind} onPress={drill(`acc-${flow}:${a.id}`)} />;
                })}
                <FigureRow label="Closing" paise={a.closing} kind="balance" strong onPress={drill(`acc-close:${a.id}`)} />
              </View>
            ))}
          </Card>
        </>
      )}

      <Button
        title={`${monthLabel(r.period.start, { short: true })} recap`}
        variant="ghost"
        icon="sparkles"
        onPress={() => router.push({ pathname: '/recap', params: { key: r.period.key } })}
        style={{ marginTop: SPACE.xl }}
      />
      <Button
        title={`Export ${monthLabel(r.period.start, { short: true })} to Excel`}
        variant="secondary"
        icon="tablecells"
        onPress={() => router.push({ pathname: '/export', params: { key: r.period.key } })}
        style={{ marginTop: SPACE.sm }}
      />
    </View>
  );
}
