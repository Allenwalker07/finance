/**
 * iOS accessibility settings the UI adapts to: Reduce Motion (Settings › Accessibility › Motion) and
 * VoiceOver. Read once at start-up and kept current, so a component knows on its first render
 * whether it may animate (no flash of an animation's first frame).
 */
import { useSyncExternalStore } from 'react';
import { AccessibilityInfo, useWindowDimensions } from 'react-native';

const state = { reduceMotion: false, screenReader: false };
const listeners = new Set<() => void>();
const update = (patch: Partial<typeof state>) => {
  Object.assign(state, patch);
  listeners.forEach((l) => l());
};
AccessibilityInfo.isReduceMotionEnabled().then((reduceMotion) => update({ reduceMotion }), () => undefined);
AccessibilityInfo.addEventListener('reduceMotionChanged', (reduceMotion) => update({ reduceMotion }));
AccessibilityInfo.isScreenReaderEnabled().then((screenReader) => update({ screenReader }), () => undefined);
AccessibilityInfo.addEventListener('screenReaderChanged', (screenReader) => update({ screenReader }));

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, () => state.reduceMotion);
}

/**
 * The accessibility text sizes (Settings › Accessibility › Larger Text): rows should stack their
 * parts vertically instead of squeezing a name next to an amount.
 */
export function useLargeText(): boolean {
  return useWindowDimensions().fontScale >= 1.6;
}

/** For code outside React (the toast): is VoiceOver on right now? */
export function screenReaderOn(): boolean {
  return state.screenReader;
}
