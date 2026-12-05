import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';

import { chartColor, LegendLine, PieChart, WeekBars } from '../../design/charts';
import { useLargeText } from '../../design/a11y';
import { AddButton, AppText, Button, Card, Divider, FigureRow, Icon, IconTile, Money, ROW_INSET, Screen, SectionHeader, spokenAmount, StatTile } from '../../design/components';
import { Avatar, HERO_RING_INNER_OPACITY, HeroCard, HeroRings } from '../../design/hero';
import { useTheme } from '../../design/ThemeProvider';
import { HERO_PANEL, HERO_TRACK, ON_HERO, ON_HERO_MUTED, RADIUS, SPACE, TOUCH, type TintName } from '../../design/tokens';
import { percentText, pieSlices } from '../../domain/chart';
import { formatINR } from '../../domain/money';
import { signingStatus, whenText } from '../../domain/signing';
import { addDays, daysElapsedInclusive, localToday, periodLength, type Period } from '../../domain/period';
import { aheadOfPace, alertText, percent, safeToSpendView } from '../../features/plan/format';
import { ruleName } from '../../features/recurring/format';
import { installedProfileExpiry } from '../../features/signing/profile';
import { handlePendingHomeAction } from '../../features/homeActions/handle';
import { autoPerfRequested, markHomeReady } from '../../features/perf/startup';
import { lowBalanceText } from '../../features/lowBalance/format';
import { homeFigures } from '../../features/reports/figureMap';
import { openDrill } from '../../features/reports/openDrill';
import { TxListRow } from '../../features/transactions/TxListRow';
import { getHomeSummary, type HomeSummary, type HomeWidget } from '../../services/homeQueries';
import { snoozeClose } from '../../services/periodService';
import { setSetting } from '../../services/setupService';
import { getCtx, useLiveQuery } from '../../state/appDb';
import { TabPage } from '../../features/nav/TabPage';

const ACCOUNT_ICONS: Record<string, string> = {
  bank: 'building.columns',
  cash: 'banknote',
  wallet: 'wallet.bifold',
  savings: 'banknote.fill',
  credit: 'creditcard',
  other: 'circle.grid.2x2',
};

const ACCOUNT_TINTS: Record<string, TintName> = {
  bank: 'blue',
  cash: 'green',
  wallet: 'orange',
  savings: 'indigo',
  credit: 'pink',
  other: 'gray',
};

function greetingPart() {
  const h = new Date().getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

/** Whole days since an instant; display only, so it reads the clock directly. */
function daysSince(iso: string): number {
  return Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);
}

function ago(iso: string): string {
  const days = daysSince(iso);
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`;
}

export default function Home() {
  const today = localToday();
  const h = useLiveQuery((db) => getHomeSummary(db, today), [today]);
  const { colors } = useTheme();
  const large = useLargeText();
  const [slice, setSlice] = useState<string | null>(null); // the donut slice picked on "Where it went"
  const fig = new Map(homeFigures(h).map((f) => [f.key, f.figure]));
  const drill = (key: string) => () => openDrill(fig.get(key)!);
  const monthName = new Date(`${h.period.start}T00:00:00`).toLocaleDateString('en-IN', { month: 'long' });
  const day = daysElapsedInclusive(today, h.period);
  const len = periodLength(h.period);
  const elapsed = day / len;
  const b = h.budget;
  const over = !!b && b.left < 0;
  const ahead = !!b && aheadOfPace(b, elapsed);
  const safe = safeToSpendView(h.spending, b, (id) => h.accounts.find((a) => a.id === id)?.name);
  const hideSafe = h.privacy && safe?.source === 'accounts'; // it's worked out from a balance, so "Hide balances" hides it too

  // First frame of Home: a quick action that cold-started the app can now open its screen.
  useEffect(
    () =>
      markHomeReady(() => {
        if (autoPerfRequested()) router.push({ pathname: '/dev/perf', params: { auto: '1' } });
        else handlePendingHomeAction();
      }),
    [],
  );

  const widgets: Record<HomeWidget, () => React.ReactNode> = {
    accounts: () => (
      <>
        <SectionHeader title="Accounts" />
        <Card style={{ paddingVertical: SPACE.xs }}>
          {h.accounts.map((a, i) => (
            <View key={a.id}>
              {i > 0 && <Divider inset={ROW_INSET} />}
              <Pressable
                onPress={() => router.push({ pathname: '/account/[id]', params: { id: a.id } })}
                accessibilityRole="button"
                accessibilityLabel={`${a.name}, balance ${h.privacy ? 'hidden' : spokenAmount(a.balance)}${a.min_balance > 0 && a.balance < a.min_balance ? ', below its minimum balance' : ''}`}
                style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: SPACE.md, minHeight: TOUCH + SPACE.md, opacity: pressed ? 0.55 : 1 })}
              >
                <IconTile name={ACCOUNT_ICONS[a.type] ?? 'circle'} tint={ACCOUNT_TINTS[a.type] ?? 'gray'} />
                <View style={{ flex: 1 }}>
                  <AppText variant="body" numberOfLines={1}>
                    {a.name}
                  </AppText>
                  {a.min_balance > 0 && a.balance < a.min_balance && (
                    <AppText variant="caption" tone="warning" numberOfLines={1}>{`⚠ Below ${formatINR(a.min_balance)} minimum`}</AppText>
                  )}
                </View>
                <Money paise={a.balance} kind="balance" variant="bodyStrong" hidden={h.privacy} />
                <Icon name="chevron.right" size={13} color={colors.textTertiary} weight="semibold" />
              </Pressable>
            </View>
          ))}
        </Card>
      </>
    ),
    month: () => (
      <>
        <SectionHeader title={`${monthName} so far`} />
        <View style={{ gap: SPACE.sm }}>
          {/* Side by side; stacked at the largest text sizes so neither amount is squeezed. */}
          <View style={{ flexDirection: large ? 'column' : 'row', gap: SPACE.sm }}>
            <StatTile label="Income" icon="arrow.down.left" paise={h.income} kind="income" onPress={drill('income')} testID="home-income" />
            <StatTile label="Expenses" icon="arrow.up.right" paise={h.expenses} kind="expense" onPress={drill('expenses')} testID="home-expenses" />
          </View>
          <WeekCard week={h.week} />
          <Card style={{ paddingVertical: SPACE.xs }}>
            <FigureRow label="Net" paise={h.netCashFlow} kind="balance" strong onPress={drill('net')} testID="home-net" />
          </Card>
        </View>
      </>
    ),
    categories: () => {
      if (h.topCategories.length === 0) return null;
      const pie = pieSlices(h.topCategories.map((c, i) => ({ key: `cat:${i}`, amount: c.amount })));
      // Chart colours by size (largest first), the same in the pie and the list; a refund line has no slice.
      const rank = new Map(pie.slices.map((x, n) => [x.key, n]));
      const colorOf = (i: number) => (rank.has(`cat:${i}`) ? chartColor(rank.get(`cat:${i}`)!, colors.textTertiary) : colors.income);
      const pct = new Map(pie.slices.map((x) => [x.key, percentText(x.tenths)]));
      return (
        <>
          <SectionHeader title={`Where it went · ${monthName} so far`} action={<ReportsLink />} />
          <Card style={{ gap: SPACE.sm }}>
            {pie.slices.length > 0 && (
              <PieChart
                total={pie.total}
                caption={pie.leftOut > 0 ? 'spent, before refunds' : 'spent'}
                selected={slice}
                onSelect={setSlice}
                slices={pie.slices.map((x) => {
                  const i = Number(x.key.slice(4));
                  const c = h.topCategories[i];
                  return { ...x, color: colorOf(i), label: c.name, icon: c.icon, onPress: drill(x.key) };
                })}
              />
            )}
            {h.topCategories.map((c, i) => (
              <Pressable
                key={`${c.categoryId}-${i}`}
                onPress={drill(`cat:${i}`)}
                accessibilityRole="button"
                accessibilityLabel={`${c.name}, ${spokenAmount(c.amount)}${pct.has(`cat:${i}`) ? `, ${pct.get(`cat:${i}`)}` : ''}`}
                style={({ pressed }) => [{ minHeight: TOUCH, justifyContent: 'center', opacity: pressed ? 0.6 : 1 }, LEGEND_ROW, slice === `cat:${i}` && { backgroundColor: colors.surfaceSunken }]}
              >
                <LegendLine
                  marker={
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm }}>
                      <View style={{ width: 12, height: 12, borderRadius: 6, backgroundColor: colorOf(i) }} />
                      <Icon name={c.icon ?? 'circle'} size={18} color={colorOf(i)} />
                    </View>
                  }
                  label={c.name}
                  percent={pct.get(`cat:${i}`) ?? null}
                  amount={c.amount}
                />
              </Pressable>
            ))}
            {pie.leftOut > 0 && (
              <AppText variant="caption" tone="secondary">{`Refunds (${formatINR(pie.leftOut)}) aren’t a slice of the chart.`}</AppText>
            )}
          </Card>
        </>
      );
    },
    owed: () =>
      h.owed.people === 0 ? null : (
        <>
          <SectionHeader title="Money owed" />
          <Card onPress={() => router.push('/people')} accessibilityLabel={`People. Owed to you ${spokenAmount(h.owed.owedToMe)}, you owe ${spokenAmount(h.owed.iOwe)}`} style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.lg }}>
            <View style={{ flex: 1, gap: 2 }}>
              <AppText variant="caption" tone="secondary">Owed to you</AppText>
              <Money paise={h.owed.owedToMe} variant="bodyStrong" />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <AppText variant="caption" tone="secondary">You owe</AppText>
              <Money paise={h.owed.iOwe} variant="bodyStrong" />
            </View>
            <Icon name="chevron.right" size={14} color={colors.textTertiary} />
          </Card>
        </>
      ),
    upcoming: () =>
      h.upcoming.length === 0 ? null : (
        <>
          <SectionHeader title="Coming up" />
          <Card onPress={() => router.push('/recurring')} accessibilityLabel={`Coming up: ${h.upcoming.map((u) => `${ruleName(u.rule)} ${spokenAmount(u.rule.template.amount)} on ${u.due}`).join(', ')}`} style={{ gap: SPACE.xs }}>
            {h.upcoming.map((u) => (
              <View key={`${u.rule.id}-${u.due}`} style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: 32 }}>
                <AppText variant="caption" tone="secondary" style={{ width: 64 }}>{new Date(`${u.due}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</AppText>
                <AppText variant="callout" style={{ flex: 1 }} numberOfLines={1}>{ruleName(u.rule)}</AppText>
                <Money paise={u.rule.template.amount} variant="callout" />
              </View>
            ))}
          </Card>
        </>
      ),
    recent: () =>
      h.recent.length === 0 ? null : (
        <>
          <SectionHeader
            title="Recent"
            action={
              <Pressable onPress={() => router.push('/activity')} accessibilityRole="button" style={{ minHeight: TOUCH, justifyContent: 'center' }}>
                <AppText variant="label" tone="accent">See all</AppText>
              </Pressable>
            }
          />
          <Card style={{ paddingVertical: SPACE.xs }}>
            {h.recent.map((r) => (
              <TxListRow key={r.id} row={r} />
            ))}
          </Card>
        </>
      ),
    backup: () => <BackupCard h={h} />,
  };

  return (
    <View style={{ flex: 1 }}>
      <TabPage route="/">
        <Screen
          header={
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.md }}>
              <View style={{ flex: 1 }}>
                <AppText variant="eyebrow" tone="secondary">
                  {`${new Date(`${today}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long' })}`.toUpperCase()}
                </AppText>
                {/* One element for VoiceOver: "Good evening, Alex". */}
                <View accessible accessibilityRole="header" accessibilityLabel={h.displayName ? `${greetingPart()}, ${h.displayName}` : greetingPart()}>
                  {h.displayName ? (
                    <>
                      <AppText variant="heading" tone="secondary" style={{ marginTop: SPACE.xs }}>{`${greetingPart()},`}</AppText>
                      <AppText variant="title" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>{h.displayName}</AppText>
                    </>
                  ) : (
                    <AppText variant="title" style={{ marginTop: SPACE.xs }}>{greetingPart()}</AppText>
                  )}
                </View>
              </View>
              <Pressable
                onPress={() => router.push('/settings')}
                accessibilityRole="button"
                accessibilityLabel="Settings"
                hitSlop={4}
                style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
              >
                <Avatar name={h.displayName} size={TOUCH} />
              </Pressable>
            </View>
          }
        >
          {/* Hero: today's picture, on the accent gradient */}
          <HeroCard style={{ gap: SPACE.md }}>
            <View>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <AppText variant="label" tone="onHeroMuted">
                  Combined balance
                </AppText>
                <Pressable
                  onPress={() => setSetting(getCtx().db, 'privacy_mode', !h.privacy)}
                  accessibilityRole="button"
                  accessibilityLabel={h.privacy ? 'Show balances' : 'Hide balances'}
                  testID="privacy-toggle"
                  style={{ width: TOUCH, height: TOUCH, alignItems: 'flex-end', justifyContent: 'center', marginVertical: -SPACE.md }}
                >
                  <Icon name={h.privacy ? 'eye.slash.fill' : 'eye.fill'} size={20} color={HERO_ICON} />
                </Pressable>
              </View>
              <Pressable onPress={drill('combined')} accessibilityRole="button" accessibilityHint="Shows the transactions behind this amount" testID="home-combined">
                <Money paise={h.combined} kind="balance" variant="hero" hidden={h.privacy} countUp onHero />
              </Pressable>
              {h.belowMinimum.length > 0 ? (
                h.belowMinimum.map((m) => (
                  <AppText key={m.name} variant="caption" tone="onHero" testID="home-below-minimum">
                    {h.privacy ? `⚠ ${m.name} is below its minimum balance` : `⚠ ${m.name} is ${formatINR(m.short)} below its ${formatINR(m.minBalance)} minimum`}
                  </AppText>
                ))
              ) : h.minimums > 0 && !h.privacy ? (
                <AppText variant="caption" tone="onHeroMuted" testID="home-minimums">{`After ${formatINR(h.minimums)} minimum balance`}</AppText>
              ) : null}
              {h.lowBalance.map((w) => (
                <Pressable
                  key={w.accountId}
                  onPress={() => router.push({ pathname: '/account/[id]', params: { id: w.accountId } })}
                  accessibilityRole="button"
                  accessibilityHint="Opens the account"
                  testID="home-low-balance"
                >
                  <AppText variant="caption" tone="onHero">{lowBalanceText(w, today, addDays(today, 1), h.privacy)}</AppText>
                </Pressable>
              ))}
            </View>

            {/* The month at a glance: rings instead of bars. Outer = budget used, inner = month gone. */}
            {b ? (
              <Pressable
                onPress={drill(`budget:${b.key}`)}
                accessibilityRole="button"
                accessibilityLabel={`Spent ${spokenAmount(b.spent)} of ${spokenAmount(b.amount)} budget, ${percent(b.used)}${over ? ', over budget' : ahead ? ', ahead of pace' : ''}. ${monthName}, day ${day} of ${len}`}
                style={({ pressed }) => ({ flexDirection: large ? 'column' : 'row', alignItems: large ? 'flex-start' : 'center', gap: SPACE.lg, opacity: pressed ? 0.75 : 1 })}
              >
                <HeroRings outer={b.used} inner={elapsed} center={percent(b.used)} />
                <View style={{ flex: large ? undefined : 1, gap: SPACE.sm }}>
                  <View>
                    {/* On the gradient the ⚠ and the words carry the warning, not a colour. */}
                    <AppText variant="heading" tone="onHero" tabular numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>
                      {over ? `${formatINR(-b.left)} over ⚠` : `${formatINR(b.left)} left`}
                    </AppText>
                    <AppText variant="caption" tone="onHeroMuted" tabular>{`of your ${formatINR(b.amount)} budget`}</AppText>
                  </View>
                  <View style={{ gap: 2 }}>
                    <RingLegend text={`Spent ${formatINR(b.spent)}${ahead ? ' · ahead of pace ⚠' : ''}`} strong={ahead} />
                    <RingLegend text={`${monthName} · day ${day} of ${len}`} inner />
                  </View>
                </View>
              </Pressable>
            ) : (
              <View accessible accessibilityLabel={`${monthName}, day ${day} of ${len}`} style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.lg }}>
                <HeroRings outer={elapsed} center={String(day)} size={72} />
                <View style={{ flex: 1 }}>
                  <AppText variant="heading" tone="onHero">{monthName}</AppText>
                  <AppText variant="caption" tone="onHeroMuted">{`Day ${day} of ${len} · ${len - day === 0 ? 'last day' : `${len - day} to go`}`}</AppText>
                </View>
              </View>
            )}
            {safe ? (
              <Pressable
                onPress={() => router.push('/plan-explain')}
                accessibilityRole="button"
                accessibilityLabel={
                  hideSafe ? 'Safe to spend today, hidden' : safe.safeToday < 0 ? `${spokenAmount(-safe.safeToday)} over today. ${safe.caption}` : `Safe to spend today, ${spokenAmount(safe.safeToday)}. ${safe.caption}`
                }
                accessibilityHint="Shows how it is worked out"
                testID="home-safe-today"
                style={({ pressed }) => [HERO_PANEL_STYLE, { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: SPACE.md, minHeight: TOUCH + SPACE.md, opacity: pressed ? 0.75 : 1 }]}
              >
                <View style={{ flex: 1 }}>
                  <AppText variant="label" tone="onHero">Safe to spend today</AppText>
                  <AppText variant="caption" tone="onHeroMuted">{hideSafe ? 'From your spending accounts' : `${safe.tone === 'warning' ? '⚠ ' : ''}${safe.caption}`}</AppText>
                </View>
                {safe.safeToday < 0 && !hideSafe ? (
                  <AppText variant="heading" tone="onHero" tabular>{`${formatINR(-safe.safeToday)} over`}</AppText>
                ) : (
                  <Money paise={safe.safeToday} variant="heading" hidden={hideSafe} onHero />
                )}
                <Icon name="chevron.right" size={12} color={HERO_ICON} weight="semibold" />
              </Pressable>
            ) : (
              !b && (
                <Pressable onPress={() => router.push('/budget-edit')} accessibilityRole="button" style={({ pressed }) => [HERO_PANEL_STYLE, { minHeight: TOUCH + SPACE.sm, flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, opacity: pressed ? 0.75 : 1 }]}>
                  <AppText variant="callout" tone="onHero" style={{ flex: 1 }}>Set a budget to see what’s safe to spend each day →</AppText>
                </Pressable>
              )
            )}
          </HeroCard>

          {h.alerts.length > 0 && (
            <Card onPress={() => router.push('/plan')} accessibilityLabel={`Budget alerts. ${h.alerts.map(alertText).join('. ')}`} style={{ marginTop: SPACE.md, gap: SPACE.xs }}>
              {h.alerts.map((a) => (
                <View key={a.key} style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm }}>
                  <Icon name="exclamationmark.triangle" size={16} color={colors.warning} />
                  <AppText variant="callout" tone="warning" style={{ flex: 1 }}>{alertText(a)}</AppText>
                </View>
              ))}
            </Card>
          )}

          <SigningBanner />
          {h.closeCandidate && <CloseCard period={h.closeCandidate} />}
          {h.dueReminders.length > 0 && (
            <Card onPress={() => router.push('/recurring')} accessibilityLabel={`${h.dueReminders.length} recurring payment${h.dueReminders.length === 1 ? '' : 's'} to confirm`} style={{ marginTop: SPACE.md, flexDirection: 'row', alignItems: 'center', gap: SPACE.md }}>
              <IconTile name="bell.badge.fill" tint="orange" size={40} />
              <View style={{ flex: 1 }}>
                <AppText variant="bodyStrong">{h.dueReminders.length === 1 ? `${ruleName(h.dueReminders[0].rule)} is due` : `${h.dueReminders.length} payments are due`}</AppText>
                <AppText variant="caption" tone="secondary">Tap to record them once paid, or skip.</AppText>
              </View>
              <Icon name="chevron.right" size={14} color={colors.textTertiary} />
            </Card>
          )}

          {h.transactionCount === 0 && (
            <Card onPress={() => router.push('/entry')} accessibilityLabel="Log your first expense" style={{ marginTop: SPACE.md, flexDirection: 'row', alignItems: 'center', gap: SPACE.md }}>
              <IconTile name="square.and.pencil" tint="accent" size={40} />
              <View style={{ flex: 1 }}>
                <AppText variant="bodyStrong">Log your first expense</AppText>
                <AppText variant="caption" tone="secondary">
                  Tap + whenever you spend.
                </AppText>
              </View>
              <Icon name="chevron.right" size={16} color={colors.textTertiary} />
            </Card>
          )}

          {h.widgets.filter((w) => w.visible).map((w) => (
            <View key={w.id}>{widgets[w.id]()}</View>
          ))}

          <Button title="Edit Home" variant="ghost" icon="slider.horizontal.3" onPress={() => router.push('/edit-home')} style={{ marginTop: SPACE.lg }} />
        </Screen>
      </TabPage>
      <AddButton onPress={() => router.push('/entry')} />
    </View>
  );
}

/** Room for the highlight behind the row whose donut slice is selected. */
const LEGEND_ROW = { marginHorizontal: -SPACE.sm, paddingHorizontal: SPACE.sm, borderRadius: RADIUS.sm, borderCurve: 'continuous' as const };
const HERO_ICON = ON_HERO_MUTED;
const HERO_PANEL_STYLE = { backgroundColor: HERO_PANEL, borderRadius: RADIUS.md, borderCurve: 'continuous' as const, paddingHorizontal: SPACE.md, paddingVertical: SPACE.sm, borderWidth: 1, borderColor: HERO_TRACK };

/** The last 7 days of spending as bars; opens those days' expenses. */
function WeekCard({ week }: { week: HomeSummary['week'] }) {
  const { colors } = useTheme();
  if (week.every((d) => d.expenses <= 0)) return null;
  const dayName = (date: string, long?: boolean) => new Date(`${date}T00:00:00`).toLocaleDateString('en-IN', { weekday: long ? 'long' : 'narrow' });
  const top = week.reduce((a, d) => (d.expenses > a.expenses ? d : a));
  return (
    <Card
      onPress={() => openDrill({ kind: 'expenses', start: week[0].date, end: week[week.length - 1].date })}
      accessibilityLabel={`Spending over the last 7 days. Most on ${top.date === week[week.length - 1].date ? 'today' : dayName(top.date, true)}`}
      style={{ gap: SPACE.md }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <AppText variant="label" tone="secondary">Last 7 days</AppText>
        <Icon name="chevron.right" size={13} color={colors.textTertiary} weight="semibold" />
      </View>
      <WeekBars days={week.map((d) => ({ key: d.date, label: dayName(d.date), value: d.expenses }))} />
    </Card>
  );
}

/** One line of the rings' key: a dot in the ring's own white, then the words. */
function RingLegend({ text, inner, strong }: { text: string; inner?: boolean; strong?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm }}>
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: ON_HERO, opacity: inner ? HERO_RING_INNER_OPACITY : 1 }} />
      <AppText variant="caption" tone={strong ? 'onHero' : 'onHeroMuted'} tabular style={{ flex: 1 }}>{text}</AppText>
    </View>
  );
}

function ReportsLink() {
  return (
    <Pressable onPress={() => router.push('/reports')} accessibilityRole="button" style={{ minHeight: TOUCH, justifyContent: 'center' }}>
      <AppText variant="label" tone="accent">Reports</AppText>
    </Pressable>
  );
}

/** From two days before the free signing runs out: a reminder to reinstall from the Mac (data is kept). */
function SigningBanner() {
  const { colors } = useTheme();
  const expiry = installedProfileExpiry();
  if (!expiry) return null;
  const s = signingStatus(expiry, new Date());
  if (!s.warn) return null;
  const when = new Date(s.expiresAt).toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
  return (
    <Card style={{ marginTop: SPACE.md, gap: SPACE.xs }} accessibilityLabel={`Reinstall from your Mac ${whenText(s)}. The free signing ends ${when}.`}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm }}>
        <Icon name="clock.badge.exclamationmark" size={18} color={colors.warning} />
        <AppText variant="bodyStrong" tone="warning" style={{ flex: 1 }}>{`Reinstall from your Mac ${whenText(s)}`}</AppText>
      </View>
      <AppText variant="caption" tone="secondary">
        {`The free Apple signing ends ${when}; after that the app won’t open until it’s reinstalled. Connect the phone and run ./scripts/build-ios.sh. Your data stays. Never delete the app.`}
      </AppText>
    </Card>
  );
}

function CloseCard({ period }: { period: Period }) {
  const month = new Date(`${period.start}T00:00:00`).toLocaleDateString('en-IN', { month: 'long' });
  return (
    <Card style={{ marginTop: SPACE.md, gap: SPACE.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.md }}>
        <IconTile name="checkmark.seal.fill" tint="accent" size={40} />
        <View style={{ flex: 1 }}>
          <AppText variant="bodyStrong">{`Close ${month}`}</AppText>
          <AppText variant="caption" tone="secondary">About 4 minutes.</AppText>
        </View>
      </View>
      <View style={{ flexDirection: 'row', gap: SPACE.sm }}>
        <Button title="Start" onPress={() => router.push({ pathname: '/close', params: { key: period.key } })} style={{ flex: 1 }} />
        <Button title="Not now" variant="ghost" onPress={() => snoozeClose(getCtx().db, period.key)} style={{ flex: 1 }} />
      </View>
    </Card>
  );
}

function BackupCard({ h }: { h: HomeSummary }) {
  const { colors } = useTheme();
  const stale = !h.lastBackupAt || daysSince(h.lastBackupAt) >= 7;
  const text = !h.lastBackupAt
    ? 'No backup yet. If the app is deleted, your data goes with it.'
    : `Last backup ${ago(h.lastBackupAt)} · ${h.lastSharedAt ? `saved off the phone ${ago(h.lastSharedAt)}` : 'not yet saved off the phone'}`;
  return (
    <>
      <SectionHeader title="Backup" />
      <Card onPress={() => router.push('/backup')} accessibilityLabel={`Backup. ${text}`} style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.md }}>
        <IconTile name={stale ? 'exclamationmark.triangle.fill' : 'checkmark.shield.fill'} tint={stale ? 'orange' : 'green'} />
        <AppText variant="callout" tone={stale ? 'warning' : 'secondary'} style={{ flex: 1 }}>
          {text}
        </AppText>
        <Icon name="chevron.right" size={14} color={colors.textTertiary} />
      </Card>
    </>
  );
}
