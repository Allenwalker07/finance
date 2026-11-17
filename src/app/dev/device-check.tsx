/**
 * Phase 0 device spike. Runs on the iPhone and proves:
 *  1. expo-sqlite adapter + migrations + services work on-device (mandatory ₹16,000 scenario)
 *  2. ExcelJS generates and re-reads a genuine .xlsx under Hermes
 *  3. The file can be written and shared through the iOS share sheet
 * Replaced by the real app shell (Expo Router) in Phase 1.
 */
import { getRandomBytes } from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { deleteDatabaseAsync } from 'expo-sqlite';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { Pressable, SafeAreaView, ScrollView, StyleSheet, Text, View } from 'react-native';

import { openExpoDb } from '../../db/expoDb';
import { setRandomSource } from '../../db/ids';
import type { Db } from '../../db/types';
import { balances, summarize } from '../../domain/ledger';
import { formatINR } from '../../domain/money';
import { buildSpikeWorkbook, readBackSpike } from '../../export/spikeWorkbook';
import { createAccount } from '../../services/accountService';
import { makeCtx } from '../../services/context';
import { initDatabase } from '../../services/setupService';
import { createTx, deleteTx, loadLedger } from '../../services/transactionService';

setRandomSource(getRandomBytes);

type Step = { name: string; ok: boolean; detail: string; ms: number };

async function timed(name: string, fn: () => string | Promise<string>): Promise<Step> {
  const t = performance.now();
  try {
    const detail = await fn();
    return { name, ok: true, detail, ms: Math.round(performance.now() - t) };
  } catch (e) {
    return { name, ok: false, detail: e instanceof Error ? `${e.name}: ${e.message}` : String(e), ms: Math.round(performance.now() - t) };
  }
}

const count = (db: Db, sql: string) => db.get<{ n: number }>(sql)!.n;

async function runSpike(push: (s: Step) => void): Promise<string | null> {
  let xlsxUri: string | null = null;
  try {
    await deleteDatabaseAsync('spike.db');
  } catch {
    // first run: nothing to delete
  }
  const db = openExpoDb('spike.db');
  const ctx = makeCtx(db);
  const id = (table: string, name: string) => db.get<{ id: string }>(`SELECT id FROM ${table} WHERE name = ?`, [name])!.id;

  push(await timed('Open DB, migrate, seed defaults', () => {
    initDatabase(ctx);
    return `${count(db, 'SELECT count(*) AS n FROM categories')} categories seeded`;
  }));

  push(await timed('Mandatory scenario (₹16,000)', () => {
    const A = createAccount(ctx, { name: 'Account A', type: 'bank', openingBalance: 1_000_000, openingDate: '2026-10-01' });
    const B = createAccount(ctx, { name: 'Account B', type: 'bank', openingBalance: 500_000, openingDate: '2026-10-01' });
    createTx(ctx, { id: ctx.newId(), type: 'income', date: '2026-10-02', amount: 200_000, accountId: A, categoryId: id('categories', 'Allowance') });
    createTx(ctx, { id: ctx.newId(), type: 'expense', date: '2026-10-03', amount: 100_000, accountId: A, categoryId: id('categories', 'Food & Dining') });
    createTx(ctx, { id: ctx.newId(), type: 'transfer', date: '2026-10-04', amount: 300_000, accountId: A, toAccountId: B });
    const { accounts, txs } = loadLedger(db);
    const bal = balances(accounts, txs);
    const s = summarize(accounts, txs, '2026-10-01', '2026-10-31');
    const got = [bal.byAccount.get(A), bal.byAccount.get(B), bal.combined, s.income, s.expenses, s.netCashFlow, txs.length];
    const want = [800_000, 800_000, 1_600_000, 200_000, 100_000, 100_000, 3];
    if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`got ${JSON.stringify(got)}`);
    return `A ${formatINR(bal.byAccount.get(A)!)} · B ${formatINR(bal.byAccount.get(B)!)} · combined ${formatINR(bal.combined)} · net ${formatINR(s.netCashFlow)}`;
  }));

  push(await timed('Same form saved 3× → one row', () => {
    const tx = { id: ctx.newId(), type: 'expense' as const, date: '2026-10-05', amount: 1_000, accountId: id('accounts', 'Account A'), categoryId: id('categories', 'Snacks') };
    const results = [createTx(ctx, tx), createTx(ctx, tx), createTx(ctx, tx)].map((r) => r.created);
    if (JSON.stringify(results) !== '[true,false,false]') throw new Error(`created flags ${JSON.stringify(results)}`);
    deleteTx(ctx, tx.id); // keep scenario totals clean (soft delete)
    return 'created, ignored, ignored';
  }));

  push(await timed('Speed: 200 saves + full reload', () => {
    const acc = id('accounts', 'Account B');
    const cat = id('categories', 'Cafes');
    const t0 = performance.now();
    for (let i = 0; i < 200; i++) {
      createTx(ctx, { id: ctx.newId(), type: 'expense', date: '2026-10-06', amount: 500, accountId: acc, categoryId: cat });
    }
    const perSave = (performance.now() - t0) / 200;
    const t1 = performance.now();
    loadLedger(db);
    const reload = performance.now() - t1;
    db.transaction((tx) => tx.run('UPDATE transactions SET deleted_at = ? WHERE category_id = ?', [ctx.now(), cat]));
    if (perSave > 10) throw new Error(`${perSave.toFixed(2)} ms per save exceeds the 10 ms budget`);
    return `${perSave.toFixed(2)} ms per save · ledger reload ${reload.toFixed(1)} ms`;
  }));

  push(await timed('Reference: cost of one await', async () => {
    const t = performance.now();
    for (let i = 0; i < 200; i++) await Promise.resolve();
    return `${((performance.now() - t) / 200).toFixed(2)} ms per await (why the data layer is synchronous)`;
  }));

  push(await timed('Foreign keys enforced inside saves', () => {
    const fk = db.transaction((tx) => tx.get<{ foreign_keys: number }>('PRAGMA foreign_keys'));
    if (fk?.foreign_keys !== 1) throw new Error('foreign_keys is OFF inside transactions');
    return 'PRAGMA foreign_keys = 1';
  }));

  push(await timed('Rollback on failure', () => {
    try {
      db.transaction((tx) => {
        tx.run("INSERT INTO settings (key, value_json) VALUES ('rollback_probe', '1')");
        throw new Error('probe');
      });
    } catch {
      // expected
    }
    if (db.get('SELECT 1 FROM settings WHERE key = ?', ['rollback_probe'])) throw new Error('row survived a rolled-back transaction');
    return 'nothing written';
  }));

  push(await timed('ExcelJS write + read-back (1,000 rows)', async () => {
    const rows = Array.from({ length: 1000 }, (_, i) => ({
      id: `T${i + 1}`,
      date: `2026-10-${String((i % 31) + 1).padStart(2, '0')}`,
      type: i % 5 === 0 ? 'income' : 'expense',
      amountPaise: 1_000 + ((i * 7919) % 500_000),
      category: 'Food & Dining',
      account: 'Account A',
    }));
    const bytes = await buildSpikeWorkbook(rows);
    const back = await readBackSpike(bytes);
    const expectExp = rows.filter((r) => r.type === 'expense').reduce((s, r) => s + r.amountPaise, 0);
    if (back.rows !== 1000 || back.uniqueIds !== 1000 || back.expensePaise !== expectExp || !back.datesAreDates || !back.amountsAreNumbers)
      throw new Error(`read-back mismatch ${JSON.stringify(back)}`);
    const file = new File(Paths.document, 'Finance_Spike.xlsx');
    if (file.exists) file.delete();
    file.create();
    file.write(bytes);
    xlsxUri = file.uri;
    return `${(bytes.length / 1024).toFixed(0)} KB, totals match to the paisa`;
  }));

  return xlsxUri;
}

export default function DeviceCheck() {
  const [steps, setSteps] = useState<Step[]>([]);
  const [uri, setUri] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  useEffect(() => {
    const all: Step[] = [];
    const push = (s: Step) => {
      all.push(s);
      setSteps((prev) => [...prev, s]);
    };
    runSpike(push)
      .then(setUri)
      .catch((e) => push({ name: 'Spike crashed', ok: false, detail: String(e), ms: 0 }))
      .finally(() => {
        setDone(true);
        // Results file so the Mac can read them: devicectl copy from appDataContainer Documents/device-check.json
        try {
          const f = new File(Paths.document, 'device-check.json');
          if (f.exists) f.delete();
          f.create();
          f.write(JSON.stringify({ at: new Date().toISOString(), steps: all }, null, 2));
        } catch {
          // diagnostics only
        }
      });
  }, []);

  const allOk = done && steps.length > 0 && steps.every((s) => s.ok);

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.container}>
        <Text style={styles.title}>Device check</Text>
        <Text style={styles.subtitle}>{done ? (allOk ? 'All checks passed' : 'Some checks failed') : 'Running…'}</Text>
        {steps.map((s) => (
          <View key={s.name} style={styles.card}>
            <Text style={styles.stepName}>{s.ok ? '✓' : '✗'} {s.name}</Text>
            <Text style={styles.detail}>{s.detail}</Text>
            <Text style={styles.ms}>{s.ms} ms</Text>
          </View>
        ))}
        {uri && (
          <Pressable
            style={styles.button}
            onPress={() => Sharing.shareAsync(uri, { UTI: 'org.openxmlformats.spreadsheetml.sheet' })}
            accessibilityRole="button"
          >
            <Text style={styles.buttonText}>Share Finance_Spike.xlsx</Text>
          </Pressable>
        )}
      </ScrollView>
      <StatusBar style="auto" />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#F7F5F0' },
  container: { padding: 24, gap: 12 },
  title: { fontSize: 28, fontWeight: '600', color: '#121416' },
  subtitle: { fontSize: 16, color: '#2F7D78', marginBottom: 8 },
  card: { backgroundColor: '#FFFFFF', borderRadius: 12, padding: 16, gap: 4 },
  stepName: { fontSize: 16, fontWeight: '600', color: '#121416' },
  detail: { fontSize: 14, color: '#3A3F44', fontVariant: ['tabular-nums'] },
  ms: { fontSize: 12, color: '#8A8F94' },
  button: { backgroundColor: '#2F7D78', borderRadius: 12, padding: 16, alignItems: 'center', marginTop: 8, minHeight: 44 },
  buttonText: { color: '#FFFFFF', fontSize: 16, fontWeight: '600' },
});
