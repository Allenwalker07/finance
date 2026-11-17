/** One person: what's owed either way, every row between you, and settle up / remind / write off. */
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Alert, Pressable, Share, View } from 'react-native';

import { AppText, Button, Card, Divider, EmptyState, HeaderButton, Icon, Money, Screen, SectionHeader, TextField } from '../../design/components';
import { useTheme } from '../../design/ThemeProvider';
import { SPACE, TOUCH } from '../../design/tokens';
import { formatINR } from '../../domain/money';
import { localToday } from '../../domain/period';
import { reminderText } from '../../domain/split';
import { balanceText } from '../../features/people/format';
import { activityTitle } from '../../services/activityQueries';
import { ValidationError } from '../../services/context';
import { balanceWith, getPerson, personHistory, renamePerson, setPersonArchived, writeOff } from '../../services/peopleService';
import { deleteTx } from '../../services/transactionService';
import { getCtx, useLiveQuery } from '../../state/appDb';
import { showToast } from '../../state/toast';

const shortDay = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

export default function Person() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colors } = useTheme();
  const v = useLiveQuery((db) => ({ person: getPerson(db, id), balance: balanceWith(db, id), history: personHistory(db, id) }), [id]);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(v.person.name);
  const [error, setError] = useState<string | null>(null);
  const b = v.balance;
  const first = v.person.name.split(' ')[0];

  const remind = () => {
    const last = v.history.find((h) => h.delta > 0);
    const what = last ? `${activityTitle(last.row)} on ${shortDay(last.row.date)}` : null;
    void Share.share({ message: reminderText(v.person.name, b, v.history.filter((h) => h.delta > 0).length === 1 ? what : null, formatINR) });
  };

  const doWriteOff = () =>
    Alert.alert(`Write off ${formatINR(b)}?`, `${first} won’t owe you this any more. It counts as your spending this month; no money moves.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'As a gift', onPress: () => runWriteOff('gift') },
      { text: 'As a bad debt', onPress: () => runWriteOff('bad_debt') },
    ]);
  const runWriteOff = (as: 'gift' | 'bad_debt') => {
    const ctx = getCtx();
    const txId = ctx.newId();
    try {
      writeOff(ctx, { id: txId, personId: id, amount: b, date: localToday(), as });
      showToast(`Written off ${formatINR(b)}`, { actions: [{ label: 'Undo', onPress: () => deleteTx(getCtx(), txId) }] });
    } catch (e) {
      showToast(e instanceof ValidationError ? e.errors.join(' ') : String(e), { tone: 'error' });
    }
  };

  const archive = () => {
    try {
      setPersonArchived(getCtx(), id, !v.person.archived_at);
      if (!v.person.archived_at) router.back();
    } catch (e) {
      setError(e instanceof ValidationError ? e.errors.join(' ') : String(e));
    }
  };

  return (
    <Screen modal title={v.person.name} subtitle={v.person.archived_at ? 'Archived' : undefined} headerRight={<HeaderButton title="Done" onPress={() => router.back()} />}>
      <Card style={{ gap: SPACE.sm }}>
        <AppText variant="label" tone="secondary">{b > 0 ? `${first} owes you` : b < 0 ? `You owe ${first}` : 'Balance'}</AppText>
        {b === 0 ? <AppText variant="hero">All settled</AppText> : <Money paise={Math.abs(b)} variant="hero" />}
        {b !== 0 && <Button title="Settle up" icon="checkmark.circle" onPress={() => router.push({ pathname: '/debt', params: { personId: id, kind: 'settle' } })} />}
        {b > 0 && (
          <View style={{ flexDirection: 'row', gap: SPACE.sm }}>
            <Button title="Send a reminder" variant="secondary" icon="square.and.arrow.up" onPress={remind} style={{ flex: 1 }} />
            <Button title="Write off" variant="ghost" onPress={doWriteOff} style={{ flex: 1 }} />
          </View>
        )}
      </Card>

      <View style={{ flexDirection: 'row', gap: SPACE.sm, marginTop: SPACE.md }}>
        <Button title={`Lent to ${first}`} variant="secondary" icon="arrow.up.right" onPress={() => router.push({ pathname: '/debt', params: { personId: id, kind: 'lend' } })} style={{ flex: 1 }} />
        <Button title={`Borrowed`} variant="secondary" icon="arrow.down.left" onPress={() => router.push({ pathname: '/debt', params: { personId: id, kind: 'borrow' } })} style={{ flex: 1 }} />
      </View>
      <AppText variant="caption" tone="secondary" style={{ marginTop: SPACE.sm }}>
        Lending and paying back are never income or spending.
      </AppText>

      <SectionHeader title="History" />
      {v.history.length === 0 ? (
        <EmptyState icon="clock" title="Nothing yet" body={`Split a bill with ${first} from ＋, or record money lent or borrowed above.`} />
      ) : (
        <Card style={{ paddingVertical: SPACE.xs }}>
          {v.history.map((h, i) => (
            <View key={h.row.id}>
              {i > 0 && <Divider />}
              <Pressable
                onPress={() => router.push({ pathname: '/tx/[id]', params: { id: h.row.id } })}
                accessibilityRole="button"
                accessibilityLabel={`${activityTitle(h.row)}, ${shortDay(h.row.date)}, ${h.delta > 0 ? 'they owe you' : 'you owe'} ${formatINR(Math.abs(h.delta))} more; balance ${balanceText(h.balance)}`}
                style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, minHeight: TOUCH + 8 }}
              >
                <View style={{ flex: 1 }}>
                  <AppText variant="callout" numberOfLines={1}>{activityTitle(h.row)}</AppText>
                  <AppText variant="caption" tone="secondary">{`${shortDay(h.row.date)} · then ${balanceText(h.balance)}`}</AppText>
                </View>
                <Money paise={h.delta} kind="delta" variant="callout" />
                <Icon name="chevron.right" size={12} color={colors.textTertiary} />
              </Pressable>
            </View>
          ))}
        </Card>
      )}

      <SectionHeader title="About" />
      <Card style={{ gap: SPACE.sm }}>
        {renaming ? (
          <>
            <TextField label="Name" value={name} onChangeText={setName} autoCapitalize="words" testID="person-rename" />
            <Button
              title="Save name"
              variant="secondary"
              onPress={() => {
                try {
                  renamePerson(getCtx(), id, name);
                  setRenaming(false);
                  setError(null);
                } catch (e) {
                  setError(e instanceof ValidationError ? e.errors.join(' ') : String(e));
                }
              }}
            />
          </>
        ) : (
          <Button title="Rename" variant="ghost" onPress={() => setRenaming(true)} />
        )}
        <Button title={v.person.archived_at ? 'Unarchive' : 'Archive'} variant="ghost" onPress={archive} />
        {error && <AppText variant="callout" tone="expense">{`⚠ ${error}`}</AppText>}
      </Card>
    </Screen>
  );
}
