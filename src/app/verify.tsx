/** Verify my data: every check with a ✓ or the problems found. Read-only; nothing is changed. */
import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { AppText, Button, Card, Divider, HeaderButton, Icon, Screen } from '../design/components';
import { useTheme } from '../design/ThemeProvider';
import { SPACE } from '../design/tokens';
import { localToday } from '../domain/period';
import { runChecks, type Check } from '../services/verifyService';
import { getCtx } from '../state/appDb';

export default function Verify() {
  const { colors } = useTheme();
  const run = () => {
    const t0 = Date.now();
    const checks = runChecks(getCtx().db, localToday());
    return { checks, ms: Date.now() - t0 };
  };
  const [result, setResult] = useState<{ checks: Check[]; ms: number }>(run);
  const ok = result.checks.every((c) => c.ok);

  return (
    <Screen modal title="Verify my data" subtitle="Recounts everything independently. Nothing is changed." headerRight={<HeaderButton title="Done" onPress={() => router.back()} />}>
      <Card style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.md }}>
        <Icon name={ok ? 'checkmark.seal.fill' : 'exclamationmark.triangle.fill'} size={28} color={ok ? colors.income : colors.warning} />
        <View style={{ flex: 1 }}>
          <AppText variant="bodyStrong" testID="verify-summary">{ok ? 'Everything checks out' : `${result.checks.filter((c) => !c.ok).length} check${result.checks.filter((c) => !c.ok).length === 1 ? '' : 's'} found problems`}</AppText>
          <AppText variant="caption" tone="secondary">{`${result.checks.length} checks in ${result.ms} ms`}</AppText>
        </View>
      </Card>

      <Card style={{ marginTop: SPACE.md, gap: SPACE.sm }}>
        {result.checks.map((c, i) => (
          <View key={c.id} style={{ gap: SPACE.xs }} accessible accessibilityLabel={`${c.title}: ${c.ok ? 'passed' : 'failed'}. ${c.detail.join('. ')}`}>
            {i > 0 && <Divider />}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.sm, marginTop: i > 0 ? SPACE.sm : 0 }}>
              <Icon name={c.ok ? 'checkmark.circle.fill' : 'xmark.circle.fill'} size={20} color={c.ok ? colors.income : colors.danger} />
              <AppText variant="bodyStrong" style={{ flex: 1 }}>{c.title}</AppText>
            </View>
            {c.detail.map((d, j) => (
              <AppText key={j} variant="caption" tone={c.ok ? 'secondary' : 'warning'} style={{ marginLeft: 28 }}>
                {d}
              </AppText>
            ))}
          </View>
        ))}
      </Card>

      {!ok && (
        <AppText variant="caption" tone="secondary" style={{ marginTop: SPACE.md }}>
          Your data hasn’t been changed. Restore the most recent backup from before the problem, or share a backup for help.
        </AppText>
      )}
      <Button title="Run again" variant="secondary" icon="arrow.clockwise" onPress={() => setResult(run())} style={{ marginTop: SPACE.lg }} />
    </Screen>
  );
}
