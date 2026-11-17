/** App lock settings in the Keychain ("this device only"), shared by the lock gate and Settings. */
import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import { useSyncExternalStore } from 'react';

import { parseLockSettings, type LockSettings } from './policy';

const ITEM = 'app_lock_v1';
const OPTS = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

let current: LockSettings | null = null;
const listeners = new Set<() => void>();

export function lockSettings(): LockSettings {
  if (!current) {
    try {
      current = parseLockSettings(SecureStore.getItem(ITEM, OPTS));
    } catch {
      current = parseLockSettings(null);
    }
  }
  return current;
}

export function saveLockSettings(next: LockSettings): void {
  SecureStore.setItem(ITEM, JSON.stringify(next), OPTS);
  current = next;
  listeners.forEach((l) => l());
}

export function useLockSettings(): LockSettings {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    lockSettings,
  );
}

/** Whether this iPhone can lock the app at all: it needs at least a passcode. */
export async function canLock(): Promise<{ ok: boolean; faceId: boolean }> {
  const level = await LocalAuthentication.getEnrolledLevelAsync();
  const types = await LocalAuthentication.supportedAuthenticationTypesAsync();
  return {
    ok: level !== LocalAuthentication.SecurityLevel.NONE,
    faceId: level >= LocalAuthentication.SecurityLevel.BIOMETRIC_WEAK && types.includes(LocalAuthentication.AuthenticationType.FACIAL_RECOGNITION),
  };
}

/** Face ID, falling back to the iPhone passcode. Resolves true only on success. */
export async function authenticate(reason = 'Unlock Finance'): Promise<boolean> {
  const r = await LocalAuthentication.authenticateAsync({ promptMessage: reason, fallbackLabel: 'Use passcode', disableDeviceFallback: false });
  return r.success;
}
