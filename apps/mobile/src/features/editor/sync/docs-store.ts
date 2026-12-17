// Estado de documentos del canal abierto para el lector y el editor: copia
// local (kv), cola de sincronización, borrador del documento nuevo, copia de
// seguridad de la edición en curso (journal) y copias en conflicto.
// Es el equivalente de commitStore/saveEditorSnapshot/journal de App.jsx y del
// puente production-bridge.js, sin `window`.
import { ApiError, channelJson, channelStore } from '@/core';
import { kv, scopedKey } from '@/storage/kv';
import { toast } from '@/lib/toast';
import { docsLibrary, registerDocsSettle } from '@/features/docs/library-store';
import { docsKey, readLastOpened } from '@/features/docs/storage';
import { notifyHomeResume } from '@/shell/home-resume';
import { applyChecklistOpsToMarkdown, type ChecklistOp } from '../model/checklist';
import { composeMarkdown, newLocalId, normalizeDocument, UNTITLED, type BardoDocument } from '../model/doc';
import { createDocsSync, type DocsSync, type SyncEvent, type SyncHttpError, type SyncStatus } from './docs-sync';

// Mismas claves base que docs-storage.js (DOCS_KEYS), con prefijo móvil donde el
// formato difiere del de la web (la web guarda HTML; aquí, Markdown).
// El borrador y la última lectura usan las claves de la web vía la biblioteca
// (features/docs/storage.ts), así Inicio y la biblioteca los leen igual.
const KEYS = {
  cache: 'bardo.mobile.docs.cache.v1',
  pending: 'bardo.mobile.docs.pending.v1',
  journal: 'bardo.mobile.docs.editing.v1',
} as const;
const MAX_CACHED_DOCS = 60;

export interface EditorSnapshot {
  title: string;
  description: string;
  /** Cuerpo en Markdown (sin el «# Título»), convertido por el editor. */
  body: string;
  updatedAt: string;
}

export interface DraftSnapshot extends EditorSnapshot {
  space: 'channel' | 'personal';
}

interface Journal {
  docId: string;
  snapshot: EditorSnapshot;
  baseUpdatedAt: string | null;
  at: number;
}

type Scope = { guildId: string; channelId: string; userId: string | null };

const listeners = new Set<() => void>();
const redirectListeners = new Set<(fromId: string, toId: string) => void>();
let version = 0;
let scope: Scope | null = null;
let sync: DocsSync | null = null;
const cache = new Map<string, BardoDocument>();
const statuses = new Map<string, SyncStatus>();
const revisions = new Map<string, number>();
const conflictCopies = new Map<string, string>();
const redirects = new Map<string, string>();
const missing = new Set<string>();

function notify() {
  version += 1;
  listeners.forEach(listener => listener());
}

export function subscribeDocs(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

export function docsVersion() {
  return version;
}

/** Avisa cuando el editor de `fromId` debe pasar a `toId` (conflicto o documento recreado). */
export function subscribeRedirect(listener: (fromId: string, toId: string) => void) {
  redirectListeners.add(listener);
  return () => void redirectListeners.delete(listener);
}

function keyFor(base: string) {
  return scope ? scopedKey(base, scope) : scopedKey(base, {});
}

function writeKv(key: string, value: string): boolean {
  kv.set(key, value);
  return kv.get(key)?.length === value.length;
}

export function currentEditorName(): string | null {
  const user = channelStore.getState().session?.user;
  return (user?.global_name as string | undefined) || user?.username || null;
}

function persistCache() {
  const docs = [...cache.values()]
    .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
    .slice(0, MAX_CACHED_DOCS);
  writeKv(keyFor(KEYS.cache), JSON.stringify({ version: 1, docs }));
}

async function request(path: string, init: { method?: string; body?: unknown } = {}) {
  try {
    return await channelJson(path, { method: init.method || 'GET', body: init.body, retry: false });
  } catch (error) {
    if (error instanceof ApiError) throw { status: error.status, data: error.body } satisfies SyncHttpError;
    throw { status: 0, data: null } satisfies SyncHttpError;
  }
}

function handleSyncEvent(event: SyncEvent) {
  if (event.type === 'saved') {
    const current = cache.get(event.id);
    const saved = event.document;
    cache.set(event.id, current
      ? { ...current, updatedAt: saved.updatedAt || current.updatedAt, updatedByName: saved.updatedByName || current.updatedByName, role: saved.role ?? current.role, linkAccess: saved.linkAccess ?? current.linkAccess, ownerId: saved.ownerId ?? current.ownerId, createdByName: current.createdByName || saved.createdByName }
      : saved);
    missing.delete(event.id);
    persistCache();
    notify();
    shareWithLibrary(event.id, !current || event.id.startsWith('local-'));
    return;
  }
  if (event.type === 'replace') {
    event.docs.forEach(doc => cache.set(doc.id, { ...cache.get(doc.id), ...doc }));
    event.docs.forEach(doc => bumpRevision(doc.id));
    persistCache();
    notify();
    return;
  }
  if (event.type === 'recreated') {
    cache.set(event.newId, { ...event.doc, origin: event.doc.origin || 'Creado en Bardo' });
    redirects.set(event.oldId, event.newId);
    persistCache();
    notify();
    redirectListeners.forEach(listener => listener(event.oldId, event.newId));
    return;
  }
  if (event.type === 'conflict') {
    const now = new Date().toISOString();
    const current = cache.get(event.id) || event.localDoc;
    const copyId = newLocalId();
    const copyTitle = `${current.title || UNTITLED} (copia en conflicto)`;
    const copy: BardoDocument = {
      ...current,
      ...event.localDoc,
      id: copyId,
      title: copyTitle,
      markdown: retitleMarkdown(event.localDoc.markdown, event.localDoc.title, copyTitle),
      origin: 'Copia en conflicto',
      archived: false,
      archivedAt: null,
      importStatus: 'ready',
      hasSource: false,
      createdAt: now,
      updatedAt: now,
    };
    cache.set(copyId, copy);
    if (event.serverDoc) cache.set(event.id, event.serverDoc);
    conflictCopies.set(event.id, copyId);
    bumpRevision(event.id);
    sync?.track(copy);
    persistCache();
    notify();
    toast(`Otra persona editó este documento al mismo tiempo. Guardamos tu versión como «${copyTitle}».`);
    redirectListeners.forEach(listener => listener(event.id, copyId));
    return;
  }
  if (event.type === 'storage-warning') {
    toast('No pudimos guardar una copia en este dispositivo. Mantén Bardo abierto hasta que veas «Guardado» o copia tu contenido.');
  }
}

let libraryRefreshTimer: ReturnType<typeof setTimeout> | null = null;

/** La biblioteca ve el documento guardado (y vuelve a pedir la lista, sin ráfagas). */
function shareWithLibrary(id: string, immediate = false) {
  const doc = cache.get(id);
  if (doc) docsLibrary.remember([doc as never]);
  if (libraryRefreshTimer) clearTimeout(libraryRefreshTimer);
  libraryRefreshTimer = setTimeout(() => {
    libraryRefreshTimer = null;
    docsLibrary.refresh();
  }, immediate ? 0 : 2000);
}

function retitleMarkdown(markdown: string, oldTitle: string, newTitle: string) {
  const lines = String(markdown || '').split('\n');
  const first = lines.findIndex(line => line.trim());
  if (first >= 0 && /^#\s+/.test(lines[first]) && lines[first].replace(/^#\s+/, '').trim() === String(oldTitle || '').trim()) {
    lines[first] = `# ${newTitle}`;
    return lines.join('\n');
  }
  return composeMarkdown(newTitle, markdown);
}

function bumpRevision(id: string) {
  revisions.set(id, (revisions.get(id) || 0) + 1);
}

function resetMemory() {
  sync?.dispose();
  sync = null;
  scope = null;
  cache.clear();
  statuses.clear();
  revisions.clear();
  conflictCopies.clear();
  redirects.clear();
  missing.clear();
}

/** Abre el estado del canal actual (idempotente). Devuelve false si no hay canal. */
export function ensureDocsScope(): boolean {
  const session = channelStore.getState().session;
  if (!session) return false;
  const next: Scope = { guildId: session.guildId, channelId: session.channelId, userId: session.user?.id ?? null };
  if (scope && scope.guildId === next.guildId && scope.channelId === next.channelId && scope.userId === next.userId && sync) return true;
  resetMemory();
  scope = next;
  const saved = kv.getJSON<{ version?: number; docs?: unknown[] } | null>(keyFor(KEYS.cache), null);
  (saved?.docs || []).forEach(raw => {
    const doc = normalizeDocument(raw);
    if (doc) cache.set(doc.id, { ...doc, ...((raw as { origin?: string })?.origin ? { origin: (raw as { origin: string }).origin } : {}) });
  });
  sync = createDocsSync({
    request,
    storage: { get: key => kv.get(key), set: writeKv },
    pendingKey: keyFor(KEYS.pending),
    onEvent: handleSyncEvent,
    onStatus: (id, status) => {
      statuses.set(id, status);
      notify();
    },
  });
  sync.registerCached([...cache.values()]);
  sync.loadPending();
  recoverJournal();
  notify();
  return true;
}

channelStore.onLeave(() => {
  resetMemory();
  notify();
});

function requireSync(): DocsSync | null {
  ensureDocsScope();
  return sync;
}

/** Documento con las ediciones locales pendientes superpuestas. */
export function getDocument(id: string): BardoDocument | null {
  ensureDocsScope();
  const pendingDoc = sync?.pendingDoc(id);
  const cached = cache.get(id) || librarySeen(id);
  if (pendingDoc) return { ...(cached || {}), ...pendingDoc } as BardoDocument;
  return cached;
}

/** Documento completo que la biblioteca ya trajo (se muestra sin esperar al GET). */
function librarySeen(id: string): BardoDocument | null {
  const seen = docsLibrary.getState().seen[id];
  return seen?.markdown ? normalizeDocument(seen) : null;
}

export function isDocumentMissing(id: string) {
  return missing.has(id);
}

export function documentRevision(id: string) {
  return revisions.get(id) || 0;
}

export function docSyncStatus(id: string): SyncStatus {
  return sync?.stateFor(id) || statuses.get(id) || { state: 'saved' };
}

export function hasPendingChanges(id: string) {
  return Boolean(sync?.hasPending(id));
}

/** El documento al que redirige `id` (tras un conflicto o al recrearlo), si hay. */
export function redirectFor(id: string): string | null {
  return redirects.get(id) || null;
}

/**
 * Documentos que el equipo de Docs ya tiene (lista de la biblioteca): el lector
 * los muestra al instante sin esperar al GET.
 */
export function primeDocuments(items: unknown[]) {
  if (!ensureDocsScope()) return;
  const docs = items.map(normalizeDocument).filter((doc): doc is BardoDocument => Boolean(doc));
  sync?.registerRemote(docs);
  docs.forEach(doc => {
    if (!sync?.hasPending(doc.id)) cache.set(doc.id, { ...cache.get(doc.id), ...doc });
    missing.delete(doc.id);
  });
  persistCache();
  notify();
}

/** GET /api/docs/:id. Lanza SyncHttpError; un 404/403 marca el documento como inexistente. */
export async function fetchDocument(id: string): Promise<BardoDocument | null> {
  if (!ensureDocsScope()) return null;
  try {
    const current = sync;
    const data = await request('/api/docs/' + encodeURIComponent(id));
    if (current !== sync) return null;
    const doc = normalizeDocument(data?.document ?? data);
    if (!doc) return null;
    sync?.registerRemote([doc]);
    missing.delete(id);
    if (!sync?.hasPending(id)) {
      const previous = cache.get(id);
      cache.set(id, { ...previous, ...doc });
      if (previous && previous.markdown !== doc.markdown) bumpRevision(id);
    }
    persistCache();
    notify();
    return getDocument(id);
  } catch (error) {
    const status = (error as SyncHttpError)?.status;
    // Un documento local aún sin crear en el servidor no es «inexistente».
    if ((status === 404 || status === 403) && !sync?.hasPending(id)) {
      missing.add(id);
      notify();
    }
    throw error;
  }
}

function writeJournal(journal: Journal): boolean {
  return writeKv(keyFor(KEYS.journal), JSON.stringify(journal));
}

function clearJournal(docId: string) {
  const current = kv.getJSON<Journal | null>(keyFor(KEYS.journal), null);
  if (current?.docId === docId) kv.remove(keyFor(KEYS.journal));
}

/** Aplica una edición que quedó en la copia de seguridad (p. ej. si iOS cerró la app). */
function recoverJournal() {
  const journal = kv.getJSON<Journal | null>(keyFor(KEYS.journal), null);
  if (!journal?.docId || !journal.snapshot) return;
  const doc = cache.get(journal.docId) || sync?.pendingDoc(journal.docId);
  if (!doc) return;
  const next = applySnapshot(doc, journal.snapshot);
  if (next.markdown === doc.markdown && next.title === doc.title && next.description === doc.description) {
    clearJournal(journal.docId);
    return;
  }
  cache.set(next.id, next);
  if (sync?.enqueue(next, { baseUpdatedAt: journal.baseUpdatedAt })) clearJournal(journal.docId);
}

function applySnapshot(doc: BardoDocument, snapshot: EditorSnapshot): BardoDocument {
  const title = String(snapshot.title || '').trim();
  return {
    ...doc,
    title: title || UNTITLED,
    description: String(snapshot.description || '').trim(),
    markdown: composeMarkdown(title || UNTITLED, snapshot.body),
    updatedAt: snapshot.updatedAt || new Date().toISOString(),
    updatedByName: currentEditorName() || doc.updatedByName,
  };
}

/**
 * Guardado del editor (saveEditorSnapshot de App.jsx). Un snapshot de una
 * revisión antigua (tras un conflicto) va a la copia. Devuelve false si no se
 * pudo guardar en el dispositivo; en ese caso deja la copia de seguridad.
 */
export function saveEditorSnapshot(docId: string, revision: number, snapshot: EditorSnapshot): boolean {
  const engine = requireSync();
  if (!engine) return false;
  const redirected = redirects.get(docId);
  const current = revisions.get(docId) || 0;
  const conflict = !redirected && revision !== current;
  const targetId = redirected || (conflict ? conflictCopies.get(docId) : docId);
  const doc = targetId ? getDocument(targetId) : null;
  if (!targetId || !doc) return false;
  const saved = conflict ? { ...snapshot, title: `${snapshot.title || UNTITLED} (copia en conflicto)` } : snapshot;
  const next = applySnapshot(doc, saved);
  cache.set(targetId, next);
  persistCache();
  const ok = engine.track(next);
  notify();
  if (ok) {
    clearJournal(targetId);
    return true;
  }
  return writeJournal({ docId: targetId, snapshot: saved, baseUpdatedAt: engine.baseFor(targetId), at: Date.now() });
}

export function journalEditorSnapshot(docId: string, revision: number, snapshot: EditorSnapshot) {
  if (redirects.has(docId)) return;
  if ((revisions.get(docId) || 0) !== revision) return;
  writeJournal({ docId, snapshot, baseUpdatedAt: sync?.baseFor(docId) ?? null, at: Date.now() });
}

function localStore(): Storage | null {
  return (globalThis as { localStorage?: Storage }).localStorage ?? null;
}

/** Borrador del documento nuevo (misma clave y forma que la web y la biblioteca). */
export function readDraft(): DraftSnapshot | null {
  const key = docsKey('draft');
  if (!key) return null;
  try {
    return JSON.parse(localStore()?.getItem(key) || 'null') as DraftSnapshot | null;
  } catch {
    return null;
  }
}

export function saveDraft(snapshot: DraftSnapshot): boolean {
  const key = docsKey('draft');
  if (!key) return false;
  try {
    localStore()?.setItem(key, JSON.stringify(snapshot));
    notifyHomeResume();
    return true;
  } catch {
    return false;
  }
}

export { clearDraft } from '@/features/docs/storage';

export interface CreateDocumentInput {
  title: string;
  description?: string;
  /** Cuerpo en Markdown. Si ya empieza con «# Título», se usa tal cual. */
  body: string;
  space?: 'channel' | 'personal';
  origin?: string;
  sourceName?: string | null;
}

/** Crea un documento local `local-…` y lo encola (POST /api/docs con ese id). */
export function createDocument(input: CreateDocumentInput): BardoDocument | null {
  const engine = requireSync();
  if (!engine) return null;
  const now = new Date().toISOString();
  const title = String(input.title || '').trim() || UNTITLED;
  const body = String(input.body || '');
  const startsWithTitle = /^#\s+/.test(body.trimStart());
  const space = input.space === 'personal' ? 'personal' : 'channel';
  const me = currentEditorName();
  const doc: BardoDocument = {
    id: newLocalId(),
    space,
    role: space === 'personal' ? 'owner' : 'channel',
    linkAccess: space === 'personal' ? 'none' : null,
    ownerId: space === 'personal' ? scope?.userId ?? null : null,
    title,
    description: String(input.description || '').trim(),
    markdown: startsWithTitle ? body.trim() : composeMarkdown(title, body),
    sourceName: input.sourceName ?? null,
    sourceType: 'markdown',
    importStatus: 'ready',
    hasSource: false,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    archived: false,
    createdByName: me,
    updatedByName: me,
    origin: input.origin || 'Creado en Bardo',
  };
  cache.set(doc.id, doc);
  const ok = engine.track(doc);
  if (!ok) {
    cache.delete(doc.id);
    notify();
    return null;
  }
  persistCache();
  notify();
  return doc;
}

/** Marcar o desmarcar una tarea en el lector (onChecklistChange + noteChecklistToggle). */
export function toggleChecklistItem(id: string, op: ChecklistOp): boolean {
  const engine = requireSync();
  const prev = getDocument(id);
  if (!engine || !prev) return false;
  const markdown = applyChecklistOpsToMarkdown(prev.markdown, prev.title, [op]);
  if (markdown === null) return false;
  const next: BardoDocument = { ...prev, markdown, updatedAt: new Date().toISOString(), updatedByName: currentEditorName() || prev.updatedByName };
  cache.set(id, next);
  persistCache();
  const ok = engine.track(next);
  engine.noteChecklistToggle(id, op, prev);
  notify();
  return ok;
}

/** Actualiza la copia local tras una acción del servidor (restaurar, mover…). */
export function adoptServerDocument(raw: unknown) {
  const doc = normalizeDocument(raw);
  if (!doc || !ensureDocsScope()) return;
  sync?.registerRemote([doc]);
  if (!sync?.hasPending(doc.id)) cache.set(doc.id, { ...cache.get(doc.id), ...doc });
  persistCache();
  notify();
}

/** Quita un documento de la copia local (archivado, eliminado). */
export function forgetDocument(id: string) {
  cache.delete(id);
  persistCache();
  notify();
}

/** Espera a que la cola termine y dice si el documento quedó guardado en el servidor. */
export function settleDocument(id: string) {
  return requireSync()?.settle(id) ?? Promise.resolve(false);
}

export function retrySync() {
  return requireSync()?.retryNow();
}

/** Último documento abierto ({id, offset, at}: «Continuar lectura» de Inicio y la biblioteca). */
export function rememberLastOpened(id: string, offset = 0) {
  const key = docsKey('lastOpened');
  if (!key) return;
  try {
    localStore()?.setItem(key, JSON.stringify({ id, offset: Math.max(0, Math.round(offset)), at: Date.now() }));
    notifyHomeResume();
  } catch {
    // Solo afecta a «Continuar lectura».
  }
}

export const lastOpened = readLastOpened;

// Compartir, exportar, mover o cambiar el enlace esperan a que la cola termine.
registerDocsSettle(async id => {
  if (!ensureDocsScope() || !sync) return true;
  return sync.settle(id);
});

/** API JSON del canal con errores {status, data} (para acciones del lector). */
export { request as docsRequest };
