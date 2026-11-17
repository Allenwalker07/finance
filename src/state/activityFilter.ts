/** The Activity tab's current filter, shared with the Filters modal that edits it. */
import { useSyncExternalStore } from 'react';

import { EMPTY_FILTER, type FilterState } from '../services/savedFilterService';

let current: FilterState = EMPTY_FILTER;
const listeners = new Set<() => void>();

export function setActivityFilter(next: FilterState | ((f: FilterState) => FilterState)) {
  current = typeof next === 'function' ? next(current) : next;
  listeners.forEach((l) => l());
}

export function useActivityFilter(): FilterState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}
