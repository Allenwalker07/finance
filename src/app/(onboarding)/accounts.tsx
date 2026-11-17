import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { AppText, Button, Card, Chip, Icon, Screen, TextField } from '../../design/components';
import { useTheme } from '../../design/ThemeProvider';
import { SPACE } from '../../design/tokens';
import { formatINR, parseAmount } from '../../domain/money';
import { localToday, periodFor } from '../../domain/period';
import type { AccountType } from '../../services/accountService';
import { accountErrors, useOnboardingDraft, type DraftAccount } from '../../features/onboarding/draft';

const TYPES: { type: AccountType; label: string; icon: string }[] = [
  { type: 'bank', label: 'Bank', icon: 'building.columns' },
  { type: 'cash', label: 'Cash', icon: 'banknote' },
  { type: 'wallet', label: 'Wallet', icon: 'wallet.bifold' },
  { type: 'savings', label: 'Savings', icon: 'banknote.fill' },
];

export default function Accounts() {
  const [draft, setDraft] = useOnboardingDraft();
  const [showErrors, setShowErrors] = useState(false);
  const { colors } = useTheme();
  const monthStart = periodFor(localToday(), 1).start;
  const monthStartLabel = new Date(`${monthStart}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

  const update = (key: string, patch: Partial<DraftAccount>) =>
    setDraft((d) => ({ ...d, accounts: d.accounts.map((a) => (a.key === key ? { ...a, ...patch } : a)) }));
  const remove = (key: string) => setDraft((d) => ({ ...d, accounts: d.accounts.filter((a) => a.key !== key) }));
  const add = () =>
    setDraft((d) => ({ ...d, accounts: [...d.accounts, { key: `a${Date.now()}`, name: '', type: 'bank', balanceText: '', asOf: 'today' }] }));

  const allValid = draft.accounts.length > 0 && draft.accounts.every((a) => Object.keys(accountErrors(a, draft.accounts)).length === 0);
  const total = draft.accounts.reduce((s, a) => {
    const p = parseAmount(a.balanceText.trim() === '' ? '0' : a.balanceText);
    return p.ok ? s + p.value : s;
  }, 0);

  return (
    <Screen
      title="Your accounts"
      subtitle="The accounts you spend from, with today’s balance."
      footer={
        <View style={{ gap: SPACE.sm }}>
          <AppText variant="callout" tone="secondary" style={{ textAlign: 'center' }}>
            Starting total {formatINR(total)}
          </AppText>
          <Button
            title="Continue"
            onPress={() => {
              setShowErrors(true);
              if (allValid) router.push('/budget');
            }}
          />
        </View>
      }
    >
      <View style={{ gap: SPACE.lg }}>
        {draft.accounts.map((a, i) => {
          const errors = showErrors ? accountErrors(a, draft.accounts) : {};
          return (
            <Card key={a.key}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: SPACE.md }}>
                <AppText variant="label" tone="secondary">
                  {`ACCOUNT ${i + 1}`}
                </AppText>
                {draft.accounts.length > 1 && (
                  <Pressable
                    onPress={() => remove(a.key)}
                    accessibilityRole="button"
                    accessibilityLabel={`Remove account ${a.name || i + 1}`}
                    hitSlop={12}
                  >
                    <Icon name="xmark.circle.fill" size={22} color={colors.textTertiary} />
                  </Pressable>
                )}
              </View>
              <View style={{ gap: SPACE.md }}>
                <TextField
                  label="Name"
                  placeholder={a.type === 'cash' ? 'Cash' : 'e.g. HDFC Savings'}
                  value={a.name}
                  onChangeText={(name) => update(a.key, { name })}
                  testID={`account-${i}-name`}
                  autoCorrect={false}
                  spellCheck={false}
                  error={errors.name}
                  autoCapitalize="words"
                  maxLength={30}
                />
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: SPACE.sm }}>
                  {TYPES.map((t) => (
                    <Chip key={t.type} label={t.label} icon={t.icon} selected={a.type === t.type} onPress={() => update(a.key, { type: t.type })} />
                  ))}
                </View>
                <TextField
                  label="Current balance"
                  prefix="₹"
                  placeholder="0"
                  keyboardType="numbers-and-punctuation"
                  value={a.balanceText}
                  onChangeText={(balanceText) => update(a.key, { balanceText })}
                  testID={`account-${i}-balance`}
                  error={errors.balance}
                  hint="Use a minus sign if the account is overdrawn."
                />
                <View>
                  <AppText variant="label" tone="secondary" style={{ marginBottom: SPACE.xs }}>
                    This balance is as of
                  </AppText>
                  <View style={{ flexDirection: 'row', gap: SPACE.sm }}>
                    <Chip label="Today" selected={a.asOf === 'today'} onPress={() => update(a.key, { asOf: 'today' })} />
                    <Chip label={`Start of month (${monthStartLabel})`} selected={a.asOf === 'monthStart'} onPress={() => update(a.key, { asOf: 'monthStart' })} />
                  </View>
                  <AppText variant="caption" tone="secondary" style={{ marginTop: SPACE.xs }}>
                    {a.asOf === 'today'
                      ? 'Transactions before today can’t be added to this account.'
                      : `To log everything since ${monthStartLabel}: enter the balance you had that morning.`}
                  </AppText>
                </View>
              </View>
            </Card>
          );
        })}
        <Button title="Add another account" variant="secondary" icon="plus" onPress={add} />
      </View>
    </Screen>
  );
}
