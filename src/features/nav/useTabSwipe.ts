import * as Haptics from 'expo-haptics';
import { usePathname, useRouter } from 'expo-router';
import { useMemo } from 'react';
import { PanResponder, type GestureResponderHandlers } from 'react-native';

/** Tab routes in bar order. */
const TABS = ['/', '/activity', '/reports', '/plan'] as const;

/** How far (pt) a sideways drag must travel, or how fast (pt/ms) it must end, to change tab. */
const DISTANCE = 56;
const VELOCITY = 0.35;

/** Next tab for a finished drag, or null. Swiping left (dx < 0) moves to the tab on the right. */
export function swipeTarget(pathname: string, dx: number, vx: number): string | null {
  const at = TABS.indexOf(pathname as (typeof TABS)[number]);
  if (at < 0) return null;
  if (Math.abs(dx) < DISTANCE && Math.abs(vx) < VELOCITY) return null;
  return TABS[at + (dx < 0 ? 1 : -1)] ?? null;
}

/** When a finger last touched a sideways-scrolling row (ms). */
let guardedAt = 0;
const GUARD_MS = 250;
const touchGuard = () => {
  guardedAt = Date.now();
};
const guarded = () => Date.now() - guardedAt <= GUARD_MS;

/** Spread on a horizontal ScrollView so a drag on it scrolls the row and never changes tab. */
export const keepsOwnSwipe = { onTouchStart: touchGuard, onTouchMove: touchGuard } as const;

/**
 * Swipe left or right anywhere on a tab page to move to the neighbouring tab. Only clearly sideways
 * drags are claimed, so vertical scrolling is untouched; rows marked `keepsOwnSwipe` keep their own drag.
 */
export function useTabSwipe(): GestureResponderHandlers {
  const router = useRouter();
  const pathname = usePathname();
  const responder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_e, g) =>
          !guarded() && Math.abs(g.dx) > 16 && Math.abs(g.dx) > 2 * Math.abs(g.dy),
        onPanResponderTerminationRequest: () => true,
        onPanResponderRelease: (_e, g) => {
          if (Math.abs(g.dy) > Math.abs(g.dx)) return;
          const to = swipeTarget(pathname, g.dx, g.vx);
          if (!to) return;
          void Haptics.selectionAsync();
          router.navigate(to);
        },
      }),
    [router, pathname],
  );
  return responder.panHandlers;
}
