import { router, useLocalSearchParams } from 'expo-router';
import { Alert, Pressable, View } from 'react-native';

import { AppText, Button, Card, Chip, Divider, EmptyState, Icon, Money, Screen } from '../../design/components';
import { useTheme } from '../../design/ThemeProvider';
import { SPACE, TOUCH } from '../../design/tokens';
import { formatINR } from '../../domain/money';
import { askReopen } from '../../features/close/reopen';
import { activitySubtitle, moneyKindFor } from '../../features/transactions/TxListRow';
import { activityTitle, getActivityRow } from '../../services/activityQueries';
import { PeriodClosedError } from '../../services/context';
import { listTags, setTxTags, tagsForTx } from '../../services/tagService';
import { deleteTx, restoreTx } from '../../services/transactionService';
import { getCtx, useLiveQuery } from '../../state/appDb';
import { showToast } from '../../state/toast';

type AuditRow = { action: string; at: string; before_json: string | null; after_json: string | null };

const TYPE_LABEL: Record<string, string> = {
  expense: 'Expense', income: 'Income', transfer: 'Transfer', adjustment: 'Balance adjustment',
  lend: 'Lent', borrow: 'Borrowed', repay_in: 'Repayment received', repay_out: 'Repayment made', write_off: 'Written off',
};
const FIELD_LABEL: Record<string, string> = {
  amount: 'Amount', date: 'Date', account_id: 'Account', to_account_id: 'To account', category_id: 'Category',
  description: 'Note', type: 'Type', share_amount: 'Your share', payee: 'Payee', notes: 'Notes',
};

function when(iso: string) {
  return new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: SPACE.lg, minHeight: 32, alignItems: 'center' }}>
      <AppText variant="callout" tone="secondary">{label}</AppText>
      <AppText variant="callout" style={{ flexShrink: 1, textAlign: 'right' }}>{value}</AppText>
    </View>
  );
}

export default function TxDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useTheme();
  const row = useLiveQuery((db) => getActivityRow(db, id), [id]);
  const tags = useLiveQuery((db) => tagsForTx(db, id), [id]);
  const popular = useLiveQuery((db) => listTags(db).slice(0, 6), []);
  const source = useLiveQuery(
    (db) => (row?.import_batch_id ? db.get<{ file_name: string; created_at: string }>('SELECT file_name, created_at FROM import_batches WHERE id = ?', [row.import_batch_id]) : null),
    [row?.import_batch_id ?? null],
  );
  const splitLines = useLiveQuery(
    (db) =>
      db.all<{ name: string; person_id: string; amount: number; direction: 'owed_to_me' | 'i_owe' }>(
        'SELECT p.name, s.person_id, s.amount, s.direction FROM splits s JOIN people p ON p.id = s.person_id WHERE s.transaction_id = ? ORDER BY s.rowid',
        [id],
      ),
    [id],
  );
  const rule = useLiveQuery((db) => (row?.recurring_rule_id ? db.get<{ id: string }>('SELECT id FROM recurring_rules WHERE id = ?', [row.recurring_rule_id]) : null), [row?.recurring_rule_id ?? null]);
  const history = useLiveQuery(
    (db) => db.all<AuditRow>("SELECT action, at, before_json, after_json FROM audit_log WHERE entity = 'transaction' AND entity_id = ? ORDER BY at", [id]),
    [id],
  );

  if (!row) return <Screen modal title="Transaction"><EmptyState icon="questionmark" title="Not found" body="This transaction no longer exists." /></Screen>;

  const del = () =>
    Alert.alert('Delete this transaction?', 'It moves to Recently deleted for 30 days, and every balance and total updates immediately.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          const run = () => {
            deleteTx(getCtx(), id);
            router.back();
            showToast('Deleted', { actions: [{ label: 'Undo', onPress: () => restoreTx(getCtx(), id) }] });
          };
          try {
            run();
          } catch (e) {
            if (e instanceof PeriodClosedError) askReopen(e, run);
            else showToast(String(e), { tone: 'error' });
          }
        },
      },
    ]);

  const changes = (a: AuditRow) => {
    if (a.action !== 'update' || !a.before_json || !a.after_json) return null;
    const b = JSON.parse(a.before_json);
    const n = JSON.parse(a.after_json);
    if (Array.isArray(b.tags) || Array.isArray(n.tags)) {
      const list = (t: string[] | undefined) => (t?.length ? t.map((x) => `#${x}`).join(' ') : 'none');
      return `Tags ${list(b.tags)} → ${list(n.tags)}`;
    }
    return Object.keys(FIELD_LABEL)
      .filter((k) => b[k] !== n[k])
      .map((k) => (k === 'amount' || k === 'share_amount' ? `${FIELD_LABEL[k]} ${b[k] != null ? formatINR(b[k]) : '—'} → ${n[k] != null ? formatINR(n[k]) : '—'}` : `${FIELD_LABEL[k]} changed`))
      .join(', ');
  };

  const deleted = !!row.deleted_at;
  return (
    <Screen
      modal
      title={activityTitle(row)}
      subtitle={TYPE_LABEL[row.type]}
      headerRight={
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Done" style={{ minWidth: TOUCH, minHeight: TOUCH, alignItems: 'flex-end', justifyContent: 'center' }}>
          <AppText variant="bodyStrong" tone="accent">Done</AppText>
        </Pressable>
      }
      footer={
        deleted ? (
          <Button title="Restore" icon="arrow.uturn.backward" onPress={() => { restoreTx(getCtx(), id); showToast('Restored'); }} />
        ) : (
          <View style={{ flexDirection: 'row', gap: SPACE.sm }}>
            <Button title="Edit" onPress={() => router.push({ pathname: '/entry', params: { id } })} style={{ flex: 1, paddingHorizontal: SPACE.sm }} />
            <Button title="Duplicate" variant="secondary" onPress={() => router.push({ pathname: '/entry', params: { duplicateOf: id } })} style={{ flex: 1, paddingHorizontal: SPACE.sm }} />
            <Button title="Delete" variant="danger" onPress={del} style={{ flex: 1, paddingHorizontal: SPACE.sm }} />
          </View>
        )
      }
    >
      {deleted && (
        <Card style={{ marginBottom: SPACE.lg, flexDirection: 'row', gap: SPACE.sm, alignItems: 'center' }}>
          <Icon name="trash" size={18} color={colors.warning} />
          <AppText variant="callout" tone="warning" style={{ flex: 1 }}>Deleted · not counted in any balance or total</AppText>
        </Card>
      )}
      <Card style={{ gap: SPACE.sm }}>
        <Money paise={row.share_amount ?? row.amount} kind={moneyKindFor(row)} variant="hero" />
        {row.share_amount != null && row.share_amount !== row.amount && (
          <AppText variant="callout" tone="secondary">{`Your share of ${formatINR(row.amount)} paid`}</AppText>
        )}
        <Divider />
        <Row label="Date" value={new Date(`${row.date}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })} />
        {row.type === 'transfer' ? (
          <>
            <Row label="From" value={row.account_name ?? '—'} />
            <Row label="To" value={row.to_account_name ?? '—'} />
          </>
        ) : (
          <>
            <Row label="Category" value={activitySubtitle({ ...row, account_name: null }) || '—'} />
            <Row label="Account" value={row.account_name ?? 'Paid by someone else'} />
          </>
        )}
        {row.description ? <Row label="Note" value={row.description} /> : null}
        {row.payee ? <Row label="Payee" value={row.payee} /> : null}
        {row.adjustment_reason ? <Row label="Reason" value={row.adjustment_reason} /> : null}
        {source ? <Row label="Imported from" value={`${source.file_name} · ${new Date(source.created_at).toLocaleDateString('en-IN')}`} /> : null}
        {row.person_name ? <Row label="Person" value={row.person_name} /> : null}
      </Card>

      {splitLines.length > 0 && (
        <>
          <AppText variant="label" tone="secondary" style={{ marginTop: SPACE.xl, marginBottom: SPACE.sm }}>SPLIT</AppText>
          <Card style={{ gap: SPACE.xs }}>
            {splitLines.map((l) => (
              <Pressable
                key={l.person_id}
                onPress={() => router.push({ pathname: '/person/[id]', params: { id: l.person_id } })}
                accessibilityRole="button"
                style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: TOUCH }}
              >
                <AppText variant="callout">{l.direction === 'owed_to_me' ? `${l.name} owes you` : `You owe ${l.name}`}</AppText>
                <Money paise={l.amount} variant="callout" />
              </Pressable>
            ))}
          </Card>
        </>
      )}

      {!deleted && (row.type === 'expense' || row.type === 'income' || row.type === 'transfer') && (
        <Button
          title={rule ? 'Recurring payment…' : 'Repeat this…'}
          variant="ghost"
          icon="repeat"
          onPress={() => router.push({ pathname: '/recurring-edit', params: rule ? { id: rule.id } : { fromTx: id } })}
          style={{ marginTop: SPACE.md }}
        />
      )}

      {!deleted && (
        <>
          <AppText variant="label" tone="secondary" style={{ marginTop: SPACE.xl, marginBottom: SPACE.sm }}>TAGS</AppText>
          <Card style={{ gap: SPACE.sm }}>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm }}>
              {tags.map((t) => (
                <Chip
                  key={t.id}
                  label={`#${t.name}`}
                  icon="xmark"
                  selected
                  hint="Removes this tag"
                  onPress={() => setTxTags(getCtx(), id, tags.filter((x) => x.id !== t.id).map((x) => x.name))}
                />
              ))}
              {popular
                .filter((p) => !tags.some((t) => t.id === p.id))
                .map((p) => (
                  <Chip key={p.id} label={`＋ #${p.name}`} onPress={() => setTxTags(getCtx(), id, [...tags.map((x) => x.name), p.name])} />
                ))}
              <Chip
                label="New tag…"
                icon="tag"
                onPress={() =>
                  Alert.prompt('New tag', 'For example “goa trip” or “club”.', [
                    { text: 'Cancel', style: 'cancel' },
                    { text: 'Add', onPress: (name?: string) => name?.trim() && setTxTags(getCtx(), id, [...tags.map((x) => x.name), name]) },
                  ])
                }
              />
            </View>
            <AppText variant="caption" tone="secondary">Filter by tags in Activity.</AppText>
          </Card>
        </>
      )}

      <AppText variant="label" tone="secondary" style={{ marginTop: SPACE.xl, marginBottom: SPACE.sm }}>HISTORY</AppText>
      <Card style={{ gap: SPACE.sm }}>
        {history.map((a, i) => (
          <View key={i} style={{ gap: 2 }}>
            <AppText variant="callout">{`${{ create: 'Created', update: 'Edited', delete: 'Deleted', restore: 'Restored', purge: 'Purged' }[a.action] ?? a.action} · ${when(a.at)}`}</AppText>
            {changes(a) ? <AppText variant="caption" tone="secondary">{changes(a)}</AppText> : null}
          </View>
        ))}
      </Card>
    </Screen>
  );
}
