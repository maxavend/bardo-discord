// Estado compartido de la biblioteca entre pantallas (biblioteca, lector,
// editor): revisión para volver a pedir la lista, cambios optimistas mientras
// el servidor responde y documentos vistos (para «Continuar lectura»). Se
// vacía al dejar el canal (no hay recarga como en la web).
import { useSyncExternalStore } from 'react';

import { channelStore } from '@/core';

import type { DocSummary } from './types';

export interface DocPatch {
  archived?: boolean;
  archivedAt?: string | null;
  deleted?: boolean;
  linkAccess?: DocSummary['linkAccess'];
  space?: DocSummary['space'];
  role?: DocSummary['role'];
  ownerId?: string | null;
}

interface LibraryState {
  /** Sube con cada cambio: la lista se vuelve a pedir (historyRevision de App.jsx). */
  revision: number;
  /**
   * Cambios optimistas por id. `confirmed` = el servidor ya respondió; se
   * descartan cuando llega una lista pedida después de esa respuesta.
   */
  patches: Record<string, DocPatch & { at: number; confirmed?: number }>;
  /** Últimos documentos vistos (resúmenes o completos), por id. */
  seen: Record<string, DocSummary>;
}

let state: LibraryState = { revision: 0, patches: {}, seen: {} };
const listeners = new Set<() => void>();

function set(next: Partial<LibraryState>) {
  state = { ...state, ...next };
  listeners.forEach(listener => listener());
}

export const docsLibrary = {
  getState: () => state,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  },
  /** Vuelve a pedir la lista (después de crear, guardar, archivar…). */
  refresh() {
    set({ revision: state.revision + 1 });
  },
  patch(id: string, patch: DocPatch) {
    set({ patches: { ...state.patches, [id]: { ...state.patches[id], ...patch, at: Date.now(), confirmed: undefined } } });
  },
  /** El servidor aceptó el cambio: la próxima lista ya lo trae. */
  confirm(id: string) {
    const current = state.patches[id];
    if (current) set({ patches: { ...state.patches, [id]: { ...current, confirmed: Date.now() } } });
  },
  unpatch(id: string) {
    if (!state.patches[id]) return;
    const { [id]: _removed, ...rest } = state.patches;
    set({ patches: rest });
  },
  /** Una lista pedida en `since` ya refleja los cambios confirmados antes. */
  settlePatches(since: number) {
    const rest = Object.fromEntries(Object.entries(state.patches).filter(([, patch]) => !patch.confirmed || patch.confirmed > since));
    if (Object.keys(rest).length !== Object.keys(state.patches).length) set({ patches: rest });
  },
  remember(docs: DocSummary[]) {
    if (!docs.length) return;
    const seen = { ...state.seen };
    docs.forEach(doc => {
      // Un resumen (sin cuerpo) no pisa una copia completa más nueva.
      const previous = seen[doc.id];
      seen[doc.id] = previous && !doc.markdown && previous.markdown && previous.updatedAt === doc.updatedAt
        ? { ...previous, ...doc, markdown: previous.markdown }
        : doc;
    });
    set({ seen });
  },
  forget(id: string) {
    if (!state.seen[id]) return;
    const { [id]: _removed, ...rest } = state.seen;
    set({ seen: rest });
  },
  reset() {
    set({ revision: state.revision + 1, patches: {}, seen: {} });
  },
};

channelStore.onLeave(() => docsLibrary.reset());

export function useDocsLibrary() {
  return useSyncExternalStore(docsLibrary.subscribe, docsLibrary.getState, docsLibrary.getState);
}

/** Aplica los cambios optimistas a un documento (o null si se eliminó). */
export function applyPatch(doc: DocSummary, patches: LibraryState['patches']): DocSummary | null {
  const patch = patches[doc.id];
  if (!patch) return doc;
  if (patch.deleted) return null;
  const { at: _at, confirmed: _confirmed, deleted: _deleted, ...fields } = patch;
  return { ...doc, ...fields } as DocSummary;
}

// ---------------------------------------------------------------------------
// Puntos de extensión para el equipo editor (motor de guardado e importador).

type Settle = (id: string) => Promise<boolean>;
let settle: Settle = async () => true;

/**
 * El motor de guardado del editor registra aquí su `settle(id)`: compartir,
 * exportar, mover o cambiar el enlace esperan a que la cola termine
 * (production-bridge.js:632, 686-700). Sin motor, todo está guardado.
 */
export function registerDocsSettle(fn: Settle) {
  settle = fn;
  return () => {
    if (settle === fn) settle = async () => true;
  };
}

export function settleDocument(id: string) {
  return settle(id).catch(() => false);
}
