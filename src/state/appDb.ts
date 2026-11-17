/**
 * The app's single database + service context, opened lazily on first use, plus a write
 * counter that live queries subscribe to. Every committed write bumps the counter, so any
 * screen showing derived figures recomputes immediately (spec §3B: edits update everything).
 * Budget alerts are evaluated after every audited write (spec §6.4).
 */
import { getRandomBytes } from 'expo-crypto';
import { deleteDatabaseSync } from 'expo-sqlite';
import { NavigationContext } from 'expo-router/react-navigation';
import { useCallback, useContext, useState, useSyncExternalStore } from 'react';
import { Settings } from 'react-native';

import { openExpoDb } from '../db/expoDb';
import { schemaVersion } from '../db/migrate';
import { LATEST_SCHEMA_VERSION } from '../db/migrations';
import { backupBeforeMigration } from '../features/backup/files';
import { setRandomSource } from '../db/ids';
import type { Db } from '../db/types';
import { seedPerf } from '../demo/perf';
import { seedDemo } from '../demo/seed';
import { localToday } from '../domain/period';
import { alertCheckToken, checkBudgetAlerts, type BudgetAlert } from '../services/budgetAlertService';
import { makeCtx, type Ctx } from '../services/context';
import { isOnboarded } from '../services/onboardingService';
import { initDatabase } from '../services/setupService';
import { DATA_SET_FILE, dataSet, setDataSet, type DataSet } from './dataSet';
import { shareEqual } from './share';

let ctx: Ctx | null = null;
let version = 0;
const listeners = new Set<() => void>();

let checkedAt = '';
let checking = false;
let latestAlerts: BudgetAlert[] = [];

function notify() {
  version++;
  for (const l of listeners) l();
  checkAlerts();
}

/** Skips writes that weren't audited (drafts, settings), so typing doesn't reload the ledger. */
function checkAlerts() {
  if (!ctx || checking) return;
  const today = localToday();
  if (checkedAt === `${today}:${alertCheckToken(ctx.db)}`) return;
  checking = true;
  try {
    latestAlerts = checkBudgetAlerts(ctx, today);
  } catch (e) {
    console.warn('Budget alert check failed', e);
  } finally {
    checking = false;
    checkedAt = `${today}:${alertCheckToken(ctx.db)}`;
  }
}

/** Alerts raised by the most recent write, once: the entry toast shows them. */
export function takeBudgetAlerts(): BudgetAlert[] {
  const a = latestAlerts;
  latestAlerts = [];
  return a;
}

let launched = false;

/** `-FinanceDataSet perf` at launch (devicectl / simctl / Maestro) opens the 10,000-row timing database. */
function launchDataSet(): DataSet {
  try {
    return Settings.get('FinanceDataSet') === 'perf' ? 'perf' : 'real';
  } catch {
    return 'real';
  }
}

export function getCtx(): Ctx {
  if (!ctx) {
    setRandomSource(getRandomBytes);
    if (!launched) {
      launched = true;
      setDataSet(launchDataSet());
    }
    const set = dataSet();
    const db = openExpoDb(DATA_SET_FILE[set], { afterWrite: notify });
    const c = makeCtx(db);
    const v = schemaVersion(db);
    if (set === 'real' && v > 0 && v < LATEST_SCHEMA_VERSION) backupBeforeMigration(c, v); // spec: back up before every migration
    initDatabase(c);
    if (set === 'perf' && !isOnboarded(db)) seedPerf(c, localToday());
    ctx = c;
  }
  return ctx;
}

/**
 * Switch the whole app to another database file. The demo is rebuilt from scratch every time it's
 * opened and deleted when it's left, so nothing typed into it lingers.
 */
function openDataSet(next: DataSet): void {
  const previous = dataSet();
  ctx?.db.close?.();
  ctx = null;
  latestAlerts = [];
  checkedAt = '';
  if (next === 'demo') deleteQuietly(DATA_SET_FILE.demo);
  setDataSet(next);
  const c = getCtx();
  if (next === 'demo') seedDemo(c, localToday());
  if (previous === 'demo' && next !== 'demo') deleteQuietly(DATA_SET_FILE.demo);
  notify();
}

function deleteQuietly(file: string) {
  try {
    deleteDatabaseSync(file);
  } catch {
    // not there yet
  }
}

export const enterDemo = () => openDataSet('demo');
export const showRealData = () => {
  if (dataSet() !== 'real') openDataSet('real');
};

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Called after every committed write (and setting change). Returns an unsubscribe function. */
export function onDatabaseChange(l: () => void): () => void {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
}

let trace: number[] | null = null;

/** Performance check: times every live query re-run until `stop()` is called (ms, slowest first). */
export function traceLiveQueries(): { stop: () => number[] } {
  const t: number[] = [];
  trace = t;
  return {
    stop: () => {
      trace = null;
      return t.sort((a, b) => b - a);
    },
  };
}

/**
 * One live query's last result. It re-runs only when the database or the deps change, and the new
 * result shares every unchanged part with the previous one (shareEqual), so a write that doesn't
 * change what a component shows doesn't re-render it. Before this, every save re-rendered the whole
 * app, navigator included (~100 ms at 10,000 rows).
 */
class QueryCache<T> {
  private version = -1;
  private key = '';
  private value: T | undefined;

  /** `focused` false: a screen not on view (another tab, or under a sheet) keeps its last result until it's shown again. */
  get(v: number, key: string, query: (db: Db) => T, focused: boolean): T {
    if (!focused && this.version !== -1 && this.key === key) return this.value as T;
    if (this.version !== v || this.key !== key) {
      const t = trace ? performance.now() : 0;
      const next = query(getCtx().db);
      if (trace) trace.push(performance.now() - t);
      this.value = this.key === key ? shareEqual(this.value, next) : next;
      this.version = v;
      this.key = key;
    }
    return this.value as T;
  }
}

/**
 * Re-runs `query` whenever the database changes or `deps` (primitives) change, while its screen is
 * on view; a screen out of view catches up when it's shown again. Queries are synchronous.
 */
export function useLiveQuery<T>(query: (db: Db) => T, deps: readonly (string | number | boolean | null)[] = []): T {
  const key = JSON.stringify(deps);
  const [cache] = useState(() => new QueryCache<T>());
  const focused = useScreenFocused();
  // `query` is intentionally not compared: callers pass an inline closure whose inputs are `deps`.
  const snapshot = () => cache.get(version, key, query, focused);
  return useSyncExternalStore(subscribe, snapshot);
}

/**
 * Whether the screen around this component is on view; always true outside a screen (the root
 * layout, the theme). All four tabs stay mounted, and without this every save re-ran every tab's
 * figures (14 queries, ~55 ms at 10,000 rows) while only one screen could be seen.
 */
function useScreenFocused(): boolean {
  const navigation = useContext(NavigationContext);
  const subscribeFocus = useCallback(
    (l: () => void) => {
      if (!navigation) return () => undefined;
      const offFocus = navigation.addListener('focus', l);
      const offBlur = navigation.addListener('blur', l);
      return () => {
        offFocus();
        offBlur();
      };
    },
    [navigation],
  );
  return useSyncExternalStore(subscribeFocus, () => navigation?.isFocused() ?? true);
}
