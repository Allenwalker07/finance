/** Settings › Notifications: turn reminders on (asks iOS once), and choose which and when. */
import { useEffect, useState } from 'react';
import { Linking, Pressable, Switch, View } from 'react-native';

import { AppText, Card, Chip, Divider } from '../../design/components';
import { useTheme } from '../../design/ThemeProvider';
import { SPACE, TOUCH } from '../../design/tokens';
import type { NotifySettings } from '../../domain/notify';
import { getNotifySettings, setNotifySettings } from '../../services/notifyQueries';
import { getCtx, useLiveQuery } from '../../state/appDb';
import { notificationPermission, requestNotificationPermission, rescheduleNotifications } from './scheduler';

const TIMES = [
  { label: '8 pm', hour: 20, minute: 0 },
  { label: '9 pm', hour: 21, minute: 0 },
  { label: '9:30 pm', hour: 21, minute: 30 },
  { label: '10 pm', hour: 22, minute: 0 },
];

export function NotificationSettings() {
  const { colors } = useTheme();
  const s = useLiveQuery((db) => getNotifySettings(db));
  const [permission, setPermission] = useState<'granted' | 'denied' | 'undetermined' | null>(null);
  useEffect(() => {
    void notificationPermission().then(setPermission);
  }, []);

  const save = (next: NotifySettings) => {
    setNotifySettings(getCtx(), next);
    void rescheduleNotifications();
  };
  const toggleAll = async (on: boolean) => {
    if (on && permission !== 'granted') {
      const granted = await requestNotificationPermission();
      setPermission(granted ? 'granted' : 'denied');
      if (!granted) return;
    }
    save({ ...s, enabled: on });
  };

  const row = (label: string, hint: string, value: boolean, onChange: (v: boolean) => void, testID: string) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.md }}>
      <View style={{ flex: 1 }}>
        <AppText variant="body">{label}</AppText>
        <AppText variant="caption" tone="secondary">{hint}</AppText>
      </View>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: colors.accent }} accessibilityLabel={label} testID={testID} />
    </View>
  );

  return (
    <Card style={{ gap: SPACE.md }}>
      {row('Reminders', 'From this phone only; nothing is sent anywhere.', s.enabled && permission !== 'denied', (on) => void toggleAll(on), 'notify-enabled')}
      {permission === 'denied' && (
        <Pressable onPress={() => void Linking.openSettings()} accessibilityRole="button" style={{ minHeight: TOUCH, justifyContent: 'center' }}>
          <AppText variant="caption" tone="warning">Notifications are off for Finance in iOS Settings. Tap to open Settings and allow them.</AppText>
        </Pressable>
      )}
      {s.enabled && permission === 'granted' && (
        <>
          <Divider />
          {row('Evening nudge', '“Anything to log today?” Skipped on days you’ve logged.', s.daily.on, (on) => save({ ...s, daily: { ...s.daily, on } }), 'notify-daily')}
          {s.daily.on && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm }}>
              {TIMES.map((t) => (
                <Chip key={t.label} label={t.label} selected={s.daily.hour === t.hour && s.daily.minute === t.minute} onPress={() => save({ ...s, daily: { on: true, hour: t.hour, minute: t.minute } })} />
              ))}
            </View>
          )}
          <Divider />
          {row('Sunday check-in', 'Your week, and what’s left per day. 7 pm.', s.weekly.on, (on) => save({ ...s, weekly: { ...s.weekly, on } }), 'notify-weekly')}
          <Divider />
          {row('Month end', 'Time to close the month. 7 pm.', s.monthEnd.on, (on) => save({ ...s, monthEnd: { ...s.monthEnd, on } }), 'notify-month-end')}
          <Divider />
          {row('Bills due', 'The morning a recurring payment is due. 9 am.', s.bills.on, (on) => save({ ...s, bills: { ...s.bills, on } }), 'notify-bills')}
          <AppText variant="caption" tone="secondary">Budget alerts show in the app as you save.</AppText>
        </>
      )}
    </Card>
  );
}
