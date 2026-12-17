// Inicio de sesión (DesktopSignIn de la web): «Continuar con Discord» abre la
// hoja segura del sistema (ASWebAuthenticationSession) con OAuth 2.1 + PKCE.
// Mientras tanto: «Continúa en tu navegador» y, ya autorizado, «Entrando a
// Bardo…». En desarrollo, una pulsación larga sobre el símbolo alterna el modo demo.
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useSyncExternalStore } from 'react';
import { AccessibilityInfo, Pressable, ScrollView, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { privateParams, type PrivateParams } from '@/features/private/model';
import { DEMO_FROM_ENV, isDemoMode, setDemoMode } from '@/core';
import { subscribeDemoMode } from '@/core/config';
import { launchRequestFromParams, ModuleTitle, useSession } from '@/shell';
import { bootContentEnter } from '@/theme/motion';
import { Badge, Button, DiscordMark, Heading, ShimmerText, Text, WorkspaceMark, toast } from '@/ui';

export default function SignIn() {
  const { status, error, phase, signIn, reopenSignIn, cancelSignIn, clearError, setNotice } = useSession();
  const params = useLocalSearchParams<PrivateParams & { private?: string; message?: string; guild?: string; channel?: string; document?: string }>();
  const insets = useSafeAreaInsets();
  const demo = useSyncExternalStore(subscribeDemoMode, isDemoMode, isDemoMode);

  useEffect(() => {
    if (status !== 'signed-in') return;
    if (params.private === '1') {
      router.replace({ pathname: '/private', params: privateParams({ space: params.space, doc: params.doc, invite: params.invite }) });
      return;
    }
    const launch = launchRequestFromParams({ guild: params.guild, channel: params.channel, document: params.document });
    router.replace(launch ? { pathname: '/', params: { guild: launch.guildId, channel: launch.channelId, document: launch.target ?? '' } } : '/');
  }, [status, params.guild, params.channel, params.document, params.private, params.space, params.doc, params.invite]);

  // Aviso que trae la ruta (p. ej. «Tu sesión venció…» desde Mis servidores).
  useEffect(() => {
    if (params.message) setNotice(String(params.message));
  }, [params.message, setNotice]);

  // Al cambiar de paso, VoiceOver anuncia el nuevo título.
  useEffect(() => {
    if (phase === 'waiting') AccessibilityInfo.announceForAccessibility('Continúa en tu navegador');
    if (phase === 'finishing') AccessibilityInfo.announceForAccessibility('Entrando a Bardo…');
  }, [phase]);

  const page = { flexGrow: 1, paddingTop: insets.top + 16, paddingBottom: insets.bottom + 24, paddingHorizontal: 24 };

  if (phase) {
    const finishing = phase === 'finishing';
    return (
      <ScrollView className="flex-1 bg-background" contentContainerStyle={{ ...page, justifyContent: 'center', alignItems: 'center' }} accessibilityLiveRegion="polite">
        <Animated.View entering={bootContentEnter} style={{ width: '100%', maxWidth: 420, gap: 16, alignItems: 'center' }}>
          <WorkspaceMark size={72} />
          {finishing
            ? <ShimmerText variant="heading" className="text-center">Entrando a Bardo…</ShimmerText>
            : <Heading className="text-center">Continúa en tu navegador</Heading>}
          <Text tone="muted" className="text-center">
            {finishing ? 'Listo. Estamos abriendo tu espacio.' : 'Confirma el acceso en Discord. Al terminar, volverás a Bardo.'}
          </Text>
          {!finishing ? (
            <View className="mt-2 w-full gap-2">
              <Button variant="outline" onPress={reopenSignIn}>Abrir el navegador de nuevo</Button>
              <Button variant="ghost" onPress={cancelSignIn}>Cancelar</Button>
            </View>
          ) : null}
        </Animated.View>
      </ScrollView>
    );
  }

  return (
    <ScrollView className="flex-1 bg-background" contentContainerStyle={page} alwaysBounceVertical={false}>
      <View style={{ flexGrow: 1, width: '100%', maxWidth: 440, alignSelf: 'center', gap: 32 }}>
        <Animated.View entering={bootContentEnter} style={{ flexGrow: 1, justifyContent: 'center', alignItems: 'center', gap: 28 }}>
          <Pressable
            accessibilityRole="image"
            accessibilityLabel="Bardo"
            delayLongPress={800}
            onLongPress={() => {
              if (!__DEV__ || DEMO_FROM_ENV) return;
              setDemoMode(!isDemoMode());
              toast(isDemoMode() ? 'Modo demo activado' : 'Modo demo desactivado');
            }}
            className="items-center"
          >
            <WorkspaceMark size={104} />
          </Pressable>
          <View className="items-center gap-3">
            <ModuleTitle variant="display">Entra a Bardo</ModuleTitle>
            <Text variant="title" weight="regular" tone="muted" heading={false} className="text-center" style={{ maxWidth: 320 }}>
              Tus documentos, reuniones y tareas en un solo lugar, canal por canal.
            </Text>
            {demo ? <Badge className="self-center" variant="secondary"><Text variant="caption" weight="medium">Demo</Text></Badge> : null}
          </View>
          {error ? (
            <View accessibilityRole="alert" className="rounded-2xl bg-destructive-10 p-3">
              <Text tone="destructive">{error}</Text>
            </View>
          ) : null}
        </Animated.View>
        <View className="items-center gap-4">
          <Button
            className="w-full"
            size="lg"
            haptic
            loading={status === 'signing-in'}
            accessibilityLabel="Continuar con Discord"
            onPress={() => {
              clearError();
              void signIn();
            }}
          >
            <DiscordMark />
            Continuar con Discord
          </Button>
          <Text variant="small" tone="muted" className="text-center" style={{ maxWidth: 330 }}>
            Discord te pedirá confirmar el acceso. Bardo usa tu nombre y avatar y respeta los permisos de tus canales.
          </Text>
          {__DEV__ && !DEMO_FROM_ENV ? (
            <Text variant="caption" tone="muted" className="text-center opacity-60">Desarrollo: mantén pulsado el símbolo para el modo demo.</Text>
          ) : null}
        </View>
      </View>
    </ScrollView>
  );
}
