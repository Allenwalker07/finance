/**
 * Reconcile an account: enter what the bank (or a cash count) says, see the difference, tick off the
 * recent entries against the statement, and either find what's missing or record an adjustment with a reason.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { AppText, Button, Card, Divider, FigureRow, HeaderButton, Icon, Money, Screen, SectionHeader, TextField } from '../design/components';
import { useTheme } from '../design/ThemeProvider';
import { SPACE, TOUCH } from '../design/tokens';
import { formatINR, parseAmount } from '../domain/money';
import { localToday } from '../domain/period';
import { askReopen } from '../features/close/reopen';
import { activityTitle } from '../services/activityQueries';
import { PeriodClosedError, ValidationError } from '../services/context';
import { getReconcileView, reconcile } from '../services/reconcileService';
import { getCtx, useLiveQuery } from '../state/appDb';
import { showToast } from '../state/toast';

const shortDay = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

export default function Reconcile() {
  const { accountId, date: dateParam } = useLocalSearchParams<{ accountId: string; date?: string }>();
  const { colors } = useTheme();
  const today = localToday();
  const date = dateParam && dateParam < today ? dateParam : today;
  const v = useLiveQuery((db) => getReconcileView(db, accountId, date), [accountId, date]);
  const [text, setText] = useState('');
  const [reason, setReason] = useState('');
  const [ticked, setTicked] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState<string | null>(null);

  // A negative balance (overdraft, credit card) can be typed with a leading minus.
  const neg = text.trim().startsWith('-') || text.trim().startsWith('−');
  const parsed = text.trim() ? parseAmount(text.trim().replace(/^[-−]/, '')) : null;
  const statement = parsed?.ok ? (neg ? -parsed.value : parsed.value) : null;
  const diff = statement == null ? null : statement - v.appBalance;

  const save = () => {
    if (statement == null) return;
    const run = () => {
      const r = reconcile(getCtx(), { accountId, date, statementBalance: statement, adjustmentReason: diff ? reason : null });
      showToast(r.difference === 0 ? `✓ ${v.name} verified on ${shortDay(date)}` : `${v.name}: adjustment of ${formatINR(r.difference)} recorded; verified`);
      router.back();
    };
    try {
      run();
    } catch (e) {
      if (e instanceof PeriodClosedError) askReopen(e, run);
      else setError(e instanceof ValidationError ? e.errors.join('\n') : String(e));
    }
  };

  return (
    <Screen modal title={`Reconcile ${v.name}`} subtitle={`Balance at the end of ${shortDay(date)}`} headerRight={<HeaderButton title="Cancel" onPress={() => router.back()} />}>
      <Card style={{ paddingVertical: SPACE.xs }}>
        <FigureRow label="The app says" paise={v.appBalance} kind="balance" strong />
        {v.lastReconciled && <FigureRow label={`Last verified ${shortDay(v.lastReconciled.date)}`} paise={v.lastReconciled.balance} kind="balance" />}
      </Card>

      <View style={{ marginTop: SPACE.lg }}>
        <TextField
          label="The bank (or your cash count) says"
          prefix="₹"
          placeholder="0"
          keyboardType="numbers-and-punctuation"
          value={text}
          onChangeText={(t) => {
            setText(t);
            setError(null);
          }}
          error={parsed && !parsed.ok ? parsed.error : null}
          hint="Type a minus first for an overdrawn account."
          testID="reconcile-statement"
        />
      </View>

      {diff != null && (
        <Card style={{ marginTop: SPACE.md, gap: SPACE.sm }}>
          {diff === 0 ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm }}>
              <Icon name="checkmark.seal.fill" size={20} color={colors.income} />
              <AppText variant="bodyStrong" style={{ flex: 1 }}>They match</AppText>
            </View>
          ) : (
            <>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                <AppText variant="bodyStrong" tone="warning">{diff > 0 ? 'The bank has more' : 'The bank has less'}</AppText>
                <Money paise={Math.abs(diff)} variant="bodyStrong" />
              </View>
              <AppText variant="caption" tone="secondary">
                {diff < 0
                  ? 'Usually an expense you haven’t logged. Add anything missing with ＋.'
                  : 'Usually income or a refund you haven’t logged, or an expense entered twice.'}
              </AppText>
              <TextField label="Or record the difference as an adjustment, because…" placeholder="e.g. bank charges I missed" value={reason} onChangeText={setReason} testID="reconcile-reason" />
            </>
          )}
        </Card>
      )}

      {error && (
        <AppText variant="callout" tone="expense" style={{ marginTop: SPACE.md }}>
          {`⚠ ${error}`}
        </AppText>
      )}
      <Button
        title={diff == null ? 'Enter the bank’s balance' : diff === 0 ? 'Mark as verified' : `Record adjustment of ${formatINR(diff)}`}
        onPress={save}
        disabled={diff == null || (diff !== 0 && !reason.trim())}
        style={{ marginTop: SPACE.lg }}
      />

      <SectionHeader title={v.lastReconciled ? `Since ${shortDay(v.lastReconciled.date)}` : 'All entries'} />
      <AppText variant="caption" tone="secondary" style={{ marginBottom: SPACE.sm }}>
        Tick each one you find on your statement.
      </AppText>
      <Card style={{ paddingVertical: SPACE.xs }}>
        {v.unverified.length === 0 && <AppText variant="callout" tone="secondary" style={{ paddingVertical: SPACE.md }}>No entries since then.</AppText>}
        {v.unverified.map((r, i) => {
          const on = ticked.has(r.id);
          const signed = r.type === 'transfer' ? (r.to_account_id === accountId ? r.amount : -r.amount) : ['expense', 'lend', 'repay_out'].includes(r.type) ? -r.amount : r.amount;
          return (
            <View key={r.id}>
              {i > 0 && <Divider />}
              <Pressable
                onPress={() =>
                  setTicked((s) => {
                    const next = new Set(s);
                    if (!next.delete(r.id)) next.add(r.id);
                    return next;
                  })
                }
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                accessibilityLabel={`${activityTitle(r)}, ${shortDay(r.date)}`}
                style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: TOUCH }}
              >
                <Icon name={on ? 'checkmark.circle.fill' : 'circle'} size={20} color={on ? colors.accent : colors.textTertiary} />
                <View style={{ flex: 1 }}>
                  <AppText variant="callout" numberOfLines={1}>{activityTitle(r)}</AppText>
                  <AppText variant="caption" tone="secondary">{shortDay(r.date)}</AppText>
                </View>
                <Money paise={signed} kind="delta" variant="callout" />
              </Pressable>
            </View>
          );
        })}
      </Card>
      {v.unverified.length > 0 && (
        <AppText variant="caption" tone="secondary" style={{ marginTop: SPACE.sm }}>{`${ticked.size} of ${v.unverified.length} ticked`}</AppText>
      )}
    </Screen>
  );
}
