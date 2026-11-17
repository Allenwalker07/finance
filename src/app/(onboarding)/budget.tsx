import { useState } from 'react';
import { View } from 'react-native';

import { AppText, Button, Card, Screen, TextField } from '../../design/components';
import { SPACE } from '../../design/tokens';
import { formatINR, parseAmount } from '../../domain/money';
import { daysInMonth, localToday, parseDate } from '../../domain/period';
import { ValidationError } from '../../services/context';
import { completeOnboarding } from '../../services/onboardingService';
import { getCtx } from '../../state/appDb';
import { asOfDate, useOnboardingDraft } from '../../features/onboarding/draft';

export default function Budget() {
  const [draft, setDraft] = useOnboardingDraft();
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const today = localToday();
  const { y, m } = parseDate(today);
  const days = daysInMonth(y, m);

  const parsed = draft.budgetText.trim() ? parseAmount(draft.budgetText) : null;
  const budgetError = parsed && (!parsed.ok ? parsed.error : parsed.value < 0 ? 'Budget must be zero or more' : null);

  const finish = (withBudget: boolean) => {
    setError(null);
    if (withBudget && (budgetError || !parsed)) {
      setError(budgetError || 'Enter a budget, or skip for now');
      return;
    }
    setSaving(true);
    try {
      completeOnboarding(getCtx(), {
        displayName: draft.displayName,
        accounts: draft.accounts.map((a) => {
          const p = parseAmount(a.balanceText.trim() === '' ? '0' : a.balanceText);
          return { name: a.name, type: a.type, openingBalance: p.ok ? p.value : NaN, openingDate: asOfDate(a, today) };
        }),
        monthlyBudget: withBudget && parsed?.ok ? parsed.value : null,
      });
      // Stack.Protected switches to the main app automatically once onboarded.
    } catch (e) {
      setSaving(false);
      setError(e instanceof ValidationError ? e.errors.join('\n') : String(e));
    }
  };

  return (
    <Screen
      footerAboveKeyboard
      title="Monthly budget"
      subtitle="How much do you want to spend in a month? You can change it any time."
      footer={
        <View style={{ gap: SPACE.sm }}>
          <Button title="Finish setup" onPress={() => finish(true)} loading={saving} disabled={!parsed} />
          <Button title="Skip for now" variant="ghost" onPress={() => finish(false)} disabled={saving} />
        </View>
      }
    >
      <TextField
        label="Monthly spending budget"
        prefix="₹"
        placeholder="12,000"
        keyboardType="numbers-and-punctuation"
        value={draft.budgetText}
        onChangeText={(budgetText) => setDraft((d) => ({ ...d, budgetText }))}
        error={budgetError || null}
        autoFocus
        testID="budget-amount"
      />
      {parsed?.ok && parsed.value > 0 && (
        <Card style={{ marginTop: SPACE.lg }}>
          <AppText variant="callout" tone="secondary">
            That’s about
          </AppText>
          <AppText variant="heading" tabular>
            {`${formatINR(Math.floor(parsed.value / days / 100) * 100)} a day`}
          </AppText>
          <AppText variant="caption" tone="secondary" style={{ marginTop: SPACE.xs }}>
            {`Based on ${days} days this month.`}
          </AppText>
        </Card>
      )}
      {error && (
        <AppText variant="callout" tone="expense" style={{ marginTop: SPACE.lg }}>
          {`⚠ ${error}`}
        </AppText>
      )}
    </Screen>
  );
}
