// Abrir Bardo desde un enlace (App.jsx + production-bridge.js de la web).
// Formatos aceptados:
//   https://<origen>/?guild=<id>&channel=<id>&document=<destino>   (webChannelUrl)
//   bardo:///?guild=…&channel=…&document=…                          (esquema propio)
// <destino> es el de `bardo:open:` (share-link.js). El Worker dice si la persona
// no puede verlo (GET /api/docs con x-bardo-custom-id → launchDenied) y Bardo
// lo explica sin revelar dónde está, igual que la web (LaunchNoticeDialog).
import { useSyncExternalStore } from 'react';

import { ApiError, channelJson, channelStore } from '@/core';
import { fetchDocument } from '@/features/docs/api';
import { openLaunchTarget, parseLaunchTarget, type LaunchTarget } from './links';
import type { LaunchNotice } from './model';

export { launchRequestFromParams, type LaunchNotice, type LaunchRequest } from './model';

let notice: LaunchNotice | null = null;
const listeners = new Set<() => void>();

function setNotice(next: LaunchNotice | null) {
  notice = next;
  listeners.forEach(listener => listener());
}

export function clearLaunchNotice() {
  setNotice(null);
}

export function useLaunchNotice() {
  return useSyncExternalStore(
    listener => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => notice,
    () => notice,
  );
}

channelStore.onLeave(() => setNotice(null));

const DENIED = new Set(['doc', 'meeting', 'task']);

/** Pregunta al Worker si el destino es de otro canal (sin decir cuál). */
async function deniedKind(target: string): Promise<'doc' | 'meeting' | 'task' | null> {
  try {
    const payload = await channelJson<{ launchDenied?: string | null }>('/api/docs?initial=1', {
      headers: { 'x-bardo-custom-id': `bardo:open:${target}` },
      retry: false,
    });
    return payload?.launchDenied && DENIED.has(payload.launchDenied) ? (payload.launchDenied as 'doc' | 'meeting' | 'task') : null;
  } catch {
    return null;
  }
}

async function resolveDocument(target: Extract<LaunchTarget, { type: 'doc' }>, current: () => boolean) {
  try {
    const doc = await fetchDocument(target.id);
    if (!current()) return;
    if (!doc) setNotice({ kind: 'missing', id: target.id });
    else if (doc.archived) setNotice({ kind: 'archived', id: doc.id, title: doc.title || null });
    else openLaunchTarget(target);
  } catch {
    if (current()) openLaunchTarget(target);
  }
}

/**
 * Después de abrir el canal del enlace: comprueba el acceso y navega, o deja
 * un aviso para Inicio. Nunca lanza.
 */
export async function resolveLaunch(raw: string | null) {
  const session = channelStore.getState().session;
  const current = () => channelStore.getState().session === session;
  setNotice(null);
  const target = parseLaunchTarget(raw);
  if (target.type === 'home') return;
  if (raw && (target.type === 'doc' || ((target.type === 'planner' || target.type === 'kanban') && target.id))) {
    const denied = await deniedKind(raw.replace(/^bardo:open:/, ''));
    if (!current()) return;
    if (denied) {
      setNotice({ kind: 'denied', target: denied });
      return;
    }
  }
  if (target.type === 'doc') {
    await resolveDocument(target, current);
    return;
  }
  openLaunchTarget(target);
}

/** «Restaurar» del aviso de documento archivado (POST /api/docs/:id/restore). */
export async function restoreLaunchDocument(id: string) {
  try {
    await channelJson(`/api/docs/${encodeURIComponent(id)}/restore`, { method: 'POST', idempotent: true });
    setNotice(null);
    openLaunchTarget({ type: 'doc', id, edit: false });
    return true;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) setNotice({ kind: 'missing', id });
    return false;
  }
}
