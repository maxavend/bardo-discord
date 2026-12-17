// Arranque (bootWebApp de web/web-session.js): con sesión, abre el canal de un
// enlace (?guild=&channel=&document=), si no el último canal reciente o el
// selector; sin sesión, inicio de sesión. La bienvenida se muestra una vez por
// persona. Antes de entrar comprueba la versión mínima (/api/app/version).
import { Redirect, router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';

import { APP_VERSION, ApiError, appApi, DEMO_FROM_ENV, forgetChannel, hasSeenWelcome, needsUpdate, readRecentChannels } from '@/core';
import { BootScreen, ErrorShell, launchRequestFromParams, openChannel, useSession } from '@/shell';
import { SESSION_EXPIRED_MESSAGE } from '@/shell/server-picker';

type BootFailure = 'offline' | 'update' | 'forbidden' | null;

export default function Boot() {
  const { status, user } = useSession();
  const params = useLocalSearchParams<{ guild?: string; channel?: string; document?: string }>();
  const signIn = (message?: string) => ({
    pathname: '/sign-in' as const,
    params: { ...(message ? { message } : {}), ...(launch ? { guild: launch.guildId, channel: launch.channelId, document: launch.target ?? '' } : {}) },
  });
  const [failure, setFailure] = useState<BootFailure>(null);
  const [attempt, setAttempt] = useState(0);
  const launch = launchRequestFromParams(params);
  const launchKey = launch ? `${launch.guildId}:${launch.channelId}:${launch.target ?? ''}` : '';
  const started = useRef<string | null>(null);

  const boot = useCallback(async () => {
    if (!user) return;
    const version = await appApi.version();
    if (needsUpdate(APP_VERSION, version?.minMobileVersion)) {
      setFailure('update');
      return;
    }
    // Un enlace manda; la bienvenida espera a la próxima apertura sin enlace.
    if (launch) {
      try {
        await openChannel(launch.guildId, launch.channelId, { userId: user.id, target: launch.target });
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) router.replace(signIn(SESSION_EXPIRED_MESSAGE));
        else if (error instanceof ApiError && (error.status === 403 || error.status === 400 || error.status === 404)) setFailure('forbidden');
        else setFailure('offline');
      }
      return;
    }
    if (!DEMO_FROM_ENV && !hasSeenWelcome(user.id)) {
      router.replace('/welcome');
      return;
    }
    // La demo nueva abre el canal con todos los ejemplos tras el acceso simulado.
    const recent = readRecentChannels(user.id)[0] ?? (DEMO_FROM_ENV ? { guildId: '200', channelId: '300' } : null);
    if (!recent) {
      router.replace('/servers');
      return;
    }
    try {
      await openChannel(recent.guildId, recent.channelId, { userId: user.id });
    } catch (error) {
      if (error instanceof ApiError && (error.status === 403 || error.status === 400 || error.status === 404)) {
        forgetChannel(user.id, recent.channelId);
        router.replace('/servers');
      } else if (error instanceof ApiError && error.status === 401) {
        router.replace(signIn(SESSION_EXPIRED_MESSAGE));
      } else if (error instanceof ApiError && error.status > 0 && error.status !== 503 && error.status !== 429) {
        router.replace('/servers');
      } else {
        setFailure('offline');
      }
    }
    // launchKey resume el enlace; no hace falta el objeto.
  }, [user, launchKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (status !== 'signed-in' || !user) return;
    const key = `${user.id}|${launchKey}|${attempt}`;
    if (started.current === key) return;
    started.current = key;
    setFailure(null);
    void boot().catch(() => setFailure('offline'));
  }, [status, user, launchKey, attempt, boot]);

  if (status === 'signed-out') return <Redirect href={signIn()} />;
  const retry = () => setAttempt(value => value + 1);
  if (failure === 'update') return <ErrorShell kind="update" onPrimary={retry} />;
  if (failure === 'forbidden') {
    return (
      <ErrorShell
        kind="forbidden"
        onPrimary={retry}
        secondaryLabel="Elegir otro canal"
        onSecondary={() => router.replace('/servers')}
      />
    );
  }
  if (failure === 'offline') {
    return (
      <ErrorShell
        kind="offline"
        onPrimary={retry}
        secondaryLabel="Elegir otro canal"
        onSecondary={() => router.replace('/servers')}
      />
    );
  }
  return <BootScreen label={launch ? 'Abriendo tu espacio…' : 'Abriendo Bardo…'} />;
}
