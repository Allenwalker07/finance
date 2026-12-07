import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { AppText, Button, Card, Chip, Icon, Screen, Segmented, TextField } from '../../design/components';
import { useTheme } from '../../design/ThemeProvider';
import { SPACE, TOUCH } from '../../design/tokens';
import { formatINR, parseAmount } from '../../domain/money';
import { localToday, periodFor } from '../../domain/period';
import type { AccountType } from '../../services/accountService';
import { withNewAccount } from '../../features/onboarding/accountsDraft';
import { accountErrors, useOnboardingDraft, type DraftAccount } from '../../features/onboarding/draft';

const TYPES: { value: AccountType; label: string }[] = [
  { value: 'bank', label: 'Bank' },
  { value: 'cash', label: 'Cash' },
  { value: 'wallet', label: 'Wallet' },
  { value: 'savings', label: 'Savings' },
];

export default function Accounts() {
  const [draft, setDraft] = useOnboardingDraft();
  const [showErrors, setShowErrors] = useState(false);
  const { colors } = useTheme();
  const monthStart = periodFor(localToday(), 1).start;
  const firstDay = monthStart === localToday(); // the start of the month is today: nothing to choose
  const monthStartLabel = new Date(`${monthStart}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

  const update = (key: string, patch: Partial<DraftAccount>) =>
    setDraft((d) => ({ ...d, accounts: d.accounts.map((a) => (a.key === key ? { ...a, ...patch } : a)) }));
  const remove = (key: string) => setDraft((d) => ({ ...d, accounts: d.accounts.filter((a) => a.key !== key) }));
  const add = () => setDraft((d) => ({ ...d, accounts: withNewAccount(d.accounts, `a${Date.now()}`) }));
  // Accounts whose "as of" choice is open: it's tucked away because almost everyone starts from today.
  const [dated, setDated] = useState<Set<string>>(() => new Set());

  const allValid = draft.accounts.length > 0 && draft.accounts.every((a) => Object.keys(accountErrors(a, draft.accounts)).length === 0);
  const total = draft.accounts.reduce((s, a) => {
    const p = parseAmount(a.balanceText.trim() === '' ? '0' : a.balanceText);
    return p.ok ? s + p.value : s;
  }, 0);

  return (
    <Screen
      title="Your accounts"
      subtitle="Where your money is today. You can add more later."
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
            <Card key={a.key} style={{ gap: SPACE.md }}>
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: SPACE.sm }}>
                <View style={{ flex: 1 }}>
                  <TextField
                    label="Name"
                    placeholder={a.type === 'cash' ? 'Cash' : 'e.g. HDFC'}
                    value={a.name}
                    onChangeText={(name) => update(a.key, { name })}
                    testID={`account-${i}-name`}
                    autoCorrect={false}
                    spellCheck={false}
                    error={errors.name}
                    autoCapitalize="words"
                    maxLength={30}
                  />
                </View>
                {draft.accounts.length > 1 && (
                  <Pressable
                    onPress={() => remove(a.key)}
                    accessibilityRole="button"
                    accessibilityLabel={`Remove account ${a.name || i + 1}`}
                    hitSlop={12}
                    style={{ minHeight: TOUCH, minWidth: TOUCH, alignItems: 'flex-end', justifyContent: 'center' }}
                  >
                    <Icon name="xmark.circle.fill" size={22} color={colors.textTertiary} />
                  </Pressable>
                )}
              </View>
              <TextField
                label={a.asOf === 'today' ? 'Balance today' : `Balance on ${monthStartLabel}`}
                prefix="₹"
                placeholder="0"
                keyboardType="numbers-and-punctuation"
                value={a.balanceText}
                onChangeText={(balanceText) => update(a.key, { balanceText })}
                testID={`account-${i}-balance`}
                error={errors.balance}
              />
              <Segmented options={TYPES} value={a.type} onChange={(type) => update(a.key, { type })} />
              {firstDay ? null : a.asOf === 'today' && !dated.has(a.key) ? (
                <Pressable
                  onPress={() => setDated((s) => new Set(s).add(a.key))}
                  accessibilityRole="button"
                  style={{ minHeight: TOUCH, justifyContent: 'center', alignSelf: 'flex-start' }}
                >
                  <AppText variant="callout" tone="accent">{`Use the balance from ${monthStartLabel} instead`}</AppText>
                </Pressable>
              ) : (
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
              )}
            </Card>
          );
        })}
        <Button title="Add another account" variant="secondary" icon="plus" onPress={add} />
      </View>
    </Screen>
  );
}
