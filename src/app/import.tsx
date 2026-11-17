/**
 * Import from a spreadsheet (CSV or XLSX): pick → preview → import. Nothing is written until
 * "Import"; then everything is written at once and can be undone as a whole.
 */
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import { router } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { useState } from 'react';
import { ActionSheetIOS, ActivityIndicator, Alert, Switch, View } from 'react-native';

import { AppText, Button, Card, Chip, Divider, HeaderButton, Icon, Screen, SectionHeader } from '../design/components';
import { useTheme } from '../design/ThemeProvider';
import { SPACE } from '../design/tokens';
import { ImportFormatError } from '../domain/importer';
import { formatINR } from '../domain/money';
import { CategoryPicker } from '../features/entry/CategoryPicker';
import { readImportFile, type ReadResult } from '../import/readGrid';
import { TEMPLATE_CSV, TEMPLATE_FILE_NAME } from '../import/template';
import { listAccounts } from '../services/accountService';
import { ValidationError } from '../services/context';
import { commitImport, listImports, planImport, PRESET_LABEL, undoImport, type CategoryChoice, type ImportPlan, type SourceCategory } from '../services/importService';
import { categoryInfo } from '../services/reportQueries';
import { getCtx, useLiveQuery } from '../state/appDb';
import { showToast } from '../state/toast';

const fmtDate = (d: string, year = true) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: year ? 'numeric' : undefined });

export default function Import() {
  const [file, setFile] = useState<{ name: string; read: ReadResult } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pick = async () => {
    setError(null);
    const res = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true, type: '*/*' });
    if (res.canceled) return;
    const asset = res.assets[0];
    setLoading(true);
    try {
      const read = await readImportFile(new File(asset.uri).bytesSync());
      setFile({ name: asset.name, read });
    } catch (e) {
      setError(e instanceof ImportFormatError || e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  return file ? (
    <Preview file={file} onCancel={() => setFile(null)} />
  ) : (
    <Picker onPick={pick} loading={loading} error={error} />
  );
}

function Picker({ onPick, loading, error }: { onPick: () => void; loading: boolean; error: string | null }) {
  const { colors } = useTheme();
  const imports = useLiveQuery((db) => listImports(db));
  const shareTemplate = async () => {
    const f = new File(Paths.cache, TEMPLATE_FILE_NAME);
    f.write(TEMPLATE_CSV);
    await Sharing.shareAsync(f.uri, { UTI: 'public.comma-separated-values-text', mimeType: 'text/csv' });
  };
  const undo = (id: string, name: string, n: number) =>
    Alert.alert(`Undo “${name}”?`, `Its ${n} transactions move to Recently deleted, and every total updates.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Undo import', style: 'destructive', onPress: () => showToast(`Removed ${undoImport(getCtx(), id)} imported transactions`) },
    ]);

  return (
    <Screen modal title="Import" subtitle="From a CSV or Excel file. You preview before anything is saved." headerRight={<HeaderButton title="Done" onPress={() => router.back()} />}>
      <Card style={{ gap: SPACE.md }}>
        <AppText variant="bodyStrong">Supported files</AppText>
        <View style={{ gap: SPACE.sm }}>
          {[
            ['tablecells', 'Your expense sheets', 'DATE, PLACE, AMOUNT, CATEGORY (ACCOUNT and TIME optional). CREDIT rows become refunds.'],
            ['doc.text', 'The Finance template', 'date, type, amount, account, category… with expenses, income and transfers.'],
            ['square.grid.3x3', 'Other spreadsheets', 'Anything with a date column and an amount column. Dates are read day-first (05/04/26 = 5 April).'],
          ].map(([icon, title, body]) => (
            <View key={title} style={{ flexDirection: 'row', gap: SPACE.md }}>
              <Icon name={icon} size={18} color={colors.accent} style={{ marginTop: 2 }} />
              <View style={{ flex: 1 }}>
                <AppText variant="callout">{title}</AppText>
                <AppText variant="caption" tone="secondary">{body}</AppText>
              </View>
            </View>
          ))}
        </View>
        {loading ? (
          <ActivityIndicator color={colors.accent} />
        ) : (
          <Button title="Choose a file…" icon="doc" onPress={onPick} />
        )}
        {error && <AppText variant="callout" tone="expense">{`⚠ ${error}`}</AppText>}
        <Button title="Share the template" variant="ghost" icon="square.and.arrow.up" onPress={shareTemplate} />
      </Card>

      {imports.length > 0 && (
        <>
          <SectionHeader title="Past imports" />
          <Card style={{ paddingVertical: SPACE.xs }}>
            {imports.map((b, i) => (
              <View key={b.id}>
                {i > 0 && <Divider />}
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.md, minHeight: 56 }}>
                  <View style={{ flex: 1 }}>
                    <AppText variant="callout" numberOfLines={1}>{b.file_name}</AppText>
                    <AppText variant="caption" tone="secondary">
                      {b.undone_at ? `Undone · was ${b.row_count} rows` : `${fmtDate(b.created_at.slice(0, 10))} · ${b.live} of ${b.row_count} rows still in the app`}
                    </AppText>
                  </View>
                  {!b.undone_at && b.live > 0 && <Chip label="Undo" icon="arrow.uturn.backward" onPress={() => undo(b.id, b.file_name, b.live)} />}
                </View>
              </View>
            ))}
          </Card>
        </>
      )}
    </Screen>
  );
}

function choiceLabel(c: CategoryChoice, names: Map<string, { name: string; parentName: string | null }>): string {
  if (c.kind === 'skip') return "Don't import";
  if (c.kind === 'auto') return 'Usual category for the payee, else Uncategorised';
  const n = names.get(c.categoryId);
  return n ? (n.parentName ? `${n.parentName} › ${n.name}` : n.name) : '?';
}

function Preview({ file, onCancel }: { file: { name: string; read: ReadResult }; onCancel: () => void }) {
  const { colors } = useTheme();
  const [accounts, setAccounts] = useState<Record<string, string>>({});
  const [categories, setCategories] = useState<Record<string, CategoryChoice>>({});
  const [includeDuplicates, setIncludeDuplicates] = useState(false);
  const [picking, setPicking] = useState<{ key: string; kind: 'expense' | 'income' } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const optsKey = JSON.stringify([accounts, categories, includeDuplicates]);
  const plan: ImportPlan = useLiveQuery(
    (db) => planImport(db, file.read.sheet, { fileName: file.name, fileSha256: file.read.sha256, accounts, categories, includeDuplicates }),
    [optsKey],
  );
  const appAccounts = useLiveQuery((db) => listAccounts(db));
  const names = useLiveQuery((db) => categoryInfo(db));
  const accName = (id: string | null) => appAccounts.find((a) => a.id === id)?.name ?? '?';
  const r = plan.ready;

  const editCategory = (s: SourceCategory) =>
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: s.label,
        message: `${s.count} row${s.count === 1 ? '' : 's'} · ${formatINR(s.total)}`,
        options: ['Expense category…', 'Money in (refund or income)…', 'Usual category for each payee', "Don't import these rows", 'Cancel'],
        cancelButtonIndex: 4,
        destructiveButtonIndex: 3,
      },
      (i) => {
        if (i === 0) setPicking({ key: s.key, kind: 'expense' });
        else if (i === 1) setPicking({ key: s.key, kind: 'income' });
        else if (i === 2) setCategories((c) => ({ ...c, [s.key]: { kind: 'auto' } }));
        else if (i === 3) setCategories((c) => ({ ...c, [s.key]: { kind: 'skip' } }));
      },
    );

  const doImport = () => {
    setBusy(true);
    setError(null);
    try {
      const ctx = getCtx();
      const { batchId, created } = commitImport(ctx, plan);
      router.back();
      showToast(`Imported ${created} transactions`, {
        actions: [{ label: 'Undo', onPress: () => showToast(`Removed ${undoImport(getCtx(), batchId)} imported transactions`) }],
      });
    } catch (e) {
      setBusy(false);
      setError(e instanceof ValidationError ? e.errors.join(' ') : `Nothing was imported: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const problems = plan.rows.filter((p) => p.status === 'error');
  const historyAccounts = plan.sourceAccounts.filter((a) => a.historyCount > 0);
  const tc = plan.totalCheck;

  return (
    <Screen
      modal
      title="Check the import"
      subtitle={`${file.name}${file.read.sheetName ? ` · sheet “${file.read.sheetName}”` : ''} · ${PRESET_LABEL[plan.preset]}`}
      headerRight={<HeaderButton title="Back" onPress={onCancel} />}
      footer={
        <View style={{ gap: SPACE.sm }}>
          {error && <AppText variant="callout" tone="expense">{`⚠ ${error}`}</AppText>}
          <Button title={r.count ? `Import ${r.count} transaction${r.count === 1 ? '' : 's'}` : 'Nothing to import'} disabled={!r.count} loading={busy} onPress={doImport} />
        </View>
      }
    >
      {plan.previousImport && (
        <Card style={{ flexDirection: 'row', gap: SPACE.md, marginBottom: SPACE.md }}>
          <Icon name="exclamationmark.triangle" size={18} color={colors.warning} />
          <AppText variant="callout" tone="warning" style={{ flex: 1 }}>
            {`You imported this exact file on ${fmtDate(plan.previousImport.at.slice(0, 10))}. Rows already in the app are marked as duplicates and left out.`}
          </AppText>
        </Card>
      )}

      <Card style={{ gap: SPACE.sm }}>
        <AppText variant="heading" testID="import-ready">{`${r.count} ready to import`}</AppText>
        {r.count > 0 && (
          <AppText variant="callout" tone="secondary">
            {`${fmtDate(r.firstDate!)} – ${fmtDate(r.lastDate!)}`}
          </AppText>
        )}
        <Divider />
        <Line label="Spending" value={formatINR(r.expenses)} />
        {r.moneyIn > 0 && <Line label="Money in (refunds and income)" value={formatINR(r.moneyIn)} />}
        {r.transfers > 0 && <Line label="Transfers" value={formatINR(r.transfers)} />}
        <Line label="Rows in the file" value={String(plan.rows.length)} />
        {plan.counts.duplicate > 0 && <Line label="Already in the app (left out)" value={String(plan.counts.duplicate)} tone="warning" />}
        {plan.counts.error > 0 && <Line label="Can't be imported" value={String(plan.counts.error)} tone="warning" />}
        {plan.counts.skipped > 0 && <Line label="Skipped by you" value={String(plan.counts.skipped)} />}
      </Card>

      {tc.kind !== 'none' && (
        <Card style={{ flexDirection: 'row', gap: SPACE.md, marginTop: SPACE.md }}>
          <Icon name={tc.kind === 'match' ? 'checkmark.circle' : 'exclamationmark.triangle'} size={18} color={tc.kind === 'match' ? colors.income : colors.warning} />
          <AppText variant="callout" tone={tc.kind === 'match' ? 'secondary' : 'warning'} style={{ flex: 1 }} testID="import-total-check">
            {tc.kind === 'match'
              ? `Matches the file's TOTAL row (${formatINR(tc.total)}).`
              : `The file's TOTAL row says ${formatINR(tc.fileTotal)}, but its ${plan.rows.length} rows add up to ${formatINR(tc.rowsTotal)}.${tc.prefixRows ? ` ${formatINR(tc.fileTotal)} is the sum of the first ${tc.prefixRows} rows only, so the TOTAL formula probably wasn't extended.` : ''} The import uses the rows themselves.`}
          </AppText>
        </Card>
      )}

      {historyAccounts.length > 0 && (
        <Card style={{ flexDirection: 'row', gap: SPACE.md, marginTop: SPACE.md }}>
          <Icon name="clock.arrow.circlepath" size={18} color={colors.accent} />
          <AppText variant="callout" tone="secondary" style={{ flex: 1 }}>
            {historyAccounts
              .map((a) => {
                const acc = appAccounts.find((x) => x.id === a.accountId);
                return `${a.historyCount} row${a.historyCount === 1 ? ' is' : 's are'} dated before ${acc?.name}'s opening balance (${acc ? fmtDate(acc.opening_date) : ''}). They go to “${acc?.name} · history”: they count in their month's spending and reports, but don't change today's balance, which your opening balance already includes.`;
              })
              .join('\n\n')}
          </AppText>
        </Card>
      )}

      <SectionHeader title="Accounts" />
      <Card style={{ gap: SPACE.md }}>
        {plan.sourceAccounts.map((a) => (
          <View key={a.key} style={{ gap: SPACE.xs }}>
            <AppText variant="callout">{`${a.label} · ${a.count} row${a.count === 1 ? '' : 's'}`}</AppText>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm }}>
              {appAccounts.map((x) => (
                <Chip key={x.id} label={x.name} selected={a.accountId === x.id} onPress={() => setAccounts((m) => ({ ...m, [a.key]: x.id }))} />
              ))}
            </View>
            {a.guessed && a.accountId && <AppText variant="caption" tone="secondary">{`Matched to ${accName(a.accountId)} by name. Tap another to change.`}</AppText>}
          </View>
        ))}
      </Card>

      <SectionHeader title="Categories" />
      <AppText variant="caption" tone="secondary" style={{ marginBottom: SPACE.sm }}>
        {`Tap a line to change where its rows go.${r.suggested ? ` ${r.suggested} row${r.suggested === 1 ? '' : 's'} got the payee's usual category.` : ''}${r.fallback ? ` ${r.fallback} will be Uncategorised; recategorise them later.` : ''}`}
      </AppText>
      <Card style={{ paddingVertical: SPACE.xs }}>
        {plan.sources.map((s, i) => (
          <View key={s.key}>
            {i > 0 && <Divider />}
            <View style={{ minHeight: 56, justifyContent: 'center', paddingVertical: SPACE.sm }}>
              <Chip label={`${s.label} · ${s.count}`} onPress={() => editCategory(s)} icon={s.choice.kind === 'skip' ? 'nosign' : s.choice.kind === 'income' ? 'arrow.down.left' : 'tag'} />
              <AppText variant="caption" tone={s.choice.kind === 'skip' ? 'warning' : 'secondary'} style={{ marginTop: SPACE.xs }}>
                {`→ ${choiceLabel(s.choice, names)}${s.choice.kind === 'income' ? ' (money in)' : ''} · ${formatINR(s.total)}${s.note ? ` · ${s.note}` : ''}`}
              </AppText>
            </View>
          </View>
        ))}
      </Card>

      {plan.counts.duplicate > 0 || (includeDuplicates && plan.rows.some((p) => p.duplicate)) ? (
        <>
          <SectionHeader title="Duplicates" />
          <Card style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.md }}>
            <AppText variant="callout" tone="secondary" style={{ flex: 1 }}>
              {`${plan.rows.filter((p) => p.duplicate).length} rows match a transaction already in the app (same date, amount and payee). Import them anyway?`}
            </AppText>
            <Switch value={includeDuplicates} onValueChange={setIncludeDuplicates} trackColor={{ true: colors.accent }} accessibilityLabel="Import duplicates anyway" testID="import-dupes" />
          </Card>
        </>
      ) : null}

      {problems.length > 0 && (
        <>
          <SectionHeader title={`Can't be imported (${problems.length})`} />
          <Card style={{ gap: SPACE.sm }}>
            {problems.slice(0, 50).map((p) => (
              <AppText key={p.row.line} variant="caption" tone="secondary">
                {`Row ${p.row.line}${p.row.date ? ` · ${fmtDate(p.row.date, false)}` : ''}${p.row.payee ? ` · ${p.row.payee}` : ''}: ${p.errors.join('; ')}`}
              </AppText>
            ))}
            {problems.length > 50 && <AppText variant="caption" tone="secondary">{`…and ${problems.length - 50} more`}</AppText>}
            <AppText variant="caption" tone="secondary">Fix these in the file and import again (rows already imported are skipped as duplicates), or add them by hand.</AppText>
          </Card>
        </>
      )}

      <CategoryPicker
        visible={!!picking}
        kind={picking?.kind ?? 'expense'}
        selectedId={null}
        onClose={() => setPicking(null)}
        onPick={(c) => {
          if (picking) setCategories((m) => ({ ...m, [picking.key]: { kind: picking.kind, categoryId: c.id } }));
          setPicking(null);
        }}
      />
    </Screen>
  );
}

function Line({ label, value, tone = 'primary' }: { label: string; value: string; tone?: 'primary' | 'warning' }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: SPACE.md }}>
      <AppText variant="callout" tone="secondary" style={{ flex: 1 }}>{label}</AppText>
      <AppText variant="callout" tone={tone} tabular>{value}</AppText>
    </View>
  );
}
