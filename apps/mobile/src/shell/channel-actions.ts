// Abrir y dejar un canal desde el shell (openChannel/leave de
// web/web-session.js + prepareBardoProduction, sin recargar la página).
import { router } from 'expo-router';

import { channelJson, channelStore, rememberChannel, type ChannelContext } from '@/core';
import { setHomeStatus } from './home-status';
import { resolveLaunch } from './launch';
import { TAB_PATHS } from './links';
import { startTab } from './preferences';
import { syncThemePreference } from './theme-sync';
import { reportDetectedTimeZone } from './time-zones';

let contextRequest = 0;

/** Lee el contexto de Discord del canal (nombre, personas, roles, zona horaria). */
export async function loadChannelContext() {
  const request = (contextRequest += 1);
  const session = channelStore.getState().session;
  if (!session) return null;
  setHomeStatus('context', 'loading');
  try {
    const context = await channelJson<ChannelContext>('/api/discord/channel-context');
    if (request !== contextRequest || channelStore.getState().session?.channelId !== session.channelId) return null;
    channelStore.setContext(context);
    setHomeStatus('context', 'ready');
    void reportDetectedTimeZone(context);
    return context;
  } catch {
    if (request === contextRequest) setHomeStatus('context', 'error');
    return null;
  }
}

/** Aplica cambios del espacio (Ajustes) al contexto: nombre y zona horaria. */
export function applySettingsSnapshot(snapshot: { space?: { name?: string | null }; effective?: { timeZone?: string; sources?: { timeZone?: string } } } | null) {
  const { context } = channelStore.getState();
  if (!snapshot || !context) return;
  channelStore.setContext({
    ...context,
    workspaceName: snapshot.space?.name || null,
    timeZone: snapshot.effective?.timeZone || null,
    timeZoneSource: snapshot.effective?.sources?.timeZone || null,
  });
}

export interface OpenChannelOptions {
  userId?: string;
  /** false = no navega (solo abre la sesión del canal). */
  navigate?: boolean;
  /** Destino `bardo:open:` de un enlace (documento, reunión, tarea…). */
  target?: string | null;
}

/** Abre el canal, guarda el reciente, carga el contexto y entra a su pestaña de inicio. */
export async function openChannel(guildId: string, channelId: string, { userId, navigate = true, target = null }: OpenChannelOptions = {}) {
  const session = await channelStore.open(guildId, channelId);
  const user = userId ?? session.user?.id;
  if (user) rememberChannel(user, session.guildId, session.channelId);
  void loadChannelContext();
  void syncThemePreference(user ?? null);
  if (navigate) {
    router.replace((target ? TAB_PATHS.home : TAB_PATHS[startTab()]) as never);
    if (target) void resolveLaunch(target);
  }
  return session;
}

/** Deja el canal (los módulos vacían su estado) y vuelve a Mis servidores. */
export function leaveChannel() {
  channelStore.leave();
  router.replace('/servers');
}
