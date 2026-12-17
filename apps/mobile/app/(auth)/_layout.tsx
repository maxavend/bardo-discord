import { Stack } from 'expo-router';

export default function AuthLayout() {
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: 'transparent' } }}>
      <Stack.Screen name="sign-in" options={{ animation: 'fade' }} />
      <Stack.Screen name="welcome" options={{ animation: 'fade', gestureEnabled: false }} />
      <Stack.Screen
        name="servers"
        options={{ animation: 'default', headerShown: false }}
      />
    </Stack>
  );
}
