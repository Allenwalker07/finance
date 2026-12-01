import { router, useLocalSearchParams } from 'expo-router';
import { Alert, Pressable } from 'react-native';

import { AppText, Button, Card, EmptyState, FigureRow, ListRow, Money, Screen, SectionHeader } from '../../design/components';
import { SPACE, TOUCH } from '../../design/tokens';
import { summarize } from '../../domain/ledger';
import { formatINR, parseAmount } from '../../domain/money';
import { addDays, localToday, periodFor } from '../../domain/period';
import { openDrill } from '../../features/reports/openDrill';
import { TxListRow } from '../../features/transactions/TxListRow';
import { getAccount, setMinBalance } from '../../services/accountService';
import { listActivity } from '../../services/activityQueries';
import { getSetting } from '../../services/setupService';
import { loadLedger } from '../../services/transactionService';
import { getCtx, useLiveQuery } from '../../state/appDb';

export default function AccountDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const today = localToday();
  const data = useLiveQuery(
    (db) => {
      const account = getAccount(db, id);
      const period = periodFor(today, getSetting<number>(db, 'month_start_day', 1));
      const { accounts, txs } = loadLedger(db);
      const s = summarize(accounts, txs, period.start, period.end).accounts.find((a) => a.accountId === id)!;
      const historyOf = account.history_of ? getAccount(db, account.history_of).name : null;
      return { account, period, s, historyOf, rows: listActivity(db, { accountId: id }, 200) };
    },
    [id, today],
  );
  const { account, period, s, historyOf, rows } = data;
  const P = { start: period.start, end: period.end };
  const monthName = new Date(`${today}T00:00:00`).toLocaleDateString('en-IN', { month: 'long' });

  return (
    <Screen
      modal
      title={account.name}
      subtitle={historyOf ? `Imported history of ${historyOf} · not in your combined balance` : account.archived_at ? 'Archived' : undefined}
      headerRight={
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Done" style={{ minWidth: TOUCH, minHeight: TOUCH, alignItems: 'flex-end', justifyContent: 'center' }}>
          <AppText variant="bodyStrong" tone="accent">Done</AppText>
        </Pressable>
      }
    >
      <Card style={{ gap: SPACE.sm }}>
        <AppText variant="label" tone="secondary">Balance</AppText>
        <Pressable onPress={() => openDrill({ kind: 'balance', accountId: id })} accessibilityRole="button" accessibilityHint="Shows the transactions behind this amount">
          <Money paise={s.closing} kind="balance" variant="hero" />
        </Pressable>
        <AppText variant="caption" tone="secondary">
          {account.last_reconciled_at ? `Last verified with the bank on ${new Date(account.last_reconciled_at).toLocaleDateString('en-IN')}` : 'Recorded balance · not yet verified against the bank'}
        </AppText>
        {account.min_balance > 0 && s.closing < account.min_balance && (
          <AppText variant="callout" tone="warning" testID="account-below-minimum">
            {`⚠ ${formatINR(account.min_balance - s.closing)} below the ${formatINR(account.min_balance)} minimum`}
          </AppText>
        )}
        {!historyOf && (
          <Button title="Check against the bank" variant="secondary" icon="checkmark.seal" onPress={() => router.push({ pathname: '/reconcile', params: { accountId: id } })} />
        )}
      </Card>

      {!historyOf && (
        <Card style={{ paddingVertical: SPACE.xs, marginTop: SPACE.md }}>
          <ListRow
            title="Minimum balance"
            caption={account.min_balance > 0 ? 'Not counted in your combined balance or safe to spend' : 'If your bank needs one'}
            value={account.min_balance > 0 ? formatINR(account.min_balance) : 'None'}
            onPress={() => askMinBalance(account.id, account.name, account.min_balance)}
            testID="account-min-balance"
          />
        </Card>
      )}

      <SectionHeader title={`${monthName} in this account`} />
      <Card style={{ paddingVertical: SPACE.xs }}>
        {[
          ['Opening', s.opening, 'plain'],
          ['Income', s.income, 'income'],
          ['Expenses', s.expenses, 'expense'],
          ['Transfers in', s.transfersIn, 'income'],
          ['Transfers out', s.transfersOut, 'expense'],
          ...(s.other !== 0 ? [['Other movements', s.other, 'plain'] as const] : []),
          ['Closing', s.closing, 'balance'],
        ].map(([label, v, kind]) => {
          const flow = { Income: 'income', Expenses: 'expenses', 'Transfers in': 'transfersIn', 'Transfers out': 'transfersOut', 'Other movements': 'other' }[label as string] as
            | 'income' | 'expenses' | 'transfersIn' | 'transfersOut' | 'other' | undefined;
          const figure = flow
            ? ({ kind: 'account', accountId: id, flow, ...P } as const)
            : ({ kind: 'balance', accountId: id, asOf: label === 'Opening' ? addDays(period.start, -1) : period.end } as const);
          return <FigureRow key={label as string} label={label as string} paise={v as number} kind={kind as 'plain'} onPress={() => openDrill(figure)} />;
        })}
      </Card>

      <SectionHeader title="Transactions" />
      {rows.length === 0 ? (
        <EmptyState icon="list.bullet" title="Nothing yet" body="Transactions in this account will appear here." />
      ) : (
        <Card style={{ paddingVertical: SPACE.xs }}>
          {rows.map((r) => (
            <TxListRow key={r.id} row={r} />
          ))}
        </Card>
      )}
    </Screen>
  );
}

/** Ask for the bank's minimum balance; an empty answer or 0 removes it. */
function askMinBalance(id: string, name: string, current: number) {
  Alert.prompt(
    `Minimum balance for ${name}`,
    'Enter 0 for none.',
    [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Save',
        onPress: (text?: string) => {
          const r = parseAmount(text?.trim() ? text : '0');
          if (!r.ok || r.value < 0) return Alert.alert('That isn’t an amount', 'Enter the minimum in rupees, for example 500.');
          setMinBalance(getCtx(), id, r.value);
        },
      },
    ],
    'plain-text',
    current > 0 ? formatINR(current, { symbol: false }).replace(/,/g, '') : '',
    'decimal-pad',
  );
}
