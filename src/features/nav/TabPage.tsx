import { File } from 'expo-file-system';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Animated, Image, StyleSheet, useWindowDimensions, View } from 'react-native';
import { captureRef } from 'react-native-view-shot';

import { useTheme } from '../../design/ThemeProvider';
import { neighbours, type TabRoute } from './tabPager';

/**
 * Paging between tabs. The tab bar is the native one, so iOS shows only the selected tab's view: the
 * page beside it can't be on screen during a drag. Each tab page therefore keeps a picture of itself
 * (taken when it settles and when it is swiped away), and the pages either side of it show their
 * neighbour's picture. The finger moves the page and its neighbour together; once the neighbour has
 * slid fully in, the real tab is selected underneath, in the same place.
 */

type Page = { x: Animated.Value; capture: () => void };
const pages = new Map<TabRoute, Page>();

/** The page for a tab, while it is mounted. Used by `useTabSwipe`. */
export function tabPage(route: TabRoute): Page | undefined {
  return pages.get(route);
}

// Pictures of each tab, as temporary files. A small store so the pages beside a tab re-render when one changes.
const pictures = new Map<TabRoute, string>();
const listeners = new Set<() => void>();
function setPicture(route: TabRoute, uri: string) {
  const old = pictures.get(route);
  pictures.set(route, uri);
  listeners.forEach((l) => l());
  if (old && old !== uri) {
    // Give the Image a moment to switch before its old file goes.
    setTimeout(() => {
      try {
        const f = new File(old);
        if (f.exists) f.delete();
      } catch {
        // A leftover temporary file is harmless: iOS clears tmp.
      }
    }, 1000);
  }
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}
function usePicture(route: TabRoute | null): string | undefined {
  return useSyncExternalStore(subscribe, () => (route ? pictures.get(route) : undefined));
}

/** How long after a tab comes into view its picture is taken, so data and layout have settled. */
const SETTLE_MS = 700;

/** Wrap a tab screen's content (not its floating Add button) so it can follow a sideways swipe. */
export function TabPage({ route, children }: { route: TabRoute; children: ReactNode }) {
  const { colors } = useTheme();
  const { width } = useWindowDimensions();
  const [x] = useState(() => new Animated.Value(0));
  const content = useRef<View>(null);
  const capturing = useRef(false);

  const capture = useCallback(() => {
    if (capturing.current || !content.current) return;
    capturing.current = true;
    captureRef(content, { format: 'jpg', quality: 0.9, result: 'tmpfile' })
      .then((uri) => setPicture(route, uri))
      .catch(() => {
        // No picture: the neighbour shows a plain page instead.
      })
      .finally(() => {
        capturing.current = false;
      });
  }, [route]);

  const page = useMemo(() => ({ x, capture }), [x, capture]);
  useEffect(() => {
    pages.set(route, page);
    return () => {
      if (pages.get(route) === page) pages.delete(route);
    };
  }, [route, page]);

  useFocusEffect(
    useCallback(() => {
      // A page left mid-slide comes back in place.
      x.stopAnimation();
      x.setValue(0);
      const t = setTimeout(capture, SETTLE_MS);
      return () => clearTimeout(t);
    }, [x, capture]),
  );

  const { left, right } = neighbours(route);
  return (
    <Animated.View style={{ flex: 1, transform: [{ translateX: x }] }}>
      <View ref={content} collapsable={false} style={{ flex: 1, backgroundColor: colors.bg }}>
        {children}
      </View>
      {left && <Neighbour route={left} offset={-width} />}
      {right && <Neighbour route={right} offset={width} />}
    </Animated.View>
  );
}

function Neighbour({ route, offset }: { route: TabRoute; offset: number }) {
  const { colors } = useTheme();
  const uri = usePicture(route);
  return (
    <View
      pointerEvents="none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[StyleSheet.absoluteFill, { left: offset, right: -offset, backgroundColor: colors.bg }]}
    >
      {uri && <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="cover" fadeDuration={0} />}
    </View>
  );
}
