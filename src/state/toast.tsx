/**
 * App-wide toast with an optional action (Undo / Add another). One at a time; a new toast replaces
 * the current one. Rendered once by <ToastHost/> in the root layout, above every screen.
 */
import * as Haptics from 'expo-haptics';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { AccessibilityInfo, Keyboard, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FullWindowOverlay } from 'react-native-screens';

import { screenReaderOn } from '../design/a11y';
import { AppText } from '../design/components';
import { useTheme } from '../design/ThemeProvider';
import { RADIUS, SPACE, TOUCH } from '../design/tokens';

type ToastAction = { label: string; onPress: () => void };
/** `warning`: looks normal but buzzes as a warning (a save that crossed a budget alert). */
type Tone = 'normal' | 'warning' | 'error';
type Toast = { id: number; message: string; actions: ToastAction[]; tone: Tone };

const HAPTIC: Record<Tone, Haptics.NotificationFeedbackType> = {
  normal: Haptics.NotificationFeedbackType.Success,
  warning: Haptics.NotificationFeedbackType.Warning,
  error: Haptics.NotificationFeedbackType.Error,
};

let current: Toast | null = null;
let seq = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function showToast(message: string, opts: { actions?: ToastAction[]; tone?: Tone } = {}) {
  current = { id: ++seq, message, actions: opts.actions ?? [], tone: opts.tone ?? 'normal' };
  void Haptics.notificationAsync(HAPTIC[current.tone]);
  // accessibilityLiveRegion is Android-only; VoiceOver needs an explicit announcement.
  AccessibilityInfo.announceForAccessibility(current.actions.length ? `${message}. ${current.actions.map((a) => a.label).join(', ')} available.` : message);
  emit();
}

export function hideToast(id?: number) {
  if (!current || (id !== undefined && current.id !== id)) return;
  current = null;
  emit();
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function ToastHost() {
  const toast = useSyncExternalStore(subscribe, () => current);
  const { colors, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const [keyboard, setKeyboard] = useState(0);

  // Keep the toast (and its Undo) above the keyboard.
  useEffect(() => {
    const show = Keyboard.addListener('keyboardWillShow', (e) => setKeyboard(e.endCoordinates.height));
    const hide = Keyboard.addListener('keyboardWillHide', () => setKeyboard(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    // With VoiceOver, reaching an Undo button takes several swipes: give it much longer.
    const t = setTimeout(() => hideToast(toast.id), (toast.actions.length ? 6000 : 3000) * (screenReaderOn() ? 3 : 1));
    return () => clearTimeout(t);
  }, [toast]);

  if (!toast) return null;
  const bg = isDark ? colors.surfaceSunken : colors.text;
  const fg = isDark ? colors.text : colors.bg;
  // FullWindowOverlay draws above native modals too (detail screens, settings), not just the root stack.
  return (
    <FullWindowOverlay>
      <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, { justifyContent: 'flex-end' }]}>
        <View
          accessibilityLiveRegion="polite"
          accessibilityRole="alert"
          style={{
            marginHorizontal: SPACE.lg,
            marginBottom: Math.max(insets.bottom + 96, keyboard + SPACE.md),
            backgroundColor: bg,
            borderRadius: RADIUS.lg,
            borderCurve: 'continuous',
            paddingLeft: SPACE.lg,
            paddingRight: SPACE.sm,
            minHeight: 52,
            flexDirection: 'row',
            alignItems: 'center',
            shadowColor: '#000',
            shadowOpacity: 0.2,
            shadowRadius: 16,
            shadowOffset: { width: 0, height: 6 },
          }}
        >
          <AppText variant="callout" style={{ color: toast.tone === 'error' ? colors.danger : fg, flex: 1, paddingVertical: SPACE.md }}>
            {toast.message}
          </AppText>
          {toast.actions.map((a) => (
            <Pressable
              key={a.label}
              onPress={() => {
                hideToast(toast.id);
                a.onPress();
              }}
              accessibilityRole="button"
              accessibilityLabel={a.label}
              style={{ minHeight: TOUCH, minWidth: TOUCH, paddingHorizontal: SPACE.md, justifyContent: 'center' }}
            >
              <AppText variant="bodyStrong" style={{ color: isDark ? colors.accent : colors.surfaceSunken }}>
                {a.label}
              </AppText>
            </Pressable>
          ))}
        </View>
      </View>
    </FullWindowOverlay>
  );
}
