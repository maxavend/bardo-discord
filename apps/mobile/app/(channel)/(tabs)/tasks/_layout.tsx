// Stack propio de la pestaña «Tareas». EQUIPO: kanban.
// Agrega aquí las rutas hijas del módulo (detalle, edición…).
import { Stack } from 'expo-router';

import { channelHeaderOptions } from '@/shell';
import { sheetScreenOptions } from '@/ui';
import { useTokens } from '@/theme/theme';
import { fonts } from '@/theme/tokens';

// Un enlace profundo a una hija deja la lista debajo (atrás vuelve a ella).
export const unstable_settings = { anchor: 'index' };

export default function TasksStack() {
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
      {/* Cabecera opaca: el tablero calcula su alto con el espacio que queda debajo. */}
      <Stack.Screen name="index" options={{ ...channelHeaderOptions('Tareas'), headerTransparent: false }} />
      {/* Detalle de una tarea (#kanban-card:<id> en la web). */}
      <Stack.Screen name="[cardId]" options={sheetScreenOptions({ detents: [0.88, 1] })} />
    </Stack>
  );
}
