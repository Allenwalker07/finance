import * as Haptics from 'expo-haptics';
import { usePathname, useRouter } from 'expo-router';
import { useMemo } from 'react';
import { Animated, Dimensions, Easing, PanResponder, type GestureResponderHandlers } from 'react-native';

import { tabPage } from './TabPage';
import { dragOffset, isTab, settleDuration, swipeTarget } from './tabPager';

export { swipeTarget } from './tabPager';

/** When a finger last touched a sideways-scrolling row (ms). */
let guardedAt = 0;
const GUARD_MS = 250;
const touchGuard = () => {
  guardedAt = Date.now();
};
const guarded = () => Date.now() - guardedAt <= GUARD_MS;

/** Spread on a horizontal ScrollView so a drag on it scrolls the row and never changes tab. */
export const keepsOwnSwipe = { onTouchStart: touchGuard, onTouchMove: touchGuard } as const;

/** How long after a page slid away it is put back in place, once iOS has hidden it. */
const RESET_MS = 350;

/**
 * Swipe left or right anywhere on a tab page to page to the neighbouring tab: the page follows the
 * finger, with the next tab beside it (see `TabPage`), and slides the rest of the way on release.
 * Only clearly sideways drags are claimed, so vertical scrolling is untouched; rows marked
 * `keepsOwnSwipe` keep their own drag.
 */
export function useTabSwipe(): GestureResponderHandlers {
  const router = useRouter();
  const pathname = usePathname();
  const responder = useMemo(() => {
    const back = () => {
      const page = isTab(pathname) ? tabPage(pathname) : undefined;
      if (!page) return;
      Animated.spring(page.x, { toValue: 0, useNativeDriver: true, bounciness: 0, speed: 18 }).start();
    };
    return PanResponder.create({
      onMoveShouldSetPanResponder: (_e, g) =>
        !guarded() && Math.abs(g.dx) > 16 && Math.abs(g.dx) > 2 * Math.abs(g.dy),
      onPanResponderTerminationRequest: () => true,
      onPanResponderGrant: () => {
        if (isTab(pathname)) tabPage(pathname)?.x.stopAnimation();
      },
      onPanResponderMove: (_e, g) => {
        const page = isTab(pathname) ? tabPage(pathname) : undefined;
        page?.x.setValue(dragOffset(pathname, g.dx, Dimensions.get('window').width));
      },
      onPanResponderRelease: (_e, g) => {
        const to = Math.abs(g.dy) > Math.abs(g.dx) ? null : swipeTarget(pathname, g.dx, g.vx);
        const page = isTab(pathname) ? tabPage(pathname) : undefined;
        if (!to) return back();
        void Haptics.selectionAsync();
        if (!page) return router.navigate(to);
        // Its picture, as it is now (scrolled), for when the user swipes back.
        page.capture();
        const width = Dimensions.get('window').width;
        const end = g.dx < 0 ? -width : width;
        Animated.timing(page.x, {
          toValue: end,
          duration: settleDuration(end - dragOffset(pathname, g.dx, width), g.vx),
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }).start(({ finished }) => {
          if (!finished) return;
          router.navigate(to);
          setTimeout(() => page.x.setValue(0), RESET_MS);
        });
      },
      onPanResponderTerminate: back,
    });
  }, [router, pathname]);
  return responder.panHandlers;
}
