// «Para retomar» de Inicio: el borrador sin terminar y el último documento
// leído (draft y continueDoc de la web, App.jsx:2306). Lee las mismas claves
// locales que escriben el editor y el lector (docs-storage.js de la web), así
// que no hay un segundo registro que mantener sincronizado.
import { useMemo, useSyncExternalStore } from 'react';
import { channelStore } from '@/core';
import { readDraft, readLastOpened } from '@/features/docs/storage';
export { readLastOpened } from '@/features/docs/storage';

export interface HomeDraft {
  title: string;
  /** 'personal' si el borrador es de tu espacio personal. */
  space?: 'channel' | 'personal';
}

export interface HomeLastOpened {
  id: string;
  offset?: number;
  at?: number;
}

const listeners = new Set<() => void>();
let version = 0;
const notify = () => {
  version += 1;
  listeners.forEach(listener => listener());
};

export function readHomeDraft(): HomeDraft | null {
  const draft = readDraft();
  return draft ? { title: draft.title ?? '', space: draft.space ?? 'channel' } : null;
}

/** Avisa a Inicio que el borrador o la última lectura cambiaron. */
export function notifyHomeResume() {
  notify();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const off = channelStore.subscribe(listener);
  return () => {
    listeners.delete(listener);
    off();
  };
}

/** Borrador y último documento del canal abierto. Se vuelve a leer en cada render (lecturas síncronas). */
export function useHomeResume() {
  const revision = useSyncExternalStore(subscribe, () => `${version}:${channelStore.getState().session?.channelId ?? ''}`);
  return useMemo(() => ({ revision, draft: readHomeDraft(), lastOpened: readLastOpened() }), [revision]);
}
