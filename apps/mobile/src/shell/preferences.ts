// Preferencias de este iPhone por canal y persona (settings-client.js de la
// web): «Al abrir Bardo» (Inicio o lo último que usaste) y el último módulo.
import { channelStore } from '@/core';
import { kv, scopedKey } from '@/storage/kv';

const START_MODULE_KEY = 'bardo.settings.start-module.v1';
const LAST_MODULE_KEY = 'bardo.settings.last-module.v1';

export type StartModule = 'home' | 'last';
/** Pestañas del canal (rutas de app/(channel)/(tabs)). */
export type ModuleTab = 'home' | 'docs' | 'meetings' | 'tasks' | 'voice';
const LAST_MODULES: ModuleTab[] = ['docs', 'meetings', 'tasks', 'voice'];

function scope() {
  const session = channelStore.getState().session;
  return { guildId: session?.guildId, channelId: session?.channelId, userId: session?.user?.id };
}

export function getStartModulePreference(): StartModule {
  return kv.get(scopedKey(START_MODULE_KEY, scope())) === 'last' ? 'last' : 'home';
}

export function setStartModulePreference(value: StartModule) {
  kv.set(scopedKey(START_MODULE_KEY, scope()), value === 'last' ? 'last' : 'home');
}

export function rememberLastModule(tab: ModuleTab) {
  if (!channelStore.getState().session) return;
  kv.set(scopedKey(LAST_MODULE_KEY, scope()), tab);
}

export function lastModule(): ModuleTab | null {
  const saved = kv.get(scopedKey(LAST_MODULE_KEY, scope())) as ModuleTab | null;
  return saved && LAST_MODULES.includes(saved) ? saved : null;
}

/** Pestaña con la que se abre el canal según «Al abrir Bardo». */
export function startTab(): ModuleTab {
  return getStartModulePreference() === 'last' ? lastModule() ?? 'home' : 'home';
}
