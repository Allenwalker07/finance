/**
 * Start-up timestamps for the performance check (Deliverable 9: cold start to an interactive Home
 * < 1.5 s). `jsStart` comes from src/launch.ts, the entry's first import; `layoutStart` is when the
 * root layout's imports began (after Expo Router has loaded every route module). The launch itself is timed from the Mac by scripts/perf.sh, which compares its own launch time
 * with `homeReady`.
 */
import { Settings } from 'react-native';

/** When the bundle began running (src/launch.ts, the entry's first import), and when this module did. */
const jsStart = (globalThis as { __launch?: { jsStart: number } }).__launch?.jsStart ?? Date.now();
const layoutStart = Date.now();
let homeReady: number | null = null;

/** Home calls this after its first render; the next frame is when it can take a tap. */
export function markHomeReady(then?: () => void): void {
  if (homeReady != null) return;
  requestAnimationFrame(() => {
    if (homeReady != null) return;
    homeReady = Date.now();
    then?.();
  });
}

export function startupTimes(): { jsStart: number; layoutStart: number; homeReady: number | null; rnStartup: Record<string, number | null> | null } {
  let rnStartup: Record<string, number | null> | null = null;
  try {
    const t = (performance as unknown as { rnStartupTiming?: Record<string, number | null>; timeOrigin?: number }).rnStartupTiming;
    if (t) {
      rnStartup = {
        timeOrigin: (performance as unknown as { timeOrigin?: number }).timeOrigin ?? null,
        startTime: t.startTime ?? null,
        initializeRuntimeStart: t.initializeRuntimeStart ?? null,
        executeJavaScriptBundleEntryPointStart: t.executeJavaScriptBundleEntryPointStart ?? null,
        endTime: t.endTime ?? null,
      };
    }
  } catch {
    // not available in this React Native build
  }
  return { jsStart, layoutStart, homeReady, rnStartup };
}

/** `-FinanceAutoPerf 1` at launch: run the whole check once Home is up and write the results file. */
export function autoPerfRequested(): boolean {
  try {
    return String(Settings.get('FinanceAutoPerf')) === '1';
  } catch {
    return false;
  }
}
