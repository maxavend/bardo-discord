// Raíz de la app. El orden de los imports importa:
// 1) polyfill de localStorage (expo-sqlite) antes que cualquier módulo compartido,
// 2) shim de import.meta.env y AbortSignal, 3) estilos de Uniwind.
import 'expo-sqlite/localStorage/install';
import '@/storage/launch-store';
import '@/core/env-shim';
import '@/global.css';

import { reloadAppAsync } from 'expo';
import { Stack, SplashScreen, usePathname, ThemeProvider, DarkTheme, DefaultTheme } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useState } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { KeyboardProvider } from 'react-native-keyboard-controller';

import { setVoiceUser } from '@/features/voice/voice-session';
import { isDemoMode } from '@/core/config';
import { installSharedFetch } from '@/core/fetch-adapter';
import { installRuntimeGlobals } from '@/core/runtime-globals';
import { DevControl, ErrorShell, SessionProvider, useSession } from '@/shell';
import { LaunchReady } from '@/shell/launch-ready';
import { initTheme, useColorScheme, useTokens } from '@/theme/theme';
import { LaunchArt, Toaster, sheetScreenOptions } from '@/ui';

initTheme();
installRuntimeGlobals();
installSharedFetch();
SplashScreen.preventAutoHideAsync().catch(() => {});

export { ErrorBoundary } from '@/shell/route-error-boundary';

function useNavigationTheme() {
  const scheme = useColorScheme();
  const tokens = useTokens();
  const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
  return {
    ...base,
    dark: scheme === 'dark',
    colors: {
      ...base.colors,
      primary: tokens.primary,
      background: tokens.background,
      card: tokens.background,
      text: tokens.foreground,
      border: tokens.border,
      notification: tokens.primary,
    },
  };
}

function RootStack() {
  const themeBackground = useTokens().background;
  const { user } = useSession();
  useEffect(() => {
    setVoiceUser(user?.id ?? null);
  }, [user?.id]);
  return (
    <Stack screenOptions={{ headerShown: false, animation: 'default', contentStyle: { backgroundColor: themeBackground } }}>
      <Stack.Screen name="index" />
      <Stack.Screen name="(auth)" />
      <Stack.Screen name="(channel)" />
      {/* Hojas con ruta: el grupo entero se presenta como hoja nativa. */}
      <Stack.Screen name="(modals)" options={sheetScreenOptions({ detents: [0.5, 1] })} />
      <Stack.Screen name="(dev)" options={{ presentation: 'modal' }} />
    </Stack>
  );
}

// Las rutas de datos avisan cuando termina su primera lectura, incluso si
// hay un error. El resto (acceso, bienvenida, enlaces) espera al primer frame.
const loadingRoutes = new Set(['/', '/servers', '/home', '/docs', '/meetings', '/tasks', '/voice']);

function LaunchBoundary() {
  const { status } = useSession();
  const path = usePathname();
  const contentScale = useSharedValue(1);
  const settling = useAnimatedStyle(() => ({ transform: [{ scale: contentScale.value }] }));
  const [finished, setFinished] = useState(false);
  const [ready, setReady] = useState(false);
  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    if (ready || !isDemoMode()) return;
    const timer = setTimeout(() => {
      setStalled(true);
      setReady(true);
    }, 12000);
    return () => clearTimeout(timer);
  }, [ready]);
  const show = useCallback(() => setReady(true), []);
  const finish = useCallback(() => setFinished(true), []);
  useEffect(() => {
    if (ready || status === 'booting' || loadingRoutes.has(path)) return;
    const frame = requestAnimationFrame(show);
    return () => cancelAnimationFrame(frame);
  }, [path, ready, show, status]);

  return (
    <LaunchReady.Provider value={ready ? null : show}>
      <Animated.View style={[{ flex: 1 }, !finished && settling]} accessibilityElementsHidden={!finished}>
        {stalled ? (
          <ErrorShell title="La demo tardó demasiado en abrir"
            description="Vuelve a cargar los datos de ejemplo para continuar."
            primaryLabel="Reiniciar demo" onPrimary={() => reloadAppAsync()} />
        ) : <RootStack />}
      </Animated.View>
      {!finished && <LaunchArt ready={ready} onFinish={finish} contentScale={contentScale} />}
    </LaunchReady.Provider>
  );
}

export default function RootLayout() {
  const theme = useNavigationTheme();
  const scheme = useColorScheme();
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: theme.colors.background }}>
      <KeyboardProvider>
        <ThemeProvider value={theme}>
          <SessionProvider>
            <LaunchBoundary />
            <Toaster />
            {__DEV__ ? <DevControl /> : null}
          </SessionProvider>
          <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
        </ThemeProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}
