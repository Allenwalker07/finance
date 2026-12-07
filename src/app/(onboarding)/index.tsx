import { router } from 'expo-router';
import { View } from 'react-native';

import { AppText, Button, IconTile, Screen, TextField } from '../../design/components';
import { HeroTile } from '../../design/hero';
import { SPACE, type TintName } from '../../design/tokens';
import { useOnboardingDraft } from '../../features/onboarding/draft';
import { enterDemo } from '../../state/appDb';

const POINTS: { icon: string; tint: TintName; title: string }[] = [
  { icon: 'lock.shield.fill', tint: 'blue', title: 'Stays on your iPhone' },
  { icon: 'bolt.fill', tint: 'orange', title: 'Log a spend in seconds' },
  { icon: 'chart.pie.fill', tint: 'green', title: 'See where it goes' },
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
            Track your money in a few taps.
          </AppText>
        </View>
      }
      footer={<Button title="Continue" onPress={() => router.push('/accounts')} />}
    >
      <View style={{ gap: SPACE.lg, marginBottom: SPACE.xl }}>
        {POINTS.map((p) => (
          <View key={p.title} style={{ flexDirection: 'row', alignItems: 'center', gap: SPACE.lg }}>
            <IconTile name={p.icon} tint={p.tint} size={40} />
            <AppText variant="bodyStrong" style={{ flex: 1 }}>
              {p.title}
            </AppText>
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
      <Button title="Just looking? Try the demo" variant="ghost" onPress={enterDemo} style={{ marginTop: SPACE.xl }} />
    </Screen>
  );
}
