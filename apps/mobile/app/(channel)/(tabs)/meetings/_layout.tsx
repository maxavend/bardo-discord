// Stack propio de la pestaña «Reuniones». EQUIPO: planner.
// /meetings (Inicio), /meetings/<id> (agenda) y /meetings/<id>/recap (resumen)
// comparten un solo estado de Reuniones (PlannerProvider) y sus diálogos.
import { Stack } from 'expo-router';

import { PlannerDialogs } from '@/features/planner/components/planner-dialogs';
import { PlannerProvider } from '@/features/planner/planner-context';
import { channelHeaderOptions } from '@/shell';
import { useTokens } from '@/theme/theme';
import { fonts } from '@/theme/tokens';

// Un enlace profundo a una hija deja la lista debajo (atrás vuelve a ella).
export const unstable_settings = { anchor: 'index' };

export default function MeetingsStack() {
  const tokens = useTokens();
  return (
    <PlannerProvider>
      <Stack
        screenOptions={{
          headerTintColor: tokens.primary,
          headerTitleStyle: { fontFamily: fonts.headingMedium, color: tokens.foreground },
          headerBackButtonDisplayMode: 'minimal',
          contentStyle: { backgroundColor: tokens.background },
        }}
      >
        <Stack.Screen name="index" options={channelHeaderOptions('Reuniones')} />
        <Stack.Screen name="[id]/index" options={{ title: 'Reunión', headerTitle: '' }} />
        <Stack.Screen name="[id]/recap" options={{ title: 'Resumen', headerTitle: '' }} />
      </Stack>
      <PlannerDialogs />
    </PlannerProvider>
  );
}
