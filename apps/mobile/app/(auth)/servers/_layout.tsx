import { Stack } from 'expo-router';

import { AccountMenu } from '@/shell';
import { useTokens } from '@/theme/theme';
import { fonts } from '@/theme/tokens';

export default function ServersLayout() {
  const tokens = useTokens();
  return (
    <Stack
      screenOptions={{
        headerShown: true,
        headerLargeTitle: true,
        headerTransparent: true,
        headerShadowVisible: false,
        headerLargeTitleStyle: { fontFamily: fonts.headingSemibold, color: tokens.foreground },
        headerTitleStyle: { fontFamily: fonts.headingMedium, color: tokens.foreground },
        headerTintColor: tokens.primary,
        headerBackButtonDisplayMode: 'minimal',
        contentStyle: { backgroundColor: tokens.background },
        headerRight: () => <AccountMenu />,
      }}
    >
      <Stack.Screen name="index" options={{ title: 'Mis servidores' }} />
      <Stack.Screen name="[guildId]" options={{ title: 'Canales' }} />
    </Stack>
  );
}
