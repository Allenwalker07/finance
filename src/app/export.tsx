/**
 * Export to Excel: choose a Monthly Report or a Data export, check the preview, generate. The file is
 * read back and compared with the app before it can be shared; any difference blocks it.
 */
import DateTimePicker from '@react-native-community/datetimepicker';
import Constants from 'expo-constants';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';

import { AppText, Button, Card, Chip, Divider, FigureRow, HeaderButton, Icon, Screen, SectionHeader, Segmented } from '../design/components';
import { useTheme } from '../design/ThemeProvider';
import { SPACE } from '../design/tokens';
import type { TxType } from '../domain/ledger';
import { localToday, periodFor } from '../domain/period';
import type { Discrepancy } from '../export/validate';
import { exportData, exportReport } from '../export/run';
import { TYPE_LABEL } from '../export/xlsx';
import { shareExportFile, writeExportFile } from '../features/export/files';
import { monthLabel } from '../features/reports/MonthReportView';
import { listAccounts } from '../services/accountService';
import { exportPreview, type DataRange } from '../services/exportQueries';
import { changedSinceExport, recordReportExport } from '../services/exportService';
import { startDay } from '../services/ledgerQueries';
import { availableMonths } from '../services/reportQueries';
import { getCtx, useLiveQuery } from '../state/appDb';
import { showToast } from '../state/toast';

type Kind = 'report' | 'data';
type RangeChoice = 'month' | 'range' | 'all';
const TYPES: TxType[] = ['expense', 'income', 'transfer', 'adjustment', 'lend', 'borrow', 'repay_in', 'repay_out', 'write_off'];

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const shortDay = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

export default function Export() {
  const params = useLocalSearchParams<{ key?: string }>();
  const { colors } = useTheme();
  const today = localToday();
  const months = useLiveQuery((db) => availableMonths(db, today), [today]);
  const accounts = useLiveQuery((db) => listAccounts(db, { includeArchived: true }).filter((a) => a.history_of == null));
  const [kind, setKind] = useState<Kind>('report');
  const [key, setKey] = useState(() => params.key ?? periodFor(today, startDay(getCtx().db)).key);
  const [rangeChoice, setRangeChoice] = useState<RangeChoice>('month');
  const [from, setFrom] = useState(months[0]?.start ?? today);
  const [to, setTo] = useState(today);
  const [accountIds, setAccountIds] = useState<string[]>([]);
  const [types, setTypes] = useState<TxType[]>([]);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<Discrepancy[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const range: DataRange = kind === 'report' || rangeChoice === 'month' ? { kind: 'month', key } : rangeChoice === 'range' ? { kind: 'range', start: from <= to ? from : to, end: from <= to ? to : from } : { kind: 'all' };
  const filter = kind === 'data' ? { accountIds, types } : {};
  const preview = useLiveQuery((db) => exportPreview(db, kind, range, filter, today), [kind, JSON.stringify(range), JSON.stringify(filter), today]);
  const periodText =
    range.kind === 'month' ? monthLabel(months.find((m) => m.key === range.key)?.start ?? `${range.key}-01`) : range.kind === 'range' ? `${shortDay(range.start)} – ${shortDay(range.end)}` : 'All time';
  const changed = useLiveQuery(() => (kind === 'report' ? changedSinceExport(getCtx(), key) : null), [kind, key]);

  const generate = async () => {
    setBusy(true);
    setProblems(null);
    setError(null);
    try {
      const ctx = getCtx();
      const version = Constants.expoConfig?.version ?? '0';
      const res = kind === 'report' ? await exportReport(ctx.db, key, today, ctx.now(), version) : await exportData(ctx.db, range, filter, today, ctx.now(), version);
      if (!res.ok) {
        setProblems(res.problems);
        return;
      }
      const file = writeExportFile(res.fileName, res.bytes);
      if (kind === 'report' && 'fingerprint' in res.model) recordReportExport(ctx, key, res.model.fingerprint);
      showToast(`✓ ${res.fileName} · ${res.rows} rows checked against the app`);
      await shareExportFile(file);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  const toggle = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  return (
    <Screen modal title="Export to Excel" headerRight={<HeaderButton title="Done" onPress={() => router.back()} />}>
      <Segmented
        options={[
          { value: 'report', label: 'Monthly report' },
          { value: 'data', label: 'Data export' },
        ]}
        value={kind}
        onChange={(k) => {
          setKind(k);
          setProblems(null);
        }}
      />
      <AppText variant="caption" tone="secondary" style={{ marginTop: SPACE.sm }}>
        {kind === 'report'
          ? 'One month as a formatted workbook.'
          : 'Every transaction as plain tables. Not a backup.'}
      </AppText>

      {kind === 'data' && (
        <>
          <SectionHeader title="Period" />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm }}>
            {(
              [
                ['month', 'A month'],
                ['range', 'Date range'],
                ['all', 'All time'],
              ] as const
            ).map(([v, label]) => (
              <Chip key={v} label={label} selected={rangeChoice === v} onPress={() => setRangeChoice(v)} />
            ))}
          </View>
        </>
      )}

      {(kind === 'report' || rangeChoice === 'month') && (
        <>
          {kind === 'report' && <SectionHeader title="Month" />}
          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: kind === 'data' ? SPACE.md : 0 }} contentContainerStyle={{ gap: SPACE.sm }}>
            {[...months].reverse().map((m) => (
              <Chip key={m.key} label={monthLabel(m.start, { short: true })} selected={key === m.key} onPress={() => setKey(m.key)} />
            ))}
          </ScrollView>
        </>
      )}

      {kind === 'data' && rangeChoice === 'range' && (
        <Card style={{ marginTop: SPACE.md, gap: SPACE.sm }}>
          {(
            [
              ['From', from, setFrom],
              ['To', to, setTo],
            ] as const
          ).map(([label, value, set]) => (
            <View key={label} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <AppText variant="callout">{label}</AppText>
              <DateTimePicker value={new Date(`${value}T12:00:00`)} mode="date" display="compact" accentColor={colors.accent} onValueChange={(_e, d) => set(iso(d))} />
            </View>
          ))}
        </Card>
      )}

      {kind === 'data' && (
        <>
          <SectionHeader title="Accounts" />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm }}>
            <Chip label="All" selected={accountIds.length === 0} onPress={() => setAccountIds([])} />
            {accounts.map((a) => (
              <Chip key={a.id} label={a.name} selected={accountIds.includes(a.id)} onPress={() => setAccountIds(toggle(accountIds, a.id))} />
            ))}
          </View>
          <SectionHeader title="Types" />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm }}>
            <Chip label="All" selected={types.length === 0} onPress={() => setTypes([])} />
            {TYPES.map((t) => (
              <Chip key={t} label={TYPE_LABEL[t]} selected={types.includes(t)} onPress={() => setTypes(toggle(types, t))} />
            ))}
          </View>
        </>
      )}

      <SectionHeader title="Preview" />
      <Card style={{ paddingVertical: SPACE.xs }}>
        <View style={{ paddingVertical: SPACE.sm }}>
          <AppText variant="bodyStrong">{periodText}</AppText>
          <AppText variant="caption" tone="secondary">{`${preview.count} transaction${preview.count === 1 ? '' : 's'}`}</AppText>
        </View>
        <FigureRow label="Income" paise={preview.income} kind="income" />
        <FigureRow label="Expenses" paise={preview.expenses} kind="expense" />
        <FigureRow label="Net" paise={preview.net} kind="balance" strong />
        {preview.closing != null && (
          <>
            <Divider />
            {preview.accounts.map((a) => (
              <FigureRow key={a.name} label={`${a.name} at month end`} paise={a.closing} kind="balance" />
            ))}
            <FigureRow label="Combined at month end" paise={preview.closing} kind="balance" strong />
          </>
        )}
      </Card>
      {changed && (
        <AppText variant="caption" tone="warning" style={{ marginTop: SPACE.sm }}>
          {`⚠ This month changed since your last export on ${shortDay(changed.at.slice(0, 10))} (${changed.edits} edit${changed.edits === 1 ? '' : 's'}). The new file lists them on its Notes sheet.`}
        </AppText>
      )}

      {problems && (
        <Card style={{ marginTop: SPACE.lg, gap: SPACE.sm }}>
          <View style={{ flexDirection: 'row', gap: SPACE.sm, alignItems: 'center' }}>
            <Icon name="xmark.octagon" size={20} color={colors.danger} />
            <AppText variant="bodyStrong" style={{ flex: 1 }}>Discrepancy found — nothing was shared</AppText>
          </View>
          <AppText variant="caption" tone="secondary">The file was read back and didn’t match the app, so it wasn’t saved. Please report this; your data is unchanged.</AppText>
          {problems.slice(0, 20).map((p, i) => (
            <View key={i} style={{ gap: 2 }}>
              <AppText variant="callout">{p.what}</AppText>
              <AppText variant="caption" tone="secondary">{`App: ${p.app} · File: ${p.file}`}</AppText>
            </View>
          ))}
        </Card>
      )}
      {error && (
        <AppText variant="callout" tone="expense" style={{ marginTop: SPACE.md }}>
          {`⚠ ${error}`}
        </AppText>
      )}

      <Button title={busy ? 'Building and checking…' : 'Generate and share'} icon="square.and.arrow.up" onPress={generate} loading={busy} disabled={busy} style={{ marginTop: SPACE.xl }} />
      <AppText variant="caption" tone="secondary" style={{ marginTop: SPACE.sm, textAlign: 'center' }}>
        Each file is checked against the app before you can share it.
      </AppText>
    </Screen>
  );
}
