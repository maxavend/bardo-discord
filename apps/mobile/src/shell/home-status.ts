// Estado de carga por parte del canal (window.__bardoHomeStatus + evento
// 'bardo-home-status' de la web): docs, planner y context. Inicio lo usa para
// el aviso «No pudimos cargar … Lo que ves puede estar incompleto.» y el menú
// de cuenta para refrescar el perfil cuando llega el contexto.
import { useSyncExternalStore } from 'react';

import { bardoEvents, channelStore } from '@/core';

export type HomePart = 'docs' | 'planner' | 'context';
export type HomePartStatus = 'loading' | 'ready' | 'error';
export type HomeStatus = Partial<Record<HomePart, HomePartStatus>>;

let status: HomeStatus = {};
const listeners = new Set<() => void>();

export function getHomeStatus(): HomeStatus {
  return status;
}

export function setHomeStatus(part: HomePart, value: HomePartStatus) {
  if (status[part] === value) return;
  status = { ...status, [part]: value };
  listeners.forEach(listener => listener());
  bardoEvents.emit('bardo-home-status', status);
}

export function resetHomeStatus() {
  status = {};
  listeners.forEach(listener => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function useHomeStatus(): HomeStatus {
  return useSyncExternalStore(subscribe, getHomeStatus, getHomeStatus);
}

/** Nombres de la web para el aviso de Inicio (Home.jsx). */
export const HOME_PART_LABELS: Record<HomePart, string> = {
  docs: 'Documentos',
  planner: 'Reuniones',
  context: 'los datos del canal',
};

channelStore.onLeave(() => resetHomeStatus());
