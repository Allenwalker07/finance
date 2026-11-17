/** Record money between you and someone: lent, borrowed, or settling up (either way). */
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView } from 'react-native';

import { AppText, Button, Card, Chip, HeaderButton, Screen, SectionHeader, TextField } from '../design/components';
import { SPACE } from '../design/tokens';
import { evaluateAmount, formatINR } from '../domain/money';
import { addDays, localToday } from '../domain/period';
import { askReopen } from '../features/close/reopen';
import { exprFromPaise } from '../features/entry/keypadLogic';
import { listAccounts } from '../services/accountService';
import { PeriodClosedError, ValidationError } from '../services/context';
import { balanceWith, getPerson, recordDebt, settleUp, type DebtKind } from '../services/peopleService';
import { deleteTx } from '../services/transactionService';
import { getCtx, useLiveQuery } from '../state/appDb';
import { showToast } from '../state/toast';

export default function Debt() {
  const { personId, kind } = useLocalSearchParams<{ personId: string; kind: 'lend' | 'borrow' | 'settle' }>();
  const today = localToday();
  const v = useLiveQuery((db) => ({ person: getPerson(db, personId), balance: balanceWith(db, personId), accounts: listAccounts(db) }), [personId]);
  const first = v.person.name.split(' ')[0];
  const [text, setText] = useState(() => (kind === 'settle' && v.balance !== 0 ? exprFromPaise(Math.abs(v.balance)) : ''));
  const [accountId, setAccountId] = useState(v.accounts[0]?.id ?? '');
  const [date, setDate] = useState(today);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const amount = text.trim() ? evaluateAmount(text.trim()) : null;

  const title = kind === 'lend' ? `Lent to ${first}` : kind === 'borrow' ? `Borrowed from ${first}` : v.balance > 0 ? `${first} paid you back` : `You paid ${first} back`;
  const accountLabel = kind === 'lend' || (kind === 'settle' && v.balance < 0) ? 'Paid from' : 'Received into';

  const save = () => {
    if (!amount?.ok) return;
    const ctx = getCtx();
    const id = ctx.newId();
    const run = () => {
      if (kind === 'settle') settleUp(ctx, { id, personId, amount: amount.value, accountId, date, description: note || null });
      else recordDebt(ctx, { id, kind: kind as DebtKind, personId, amount: amount.value, accountId, date, description: note || null });
      showToast(`${title}: ${formatINR(amount.value)}`, { actions: [{ label: 'Undo', onPress: () => deleteTx(getCtx(), id) }] });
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
    <Screen modal title={title} headerRight={<HeaderButton title="Cancel" onPress={() => router.back()} />} footer={<Button title={amount?.ok ? `Save ${formatINR(amount.value)}` : 'Enter an amount'} onPress={save} disabled={!amount?.ok || !accountId} />}>
      {kind === 'settle' && v.balance !== 0 && (
        <AppText variant="callout" tone="secondary" style={{ marginBottom: SPACE.md }}>
          {v.balance > 0 ? `${first} owes you ${formatINR(v.balance)}.` : `You owe ${first} ${formatINR(-v.balance)}.`}
        </AppText>
      )}
      <TextField
        label="Amount"
        prefix="₹"
        keyboardType="numbers-and-punctuation"
        value={text}
        onChangeText={(t) => {
          setText(t);
          setError(null);
        }}
        error={amount && !amount.ok ? amount.error : null}
        testID="debt-amount"
      />
      <SectionHeader title={accountLabel} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SPACE.sm }}>
        {v.accounts.map((a) => (
          <Chip key={a.id} label={a.name} selected={accountId === a.id} onPress={() => setAccountId(a.id)} />
        ))}
      </ScrollView>
      <SectionHeader title="When" />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: SPACE.sm }}>
        <Chip label="Today" selected={date === today} onPress={() => setDate(today)} />
        <Chip label="Yesterday" selected={date === addDays(today, -1)} onPress={() => setDate(addDays(today, -1))} />
      </ScrollView>
      <Card style={{ marginTop: SPACE.lg }}>
        <TextField label="Note (optional)" placeholder={kind === 'lend' ? 'e.g. concert tickets' : ''} value={note} onChangeText={setNote} testID="debt-note" />
      </Card>
      {error && (
        <AppText variant="callout" tone="expense" style={{ marginTop: SPACE.md }}>
          {`⚠ ${error}`}
        </AppText>
      )}
    </Screen>
  );
}
