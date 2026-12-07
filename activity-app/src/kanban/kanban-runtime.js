// Un motor de Tareas por canal, compartido por Inicio y el tablero.
import {useEffect, useSyncExternalStore} from 'react';
import {toast} from '@/lib/toast';
import {getDocsStorageScope} from '../docs-storage.js';
import {isPlannerRemoteEnabled} from '../planner/planner-sync.js';
import {reportChannelAccessFailure} from '../production-launch-auth.js';
import {createKanbanEngine, KANBAN_POLL_MS} from './kanban-sync.js';

let engine = null;
let engineScope = null;
let loadPromise = null;

export function getKanbanEngine() {
  const scope = getDocsStorageScope() || 'local';
  if (!engine || engineScope !== scope) {
    engineScope = scope;
    loadPromise = null;
    engine = createKanbanEngine({
      remote: isPlannerRemoteEnabled(),
      onNotice: ({message}) => toast(message),
      onBoardReadDenied: status => {
        if (getDocsStorageScope() === scope) reportChannelAccessFailure(status);
      },
    });
  }
  return engine;
}

/** Carga el tablero una vez por sesión (Inicio y Tareas comparten la misma carga). */
export function ensureKanbanLoaded() {
  const current = getKanbanEngine();
  if (!loadPromise) loadPromise = current.load();
  return loadPromise;
}

export function reloadKanban() {
  loadPromise = null;
  return ensureKanbanLoaded();
}

export function useKanbanSnapshot() {
  const current = getKanbanEngine();
  return useSyncExternalStore(current.subscribe, current.getSnapshot, current.getSnapshot);
}

/** El tablero y su resumen comparten la carga y consultan cambios solo mientras se ven. */
export function useKanbanPolling(enabled = true, intervalMs = KANBAN_POLL_MS) {
  useEffect(() => {
    if (!enabled) return undefined;
    const current = getKanbanEngine();
    void ensureKanbanLoaded();
    if (!current.getSnapshot().remote) return undefined;
    const tick = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void current.poll();
    };
    const timer = setInterval(tick, intervalMs);
    const onVisible = () => {
      if (document.visibilityState === 'visible') tick();
    };
    document.addEventListener('visibilitychange', onVisible);
    const flushOnHide = () => current.flushNow();
    window.addEventListener('pagehide', flushOnHide);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pagehide', flushOnHide);
      current.flushNow();
    };
  }, [enabled, intervalMs]);
}

export function currentUserId() {
  return (typeof window !== 'undefined' && window.__BARDO_USER__?.id) || null;
}
