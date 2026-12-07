import Constants from 'expo-constants';
import { router } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { useRef } from 'react';
import { Alert, Pressable, View } from 'react-native';

import { AppText, Card, Chip, Divider, Icon, ListRow, ROW_INSET, Screen, SectionHeader } from '../design/components';
import { Avatar } from '../design/hero';
import type { ThemePreference } from '../design/ThemeProvider';
import { useTheme } from '../design/ThemeProvider';
import { ACCENTS, SPACE, TOUCH, type AccentName } from '../design/tokens';
import { formatINR } from '../domain/money';
import { localToday, periodFor } from '../domain/period';
import { SpendingAccountsCard } from '../features/plan/SpendingAccountsCard';
import { LockSettingsCard } from '../features/lock/LockSettingsCard';
import { NotificationSettings } from '../features/notify/NotificationSettings';
import { effectiveTotalBudget } from '../services/budgetService';
import { startDay } from '../services/ledgerQueries';
import { getSetting, setSetting } from '../services/setupService';
import { enterDemo, getCtx, useLiveQuery } from '../state/appDb';
import { requestExitDemo, useDataSet } from '../state/dataSet';
import { showToast } from '../state/toast';

const THEMES: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'amoled', label: 'Black' },
];

export default function Settings() {
  const theme = useTheme();
  const pref = useLiveQuery((db) => getSetting<ThemePreference>(db, 'theme', 'system'));
  const budget = useLiveQuery((db) => effectiveTotalBudget(db, periodFor(localToday(), startDay(db)).key));
  const demo = useDataSet() === 'demo';
  const name = useLiveQuery((db) => getSetting<string>(db, 'display_name', ''));
  const developer = useLiveQuery((db) => getSetting<boolean>(db, 'developer_rows', false));
  const versionTaps = useRef({ count: 0, at: 0 });
  const tapVersion = () => {
    const now = Date.now();
    const t = versionTaps.current;
    t.count = now - t.at < 1500 ? t.count + 1 : 1; // taps in quick succession
    t.at = now;
    if (t.count < 7) return;
    t.count = 0;
    setSetting(getCtx().db, 'developer_rows', !developer);
    showToast(developer ? 'Developer checks hidden' : 'Developer checks shown');
  };

  const rename = () =>
    Alert.prompt(
      'Your name',
      'Shown in Home’s greeting and on your month recap.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Save', onPress: (text?: string) => setSetting(getCtx().db, 'display_name', (text ?? '').trim().slice(0, 40)) },
      ],
      'plain-text',
      name,
    );

  const tryDemo = () => {
    enterDemo();
    router.dismissAll();
    showToast('Demo data: three months of a student’s spending');
  };

  return (
    <Screen
      modal
      title="Settings"
      headerRight={
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Done" style={{ width: TOUCH, height: TOUCH, alignItems: 'flex-end', justifyContent: 'center' }}>
          <AppText variant="bodyStrong" tone="accent">Done</AppText>
        </Pressable>
      }
    >
      <Card onPress={rename} accessibilityLabel={`${name || 'Add your name'}. Change your name`} style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.lg }}>
        <Avatar name={name} size={60} />
        <View style={{ flex: 1 }}>
          <AppText variant="heading" numberOfLines={1}>{name || 'Add your name'}</AppText>
          <AppText variant="caption" tone="secondary">Stays on this iPhone</AppText>
        </View>
        <Icon name="chevron.right" size={13} color={theme.colors.textTertiary} weight="semibold" />
      </Card>

      <SectionHeader title="Appearance" />
      <Card style={{ gap: SPACE.md }}>
        <View style={{ gap: SPACE.sm }}>
          <AppText variant="label" tone="secondary">Colour</AppText>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm }}>
            {(Object.keys(ACCENTS) as AccentName[]).map((accent) => {
              const a = ACCENTS[accent];
              const selected = theme.accentName === accent;
              const swatch = theme.isDark ? a.dark : a.light;
              return (
                <Pressable
                  key={accent}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setSetting(getCtx().db, 'accent', accent);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`${a.label} accent`}
                  accessibilityState={{ selected }}
                  testID={`accent-${accent}`}
                  // The ring is the selection mark, together with the tick.
                  style={{ width: TOUCH, height: TOUCH, borderRadius: TOUCH / 2, alignItems: 'center', justifyContent: 'center', borderWidth: 2.5, borderColor: selected ? swatch : 'transparent' }}
                >
                  <View style={{ width: TOUCH - 12, height: TOUCH - 12, borderRadius: TOUCH / 2, backgroundColor: swatch, alignItems: 'center', justifyContent: 'center' }}>
                    {selected && <Icon name="checkmark" size={15} color={theme.isDark ? a.onDark : a.onLight} weight="bold" />}
                  </View>
                </Pressable>
              );
            })}
          </View>
        </View>
        <Divider />
        <View style={{ gap: SPACE.sm }}>
          <AppText variant="label" tone="secondary">Theme</AppText>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm }}>
            {THEMES.map((t) => (
              <Chip key={t.value} label={t.label} selected={pref === t.value} onPress={() => setSetting(getCtx().db, 'theme', t.value)} />
            ))}
          </View>
        </View>
        <Divider />
        <ListRow title="Edit Home" icon="square.grid.2x2.fill" tint="indigo" onPress={() => router.push('/edit-home')} />
      </Card>

      <SectionHeader title="Budget" />
      <Card style={{ paddingVertical: SPACE.xs }}>
        <ListRow
          title="Budgets"
          caption={`${budget != null ? `${formatINR(budget)} a month` : 'Not set'}`}
          icon="target"
          tint="red"
          onPress={() => router.push('/budget-edit')}
        />
      </Card>

      <SectionHeader title="Spending accounts" />
      <SpendingAccountsCard />

      <SectionHeader title="Money" />
      <Card style={{ paddingVertical: SPACE.xs }}>
        <ListRow title="People & money owed" icon="person.2.fill" tint="blue" onPress={() => router.push('/people')} />
        <Divider inset={ROW_INSET} />
        <ListRow title="Recurring payments & subscriptions" icon="arrow.triangle.2.circlepath" tint="purple" onPress={() => router.push('/recurring')} />
      </Card>

      <SectionHeader title="Notifications" />
      <NotificationSettings />

      <SectionHeader title="Privacy & security" />
      <LockSettingsCard />

      <SectionHeader title="Your data" />
      <Card style={{ paddingVertical: SPACE.xs }}>
        <ListRow title="Backup & restore" icon="externaldrive.fill.badge.checkmark" tint="green" onPress={() => router.push('/backup')} />
        <Divider inset={ROW_INSET} />
        <ListRow title="Close a month" icon="checkmark.seal.fill" tint="teal" onPress={() => router.push('/close')} />
        <Divider inset={ROW_INSET} />
        <ListRow title="Verify my data" icon="checkmark.shield.fill" tint="blue" onPress={() => router.push('/verify')} />
        <Divider inset={ROW_INSET} />
        <ListRow title="Export to Excel" icon="tablecells.fill" tint="green" onPress={() => router.push('/export')} />
        <Divider inset={ROW_INSET} />
        <ListRow title="Import from a spreadsheet" icon="square.and.arrow.down.fill" tint="orange" onPress={() => router.push('/import')} />
        <Divider inset={ROW_INSET} />
        <ListRow title="Recently deleted" icon="trash.fill" tint="gray" onPress={() => router.push('/deleted')} />
      </Card>

      <SectionHeader title="About" />
      <Card style={{ paddingVertical: SPACE.xs }}>
        <ListRow
          title={demo ? 'Exit the demo' : 'Try the demo'}
          caption={demo ? 'Back to your own data' : 'Sample data; yours isn’t touched'}
          icon="theatermasks.fill"
          tint="pink"
          onPress={demo ? requestExitDemo : tryDemo}
          testID="demo-toggle"
        />
        <Divider inset={ROW_INSET} />
        {/* Seven taps on Version show (or hide) the developer checks, which mean nothing to most people. */}
        <Pressable onPress={tapVersion} testID="settings-version">
          <ListRow title="Version" icon="info.circle.fill" tint="gray" value={Constants.expoConfig?.version ?? '—'} />
        </Pressable>
        {developer && (
          <>
            <Divider inset={ROW_INSET} />
            <ListRow title="Device check (diagnostics)" icon="stethoscope" tint="gray" onPress={() => router.push('/dev/device-check')} />
            <Divider inset={ROW_INSET} />
            <ListRow title="Performance check" icon="gauge.with.dots.needle.67percent" tint="gray" onPress={() => router.push('/dev/perf')} />
          </>
        )}
      </Card>
    </Screen>
  );
}
