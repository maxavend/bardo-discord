// Stack propio de la pestaña «Documentos». EQUIPO: docs (+ editor).
// Agrega aquí las rutas hijas del módulo (detalle, edición…).
import { Stack } from 'expo-router';

import { channelHeaderOptions } from '@/shell';
import { useTokens } from '@/theme/theme';
import { fonts } from '@/theme/tokens';

// Un enlace profundo a una hija deja la lista debajo (atrás vuelve a ella).
export const unstable_settings = { anchor: 'index' };

export default function DocsStack() {
  const tokens = useTokens();
  return (
    <Stack
      screenOptions={{
        headerTintColor: tokens.primary,
        headerTitleStyle: { fontFamily: fonts.headingMedium, color: tokens.foreground },
        headerBackButtonDisplayMode: 'minimal',
        contentStyle: { backgroundColor: tokens.background },
      }}
    >
      <Stack.Screen name="index" options={channelHeaderOptions('Documentos')} />
      <Stack.Screen name="[docId]/index" />
      <Stack.Screen name="[docId]/edit" options={{ gestureEnabled: true }} />
    </Stack>
  );
}
