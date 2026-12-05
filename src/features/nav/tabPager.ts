/** Pure rules for paging between tabs with a swipe. No React Native here, so tests can run them. */

/** Tab routes in bar order. */
export const TABS = ['/', '/activity', '/reports', '/plan'] as const;
export type TabRoute = (typeof TABS)[number];

/** How far (pt) a sideways drag must travel, or how fast (pt/ms) it must end, to change tab. */
const DISTANCE = 56;
const VELOCITY = 0.35;
/** Past the first or last tab the page moves this fraction of the finger, like a rubber band. */
const EDGE_RESISTANCE = 0.25;

export function isTab(pathname: string): pathname is TabRoute {
  return (TABS as readonly string[]).includes(pathname);
}

/** The tabs either side of a tab (null at the ends). */
export function neighbours(route: TabRoute): { left: TabRoute | null; right: TabRoute | null } {
  const at = TABS.indexOf(route);
  return { left: TABS[at - 1] ?? null, right: TABS[at + 1] ?? null };
}

/** Next tab for a finished drag, or null. Swiping left (dx < 0) moves to the tab on the right. */
export function swipeTarget(pathname: string, dx: number, vx: number): string | null {
  if (!isTab(pathname)) return null;
  if (Math.abs(dx) < DISTANCE && Math.abs(vx) < VELOCITY) return null;
  // A flick against the drag (finger reversed at the end) doesn't page.
  if (vx !== 0 && Math.sign(vx) !== Math.sign(dx) && Math.abs(vx) >= VELOCITY) return null;
  const { left, right } = neighbours(pathname);
  return dx < 0 ? right : left;
}

/** Where the page sits while the finger is down: it follows the finger, with resistance where there is no tab. */
export function dragOffset(pathname: string, dx: number, width: number): number {
  if (!isTab(pathname)) return 0;
  const { left, right } = neighbours(pathname);
  const free = dx < 0 ? right !== null : left !== null;
  const x = free ? dx : dx * EDGE_RESISTANCE;
  return Math.max(-width, Math.min(width, x));
}

/** How long (ms) the page takes to slide the rest of the way: quicker for a fast flick, never jarring. */
export function settleDuration(remaining: number, vx: number): number {
  const speed = Math.max(Math.abs(vx), 1.2); // pt/ms
  return Math.round(Math.min(260, Math.max(120, Math.abs(remaining) / speed)));
}
