import { Stack } from 'expo-router';

import { useTheme } from '../../design/ThemeProvider';
import { OnboardingDraftProvider } from '../../features/onboarding/draft';

export default function OnboardingLayout() {
  const { colors } = useTheme();
  return (
    <OnboardingDraftProvider>
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }} />
    </OnboardingDraftProvider>
  );
}
