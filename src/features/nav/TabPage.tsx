import { File } from 'expo-file-system';
import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { Animated, Image, StyleSheet, useWindowDimensions, View } from 'react-native';
import { captureRef } from 'react-native-view-shot';

import { useTheme } from '../../design/ThemeProvider';
import { getSetting } from '../../services/setupService';
import { useLiveQuery } from '../../state/appDb';
import { useDataSet } from '../../state/dataSet';
import { neighbours, pictureFor, pictureLook, type TabRoute } from './tabPager';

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

// Pictures of each tab, as temporary files, with the look they were taken under (see `pictureLook`).
// A small store so the pages beside a tab re-render when one changes.
const pictures = new Map<TabRoute, { uri: string; look: string }>();
const listeners = new Set<() => void>();
function setPicture(route: TabRoute, uri: string, look: string) {
  const old = pictures.get(route)?.uri;
  pictures.set(route, { uri, look });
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
function usePicture(route: TabRoute | null, look: string): string | undefined {
  return useSyncExternalStore(subscribe, () => (route ? pictureFor(pictures.get(route), look) : undefined));
}

/** The current look: the data set, "Hide balances" and the theme colours. */
function useLook(): string {
  const { colors } = useTheme();
  const set = useDataSet();
  const privacy = useLiveQuery((db) => getSetting<boolean>(db, 'privacy_mode', false), [set]);
  return pictureLook(set, privacy, colors.bg, colors.accent);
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
  const look = useLook();
  // The look on screen when a picture is taken; updated once it has rendered, so the tag matches the pixels.
  const lookNow = useRef(look);
  useEffect(() => {
    lookNow.current = look;
  }, [look]);

  const capture = useCallback(() => {
    if (capturing.current || !content.current) return;
    capturing.current = true;
    const tag = lookNow.current;
    captureRef(content, { format: 'jpg', quality: 0.9, result: 'tmpfile' })
      .then((uri) => setPicture(route, uri, tag))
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
      // `look` too: after "Hide balances" or the theme changes, the page on view takes a new picture.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [x, capture, look]),
  );

  const { left, right } = neighbours(route);
  return (
    <Animated.View style={{ flex: 1, transform: [{ translateX: x }] }}>
      <View ref={content} collapsable={false} style={{ flex: 1, backgroundColor: colors.bg }}>
        {children}
      </View>
      {left && <Neighbour route={left} offset={-width} look={look} />}
      {right && <Neighbour route={right} offset={width} look={look} />}
    </Animated.View>
  );
}

function Neighbour({ route, offset, look }: { route: TabRoute; offset: number; look: string }) {
  const { colors } = useTheme();
  const uri = usePicture(route, look);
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
