/**
 * App lock rules (Deliverable 8): when the app must ask for Face ID or the iPhone passcode again.
 * Pure, so it's unit-tested; the settings live in the Keychain (lock/store.ts), not the database,
 * so the demo data can't switch the lock off.
 */
export const LOCK_TIMEOUTS = [
  { seconds: 0, label: 'Immediately' },
  { seconds: 60, label: 'After 1 minute' },
  { seconds: 300, label: 'After 5 minutes' },
] as const;

export interface LockSettings {
  enabled: boolean;
  /** Seconds the app may stay in the background before it locks again. */
  timeout: number;
}

export const DEFAULT_LOCK: LockSettings = { enabled: false, timeout: 60 };

/** Back from the background: lock if it was away for at least the timeout. */
export function shouldLock(s: LockSettings, backgroundedAt: number | null, now: number): boolean {
  if (!s.enabled) return false;
  if (backgroundedAt == null) return false; // never left: nothing to re-lock
  return now - backgroundedAt >= s.timeout * 1000;
}

export function parseLockSettings(raw: string | null): LockSettings {
  if (!raw) return DEFAULT_LOCK;
  try {
    const v = JSON.parse(raw) as Partial<LockSettings>;
    const timeout = LOCK_TIMEOUTS.some((t) => t.seconds === v.timeout) ? (v.timeout as number) : DEFAULT_LOCK.timeout;
    return { enabled: v.enabled === true, timeout };
  } catch {
    // unreadable: treat it as never set
    return DEFAULT_LOCK;
  }
}
