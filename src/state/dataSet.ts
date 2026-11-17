/**
 * Which database file the app is showing. `real` is the user's data; `demo` is the sample dataset
 * (Deliverable J4) and `perf` the 10,000-row timing dataset, each in its own file so neither can ever
 * touch real data. Kept apart from appDb so design components can show the demo banner without
 * importing the database layer.
 */
import { useSyncExternalStore } from 'react';

export type DataSet = 'real' | 'demo' | 'perf';

export const DATA_SET_FILE: Record<DataSet, string> = { real: 'finance.db', demo: 'demo.db', perf: 'perf.db' };

let current: DataSet = 'real';
let exitHandler: (() => void) | null = null;
const listeners = new Set<() => void>();

export function dataSet(): DataSet {
  return current;
}

/** Only appDb calls this, after it has switched the connection. */
export function setDataSet(next: DataSet): void {
  current = next;
  listeners.forEach((l) => l());
}

export function useDataSet(): DataSet {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}

/** The root layout registers how to leave the demo; the banner (a design component) just asks. */
export function onExitDemoRequest(handler: () => void): void {
  exitHandler = handler;
}

export function requestExitDemo(): void {
  exitHandler?.();
}
