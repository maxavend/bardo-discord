// Motor de sincronización de documentos para iPhone. Port de
// activity-app/src/production-docs-sync.js con el contenido en Markdown (lo que
// guarda el servidor) en vez de HTML: en Hermes no hay DOMParser, así que la
// conversión HTML → Markdown la hace el editor dentro de su DOM component.
//
// Mismas reglas que la web:
// - Cola persistida por servidor + canal + persona (kv). Sobrevive a cerrar la app.
// - Reintenta 429/5xx/sin red con backoff 1 s, 2 s, 4 s… (máx. 30 s) o `retryAfterMs`;
//   nunca reintenta solo 400/401/403/404/409/413.
// - PATCH con `baseUpdatedAt`. Un 409 `conflict` guarda la versión del usuario
//   como copia («(copia en conflicto)», lo hace el controlador) y adopta la del servidor.
// - Marcar tareas en el lector nunca crea copias: ante un 409 se reaplican solo
//   esas tareas sobre la versión del servidor (máx. 2 intentos).
// - 403 `read_only` → se guarda como documento nuevo (una vez). 404 → se recrea.
// - 401 bloquea la cola hasta la próxima sesión.
// - Estados por documento: saving | saved | offline | error | conflict.
import { applyChecklistOpsToMarkdown, type ChecklistOp } from '../model/checklist';
import { docSignature, newLocalId, normalizeDocument, toRemotePayload, type BardoDocument } from '../model/doc';

export const MAX_CHECKLIST_REBASES = 2;
export const MAX_BACKOFF_MS = 30_000;
export const NETWORK_ERROR_MESSAGE = 'Sin conexión con Bardo. Revisa tu conexión e inténtalo de nuevo.';

export type SyncState = 'saving' | 'saved' | 'offline' | 'error' | 'conflict';
export interface SyncStatus {
  state: SyncState;
  message?: string;
}

export interface SyncHttpError {
  status: number;
  data: any;
}

export type SyncRequest = (path: string, init?: { method?: string; body?: unknown }) => Promise<any>;

export interface SyncStorage {
  get(key: string): string | null;
  /** Devuelve false si no se pudo escribir (sin espacio). */
  set(key: string, value: string): boolean;
}

export type SyncEvent =
  | { type: 'saved'; id: string; document: BardoDocument }
  | { type: 'conflict'; id: string; localDoc: BardoDocument; serverDoc: BardoDocument | null }
  | { type: 'replace'; docs: BardoDocument[] }
  | { type: 'recreated'; oldId: string; newId: string; doc: BardoDocument }
  | { type: 'storage-warning' };

interface RemoteInfo {
  sig: string;
  updatedAt: string | null;
  importStatus: string;
  cached?: boolean;
}

interface Entry {
  doc: BardoDocument;
  baseUpdatedAt: string | null;
  version: number;
  failed: number | string | null;
  restoredFromQueue?: boolean;
  recreatedFrom?: string;
  checklistOps?: ChecklistOp[];
  checklistSig?: string;
  checklistVersion?: number;
  rebaseAttempts?: number;
}

export function errorMessage(error: Partial<SyncHttpError> | null | undefined): string {
  const status = Number(error?.status ?? 0);
  const code = error?.data?.error;
  if (!status) return 'Sin conexión. Reintentando…';
  if (status === 401) return 'Tu sesión de Discord expiró. Vuelve a abrir Bardo para guardar.';
  if (status === 403) return 'No tienes permiso para guardar este documento en este canal.';
  if (status === 413) return 'El documento es demasiado largo para guardarse. Divídelo en documentos más cortos.';
  if (status === 409 && code === 'import_pending') return 'El archivo aún se está procesando. Reintentaremos en unos segundos.';
  if (status === 400) return error?.data?.message || 'No se pudo guardar el documento. Revisa su contenido e inténtalo de nuevo.';
  if (status === 429 || status >= 500) return 'Sin conexión. Reintentando…';
  return error?.data?.message || 'No se pudo guardar. Inténtalo de nuevo.';
}

/** Mensaje en español para una acción (publicar, archivar…). Nunca «HTTP 500». */
export function userFacingError(error: unknown, fallback = 'No se pudo completar la acción. Inténtalo de nuevo.'): string {
  if (!error || typeof error !== 'object' || !('status' in error)) return fallback;
  const status = Number((error as SyncHttpError).status ?? 0);
  if (!status) return NETWORK_ERROR_MESSAGE;
  if (status === 401) return 'Tu sesión de Discord expiró. Cierra y vuelve a abrir Bardo.';
  if (status === 429 || status >= 500) return 'Bardo no responde en este momento. Inténtalo de nuevo en unos segundos.';
  const data = (error as SyncHttpError).data ?? (error as { body?: unknown }).body;
  const message = (data as { message?: unknown } | null)?.message;
  return typeof message === 'string' && message.trim() ? message : fallback;
}

export function isRetryableError(error: Partial<SyncHttpError> | null | undefined): boolean {
  const status = Number(error?.status ?? 0);
  if (!status) return true;
  return status === 429 || status >= 500;
}

function documentFrom(data: any): BardoDocument | null {
  if (!data || typeof data !== 'object') return null;
  if (data.document && typeof data.document === 'object') return normalizeDocument(data.document);
  if (data.id) return normalizeDocument(data);
  return null;
}

export interface DocsSyncOptions {
  request: SyncRequest;
  storage?: SyncStorage | null;
  pendingKey?: string;
  onEvent?: (event: SyncEvent) => void;
  onStatus?: (id: string, status: SyncStatus) => void;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

export type DocsSync = ReturnType<typeof createDocsSync>;

export function createDocsSync({
  request,
  storage = null,
  pendingKey = 'bardo.mobile.docs.pending.v1',
  onEvent = () => {},
  onStatus = () => {},
  setTimer = (fn, ms) => setTimeout(fn, ms),
  clearTimer = handle => clearTimeout(handle as ReturnType<typeof setTimeout>),
}: DocsSyncOptions) {
  const remote = new Map<string, RemoteInfo>();
  const pending = new Map<string, Entry>();
  const states = new Map<string, SyncStatus>();
  const conflicted = new Set<string>();
  const sentSigs = new Map<string, Set<string>>();
  const abandoned = new Set<string>();
  let running: Promise<void> | null = null;
  let rerun = false;
  let retryTimer: unknown = null;
  let retryAttempt = 0;
  let blocked = false;
  let storageWarned = false;
  let disposed = false;

  function setState(id: string, state: SyncState, message?: string) {
    const status: SyncStatus = message ? { state, message } : { state };
    states.set(id, status);
    onStatus(id, status);
  }

  function serializeEntry(entry: Entry) {
    return {
      doc: entry.doc,
      baseUpdatedAt: entry.baseUpdatedAt ?? null,
      version: entry.version,
      failed: entry.failed || null,
      ...(entry.recreatedFrom ? { recreatedFrom: entry.recreatedFrom } : {}),
      ...(entry.checklistOps?.length
        ? { checklistOps: entry.checklistOps, checklistSig: entry.checklistSig, checklistVersion: entry.checklistVersion }
        : {}),
    };
  }

  function persist(): boolean {
    if (!storage) return true;
    const entries: Record<string, unknown> = {};
    pending.forEach((entry, id) => {
      entries[id] = serializeEntry(entry);
    });
    const ok = storage.set(pendingKey, JSON.stringify({ version: 1, entries }));
    if (!ok && !storageWarned) {
      storageWarned = true;
      onEvent({ type: 'storage-warning' });
    }
    return ok;
  }

  /** Carga la cola guardada (al abrir el canal). En un arranque nuevo se reintenta todo una vez. */
  function loadPending() {
    if (!storage) return;
    try {
      const parsed = JSON.parse(storage.get(pendingKey) || 'null');
      if (parsed?.version !== 1 || !parsed.entries || typeof parsed.entries !== 'object') return;
      Object.entries(parsed.entries as Record<string, any>).forEach(([id, entry]) => {
        const doc = normalizeDocument(entry?.doc);
        if (!doc || pending.has(id)) return;
        pending.set(id, {
          doc: { ...doc, ...(entry.doc?.origin ? { origin: entry.doc.origin } : {}) },
          restoredFromQueue: true,
          baseUpdatedAt: entry.baseUpdatedAt ?? null,
          version: Number(entry.version) || 1,
          failed: null,
          ...(entry.recreatedFrom ? { recreatedFrom: entry.recreatedFrom } : {}),
          ...(Array.isArray(entry.checklistOps) && entry.checklistOps.length
            ? { checklistOps: entry.checklistOps, checklistSig: entry.checklistSig, checklistVersion: Number(entry.version) || 1 }
            : {}),
        });
      });
    } catch {
      // Cola ilegible: se ignora (los cambios siguen en la copia local del editor).
    }
    if (pending.size) schedule(0);
  }

  function registerRemote(items: Array<Partial<BardoDocument> | null | undefined> = []) {
    items.forEach(item => {
      const doc = normalizeDocument(item);
      if (!doc) return;
      remote.set(doc.id, { sig: docSignature(doc), updatedAt: doc.updatedAt || null, importStatus: doc.importStatus });
    });
  }

  /** Copia local sin red: último estado conocido, para no reenviarla como documento nuevo. */
  function registerCached(items: BardoDocument[] = []) {
    items.forEach(doc => {
      if (!doc?.id || remote.has(doc.id) || (doc.id.startsWith('local-') && pending.has(doc.id))) return;
      remote.set(doc.id, { cached: true, sig: docSignature(doc), updatedAt: doc.updatedAt || null, importStatus: doc.importStatus });
    });
  }

  function needsWork(doc: BardoDocument) {
    const r = remote.get(doc.id);
    if (!r) return true;
    return doc.importStatus !== 'pending' && r.importStatus !== 'pending' && docSignature(doc) !== r.sig;
  }

  /**
   * Registra la versión local de un documento y encola lo que difiere del
   * servidor. `isNew`: aún no existe en el servidor (se creará con POST).
   * Devuelve false si la cola no se pudo guardar en el dispositivo.
   */
  function track(doc: BardoDocument): boolean {
    if (!doc?.id || abandoned.has(doc.id)) return true;
    if (conflicted.has(doc.id)) {
      const r = remote.get(doc.id);
      if (r && docSignature(doc) === r.sig) conflicted.delete(doc.id);
      else return true;
    }
    const entry = pending.get(doc.id);
    if (entry) {
      entry.doc = doc;
      entry.version += 1;
      entry.failed = null;
    } else {
      if (!needsWork(doc)) return true;
      pending.set(doc.id, { doc, baseUpdatedAt: remote.get(doc.id)?.updatedAt ?? null, version: 1, failed: null });
      setState(doc.id, 'saving');
    }
    const ok = persist();
    schedule(0);
    return ok;
  }

  /** Encola una edición recuperada (copia local de seguridad) con la base sobre la que se editó. */
  function enqueue(doc: BardoDocument, { baseUpdatedAt }: { baseUpdatedAt?: string | null } = {}): boolean {
    if (!doc?.id) return false;
    const entry = pending.get(doc.id);
    if (entry) {
      entry.doc = doc;
      entry.version += 1;
      entry.failed = null;
    } else {
      pending.set(doc.id, { doc, baseUpdatedAt: baseUpdatedAt ?? remote.get(doc.id)?.updatedAt ?? null, version: 1, failed: null });
      setState(doc.id, 'saving');
    }
    const ok = persist();
    schedule(0);
    return ok;
  }

  function baseFor(id: string) {
    return pending.get(id)?.baseUpdatedAt ?? remote.get(id)?.updatedAt ?? null;
  }

  function schedule(delay: number) {
    if (blocked || disposed) return;
    if (retryTimer) {
      if (delay > 0) return;
      clearTimer(retryTimer);
      retryTimer = null;
    }
    if (delay <= 0) {
      Promise.resolve().then(() => flush());
      return;
    }
    retryTimer = setTimer(() => {
      retryTimer = null;
      void flush();
    }, delay);
  }

  function scheduleRetry(error: Partial<SyncHttpError>) {
    const hinted = Number(error?.data?.retryAfterMs);
    const delay = Number.isFinite(hinted) && hinted > 0
      ? Math.min(MAX_BACKOFF_MS, hinted)
      : Math.min(MAX_BACKOFF_MS, 1000 * 2 ** retryAttempt);
    retryAttempt += 1;
    schedule(delay);
  }

  function rememberSent(id: string, sig: string) {
    let set = sentSigs.get(id);
    if (!set) {
      set = new Set();
      sentSigs.set(id, set);
    }
    set.add(sig);
    if (set.size > 20) set.delete(set.values().next().value as string);
  }

  const isOwnWrite = (id: string, serverSig: string) => Boolean(sentSigs.get(id)?.has(serverSig));

  function recreateAsNew(id: string, entry: Entry): 'again' | 'done' {
    pending.delete(id);
    abandoned.add(id);
    remote.delete(id);
    if (entry.recreatedFrom) {
      persist();
      setState(id, 'error', 'No tienes permiso para guardar este documento en este canal.');
      return 'done';
    }
    const newId = newLocalId();
    const doc: BardoDocument = { ...entry.doc, id: newId, archived: false, archivedAt: null, importStatus: 'ready', hasSource: false };
    pending.set(newId, { doc, baseUpdatedAt: null, version: 1, failed: null, recreatedFrom: id });
    persist();
    setState(id, 'error', 'Ya no tienes acceso a ese documento. Guardamos tus cambios en un documento nuevo.');
    onEvent({ type: 'recreated', oldId: id, newId, doc });
    return 'again';
  }

  function isChecklistOnly(entry: Entry) {
    return Boolean(entry.checklistOps?.length)
      && entry.checklistVersion === entry.version
      && entry.checklistSig === docSignature(entry.doc);
  }

  function clearChecklist(entry: Entry) {
    delete entry.checklistOps;
    delete entry.checklistSig;
    delete entry.checklistVersion;
  }

  function conflict(id: string, entry: Entry, serverDocument: BardoDocument | null): 'conflict' {
    pending.delete(id);
    persist();
    if (serverDocument) registerRemote([serverDocument]);
    conflicted.add(id);
    setState(id, 'conflict', 'Otra persona editó este documento al mismo tiempo. Guardamos tu versión como copia.');
    onEvent({ type: 'conflict', id, localDoc: entry.doc, serverDoc: serverDocument });
    return 'conflict';
  }

  async function rebaseChecklist(id: string, entry: Entry, serverDocument: BardoDocument | null): Promise<'again' | 'conflict'> {
    let current = serverDocument;
    if (!current) {
      try {
        current = documentFrom(await request(`/api/docs/${encodeURIComponent(id)}`));
      } catch {
        current = null;
      }
      if (!isChecklistOnly(entry)) return conflict(id, entry, current);
    }
    entry.rebaseAttempts = (entry.rebaseAttempts || 0) + 1;
    const markdown = current ? applyChecklistOpsToMarkdown(current.markdown, current.title, entry.checklistOps || []) : null;
    if (!current || markdown === null || entry.rebaseAttempts > MAX_CHECKLIST_REBASES) {
      pending.delete(id);
      persist();
      if (current) {
        registerRemote([current]);
        conflicted.add(id);
      }
      setState(id, 'error', 'Otra persona cambió este documento al mismo tiempo y no pudimos guardar lo que marcaste. Revisa la lista y vuelve a marcarlo.');
      if (current) onEvent({ type: 'replace', docs: [current] });
      return 'conflict';
    }
    registerRemote([current]);
    const rebased: BardoDocument = {
      ...entry.doc,
      title: current.title,
      description: current.description,
      markdown,
      updatedAt: current.updatedAt,
      updatedByName: current.updatedByName,
    };
    entry.doc = rebased;
    entry.version += 1;
    entry.failed = null;
    entry.baseUpdatedAt = current.updatedAt || null;
    entry.checklistSig = docSignature(rebased);
    entry.checklistVersion = entry.version;
    onEvent({ type: 'replace', docs: [rebased] });
    persist();
    return 'again';
  }

  /**
   * Registra que el último cambio de `id` fue marcar una tarea en el lector.
   * `prevDoc` es el documento justo antes del cambio. Llamar DESPUÉS de track().
   */
  function noteChecklistToggle(id: string, op: ChecklistOp, prevDoc: BardoDocument | null): boolean {
    const entry = pending.get(id);
    if (!entry || !op || !Number.isInteger(Number(op.index))) return false;
    const prevSig = prevDoc ? docSignature(prevDoc) : null;
    const normalized = { index: Number(op.index), done: Boolean(op.done) };
    const continuing = Boolean(entry.checklistOps?.length)
      && entry.checklistSig === prevSig
      && entry.checklistVersion === entry.version - 1;
    if (continuing) {
      entry.checklistOps = [...(entry.checklistOps || []), normalized];
    } else if (!entry.checklistOps?.length && prevSig && remote.get(id)?.sig === prevSig) {
      entry.checklistOps = [normalized];
      entry.rebaseAttempts = 0;
    } else {
      clearChecklist(entry);
      persist();
      return false;
    }
    entry.checklistSig = docSignature(entry.doc);
    entry.checklistVersion = entry.version;
    persist();
    return true;
  }

  async function processEntry(id: string, entry: Entry): Promise<'again' | 'done' | 'conflict'> {
    const version = entry.version;
    const doc = entry.doc;
    setState(id, 'saving');

    let r = remote.get(id);
    const sig = docSignature(doc);

    // Tras reabrir sin red, la copia local y la cola pueden tener la misma
    // edición: solo el servidor puede confirmar qué recibió.
    if (entry.restoredFromQueue && (r?.cached || (!r && entry.baseUpdatedAt))) {
      try {
        const current = documentFrom(await request(`/api/docs/${encodeURIComponent(id)}`));
        if (current?.id !== id) throw { status: 503, data: null } satisfies SyncHttpError;
        registerRemote([current]);
        r = remote.get(id);
      } catch (error) {
        if ((error as SyncHttpError)?.status !== 404) throw error;
        r = undefined;
        entry.baseUpdatedAt = null;
      }
      entry.restoredFromQueue = false;
    }

    if (!r) {
      const payload = toRemotePayload(doc);
      rememberSent(id, sig);
      try {
        const created = documentFrom(await request('/api/docs', { method: 'POST', body: payload }));
        r = { sig, updatedAt: created?.updatedAt || null, importStatus: 'ready' };
        remote.set(id, r);
        entry.baseUpdatedAt = r.updatedAt;
        if (created) onEvent({ type: 'saved', id, document: created });
      } catch (error) {
        const http = error as SyncHttpError;
        const existing = http?.status === 409 ? documentFrom(http.data) : null;
        if (!existing) throw error;
        registerRemote([existing]);
        r = remote.get(id)!;
        if (r.sig !== sig) {
          // Sin base (el POST anterior llegó y se perdió la respuesta), base igual
          // a la del servidor o contenido que enviamos nosotros: no es un conflicto.
          const ours = !entry.baseUpdatedAt || entry.baseUpdatedAt === r.updatedAt || isOwnWrite(id, r.sig);
          if (!ours) return conflict(id, entry, existing);
        }
        entry.baseUpdatedAt = r.updatedAt;
      }
    }

    if (doc.importStatus !== 'pending' && r.importStatus !== 'pending' && r.sig !== sig) {
      const payload = toRemotePayload(doc);
      const baseUpdatedAt = entry.baseUpdatedAt ?? r.updatedAt ?? undefined;
      rememberSent(id, sig);
      try {
        const saved = documentFrom(await request(`/api/docs/${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: { title: payload.title, description: payload.description, markdown: payload.markdown, ...(baseUpdatedAt ? { baseUpdatedAt } : {}) },
        }));
        r = { ...r, cached: false, sig, updatedAt: saved?.updatedAt || r.updatedAt };
        remote.set(id, r);
        entry.baseUpdatedAt = r.updatedAt;
        if (saved) onEvent({ type: 'saved', id, document: saved });
      } catch (error) {
        const http = error as SyncHttpError;
        if (http?.status === 409 && http.data?.error === 'conflict') {
          const current = documentFrom(http.data);
          if (current) {
            const currentSig = docSignature(current);
            if (currentSig === sig || isOwnWrite(id, currentSig)) {
              registerRemote([current]);
              entry.baseUpdatedAt = current.updatedAt || null;
              return 'again';
            }
          }
          if (isChecklistOnly(entry)) return rebaseChecklist(id, entry, current);
          return conflict(id, entry, current);
        }
        if (http?.status === 403 && http.data?.error === 'read_only') return recreateAsNew(id, entry);
        if (http?.status === 404) {
          // Ya no existe en el servidor: recrearlo para no perder el contenido.
          remote.delete(id);
          entry.baseUpdatedAt = null;
          return 'again';
        }
        throw error;
      }
    }

    if (pending.get(id) === entry && entry.version === version) {
      pending.delete(id);
      persist();
      setState(id, 'saved');
      return 'done';
    }
    if (entry.checklistOps?.length && !isChecklistOnly(entry)) clearChecklist(entry);
    persist();
    return 'again';
  }

  async function runQueue() {
    do {
      rerun = false;
      for (const [id, entry] of [...pending]) {
        if (entry.failed || blocked || disposed) continue;
        let outcome: 'again' | 'done' | 'conflict';
        try {
          outcome = await processEntry(id, entry);
          retryAttempt = 0;
        } catch (error) {
          const http = error as SyncHttpError;
          if (http?.status === 401) {
            blocked = true;
            setState(id, 'error', errorMessage(http));
            return;
          }
          if (isRetryableError(http) || (http?.status === 409 && http?.data?.error === 'import_pending')) {
            setState(id, http?.status === 409 ? 'error' : 'offline', errorMessage(http));
            scheduleRetry(http);
            return;
          }
          entry.failed = http?.status || 'error';
          persist();
          setState(id, 'error', errorMessage(http));
          continue;
        }
        if (outcome === 'again') rerun = true;
      }
    } while (rerun && !disposed);
  }

  function flush(): Promise<void> {
    if (disposed) return Promise.resolve();
    if (running) {
      rerun = true;
      return running;
    }
    running = runQueue().finally(() => {
      running = null;
    });
    return running;
  }

  /** Espera a que la cola termine y dice si el documento quedó guardado. */
  async function settle(id: string): Promise<boolean> {
    if (blocked) return !pending.has(id);
    await flush();
    if (running) await running;
    return !pending.has(id);
  }

  function stateFor(id: string): SyncStatus {
    if (pending.has(id)) {
      const current = states.get(id);
      return current && current.state !== 'saved' ? current : { state: 'saving' };
    }
    const current = states.get(id);
    if (current?.state === 'conflict' || current?.state === 'error') return current;
    return { state: 'saved' };
  }

  /** Reintenta ya (p. ej. al volver la conexión o la app al frente). */
  function retryNow() {
    retryAttempt = 0;
    if (retryTimer) {
      clearTimer(retryTimer);
      retryTimer = null;
    }
    pending.forEach(entry => {
      if (entry.failed && entry.failed !== 403) entry.failed = null;
    });
    return flush();
  }

  /** Al dejar el canal: detiene timers. La cola queda guardada para la próxima vez. */
  function dispose() {
    disposed = true;
    if (retryTimer) clearTimer(retryTimer);
    retryTimer = null;
  }

  return {
    loadPending,
    registerRemote,
    registerCached,
    track,
    enqueue,
    noteChecklistToggle,
    baseFor,
    flush,
    settle,
    stateFor,
    retryNow,
    dispose,
    pendingDoc: (id: string) => pending.get(id)?.doc ?? null,
    pendingDocs: () => [...pending.values()].map(entry => entry.doc),
    hasPending: (id: string) => pending.has(id),
    isBlocked: () => blocked,
    knowsRemote: (id: string) => remote.has(id),
  };
}
