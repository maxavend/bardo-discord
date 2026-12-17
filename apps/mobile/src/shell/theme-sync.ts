// El tema es de cada persona (theme-sync.js de la web): se guarda en su cuenta
// (Ajustes → personal) y el iPhone guarda una copia para arrancar ya con el tema
// correcto. /api/settings/* necesita un canal abierto: una elección hecha antes
// de entrar a un canal queda «pendiente» y se sube al entrar al primero.
import { bardoEvents, channelJson, channelStore } from '@/core';
import { kv } from '@/storage/kv';
import {
  getStoredThemePreference,
  getThemePreference,
  resetThemePreference,
  setThemePreference,
  type ThemePreference,
} from '@/theme/theme';

const OWNER_KEY = 'bardo-theme-preference-owner';
const PENDING_KEY = 'bardo-theme-preference-pending';

const currentUserId = () => channelStore.getState().session?.user?.id ?? null;

function setPending(pending: boolean) {
  if (pending) kv.set(PENDING_KEY, '1');
  else kv.remove(PENDING_KEY);
}

const isPending = () => kv.get(PENDING_KEY) === '1';

function store(preference: ThemePreference, userId: string | null) {
  setThemePreference(preference);
  if (userId) kv.set(OWNER_KEY, userId);
  bardoEvents.emit('bardo-theme-change', preference);
}

async function upload(preference: ThemePreference) {
  try {
    await channelJson('/api/settings/personal', { method: 'PATCH', body: { theme: preference }, idempotent: true });
    setPending(false);
  } catch {
    // Sin conexión: queda en el iPhone y se sube en la próxima apertura.
    setPending(true);
  }
}

/** Elección manual: se aplica al tiro y se guarda en el iPhone y en la cuenta. */
export function saveThemePreference(preference: ThemePreference, userId: string | null = currentUserId()) {
  store(preference, userId);
  if (channelStore.getState().session) void upload(preference);
  else setPending(true);
}

/**
 * Al abrir un canal la cuenta manda. Una elección de este iPhone sin subir se
 * sube; la de otra cuenta no se hereda y se vuelve al oscuro por defecto.
 */
export async function syncThemePreference(userId: string | null = currentUserId()) {
  if (!userId || !channelStore.getState().session) return;
  const local = getStoredThemePreference();
  const owner = kv.get(OWNER_KEY);
  const mine = local && (!owner || owner === userId) ? local : null;

  let remote: ThemePreference | null;
  try {
    remote = (await channelJson<{ personal?: { theme?: ThemePreference | null } }>('/api/settings/personal', { timeoutMs: 1500, retry: false }))?.personal?.theme || null;
  } catch {
    return;
  }

  if (mine && (isPending() || !remote)) {
    store(mine, userId);
    await upload(mine);
  } else if (remote) {
    if (remote !== getThemePreference() || owner !== userId) store(remote, userId);
  } else {
    kv.remove(OWNER_KEY);
    resetThemePreference();
  }
}
