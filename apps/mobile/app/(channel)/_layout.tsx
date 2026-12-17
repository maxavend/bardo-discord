// Shell del canal abierto. Sin canal vuelve al arranque; al perder el acceso
// (401/403 en una lectura del canal o en la revisión cada 60 s) muestra el
// error de la web con «Reintentar» / «Volver a entrar» y «Elegir otro canal».
// Las pestañas viven en (tabs); Ajustes se apila encima. Los avisos de enlaces
// (sin acceso, archivado, ya no existe) se muestran sobre cualquier pestaña.
import { Redirect, Stack, router } from 'expo-router';

import { ApiError, channelStore, useChannelState } from '@/core';
import { OfficeImporterHost } from '@/features/editor/import/office-importer-host';
import { VoiceRecorderHost } from '@/features/voice';
import { WorkspaceProvider, ErrorShell, LaunchNoticeDialog, leaveChannel, openChannel, useChannelAccessWatch, useSession } from '@/shell';
import { SESSION_EXPIRED_MESSAGE } from '@/shell/server-picker';
import { useTokens } from '@/theme/theme';
import { fonts } from '@/theme/tokens';

export default function ChannelLayout() {
  const { status } = useSession();
  const { session, accessLost } = useChannelState(channelStore);
  const tokens = useTokens();
  useChannelAccessWatch();

  const userId = session?.user?.id;
  if (status === 'signed-out') return <Redirect href="/sign-in" />;
  if (!session) return <Redirect href="/" />;
  if (accessLost) {
    const expired = accessLost === 401;
    // Igual que recargar la web: vuelve a pedir el token del canal.
    const retry = async () => {
      try {
        await openChannel(session.guildId, session.channelId, { navigate: false });
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) {
          channelStore.leave();
          router.replace({ pathname: '/sign-in', params: { message: SESSION_EXPIRED_MESSAGE } });
        }
        // 403 u otro: el error sigue a la vista con su salida.
      }
    };
    return (
      <ErrorShell
        kind={expired ? 'expired' : 'forbidden'}
        onPrimary={retry}
        secondaryLabel={expired ? undefined : 'Elegir otro canal'}
        onSecondary={expired ? undefined : leaveChannel}
      />
    );
  }

  return (
    <WorkspaceProvider key={[session.guildId, session.channelId, userId].join(':')}>
      <Stack
        screenOptions={{
          headerShown: false,
          headerTintColor: tokens.primary,
          headerTitleStyle: { fontFamily: fonts.headingMedium, color: tokens.foreground },
          headerBackButtonDisplayMode: 'minimal',
          contentStyle: { backgroundColor: tokens.background },
        }}
      >
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="settings" options={{ headerShown: true, title: 'Ajustes', headerTransparent: true }} />
      </Stack>
      <LaunchNoticeDialog />
      {/* Grabador de notas de voz sobre todas las pestañas. */}
      <VoiceRecorderHost />
      {/* Conversor invisible de PDF y Word para «Subir archivo» e importaciones pendientes. */}
      <OfficeImporterHost />
    </WorkspaceProvider>
  );
}
