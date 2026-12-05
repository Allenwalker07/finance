import '../features/perf/startup'; // first, so its clock starts as the bundle starts
import * as Notifications from 'expo-notifications';
import { router, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { AppState, ScrollView, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { ThemeProvider, useTheme } from '../design/ThemeProvider';
import { localToday } from '../domain/period';
import { onHomeAction } from '../../modules/home-actions';
import { maybeAutoBackup } from '../features/backup/files';
import { handlePendingHomeAction } from '../features/homeActions/handle';
import { AppLockGate } from '../features/lock/AppLockGate';
import { handleNotificationResponse, rescheduleNotifications, setupNotifications } from '../features/notify/scheduler';
import { isOnboarded } from '../services/onboardingService';
import { runAutoPost } from '../services/recurringService';
import { purgeExpired } from '../services/trashService';
import { getCtx, onDatabaseChange, showRealData, useLiveQuery } from '../state/appDb';
import { onExitDemoRequest } from '../state/dataSet';
import { ToastHost } from '../state/toast';

function DatabaseError({ error }: { error: unknown }) {
  // Plain styles on purpose: the theme itself depends on the database.
  return (
    <ScrollView contentContainerStyle={{ padding: 24, paddingTop: 80, gap: 12 }} style={{ backgroundColor: '#F2F2F7' }}>
      <Text style={{ fontSize: 22, fontWeight: '600', color: '#0B0B0F' }}>Your data could not be opened</Text>
      <Text style={{ fontSize: 16, color: '#66666E' }}>
        Nothing has been changed or deleted. Please close and reopen the app. If this keeps happening, restore from a backup.
      </Text>
      <Text selectable style={{ fontSize: 13, color: '#D40015', fontFamily: 'Menlo' }}>
        {error instanceof Error ? `${error.name}: ${error.message}` : String(error)}
      </Text>
    </ScrollView>
  );
}

onExitDemoRequest(() => {
  showRealData();
  if (router.canDismiss()) router.dismissAll();
});

function AppStack() {
  const theme = useTheme();
  const onboarded = useLiveQuery((db) => isOnboarded(db));
  // A quick action chosen while the app is running (a cold start is handled by Home's first frame).
  useEffect(() => (onboarded ? onHomeAction(handlePendingHomeAction) : undefined), [onboarded]);
  return (
    <>
      <StatusBar style={theme.isDark ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: theme.colors.bg } }}>
        <Stack.Protected guard={!onboarded}>
          <Stack.Screen name="(onboarding)" />
        </Stack.Protected>
        <Stack.Protected guard={onboarded}>
          <Stack.Screen name="(tabs)" />
          {/* Card modal, not formSheet: formSheet hijacks the first ScrollView (the chip rows) and mis-positions it. */}
          <Stack.Screen name="entry" options={{ presentation: 'modal' }} />
          <Stack.Screen name="afford" options={{ presentation: 'modal' }} />
          <Stack.Screen name="settings" options={{ presentation: 'modal' }} />
          <Stack.Screen name="tx/[id]" options={{ presentation: 'modal' }} />
          <Stack.Screen name="account/[id]" options={{ presentation: 'modal' }} />
          <Stack.Screen name="deleted" options={{ presentation: 'modal' }} />
          <Stack.Screen name="backup" options={{ presentation: 'modal' }} />
          <Stack.Screen name="drill" options={{ presentation: 'modal' }} />
          <Stack.Screen name="filters" options={{ presentation: 'modal' }} />
          <Stack.Screen name="import" options={{ presentation: 'modal' }} />
          <Stack.Screen name="edit-home" options={{ presentation: 'modal' }} />
          <Stack.Screen name="budget-edit" options={{ presentation: 'modal' }} />
          <Stack.Screen name="plan-explain" options={{ presentation: 'modal' }} />
          <Stack.Screen name="export" options={{ presentation: 'modal' }} />
          <Stack.Screen name="close" options={{ presentation: 'modal' }} />
          <Stack.Screen name="reconcile" options={{ presentation: 'modal' }} />
          <Stack.Screen name="recap" options={{ presentation: 'modal' }} />
          <Stack.Screen name="verify" options={{ presentation: 'modal' }} />
          <Stack.Screen name="people" options={{ presentation: 'modal' }} />
          <Stack.Screen name="person/[id]" options={{ presentation: 'modal' }} />
          <Stack.Screen name="debt" options={{ presentation: 'modal' }} />
          <Stack.Screen name="recurring" options={{ presentation: 'modal' }} />
          <Stack.Screen name="recurring-edit" options={{ presentation: 'modal' }} />
        </Stack.Protected>
        <Stack.Screen name="dev/device-check" options={{ presentation: 'modal' }} />
        <Stack.Screen name="dev/perf" options={{ presentation: 'modal' }} />
      </Stack>
      <ToastHost />
      <AppLockGate />
    </>
  );
}

export default function RootLayout() {
  const [dbError] = useState<unknown>(() => {
    try {
      purgeExpired(getCtx()); // Recently deleted: remove items older than 30 days
      return null;
    } catch (e) {
      return e;
    }
  });

  // After the first screen is up, so none of this slows the start; and again whenever the app comes
  // back to the foreground (it often stays in memory for days):
  // - recurring payments due by today are posted (idempotent);
  // - the daily automatic backup (Deliverable 8);
  // - notifications are rescheduled, and again (debounced) after any change.
  useEffect(() => {
    if (dbError) return;
    const onOpen = () => {
      try {
        runAutoPost(getCtx(), localToday());
      } catch (e) {
        console.warn('Recurring auto-post failed', e);
      }
      void maybeAutoBackup(getCtx());
      rescheduleNotifications().catch((e) => console.warn('Notification scheduling failed', e));
    };
    void setupNotifications().catch((e) => console.warn('Notification setup failed', e));
    const t = setTimeout(onOpen, 1500);
    const sub = AppState.addEventListener('change', (state) => state === 'active' && onOpen());
    let debounce: ReturnType<typeof setTimeout> | undefined;
    const offDb = onDatabaseChange(() => {
      clearTimeout(debounce);
      debounce = setTimeout(() => rescheduleNotifications().catch(() => undefined), 3000);
    });
    const tap = Notifications.addNotificationResponseReceivedListener(handleNotificationResponse);
    void Notifications.getLastNotificationResponseAsync().then((r) => r && handleNotificationResponse(r));
    return () => {
      clearTimeout(t);
      clearTimeout(debounce);
      sub.remove();
      offDb();
      tap.remove();
    };
  }, [dbError]);

  if (dbError) return <DatabaseError error={dbError} />;
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <AppStack />
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
