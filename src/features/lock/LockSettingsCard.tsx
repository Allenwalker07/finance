/** Settings › Privacy & security: the app lock and hiding balances on Home. */
import { useEffect, useState } from 'react';
import { Switch, View } from 'react-native';

import { AppText, Card, Chip, Divider } from '../../design/components';
import { useTheme } from '../../design/ThemeProvider';
import { SPACE } from '../../design/tokens';
import { getSetting, setSetting } from '../../services/setupService';
import { getCtx, useLiveQuery } from '../../state/appDb';
import { showToast } from '../../state/toast';
import { LOCK_TIMEOUTS } from './policy';
import { authenticate, canLock, saveLockSettings, useLockSettings } from './store';

export function LockSettingsCard() {
  const { colors } = useTheme();
  const lock = useLockSettings();
  const privacy = useLiveQuery((db) => getSetting<boolean>(db, 'privacy_mode', false));
  const [support, setSupport] = useState<{ ok: boolean; faceId: boolean } | null>(null);
  useEffect(() => {
    canLock().then(setSupport, () => setSupport({ ok: false, faceId: false }));
  }, []);

  const method = support?.faceId ? 'Face ID' : 'your passcode';
  // Both directions need Face ID or the passcode: proves it works before relying on it, and stops
  // someone holding an unlocked phone from quietly switching it off.
  const toggle = async (on: boolean) => {
    if (!(await authenticate(on ? 'Turn on the app lock' : 'Turn off the app lock'))) return;
    saveLockSettings({ ...lock, enabled: on });
    showToast(on ? `Finance now locks with ${method}` : 'App lock is off');
  };

  return (
    <Card style={{ gap: SPACE.md }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.md }}>
        <View style={{ flex: 1 }}>
          <AppText variant="body">{`Lock with ${support?.faceId ? 'Face ID' : 'passcode'}`}</AppText>
          <AppText variant="caption" tone="secondary">
            {support && !support.ok
              ? 'Set a passcode on this iPhone first (Settings › Face ID & Passcode).'
              : 'Asks when you open the app, and hides your figures in the app switcher.'}
          </AppText>
        </View>
        <Switch
          value={lock.enabled}
          onValueChange={(on) => void toggle(on)}
          disabled={!support?.ok && !lock.enabled}
          trackColor={{ true: colors.accent }}
          accessibilityLabel="App lock"
          testID="app-lock"
        />
      </View>
      {lock.enabled && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm }}>
          {LOCK_TIMEOUTS.map((t) => (
            <Chip key={t.seconds} label={t.label} selected={lock.timeout === t.seconds} onPress={() => saveLockSettings({ ...lock, timeout: t.seconds })} />
          ))}
        </View>
      )}
      <Divider />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.md }}>
        <View style={{ flex: 1 }}>
          <AppText variant="body">Hide balances on Home</AppText>
          <AppText variant="caption" tone="secondary">Shows ₹•••• until you tap the eye. Handy in class or on the metro.</AppText>
        </View>
        <Switch
          value={privacy}
          onValueChange={(on) => setSetting(getCtx().db, 'privacy_mode', on)}
          trackColor={{ true: colors.accent }}
          accessibilityLabel="Hide balances on Home"
          testID="privacy-mode"
        />
      </View>
    </Card>
  );
}
