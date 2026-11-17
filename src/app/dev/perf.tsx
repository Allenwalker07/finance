/**
 * Performance check (Deliverable 9). Meant for the 10,000-row timing database: launch with
 * `-FinanceDataSet perf -FinanceAutoPerf 1` (scripts/perf.sh) and it runs by itself and writes
 * Documents/perf-check.json. On real data it only reads: the save timing (which writes and deletes
 * test entries) is skipped, and `?auto=1` from a link is ignored, so no link can make it write.
 */
import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, View } from 'react-native';

import { AppText, Button, Card, HeaderButton, Money, Screen } from '../../design/components';
import { SPACE } from '../../design/tokens';
import { localToday } from '../../domain/period';
import { runDataChecks, writePerfResults, type PerfLine } from '../../features/perf/run';
import { startupTimes } from '../../features/perf/startup';
import { dayHeading } from '../../features/transactions/format';
import { TxListRow } from '../../features/transactions/TxListRow';
import { groupByDay, listActivity, type ActivityRow } from '../../services/activityQueries';
import { createTx, deleteTx } from '../../services/transactionService';
import { getCtx, traceLiveQueries, useLiveQuery } from '../../state/appDb';
import { dataSet } from '../../state/dataSet';

type Item = { kind: 'header'; date: string; expenses: number } | { kind: 'row'; row: ActivityRow };

const nextFrame = () => new Promise<number>((r) => requestAnimationFrame(r));
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

export default function Perf() {
  const { auto } = useLocalSearchParams<{ auto?: string }>();
  const testData = dataSet() !== 'real';
  const [lines, setLines] = useState<PerfLine[]>([]);
  const [state, setState] = useState<'idle' | 'running' | 'done'>('idle');
  const [error, setError] = useState<string | null>(null);
  const list = useRef<FlashListRef<Item>>(null);
  const today = localToday();
  // The same query and rows as the Activity tab, so a save re-renders what Activity would.
  const rows = useLiveQuery((db) => listActivity(db, {}, 300), [today]); // the Activity tab's first page
  const items: Item[] = useMemo(
    () => groupByDay(rows).flatMap((s) => [{ kind: 'header' as const, date: s.date, expenses: s.expenses }, ...s.rows.map((row) => ({ kind: 'row' as const, row }))]),
    [rows],
  );
  const count = useLiveQuery((db) => db.get<{ n: number }>('SELECT count(*) AS n FROM transactions WHERE deleted_at IS NULL')!.n);

  const saveToScreen = async (): Promise<PerfLine> => {
    const ctx = getCtx();
    const account = ctx.db.get<{ id: string }>('SELECT id FROM accounts WHERE archived_at IS NULL ORDER BY sort_order LIMIT 1')!.id;
    const category = ctx.db.get<{ id: string }>("SELECT id FROM categories WHERE name = 'Snacks'")!.id;
    const runs: { total: number; write: number; render: number; queries: number[] }[] = [];
    for (let i = 0; i < 5; i++) {
      const id = ctx.newId();
      const tracing = traceLiveQueries();
      const t = performance.now();
      createTx(ctx, { id, type: 'expense', date: today, amount: 1_000, accountId: account, categoryId: category, payee: 'Performance check' });
      const written = performance.now(); // the save, its audit entry and the budget alert check
      await nextFrame(); // React re-renders the live queries (Home underneath, and the list below)…
      const rendered = performance.now();
      await nextFrame(); // …and this frame shows the result
      const queries = tracing.stop();
      runs.push({ total: performance.now() - t, write: written - t, render: rendered - written, queries });
      deleteTx(ctx, id);
      await wait(300);
    }
    runs.sort((a, b) => a.total - b.total);
    const m = runs[2];
    return { name: 'Save → screen updated', ms: Math.round(m.total), target: 100, detail: `5 saves, median: write ${Math.round(m.write)} ms, render ${Math.round(m.render)} ms, frame ${Math.round(m.total - m.write - m.render)} ms; ${m.queries.length} live queries, slowest ${m.queries.slice(0, 6).map((q) => q.toFixed(1)).join(', ')} ms` };
  };

  const scroll = async (): Promise<PerfLine> => {
    const frames: number[] = [];
    let running = true;
    const loop = (t: number) => {
      frames.push(t);
      if (running) requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    for (let i = 1; i <= 12; i++) {
      list.current?.scrollToOffset({ offset: i * 1500, animated: true });
      await wait(350);
    }
    running = false;
    list.current?.scrollToOffset({ offset: 0, animated: false });
    const gaps = frames.slice(1).map((t, i) => t - frames[i]);
    const seconds = (frames[frames.length - 1] - frames[0]) / 1000;
    const fps = Math.round(gaps.length / seconds);
    const slow = gaps.filter((g) => g > 1000 / 30).length; // a gap this long is a visibly dropped frame
    // 60 fps: at most 1% of frames visibly late while flinging through the list.
    const late = Math.round((slow / gaps.length) * 1000) / 10;
    return { name: 'Activity scrolling: frames late', ms: fps >= 55 ? late : 100, target: 1, unit: '%', detail: `${fps} fps; ${slow} of ${gaps.length} frames late; worst ${Math.round(Math.max(...gaps))} ms` };
  };

  const run = async () => {
    setState('running');
    setLines([]);
    setError(null);
    const done: PerfLine[] = [];
    let failure: string | null = null;
    const push = (l: PerfLine) => {
      done.push(l);
      setLines([...done]);
    };
    try {
      await runDataChecks(getCtx(), push);
      if (testData) push(await saveToScreen());
      push(await scroll());
    } catch (e) {
      failure = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
      setError(failure);
    }
    const s = startupTimes();
    writePerfResults({
      at: new Date().toISOString(),
      dataSet: dataSet(),
      transactions: count,
      device: { os: Platform.OS, version: Platform.Version, ...(Platform.constants as object) },
      startup: s,
      startupMs: s.homeReady ? s.homeReady - s.jsStart : null,
      lines: done,
      error: failure,
    });
    setState('done');
  };

  useEffect(() => {
    if (auto === '1' && dataSet() === 'perf') void wait(800).then(run); // let Home finish settling first
    // run once on open in auto mode
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <Screen modal title="Performance check" subtitle={`${count.toLocaleString('en-IN')} transactions in the ${dataSet()} database`} headerRight={<HeaderButton title="Done" onPress={() => router.back()} />} scroll={false}>
      <Button title={state === 'running' ? 'Running…' : 'Run the check'} onPress={run} loading={state === 'running'} disabled={state === 'running'} />
      <Card style={{ gap: SPACE.sm, marginTop: SPACE.lg }}>
        {lines.length === 0 && (
          <AppText variant="callout" tone="secondary">
            {testData
              ? 'Each step is timed against its target from the plan.'
              : 'Read-only on your data: nothing is saved or changed. For the 10,000-row check, run scripts/perf.sh from the Mac.'}
          </AppText>
        )}
        {lines.map((l) => (
          <View key={l.name} style={{ flexDirection: 'row', gap: SPACE.sm }} accessible accessibilityLabel={`${l.name}: ${l.ms} ${l.unit === '%' ? 'percent' : 'milliseconds'}${l.target ? `, target ${Math.round(l.target)}` : ''}`}>
            <AppText variant="callout" style={{ width: 20 }}>{l.target == null ? '·' : l.ms <= l.target ? '✓' : '✗'}</AppText>
            <View style={{ flex: 1 }}>
              <AppText variant="callout">{l.name}</AppText>
              {l.detail && <AppText variant="caption" tone="secondary">{l.detail}</AppText>}
            </View>
            <AppText variant="callout" tabular>{`${l.ms} ${l.unit ?? 'ms'}${l.target ? ` / ${Math.round(l.target)}` : ''}`}</AppText>
          </View>
        ))}
        {error && <AppText variant="callout" tone="expense">{error}</AppText>}
        {state === 'done' && <AppText variant="caption" tone="secondary">Saved to Documents/perf-check.json</AppText>}
      </Card>
      <View style={{ flex: 1, marginTop: SPACE.lg }}>
        <FlashList
          ref={list}
          data={items}
          keyExtractor={(it) => (it.kind === 'header' ? `h-${it.date}` : it.row.id)}
          getItemType={(it) => it.kind}
          renderItem={({ item }) =>
            item.kind === 'header' ? (
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: SPACE.lg, paddingBottom: SPACE.xs }} accessibilityRole="header">
                <AppText variant="label" tone="secondary">{dayHeading(item.date).toUpperCase()}</AppText>
                {item.expenses !== 0 && <Money paise={item.expenses} kind="expense" variant="label" />}
              </View>
            ) : (
              <TxListRow row={item.row} />
            )
          }
        />
      </View>
    </Screen>
  );
}
