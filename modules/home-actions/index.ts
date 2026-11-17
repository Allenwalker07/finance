/**
 * Home Screen quick actions (long-press the app icon). The items themselves are static, declared in
 * Info.plist by plugins/withHomeActions.js; this module only reports which one was chosen.
 */
import { requireOptionalNativeModule, type EventSubscription } from 'expo-modules-core';

type HomeActionsModule = {
  takePending(): string | null;
  addListener(event: 'onHomeAction', listener: () => void): EventSubscription;
};

const native = requireOptionalNativeModule<HomeActionsModule>('HomeActions');

/** The quick action that opened (or re-opened) the app, once; null if none or already taken. */
export function takePendingHomeAction(): string | null {
  return native?.takePending() ?? null;
}

/** Calls `listener` whenever a quick action is chosen while the app is running. */
export function onHomeAction(listener: () => void): () => void {
  const sub = native?.addListener('onHomeAction', listener);
  return () => sub?.remove();
}
