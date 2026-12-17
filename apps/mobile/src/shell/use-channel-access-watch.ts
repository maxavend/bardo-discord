// Revisa el acceso al canal abierto cada 60 s y al volver la app al frente
// (main.jsx:313-345 de la web: HEAD /api/discord/channel-context). Un 401/403
// persistente lo marca channelFetch (onAccessLost) y (channel)/_layout muestra
// el error. Sin respuesta no se distingue desconexión de denegación: se ignora.
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { channelFetch, channelStore, useChannelState } from '@/core';

const INTERVAL_MS = 60_000;
const TIMEOUT_MS = 10_000;

export function useChannelAccessWatch() {
  const { session, accessLost } = useChannelState(channelStore);
  const channelId = session?.channelId ?? null;

  useEffect(() => {
    if (!channelId || accessLost) return;
    let pending = false;
    const check = async () => {
      if (pending || AppState.currentState !== 'active') return;
      pending = true;
      try {
        await channelFetch('/api/discord/channel-context', {
          method: 'HEAD',
          cache: 'no-store',
          retry: false,
          timeoutMs: TIMEOUT_MS,
        });
      } catch {
        // Sin respuesta: puede ser falta de red; no es una denegación.
      } finally {
        pending = false;
      }
    };
    const interval = setInterval(check, INTERVAL_MS);
    const subscription = AppState.addEventListener('change', next => {
      if (next === 'active') void check();
    });
    return () => {
      clearInterval(interval);
      subscription.remove();
    };
  }, [channelId, accessLost]);
}
