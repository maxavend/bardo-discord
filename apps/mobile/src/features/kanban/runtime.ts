// Un motor de Tareas por canal, compartido por Inicio y el tablero
// (activity-app/src/kanban/kanban-runtime.js reescrito para iOS):
// - El motor es el de la web (kanban-sync.js) tal cual: cola optimista, poll
//   por rev, fusión en 409. Guarda en `localStorage` (expo-sqlite, síncrono),
//   con la misma clave por ámbito que la web (`…@guild:canal:persona`).
// - Las peticiones pasan por channelFetch (origen + Bearer del canal, renueva
//   el token en un 401). El motor hace sus propios reintentos: channelFetch va
//   con `retry: false`.
// - Visibilidad: AppState en vez de visibilitychange/pagehide.
// - Al dejar el canal se envía lo pendiente y se descarta el motor.
import * as ExpoCrypto from 'expo-crypto';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { channelFetch, channelStore } from '@/core';
import { toast } from '@/lib/toast';
import { docsScopeFor } from '@bardo/shared/docs-storage.js';
import { createKanbanEngine, KANBAN_POLL_MS } from '@bardo/shared/kanban/kanban-sync.js';
import type { KanbanCard, KanbanSnapshot } from './model';

// Ids con el mismo formato que la web (crypto.randomUUID). Si Hermes no lo trae,
// expo-crypto lo da; sin ninguno, el motor usa su propio id (también válido).
const globalCrypto = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
if (globalCrypto && typeof globalCrypto.randomUUID !== 'function') {
  try {
    globalCrypto.randomUUID = () => ExpoCrypto.randomUUID();
  } catch {
    // crypto de solo lectura: queda el id de respaldo del motor.
  }
}

export interface KanbanEngine {
  subscribe(listener: () => void): () => void;
  getSnapshot(): KanbanSnapshot;
  load(): Promise<void>;
  poll(): Promise<void>;
  flush(): Promise<void>;
  flushNow(): void;
  pausePolling(): void;
  resumePolling(): void;
  createCard(fields: Partial<KanbanCard> & { title: string; columnId: string }, position?: { afterId?: string | null; beforeId?: string | null }): string;
  patchCard(id: string, fields: Partial<KanbanCard>): void;
  moveCard(id: string, columnId: string, position?: { afterId?: string | null; beforeId?: string | null }): void;
  archiveCard(id: string): KanbanCard | null;
  restoreCard(card: KanbanCard): void;
  addColumn(name: string): string;
  renameColumn(id: string, name: string): void;
  setDoneColumn(id: string): void;
  reorderColumns(order: string[]): void;
  deleteColumn(id: string, moveTo?: string | null): void;
  addTag(name: string, color: string): string;
  updateTag(id: string, fields: { name?: string; color?: string }): void;
  deleteTag(id: string): void;
  addProject(name: string, color: string): string;
  updateProject(id: string, fields: { name?: string; color?: string }): void;
  deleteProject(id: string): void;
  openThread(id: string): Promise<{ card?: KanbanCard } | null>;
  retryNotice(id: string): Promise<{ card?: KanbanCard } | null>;
  fetchCard(id: string): Promise<{ card?: KanbanCard } | null>;
  listArchived(): Promise<KanbanCard[]>;
  cardsFromSource(sessionId: string): Promise<KanbanCard[]>;
  createFromAgreements(input: { sessionId: string; sessionTitle: string; columnId: string; cards: unknown[] }): Promise<{ created: KanbanCard[]; existing: KanbanCard[] }>;
}

/** fetch del motor: rutas relativas → channelFetch, sin reintentos propios. */
export function engineFetch(path: string, init: RequestInit = {}) {
  return channelFetch(path, { ...init, retry: false } as never);
}

let engine: KanbanEngine | null = null;
let engineScope: string | null = null;
let loadPromise: Promise<void> | null = null;

function currentScope() {
  const session = channelStore.getState().session;
  if (!session) return null;
  return docsScopeFor(session.guildId, session.channelId, session.user?.id ?? null);
}

/** Motor del canal abierto (se crea al primer uso; uno por canal y persona). */
export function getKanbanEngine(): KanbanEngine {
  const scope = currentScope();
  if (!engine || engineScope !== scope) {
    engineScope = scope;
    loadPromise = null;
    engine = createKanbanEngine({
      remote: Boolean(scope),
      fetchImpl: engineFetch,
      onNotice: ({ message }: { message: string }) => toast(message),
      onBoardReadDenied: (status: number) => {
        if (currentScope() === scope && (status === 401 || status === 403)) channelStore.markAccessLost(status);
      },
    } as Parameters<typeof createKanbanEngine>[0]) as KanbanEngine;
  }
  return engine;
}

/** Carga el tablero una vez por canal (Inicio y Tareas comparten la carga). */
export function ensureKanbanLoaded() {
  const current = getKanbanEngine();
  if (!loadPromise) loadPromise = current.load();
  return loadPromise;
}

export function reloadKanban() {
  loadPromise = null;
  return ensureKanbanLoaded();
}

export function useKanbanSnapshot(): KanbanSnapshot {
  const current = getKanbanEngine();
  return useSyncExternalStore(current.subscribe, current.getSnapshot, current.getSnapshot);
}

/** Consulta cambios solo con la app al frente (4 s en el tablero, 30 s en Inicio). */
export function useKanbanPolling(enabled = true, intervalMs: number = KANBAN_POLL_MS) {
  useEffect(() => {
    if (!enabled) return undefined;
    const current = getKanbanEngine();
    void ensureKanbanLoaded();
    if (!current.getSnapshot().remote) return undefined;
    const tick = () => {
      if (AppState.currentState !== 'active') return;
      void current.poll();
    };
    const timer = setInterval(tick, intervalMs);
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') tick();
      else current.flushNow();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
      current.flushNow();
    };
  }, [enabled, intervalMs]);
}

export function currentUserId(): string | null {
  return channelStore.getState().session?.user?.id ?? null;
}

// Al cambiar de canal no hay recarga: se envía lo pendiente y el motor se descarta.
channelStore.onLeave(() => {
  engine?.flushNow();
  engine = null;
  engineScope = null;
  loadPromise = null;
  undoStore.set(null);
});

// ---------------------------------------------------------------------------
// Barra «Tarea #N archivada · Deshacer»: vive fuera de las pantallas porque se
// archiva desde el detalle (otra ruta) y la barra se ve en el tablero.

export interface UndoEntry {
  id: string;
  card: KanbanCard;
  message: string;
}

function createStore<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next: T) {
      value = next;
      listeners.forEach(listener => listener());
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

export const undoStore = createStore<UndoEntry | null>(null);

export function useUndoEntry() {
  return useSyncExternalStore(undoStore.subscribe, undoStore.get, undoStore.get);
}

/** Archiva y ofrece deshacer durante 6 s (KanbanModule.jsx:163-167). */
export function archiveWithUndo(id: string) {
  const card = getKanbanEngine().archiveCard(id);
  if (card) undoStore.set({ id: `undo-${card.id}-${Date.now()}`, card, message: `Tarea #${card.number} archivada` });
  return card;
}

// «Nueva tarea» desde fuera del tablero (Inicio): cada pedido se atiende una vez.
export const quickAddStore = createStore(0);

export function requestKanbanQuickAdd() {
  quickAddStore.set(quickAddStore.get() + 1);
}

export function useQuickAddRequest() {
  return useSyncExternalStore(quickAddStore.subscribe, quickAddStore.get, quickAddStore.get);
}
