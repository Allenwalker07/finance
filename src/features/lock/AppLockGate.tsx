/**
 * App lock (Deliverable 8): asks for Face ID (or the iPhone passcode) at launch and after the chosen
 * time away, and covers the app while it's in the app switcher so figures don't show in the snapshot.
 * Drawn in a FullWindowOverlay, so it sits above modals and sheets too. Off unless turned on in Settings.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { FullWindowOverlay } from 'react-native-screens';

import { AppText, Button } from '../../design/components';
import { HeroTile } from '../../design/hero';
import { useTheme } from '../../design/ThemeProvider';
import { SPACE } from '../../design/tokens';
import { shouldLock } from './policy';
import { authenticate, lockSettings, useLockSettings } from './store';

export function AppLockGate() {
  const { colors } = useTheme();
  const settings = useLockSettings();
  const [lockedState, setLockedState] = useState(() => lockSettings().enabled);
  const [covered, setCovered] = useState(false);
  const lockedRef = useRef(lockedState);
  const away = useRef<number | null>(null);
  const prompting = useRef(false);
  const setLocked = useCallback((v: boolean) => {
    lockedRef.current = v;
    setLockedState(v);
  }, []);
  // Turning the lock off in Settings releases it (it can only be turned off while unlocked anyway).
  const locked = lockedState && settings.enabled;

  const unlock = useCallback(async () => {
    if (prompting.current) return;
    prompting.current = true;
    try {
      if (await authenticate()) setLocked(false);
    } catch (e) {
      console.warn('Unlock failed', e);
    } finally {
      prompting.current = false;
    }
  }, [setLocked]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      const s = lockSettings();
      if (state === 'background') {
        away.current ??= Date.now();
        setCovered(s.enabled);
      } else if (state === 'inactive') {
        // The app switcher takes its snapshot after this; Face ID's own prompt also passes through here.
        if (!prompting.current) setCovered(s.enabled);
      } else if (state === 'active') {
        const relock = shouldLock(s, away.current, Date.now());
        away.current = null;
        setCovered(false);
        if (relock) setLocked(true);
        if (relock || lockedRef.current) void unlock();
      }
    });
    // At launch, prompt as soon as the first frame is up.
    const t = setTimeout(() => lockedRef.current && AppState.currentState === 'active' && void unlock(), 0);
    return () => {
      sub.remove();
      clearTimeout(t);
    };
  }, [unlock, setLocked]);

  if (!locked && !covered) return null;
  return (
    <FullWindowOverlay>
      <View accessibilityViewIsModal style={[StyleSheet.absoluteFill, { backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', gap: SPACE.lg, padding: SPACE.xl }]}>
        <HeroTile icon="lock.fill" />
        <AppText variant="heading" accessibilityRole="header">Finance is locked</AppText>
        {locked && !covered && <Button title="Unlock" icon="faceid" onPress={() => void unlock()} style={{ alignSelf: 'stretch' }} />}
      </View>
    </FullWindowOverlay>
  );
}
