/** "Can I afford this?": an amount checked against today's safe to spend. Nothing is saved. */
import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { AppText, Button, Card, Divider, FigureRow, HeaderButton, Icon, Screen } from '../design/components';
import { useTheme } from '../design/ThemeProvider';
import { SPACE } from '../design/tokens';
import { affordBase, canAfford } from '../domain/budget';
import { evaluateAmount, formatINR } from '../domain/money';
import { localToday } from '../domain/period';
import { Keypad } from '../features/entry/Keypad';
import { applyKey, displayAmount, hasOperator, type KeypadKey } from '../features/entry/keypadLogic';
import { accountsLabel, affordView } from '../features/plan/format';
import { getPlan } from '../services/planQueries';
import { useLiveQuery } from '../state/appDb';

export default function Afford() {
  const { colors } = useTheme();
  const today = localToday();
  const p = useLiveQuery((db) => getPlan(db, today), [today]);
  const names = useLiveQuery((db) => db.all<{ id: string; name: string }>('SELECT id, name FROM accounts'));
  const [expr, setExpr] = useState('');
  const amount = evaluateAmount(expr);
  const value = amount.ok && amount.value > 0 ? amount.value : null;

  const base = affordBase(p.spending, p.total?.allowance ?? null);
  const from = p.spending ? accountsLabel(p.spending.accountIds, (id) => names.find((a) => a.id === id)?.name) : '';
  const check = base && value != null ? canAfford(base, value) : null;
  const view = check ? affordView(check, from) : null;
  const leftLabel = base?.source === 'accounts' ? `Left in ${from} this month` : 'Left in this month’s budget';

  return (
    <Screen
      modal
      title="Can I afford this?"
      headerRight={<HeaderButton title="Done" onPress={() => router.back()} testID="afford-done" />}
      footer={
        base ? (
          <View style={{ gap: SPACE.md }}>
            <Keypad onKey={(k: KeypadKey) => setExpr((e) => applyKey(e, k))} />
            <Button
              title={value != null ? `Record ${formatINR(value)} as an expense` : 'Record it as an expense'}
              variant="secondary"
              disabled={value == null}
              onPress={() => router.replace({ pathname: '/entry', params: { amount: String(value) } })}
            />
          </View>
        ) : undefined
      }
    >
      {!base ? (
        <Card style={{ gap: SPACE.md }}>
          <AppText variant="callout" tone="secondary">
            This needs a monthly budget, or spending accounts chosen in Settings, to know what’s left this month.
          </AppText>
          <Button title="Set a budget" onPress={() => router.replace('/budget-edit')} />
        </Card>
      ) : (
        <>
          <View style={{ minHeight: 72, alignItems: 'center', justifyContent: 'center' }} accessibilityLiveRegion="polite">
            {hasOperator(expr) && <AppText variant="callout" tone="secondary" tabular numberOfLines={1}>{expr}</AppText>}
            <AppText variant="hero" tabular tone={value != null ? 'primary' : 'tertiary'} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} maxFontSizeMultiplier={1.2} testID="afford-amount">
              {hasOperator(expr) ? (value != null ? `= ${formatINR(value)}` : '= …') : displayAmount(expr)}
            </AppText>
          </View>

          {!check || !view ? (
            <Card>
              <AppText variant="callout" tone="secondary">
                {base.safeToday > 0 ? `Type an amount to check it. Safe to spend today: ${formatINR(base.safeToday)}.` : 'Type an amount to check it against what’s left this month.'}
              </AppText>
            </Card>
          ) : (
            <Card style={{ gap: SPACE.sm }}>
              <View accessible accessibilityLabel={`${view.headline}. ${view.sentence}`} testID={`afford-verdict-${check.verdict}`} style={{ gap: SPACE.xs }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm }}>
                  <Icon name={view.icon} size={22} color={colors[view.tone]} />
                  <AppText variant="heading" tone={view.tone}>{view.headline}</AppText>
                </View>
                <AppText variant="callout">{view.sentence}</AppText>
              </View>
              <Divider />
              <FigureRow
                label={check.left < 0 ? 'Already short this month by' : leftLabel}
                paise={Math.abs(check.left)}
                onPress={() => router.push('/plan-explain')}
                testID="afford-left"
              />
              <FigureRow label="− This" paise={check.amount} kind="expense" />
              <Divider />
              <FigureRow label={check.leftAfter < 0 ? 'Short by' : 'Left after it'} paise={Math.abs(check.leftAfter)} strong testID="afford-left-after" />
            </Card>
          )}
        </>
      )}
    </Screen>
  );
}
