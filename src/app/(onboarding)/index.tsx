import { router } from 'expo-router';
import { View } from 'react-native';

import { AppText, Button, IconTile, Screen, TextField } from '../../design/components';
import { HeroTile } from '../../design/hero';
import { SPACE, type TintName } from '../../design/tokens';
import { useOnboardingDraft } from '../../features/onboarding/draft';
import { enterDemo } from '../../state/appDb';

const POINTS: { icon: string; tint: TintName; title: string; body: string }[] = [
  { icon: 'lock.shield.fill', tint: 'blue', title: 'Private and offline', body: 'Everything stays on this iPhone.' },
  { icon: 'bolt.fill', tint: 'orange', title: 'Log in seconds', body: 'An expense takes a few taps.' },
  { icon: 'tablecells.fill', tint: 'green', title: 'Month-end in Excel', body: 'A checked report and a real Excel workbook.' },
];

export default function Welcome() {
  const [draft, setDraft] = useOnboardingDraft();
  return (
    <Screen
      footerAboveKeyboard
      header={
        <View style={{ alignItems: 'center', gap: SPACE.sm, paddingTop: SPACE.lg }}>
          <HeroTile icon="indianrupeesign" />
          <AppText variant="title" accessibilityRole="header" style={{ marginTop: SPACE.md }}>
            Welcome
          </AppText>
          <AppText variant="body" tone="secondary" style={{ textAlign: 'center' }}>
            Let’s set up your money in under a minute.
          </AppText>
        </View>
      }
      footer={<Button title="Continue" onPress={() => router.push('/accounts')} />}
    >
      <View style={{ gap: SPACE.lg, marginBottom: SPACE.xl }}>
        {POINTS.map((p) => (
          <View key={p.title} style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.lg }}>
            <IconTile name={p.icon} tint={p.tint} size={40} />
            <View style={{ flex: 1 }}>
              <AppText variant="bodyStrong">{p.title}</AppText>
              <AppText variant="callout" tone="secondary">
                {p.body}
              </AppText>
            </View>
          </View>
        ))}
      </View>
      <TextField
        label="What should the app call you?"
        placeholder="Your name (optional)"
        value={draft.displayName}
        onChangeText={(displayName) => setDraft((d) => ({ ...d, displayName }))}
        autoCapitalize="words"
        returnKeyType="next"
        onSubmitEditing={() => router.push('/accounts')}
        maxLength={40}
        testID="display-name"
      />
      <Button title="Just looking? Try it with demo data" variant="ghost" onPress={enterDemo} style={{ marginTop: SPACE.xl }} />
    </Screen>
  );
}
