import { router, useLocalSearchParams } from 'expo-router';
import { Pressable } from 'react-native';

import { AppText, Button, Card, EmptyState, FigureRow, Money, Screen, SectionHeader } from '../../design/components';
import { SPACE, TOUCH } from '../../design/tokens';
import { summarize } from '../../domain/ledger';
import { addDays, localToday, periodFor } from '../../domain/period';
import { openDrill } from '../../features/reports/openDrill';
import { TxListRow } from '../../features/transactions/TxListRow';
import { getAccount } from '../../services/accountService';
import { listActivity } from '../../services/activityQueries';
import { getSetting } from '../../services/setupService';
import { loadLedger } from '../../services/transactionService';
import { useLiveQuery } from '../../state/appDb';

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
        {!historyOf && (
          <Button title="Check against the bank" variant="secondary" icon="checkmark.seal" onPress={() => router.push({ pathname: '/reconcile', params: { accountId: id } })} />
        )}
      </Card>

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
