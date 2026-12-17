// Arnés de capturas (solo desarrollo + modo demo). Con
// EXPO_PUBLIC_BARDO_DEV_CONTROL=<url de un JSON local> la app lee un guion al
// arrancar y lo aplica sin tocar la pantalla:
//   { "theme": "light" | "dark" | "system",
//     "signIn": true,                       // entra al backend demo
//     "channel": { "guildId": "200", "channelId": "300" },
//     "route": "/kitchen-sink" }
// Sirve para capturas automáticas en el simulador; en producción no existe.
import { router } from 'expo-router';
import { useEffect, useRef } from 'react';

import { isDemoMode, markWelcomeSeen } from '@/core';
import { setThemePreference, type ThemePreference } from '@/theme/theme';

import { openChannel } from './channel-actions';
import { useSession } from './session-provider';

type DevScript = {
  theme?: ThemePreference;
  signIn?: boolean;
  channel?: { guildId: string; channelId: string };
  route?: string;
};

const CONTROL_URL = process.env.EXPO_PUBLIC_BARDO_DEV_CONTROL ?? '';
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export function DevControl() {
  const { status, user, signIn } = useSession();
  const script = useRef<DevScript | null | undefined>(undefined);
  const done = useRef(new Set<string>());

  useEffect(() => {
    if (!__DEV__ || !CONTROL_URL || !isDemoMode() || status === 'booting' || status === 'signing-in') return;
    let cancelled = false;
    const once = (step: string) => {
      if (done.current.has(step)) return false;
      done.current.add(step);
      return true;
    };
    (async () => {
      if (script.current === undefined) {
        script.current = null;
        const response = await fetch(`${CONTROL_URL}?t=${Date.now()}`).catch(() => null);
        script.current = response?.ok ? ((await response.json().catch(() => null)) as DevScript | null) : null;
      }
      const plan = script.current;
      if (!plan || cancelled) return;
      if (plan.theme && once('theme')) setThemePreference(plan.theme);
      if (plan.signIn && status === 'signed-out' && once('signIn')) {
        await signIn();
        return; // el efecto vuelve a correr con la sesión iniciada
      }
      if (status !== 'signed-in' || !user) return;
      if (once('welcome')) markWelcomeSeen(user.id);
      // Deja que el arranque (app/index) termine su propia navegación primero.
      await wait(1200);
      if (cancelled) return;
      if (plan.channel && once('channel')) {
        await openChannel(plan.channel.guildId, plan.channel.channelId, { userId: user.id }).catch(() => {});
        await wait(800);
      }
      if (plan.route && once('route')) router.push(plan.route as never);
    })();
    return () => {
      cancelled = true;
    };
  }, [status, user, signIn]);

  return null;
}
