// Hojas de cuenta, disponibles también sin canal abierto.
import { Stack } from 'expo-router';

export default function ModalsLayout() {
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: 'transparent' } }}>
      <Stack.Screen name="about" />
      <Stack.Screen name="voice-library" />
    </Stack>
  );
}
