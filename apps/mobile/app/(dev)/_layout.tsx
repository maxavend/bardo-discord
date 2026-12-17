import { Stack } from 'expo-router';

import { useTokens } from '@/theme/theme';
import { fonts } from '@/theme/tokens';

export default function DevLayout() {
  const tokens = useTokens();
  return (
    <Stack
      screenOptions={{
        headerTintColor: tokens.primary,
        headerTitleStyle: { fontFamily: fonts.headingMedium, color: tokens.foreground },
        contentStyle: { backgroundColor: tokens.background },
      }}
    >
      <Stack.Screen name="kitchen-sink" options={{ title: 'Kit de UI' }} />
    </Stack>
  );
}
