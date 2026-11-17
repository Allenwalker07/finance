import { DEFAULT_LOCK, parseLockSettings, shouldLock } from '../../src/features/lock/policy';

describe('app lock policy', () => {
  const on = { enabled: true, timeout: 60 };
  it('locks only after the timeout away from the app', () => {
    expect(shouldLock(on, 1_000, 60_999)).toBe(false);
    expect(shouldLock(on, 1_000, 61_000)).toBe(true);
    expect(shouldLock({ enabled: true, timeout: 0 }, 1_000, 1_000)).toBe(true); // "Immediately"
  });
  it('never locks when off, or when the app never left the foreground', () => {
    expect(shouldLock({ enabled: false, timeout: 0 }, 1_000, 999_999)).toBe(false);
    expect(shouldLock(on, null, 999_999)).toBe(false);
  });
  it('reads stored settings defensively', () => {
    expect(parseLockSettings(null)).toEqual(DEFAULT_LOCK);
    expect(parseLockSettings('not json')).toEqual(DEFAULT_LOCK);
    expect(parseLockSettings('{"enabled":true,"timeout":300}')).toEqual({ enabled: true, timeout: 300 });
    expect(parseLockSettings('{"enabled":"yes","timeout":7}')).toEqual({ enabled: false, timeout: 60 });
  });
});
