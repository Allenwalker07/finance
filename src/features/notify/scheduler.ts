/**
 * Applies the notification plan (src/domain/notify.ts) to iOS. Local notifications only: nothing
 * leaves the phone and no push entitlement is needed (see plugins/withoutPushEntitlement.js).
 * Rescheduling is idempotent: what's pending is diffed against the plan and only the differences change.
 */
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';

import { diffPlan, fingerprint, planNotifications, type NotifyKind, type PlannedNotification } from '../../domain/notify';
import { localToday } from '../../domain/period';
import { getNotifyInput, getNotifySettings, markNoSpendDay } from '../../services/notifyQueries';
import { getSetting, setSetting } from '../../services/setupService';
import { getCtx, showRealData } from '../../state/appDb';
import { dataSet } from '../../state/dataSet';
import { showToast } from '../../state/toast';

const DAILY_CATEGORY = 'daily_nudge';
const NO_SPEND_ACTION = 'no_spend';

type Data = { kind: NotifyKind; ref: string; fingerprint: string };

/** Once per launch: how notifications show while the app is open, and the "No spending today" button. */
export async function setupNotifications(): Promise<void> {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
  });
  await Notifications.setNotificationCategoryAsync(DAILY_CATEGORY, [
    { identifier: NO_SPEND_ACTION, buttonTitle: 'No spending today', options: { opensAppToForeground: true } },
  ]);
}

export async function notificationPermission(): Promise<'granted' | 'denied' | 'undetermined'> {
  const p = await Notifications.getPermissionsAsync();
  return p.granted ? 'granted' : p.canAskAgain ? 'undetermined' : 'denied';
}

export async function requestNotificationPermission(): Promise<boolean> {
  const p = await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true, allowBadge: false } });
  return p.granted;
}

function localNow(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${localToday(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** 'YYYY-MM-DDTHH:MM' in local time → Date. */
function toDate(at: string): Date {
  const [d, t] = at.split('T');
  const [y, m, day] = d.split('-').map(Number);
  const [h, mi] = t.split(':').map(Number);
  return new Date(y, m - 1, day, h, mi);
}

let running: Promise<unknown> = Promise.resolve();

/** Bring pending notifications in line with the plan. Calls are queued, never overlapping. */
export function rescheduleNotifications(): Promise<{ cancelled: number; scheduled: number }> {
  const next = running.then(async () => {
    // Demo data never schedules (or cancels) anything: the real reminders stay as they were.
    if (dataSet() !== 'real') return { cancelled: 0, scheduled: 0 };
    const db = getCtx().db;
    const settings = getNotifySettings(db);
    const allowed = settings.enabled && (await notificationPermission()) === 'granted';
    const plan: PlannedNotification[] = allowed ? planNotifications(settings, getNotifyInput(db, localNow())) : [];
    const pendingRaw = await Notifications.getAllScheduledNotificationsAsync();
    const pending = pendingRaw.map((n) => ({ id: n.identifier, fingerprint: String((n.content.data as Partial<Data> | undefined)?.fingerprint ?? '') }));
    const { cancel, schedule } = diffPlan(pending, plan);
    for (const id of cancel) await Notifications.cancelScheduledNotificationAsync(id);
    for (const p of schedule) {
      const data: Data = { kind: p.kind, ref: p.ref, fingerprint: fingerprint(p) };
      await Notifications.scheduleNotificationAsync({
        identifier: p.id,
        content: { title: p.title, body: p.body, data, categoryIdentifier: p.kind === 'daily' ? DAILY_CATEGORY : undefined },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: toDate(p.at) },
      });
    }
    return { cancelled: cancel.length, scheduled: schedule.length };
  });
  running = next.catch(() => undefined);
  return next;
}

/** What a tap on a notification (or its button) does. */
export function handleNotificationResponse(response: Notifications.NotificationResponse): void {
  const data = response.notification.request.content.data as Partial<Data> | undefined;
  if (!data?.kind) return;
  showRealData(); // a reminder is always about the real data
  // iOS hands the last response back on every launch: act on each one only once.
  const key = `${response.notification.request.identifier}|${response.actionIdentifier}|${response.notification.date}`;
  const db = getCtx().db;
  if (getSetting<string>(db, 'last_notification_response', '') === key) return;
  setSetting(db, 'last_notification_response', key);
  if (response.actionIdentifier === NO_SPEND_ACTION && data.ref) {
    try {
      markNoSpendDay(getCtx(), data.ref);
      showToast('Marked as a no-spend day ✓');
    } catch (e) {
      showToast(e instanceof Error ? e.message : String(e), { tone: 'error' });
    }
    return;
  }
  switch (data.kind) {
    case 'daily':
      router.push('/entry');
      break;
    case 'weekly':
      router.push('/plan');
      break;
    case 'monthEnd':
      router.push({ pathname: '/close', params: { key: data.ref } });
      break;
    case 'bill':
      router.push('/recurring');
      break;
  }
}
