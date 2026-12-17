import {privateSpace} from './private-workspace.js';
import {markdownToHtml} from './editor/bardo-markdown.js';
import {
  DOCS_STORE_KEY as STORE_KEY,
  DOCS_PENDING_KEY,
  HttpError,
  isNeverCreated,
  createApiRequest,
  createDocsSync,
  fetchDocsLibrary,
  serverDocToLocal,
  userFacingError,
} from './production-docs-sync.js';
import {documentVisibility} from './docs-visibility.js';
import {reportChannelAccessFailure} from './production-launch-auth.js';
import {normalizePendingImports} from './production-import-normalizer.js';
import {createGuardedDiscordSdk} from './discord-message-guard.js';
import {
  DOCS_KEYS,
  hasUnownedLocalData,
  docsScopeFor,
  scopedDocsKey,
  setDocsStorageScope,
} from './docs-storage.js';

export {markdownToHtml};

const PLANNER_STORE_KEY = 'bardo-planner-session-state-v1';
const LIVE_SESSION_STORE_KEY = 'bardo-planner-live-session-v1';
const FALLBACK_CLIENT_ID = '1539704001535156254';
/** Destinos de lanzamiento que no son un documento. */
const SPECIAL_LAUNCH_TARGETS = new Set(['home', 'docs', 'planner', 'new-doc', 'kanban']);

function responseFileName(response, fallback) {
  const disposition = response.headers.get('content-disposition') || '';
  const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (encoded) {
    try { return decodeURIComponent(encoded); } catch {}
  }
  return disposition.match(/filename="?([^";]+)"?/i)?.[1] || fallback;
}

function triggerBlobDownload(blob, filename) {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

/** Copia local de la biblioteca de ESTE canal (nunca la de otro canal). */
function readCachedDocs() {
  try {
    const parsed = JSON.parse(localStorage.getItem(scopedDocsKey(STORE_KEY)) || 'null');
    return Array.isArray(parsed?.docs) ? parsed.docs.filter(doc => doc?.id) : [];
  } catch {
    return [];
  }
}

function readImportFailures() {
  try {
    const parsed = JSON.parse(localStorage.getItem(scopedDocsKey(DOCS_KEYS.importFailures)) || 'null');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

// Una conversión que se cortó (la Activity se cerró o se colgó) deja la marca
// 'interrupted'. Tras dos cortes seguidos el archivo se da por fallido: así un
// archivo que congela el dispositivo no bloquea cada apertura del canal.
const MAX_INTERRUPTED_IMPORTS = 2;

function isFinalImportFailure(failure) {
  return Boolean(failure) && (failure.code !== 'interrupted' || (failure.attempts || 0) >= MAX_INTERRUPTED_IMPORTS);
}

const INTERRUPTED_IMPORT_MESSAGE = 'Bardo no pudo terminar de convertir este archivo en tu dispositivo. Descarga el original o súbelo de nuevo en un formato más liviano.';

function writeImportFailures(failures) {
  try {
    localStorage.setItem(scopedDocsKey(DOCS_KEYS.importFailures), JSON.stringify(failures));
  } catch {}
}

/**
 * Destino de un lanzamiento ("bardo:open:<destino>"): un documento a leer, uno a
 * editar (`edit:<id>`, tarjeta de /doc-new) o una sección.
 */
export function parseDocsLaunchTarget(target) {
  const value = String(target || '').trim();
  if (!value) return {type: 'none'};
  if (value.startsWith('edit:')) {
    const id = value.slice('edit:'.length).trim();
    return id ? {type: 'edit', id} : {type: 'none'};
  }
  if (SPECIAL_LAUNCH_TARGETS.has(value) || value.startsWith('new-doc:') || value.startsWith('planner') || value.startsWith('kanban-card:')) {
    return {type: 'section', target: value};
  }
  if (value.includes(':')) return {type: 'none'};
  return {type: 'doc', id: value};
}

function resolveClientId() {
  const host = window.location.hostname || '';
  const match = host.match(/^([a-zA-Z0-9_-]+)\.discordsays\.com$/i);
  return match?.[1] || FALLBACK_CLIENT_ID;
}

async function initSdk() {
  const params = new URLSearchParams(window.location.search);
  if (!params.has('instance_id')) return null;
  try {
    const {DiscordSDK} = await import('@discord/embedded-app-sdk');
    const sdk = createGuardedDiscordSdk(DiscordSDK, resolveClientId());
    await sdk.ready();
    return sdk;
  } catch (error) {
    console.warn('Bardo Docs: Discord SDK no disponible', error);
    return null;
  }
}

/**
 * Where a Discord "Abrir reunión" button (custom_id planner-session:<id>)
 * lands: jump to the already verified agenda, or resolve the individual
 * meeting by id when it is outside the first history page.
 */
export function plannerSessionLaunchHash(requestedId, openedPlannerId) {
  if (!requestedId) return '#planner';
  return requestedId === openedPlannerId ? '#planner-agenda' : `#planner-session:${encodeURIComponent(requestedId)}`;
}

/**
 * Tarjetas antiguas "/doc-new titulo:..." llevan el título en el custom_id. Se
 * usa como título del borrador nuevo, pero nunca pisa un borrador con título o
 * contenido (se perdería trabajo): en ese caso devuelve false y la app ofrece
 * "Continuar borrador" / "Empezar uno nuevo".
 */
export function prefillNewDocTitle(rawTitle, storage = globalThis.localStorage, key = scopedDocsKey(DOCS_KEYS.draft)) {
  const title = String(rawTitle || '').trim();
  if (!title || !storage) return false;
  try {
    const draft = JSON.parse(storage.getItem(key) || 'null');
    const body = String(draft?.body || '').replace(/<p>\s*(<br\s*\/?>)?\s*<\/p>/gi, '').trim();
    if (draft?.title?.trim() || draft?.description?.trim() || body) return false;
    storage.setItem(key, JSON.stringify({
      title,
      description: '',
      body: '<p><br></p>',
      updatedAt: new Date().toISOString(),
    }));
    return true;
  } catch {
    return false;
  }
}

// La presencia es opcional en Discord. Un cliente que no responde a este RPC
// puede seguir abriendo y editando el contenido de su canal.
async function observeParticipants(sdk) {
  if (!sdk?.commands?.getInstanceConnectedParticipants) return;
  const token = window.__BARDO_SESSION_TOKEN__;
  const isCurrent = () => window.__BARDO_SESSION_TOKEN__ === token && !window.__bardoChannelAccessFailure;
  const update = ({participants} = {}) => {
    if (!isCurrent() || !Array.isArray(participants)) return;
    window.__bardoLiveParticipants = participants.map(p => ({
      id: p.id,
      username: p.username,
      globalName: p.global_name || p.username,
      avatar: p.avatar ? `https://cdn.discordapp.com/avatars/${p.id}/${p.avatar}.png?size=64` : null,
    }));
    window.dispatchEvent(new CustomEvent('bardo-participants-change'));
  };
  try {
    update(await sdk.commands.getInstanceConnectedParticipants());
    if (isCurrent()) await sdk.subscribe?.('ACTIVITY_INSTANCE_PARTICIPANTS_UPDATE', update);
  } catch {}
}

export async function prepareBardoProduction(options = {}) {
  const instanceId = options.instanceId
    || window.__BARDO_INSTANCE_ID__
    || new URLSearchParams(window.location.search).get('instance_id')?.trim()
    || null;

  window.__BARDO_PRODUCTION__ = true;
  window.__bardoHomeStatus = {docs: 'error', planner: 'error', context: 'error'};
  window.__bardoChannelContext = null;
  window.__bardoLiveParticipants = [];
  window.__bardoChannelSessions = [];
  window.__bardoPlannerHistoryCursor = undefined;
  window.__bardoPlannerAccessError = '';
  const homeStatus = (module, status) => {
    window.__bardoHomeStatus = {...window.__bardoHomeStatus, [module]: status};
    window.dispatchEvent(new CustomEvent('bardo-home-status', {detail: window.__bardoHomeStatus}));
  };
  if (instanceId) window.__BARDO_INSTANCE_ID__ = instanceId;

  const sdk = options.sdk || window.__BARDO_DISCORD_SDK__ || await initSdk();
  if (sdk) window.__BARDO_DISCORD_SDK__ = sdk;

  // Todo lo que Documentos guarda en este dispositivo queda separado por
  // servidor + canal: un borrador o un cambio sin enviar de un canal (incluso
  // privado) nunca aparece ni se publica en otro.
  if (!window.__BARDO_USER__?.id) throw new Error('No pudimos verificar tu cuenta de Discord. Cierra y vuelve a abrir Bardo.');
  const docsScope = setDocsStorageScope(docsScopeFor(
    options.guildId || window.__BARDO_GUILD_ID__,
    options.channelId || window.__BARDO_CHANNEL_ID__,
    window.__BARDO_USER__?.id,
  ));
  // Pre-owner caches cannot safely be attributed to the account that happens
  // to launch next. Keep them untouched for deliberate recovery, never sync them.
  window.__BARDO_UNOWNED_LOCAL_DATA__ = hasUnownedLocalData(localStorage,
    options.guildId || window.__BARDO_GUILD_ID__, options.channelId || window.__BARDO_CHANNEL_ID__);

  const headers = {'Accept':'application/json'};
  if (window.__BARDO_SESSION_TOKEN__) headers['Authorization'] = `Bearer ${window.__BARDO_SESSION_TOKEN__}`;
  if (window.__BARDO_CUSTOM_ID__) headers['x-bardo-custom-id'] = window.__BARDO_CUSTOM_ID__;
  if (instanceId) headers['x-bardo-instance-id'] = instanceId;

  let payload = options.initialDocsPayload || {documents:[], contextDocumentId:null};
  // Si la biblioteca no se puede cargar (503 de Discord, red), NO se borra la
  // copia local: se arranca con ella y se reintenta en segundo plano.
  let libraryLoaded = Boolean(options.initialDocsPayload);
  if (!options.initialDocsPayload) {
    const result = await fetchDocsLibrary({headers});
    if (result.ok) {
      payload = result.payload;
      libraryLoaded = true;
    } else {
      if ([401, 403].includes(result.error?.status)) throw result.error;
      // Las excepciones por documento pueden haber cambiado mientras no había conexión.
      if (privateSpace()) throw new Error('No pudimos verificar tus permisos sobre los documentos. Revisa tu conexión y vuelve a intentarlo.');
      console.warn('Bardo Docs: no se pudo hidratar la biblioteca', result.error);
    }
  }

  homeStatus('docs', libraryLoaded ? 'ready' : 'error');

  // Ignore non-Bardo SDK identifiers instead of interpreting them as documents.
  if (!window.__BARDO_CUSTOM_ID__?.startsWith('bardo:open:')) window.__BARDO_CUSTOM_ID__ = null;

  // A shared link to something this person cannot see: the server answers
  // with its kind only ("doc", "meeting", "task") and sends them Home, where
  // the app explains they have no access.
  window.__BARDO_LAUNCH_DENIED__ = ['doc', 'meeting', 'task'].includes(payload?.launchDenied) ? payload.launchDenied : null;
  if (window.__BARDO_LAUNCH_DENIED__) window.__BARDO_CUSTOM_ID__ = null;

  // Slash commands (/bardo) and some mobile clients launch without a
  // custom_id; the server then returns the destination saved by the
  // interaction. A fresh /bardo Home intent also overrides a stale custom_id
  // from a reused Activity instance; other explicit destinations stay intact.
  if (payload?.launchTarget === 'home' || (!window.__BARDO_CUSTOM_ID__ && typeof payload?.launchTarget === 'string' && payload.launchTarget)) {
    window.__BARDO_CUSTOM_ID__ = `bardo:open:${payload.launchTarget}`;
  }

  // Ambos datos son del canal ya autorizado. El nombre/roles y la agenda
  // pueden viajar juntos; los dos están resueltos antes de montar el espacio.
  const channelContext = (async () => {
    try {
      const response = await fetch('/api/discord/channel-context', {headers, cache:'no-store'});
      if (response.ok) {
        window.__bardoChannelContext = await response.json();
        homeStatus('context', 'ready');
      }
    } catch (err) {
      console.warn('Bardo: no se pudo cargar contexto de canal', err);
    }
  })();

  let openedPlannerId = null;
  // Planner bootstrap: pick the session to open (live > last opened > latest),
  // keep local unsynced edits, and reconcile the live state by `updatedAt`
  // instead of blindly overwriting the local copy with the server's.
  try {
    const [plannerStore, {readPendingPlannerEdits, readPendingLiveStates}, plannerRes] = await Promise.all([
      import('./planner/planner-store.js'), import('./planner/planner-sync.js'),
      fetch('/api/planner/sessions', {headers, cache:'no-store'}),
    ]);
    const readLocalJson = (key) => {
      try { return JSON.parse(localStorage.getItem(scopedDocsKey(key, docsScope)) || 'null'); } catch { return null; }
    };
    if (plannerRes.ok) {
      const plannerPayload = await plannerRes.json();
      if (!Array.isArray(plannerPayload?.sessions)) throw new Error('No se recibió el historial de reuniones.');
      const sessions = plannerPayload.sessions;
      window.__bardoChannelSessions = sessions;
      window.__bardoPlannerHistoryCursor = plannerPayload.nextCursor || null;
      homeStatus('planner', 'ready');
      const localPlanner = readLocalJson(PLANNER_STORE_KEY);
      const pendingEdits = readPendingPlannerEdits(localStorage);
      // Launch from a "planner-session:<id>" button: that agenda wins, with the
      // same keep-local-edits rule as any other boot.
      const launchCustomId = String(window.__BARDO_CUSTOM_ID__ || '').replace(/^bardo:open:/, '');
      let hashId = null;
      if (location.hash.startsWith('#planner-session:')) {
        try { hashId = decodeURIComponent(location.hash.slice('#planner-session:'.length)); } catch { /* malformed external link */ }
      }
      const preferredId = launchCustomId.startsWith('planner-session:') ? launchCustomId.slice('planner-session:'.length) : hashId;
      let bootCandidates = preferredId ? sessions.filter(row => row.id === preferredId) : sessions;
      // Paging the index must not displace an older agenda with unsent edits in its local slot.
      if (!preferredId && localPlanner?.id && pendingEdits[localPlanner.id] && !sessions.some(row => row.id === localPlanner.id)) {
        const detail = await fetch(`/api/planner/sessions/${encodeURIComponent(localPlanner.id)}?fresh=1`, {headers, cache:'no-store'});
        if (detail.ok) {
          const meeting = await detail.json();
          if (meeting?.id === localPlanner.id && meeting.status !== 'archived') bootCandidates = [...sessions, meeting];
        } else if (detail.status >= 500) {
          throw new Error('No se pudo verificar la última reunión abierta.');
        }
      }
      const {session: chosen, keepLocal} = plannerStore.choosePlannerBootSession(bootCandidates, localPlanner, pendingEdits, preferredId);
      if (chosen) {
        const plannerForLive = keepLocal ? localPlanner : plannerStore.normalizeServerSession(chosen);
        if (!keepLocal) localStorage.setItem(scopedDocsKey(PLANNER_STORE_KEY, docsScope), JSON.stringify(plannerForLive));
        openedPlannerId = chosen.id;
        try {
          const liveRes = await fetch(`/api/planner/sessions/${encodeURIComponent(chosen.id)}/live`, {headers, cache:'no-store'});
          if (liveRes.ok) {
            const liveData = await liveRes.json();
            // Local candidates: the live slot (if it belongs to this agenda) and
            // any unsent live state saved for this agenda; newest wins.
            const slot = readLocalJson(LIVE_SESSION_STORE_KEY);
            const slotForChosen = slot && (!slot.plannerSessionId || slot.plannerSessionId === chosen.id) ? slot : null;
            const pendingLive = readPendingLiveStates(localStorage)[chosen.id] || null;
            const timeOf = (value) => Date.parse(value?.updatedAt || '') || 0;
            const localBase = pendingLive && timeOf(pendingLive) > timeOf(slotForChosen) ? pendingLive : slotForChosen;
            const {state, source} = plannerStore.reconcileLiveState(
              plannerForLive,
              localBase,
              liveData?.liveState || null,
            );
            // Overwrite the slot only with a newer server copy or this agenda's
            // own unsent state (other agendas' unsent states stay in the
            // per-agenda pending store).
            if (source === 'remote' || (localBase && localBase !== slotForChosen)) {
              localStorage.setItem(scopedDocsKey(LIVE_SESSION_STORE_KEY, docsScope), JSON.stringify(plannerStore.serializeLiveSessionState(state)));
            }
          }
        } catch (err) {
          console.warn('Bardo: no se pudo cargar el estado en vivo del planner', err);
        }
      } else if (!preferredId && plannerStore.isDemoPlannerState(localPlanner)) {
        localStorage.removeItem(scopedDocsKey(PLANNER_STORE_KEY, docsScope));
        localStorage.removeItem(scopedDocsKey(LIVE_SESSION_STORE_KEY, docsScope));
      }
    }
  } catch (err) {
    console.warn('Bardo: no se pudieron cargar sesiones de D1', err);
  }
  await channelContext;

  // ── Documentos: motor de sincronización con cola persistente ────────────
  const docsHeaders = () => ({
    Accept: 'application/json',
    ...(window.__BARDO_SESSION_TOKEN__ ? {'Authorization': `Bearer ${window.__BARDO_SESSION_TOKEN__}`} : {}),
    ...(window.__BARDO_CUSTOM_ID__ ? {'x-bardo-custom-id': window.__BARDO_CUSTOM_ID__} : {}),
    ...(instanceId ? {'x-bardo-instance-id': instanceId} : {}),
  });
  const visibility = documentVisibility();
  const sendDocsRequest = createApiRequest({getHeaders: docsHeaders});
  function denySpace(space, status) {
    const entries = [...docsSync.pending.values()];
    const newIds = new Set(entries.filter(entry => isNeverCreated(entry) && !entry.doc.serverUpdatedAt).map(entry => entry.doc.id));
    const known = [...readCachedDocs(), ...entries.map(entry => entry.doc)].filter(doc => !newIds.has(doc.id));
    visibility.denySpace(space, known);
    if (space === 'all' || space === 'channel') reportChannelAccessFailure(status);
  }
  async function docsRequest(path, init) {
    const token = window.__BARDO_SESSION_TOKEN__;
    try { return await sendDocsRequest(path, init); }
    catch (error) {
      if (token === window.__BARDO_SESSION_TOKEN__ && !init?.signal?.aborted) {
        if (error.status === 401) denySpace('all', 401);
        const match = /^\/api\/docs\/([^/?]+)$/.exec(path);
        if (match && (error.status === 404 || (error.status === 403 && error.data?.error === 'forbidden'))) {
          visibility.denyId(decodeURIComponent(match[1]));
        }
      }
      throw error;
    }
  }
  const remoteListeners = new Set();
  const remoteBacklog = [];
  const deliverRemote = event => {
    if (!remoteListeners.size) {
      remoteBacklog.push(event);
      return;
    }
    remoteListeners.forEach(listener => {
      try { listener(event); } catch (error) { console.error('Bardo Docs: error aplicando cambio remoto', error); }
    });
  };
  const docsSync = createDocsSync({
    request: docsRequest,
    storage: {
      getItem: key => localStorage.getItem(key),
      setItem: (key, value) => Storage.prototype.setItem.call(localStorage, key, value),
    },
    emit: detail => window.dispatchEvent(new CustomEvent('bardo-sync-status', {detail})),
    onRemote: deliverRemote,
    // Cola por canal; la cola antigua sin ámbito solo se adopta para documentos
    // de este canal y nunca se crea ni se recrea aquí.
    pendingKey: scopedDocsKey(DOCS_PENDING_KEY, docsScope),
    legacyPendingKey: null,
  });
  window.__bardoDocsSync = docsSync;

  const serverDocuments = Array.isArray(payload.documents) ? payload.documents : [];
  let baseDocs;
  if (libraryLoaded) {
    docsSync.registerRemote(serverDocuments);
    baseDocs = serverDocuments.map(item => serverDocToLocal(item));
  } else {
    baseDocs = readCachedDocs();
    docsSync.registerCached(baseDocs);
    deliverRemote({type: 'offline-boot'});
  }
  docsSync.loadPending();
  if (libraryLoaded) {
    // La ausencia de una edición en la página inicial no comprueba su acceso.
    const returned = new Set(serverDocuments.map(doc => doc.id));
    for (const [id, entry] of docsSync.pending) {
      if (!returned.has(id) && !isNeverCreated(entry)) visibility.denyId(id);
    }
    if (payload.canViewChannel === false) denySpace('channel', 403);
    for (const space of ['personal', 'channel']) {
      if (space === 'channel' && !payload.canViewChannel) continue;
      const ids = serverDocuments.filter(doc => (doc.space || 'channel') === space).map(doc => doc.id);
      visibility.grant(space, ids, visibility.version());
    }
  }
  // Importaciones que ya fallaron en este dispositivo: se muestran como error
  // (con "Eliminar" / "Descargar original") en vez de "Procesando archivo…".
  const importFailures = readImportFailures();
  // Una página parcial no confirma que un archivo anterior ya se procesó.
  const finishedIds = new Set(serverDocuments.filter(item => item?.importStatus !== 'pending').map(item => item.id));
  let failuresChanged = false;
  Object.keys(importFailures).forEach(id => {
    if (finishedIds.has(id)) {
      delete importFailures[id];
      failuresChanged = true;
    }
  });
  if (failuresChanged) writeImportFailures(importFailures);
  const markFailed = doc => (doc.importStatus === 'pending' && isFinalImportFailure(importFailures[doc.id])
    ? {...doc, importStatus: 'failed', importError: importFailures[doc.id].message || ''}
    : doc);
  // Las ediciones locales sin confirmar se superponen ANTES de que la copia del
  // servidor reemplace el store, y se reenvían de inmediato.
  const docs = docsSync.overlayPending(baseDocs).map(markFailed);
  const initialStore = {version:1, docs, deletedIds:[]};
  window.__BARDO_INITIAL_STORE__ = initialStore;
  try {
    localStorage.setItem(scopedDocsKey(STORE_KEY, docsScope), JSON.stringify(initialStore));
  } catch (error) {
    console.warn('Bardo Docs: almacenamiento local lleno; la biblioteca queda en memoria', error);
  }
  docsSync.flush();

  window.__bardoSyncDocs = store => docsSync.track(store);
  window.__bardoDocSyncState = id => docsSync.stateFor(id);
  window.__bardoSettleDocument = id => docsSync.settle(id);
  // Marcar una tarea en el lector: ante un 409 se reaplica sobre la versión del
  // servidor en vez de crear una "copia en conflicto".
  window.__bardoNoteChecklistToggle = (id, op, prevDoc) => docsSync.noteChecklistToggle(id, op, prevDoc);
  // Cambios sin enviar que pertenecen a otro canal: visibles, con Reintentar / Descartar.
  window.__bardoParkedChanges = () => docsSync.parkedSummary();
  window.__bardoRetryParked = () => docsSync.retryParked();
  window.__bardoDiscardParked = () => docsSync.discardParked();
  window.__bardoSubscribeDocs = listener => {
    remoteListeners.add(listener);
    remoteBacklog.splice(0).forEach(event => listener(event));
    return () => remoteListeners.delete(listener);
  };

  // Al cerrar/ocultar: el editor (listeners en captura) ya encoló su último
  // snapshot; aquí se envía todo lo pendiente con keepalive, sin esperar la cola.
  window.addEventListener('pagehide', () => { docsSync.flushKeepalive(); });
  window.addEventListener('online', () => {
    docsSync.retryNow();
    if (!libraryLoaded) refreshLibrary();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') docsSync.flushKeepalive();
    else docsSync.retryNow();
  });

  // Biblioteca no cargada al arrancar: reintentar en segundo plano y fusionar.
  let refreshTimer = null;
  let refreshing = false;
  async function refreshLibrary() {
    if (libraryLoaded || refreshing) return;
    refreshing = true;
    clearTimeout(refreshTimer);
    try {
      const result = await fetchDocsLibrary({headers: docsHeaders(), attempts: 2});
      if (result.ok) {
        libraryLoaded = true;
        homeStatus('docs', 'ready');
        deliverRemote(docsSync.refreshLibrary(result.payload.documents));
        docsSync.retryNow();
        return;
      }
    } finally {
      refreshing = false;
    }
    refreshTimer = setTimeout(refreshLibrary, 15_000);
  }
  if (!libraryLoaded) refreshTimer = setTimeout(refreshLibrary, 5_000);

  // Importaciones PDF/DOCX pendientes: normalizar en segundo plano y refrescar
  // el store. Si un archivo no se puede leer (dañado, con contraseña, escaneado
  // o demasiado largo) el documento muestra el error en vez de quedar
  // "Procesando archivo…" para siempre.
  const normalizing = new Set();
  function queuePendingImports(items) {
    const failures = readImportFailures();
    const pendingImports = items.filter(doc => doc?.importStatus === 'pending' && doc.hasSource
      && !normalizing.has(doc.id) && !isFinalImportFailure(failures[doc.id]));
    if (!pendingImports.length) return;
    pendingImports.forEach(doc => normalizing.add(doc.id));
    setTimeout(() => {
      normalizePendingImports(pendingImports, {
        request: docsRequest,
        onStart: doc => {
          const failures = readImportFailures();
          const attempts = (failures[doc.id]?.code === 'interrupted' ? failures[doc.id].attempts || 0 : 0) + 1;
          failures[doc.id] = {code: 'interrupted', attempts, message: INTERRUPTED_IMPORT_MESSAGE, at: Date.now()};
          writeImportFailures(failures);
        },
        onFinish: doc => {
          const failures = readImportFailures();
          if (failures[doc.id]?.code !== 'interrupted') return;
          delete failures[doc.id];
          writeImportFailures(failures);
        },
        onFailure: (doc, error) => {
          const failure = {code: error?.code || 'unreadable', message: error?.userMessage || '', at: Date.now()};
          const failures = readImportFailures();
          failures[doc.id] = failure;
          writeImportFailures(failures);
          deliverRemote({type: 'import-failed', id: doc.id, message: failure.message});
        },
      }).then(normalized => {
        if (!normalized.length) return;
        docsSync.registerRemote(normalized);
        deliverRemote({
          type: 'replace',
          docs: normalized
            .filter(item => !docsSync.pending.has(item.id))
            .map(item => serverDocToLocal(item)),
        });
      })
        .catch(error => console.error('Bardo Docs: no se pudieron normalizar importaciones', error))
        .finally(() => pendingImports.forEach(doc => normalizing.delete(doc.id)));
    }, 0);
  }
  queuePendingImports(serverDocuments);

  const explicitCustomId = window.__BARDO_CUSTOM_ID__?.startsWith('bardo:open:')
    ? window.__BARDO_CUSTOM_ID__.slice('bardo:open:'.length)
    : window.__BARDO_CUSTOM_ID__;
  // Prefer the explicit component custom id. On Discord mobile the SDK can
  // omit it, in which case the API returns the short-lived launch intent.
  const launch = parseDocsLaunchTarget(explicitCustomId);
  const contextId = payload.contextDocumentId || (launch.type === 'doc' ? launch.id : null);
  window.__BARDO_LAUNCH_MISSING_DOC__ = null;
  window.__BARDO_PENDING_NEW_TITLE__ = null;
  const rememberOpened = id => {
    try {
      localStorage.setItem(scopedDocsKey(DOCS_KEYS.lastOpened, docsScope), JSON.stringify({id, offset:0, at:Date.now()}));
    } catch {}
  };

  if (launch.type === 'edit') {
    // Tarjeta de /doc-new: el documento ya existe en el servidor; abrir su editor.
    if (docs.some(doc => doc.id === launch.id)) {
      rememberOpened(launch.id);
      window.__BARDO_DOCUMENT_ID__ = launch.id;
      history.replaceState(null, '', `#edit-${encodeURIComponent(launch.id)}`);
    } else {
      window.__BARDO_DOCUMENT_ID__ = null;
      window.__BARDO_LAUNCH_MISSING_DOC__ = launch.id;
      history.replaceState(null, '', '#docs');
    }
  } else if (explicitCustomId === 'new-doc' || explicitCustomId?.startsWith('new-doc:')) {
    const requestedTitle = explicitCustomId.slice('new-doc:'.length).trim();
    // Con un borrador sin terminar, la app pregunta "Continuar" / "Empezar uno nuevo".
    if (requestedTitle && !prefillNewDocTitle(requestedTitle)) window.__BARDO_PENDING_NEW_TITLE__ = requestedTitle;
    history.replaceState(null, '', '#new');
  } else if (explicitCustomId === 'home' || explicitCustomId === 'docs') {
    window.__BARDO_DOCUMENT_ID__ = null;
    history.replaceState(null, '', `#${explicitCustomId}`);
  } else if (explicitCustomId === 'planner') {
    history.replaceState(null, '', '#planner');
  } else if (explicitCustomId === 'kanban') {
    history.replaceState(null, '', '#kanban');
  } else if (explicitCustomId?.startsWith('kanban-card:')) {
    // La tarjeta se busca al abrir Tareas; si ya no existe, Tareas lo explica.
    history.replaceState(null, '', `#kanban-card:${encodeURIComponent(explicitCustomId.slice('kanban-card:'.length))}`);
  } else if (explicitCustomId?.startsWith('planner-session:')) {
    // The planner bootstrap above already opened this agenda (preferredId),
    // keeping unsynced local edits; writing the raw server row here would
    // revert them. Land on its agenda, not on the meetings list.
    history.replaceState(null, '', plannerSessionLaunchHash(explicitCustomId.slice('planner-session:'.length), openedPlannerId));
  } else if (contextId && docs.some(doc => doc.id === contextId)) {
    rememberOpened(contextId);
    window.__BARDO_DOCUMENT_ID__ = contextId;
    history.replaceState(null, '', `#doc-${encodeURIComponent(contextId)}`);
  } else {
    window.__BARDO_DOCUMENT_ID__ = null;
    // Tarjeta de un documento archivado o eliminado: la app explica qué pasó.
    if (contextId) window.__BARDO_LAUNCH_MISSING_DOC__ = contextId;
    if (!location.hash || location.hash === '#docs') {
      history.replaceState(null, '', contextId || location.hash === '#docs' ? '#docs' : '#home');
    }
  }

  if (!location.hash) {
    history.replaceState(null, '', '#docs');
  }

  const nativeSetItem = Storage.prototype.setItem;
  let syncChain = Promise.resolve();

  const request = (path, init = {}) => docsRequest(path, init);

  const UNSAVED_MESSAGE = 'Este documento tiene cambios que aún no se guardan. Revisa tu conexión e inténtalo de nuevo.';

  window.__bardoPublishDocument = async (documentId, {plannerSessionId = null} = {}) => {
    // Publicar la versión guardada más reciente.
    const settled = await docsSync.settle(documentId);
    if (!settled) throw new Error(UNSAVED_MESSAGE);
    try {
      return await request(`/api/docs/${encodeURIComponent(documentId)}/message`,
        plannerSessionId ? {method:'POST', body:{plannerSessionId}} : {method:'POST'});
    } catch (error) {
      const message = error?.status === 403 && error?.data?.error === 'publish_failed'
        ? 'Bardo no tiene permiso para escribir en este canal. Pide a quien administra el servidor que le permita enviar mensajes aquí.'
        : userFacingError(error, 'No se pudo compartir el documento en el canal. Inténtalo de nuevo.');
      throw new Error(message);
    }
  };

  /**
   * Documentos personales. Ambas acciones exigen que exista en el servidor
   * (un personal recién creado se guarda antes) y devuelven el documento en el
   * formato del store, ya registrado como confirmado.
   */
  async function personalDocumentRequest(documentId, path, init, fallback) {
    const settled = await docsSync.settle(documentId);
    if (!settled) throw new Error(UNSAVED_MESSAGE);
    let data;
    try {
      data = await request(`/api/docs/${encodeURIComponent(documentId)}/${path}`, init);
    } catch (error) {
      throw new Error(userFacingError(error, fallback));
    }
    const item = data?.document;
    if (!item?.id) throw new Error(fallback);
    docsSync.registerRemote([item]);
    return serverDocToLocal(item);
  }

  /** Quién más puede abrir un documento personal con su enlace: 'none', 'read' o 'edit'. */
  window.__bardoSetDocumentLinkAccess = (documentId, linkAccess) => personalDocumentRequest(
    documentId, 'sharing', {method:'PATCH', body:{linkAccess}},
    'No se pudo cambiar quién puede abrir el enlace. Inténtalo de nuevo.',
  );

  /** Lleva un documento personal al canal actual: desde ahí es del canal. */
  window.__bardoMoveDocumentToChannel = documentId => personalDocumentRequest(
    documentId, 'move', {method:'POST'},
    privateSpace() ? 'No se pudo llevar el documento a este espacio. Inténtalo de nuevo.' : 'No se pudo llevar el documento a este canal. Inténtalo de nuevo.',
  );

  /**
   * Enlace firmado y de corta duración para descargar un documento (md, docx,
   * pdf) fuera de Discord: el iframe de la Activity no descarga archivos de
   * forma fiable, así que el enlace se abre en el navegador del usuario.
   */
  window.__bardoExportLink = async (documentId, format) => {
    const settled = await docsSync.settle(documentId);
    if (!settled) throw new Error(UNSAVED_MESSAGE);
    let data;
    try {
      data = await request(`/api/docs/${encodeURIComponent(documentId)}/export-link`, {method:'POST', body:{format}});
    } catch (error) {
      throw new Error(userFacingError(error, 'No pudimos preparar la descarga. Inténtalo de nuevo.'));
    }
    if (!data?.url) throw new Error('No pudimos preparar la descarga. Inténtalo de nuevo.');
    return data;
  };

  /**
   * Archivo original de una importación (PDF/DOCX). Primero intenta un enlace
   * firmado (formato "original"); si el servidor no lo ofrece, lo descarga con
   * la sesión actual.
   */
  window.__bardoDownloadOriginal = async documentId => {
    try {
      const data = await request(`/api/docs/${encodeURIComponent(documentId)}/export-link`, {method:'POST', body:{format:'original'}});
      if (data?.url) return {url: data.url};
    } catch (error) {
      if (error?.status === 401 || error?.status === 403 || !error?.status) {
        throw new Error(userFacingError(error, 'No pudimos descargar el archivo original. Inténtalo de nuevo.'));
      }
    }
    let response;
    try {
      response = await fetch(`/api/docs/${encodeURIComponent(documentId)}/source`, {
        headers: {...docsHeaders(), Accept: 'application/octet-stream'},
        cache: 'no-store',
      });
    } catch (error) {
      throw new Error(userFacingError(new HttpError(0, {detail: error?.message}), ''));
    }
    if (!response.ok) {
      throw new Error(response.status === 404
        ? 'El archivo original ya no está disponible.'
        : 'No pudimos descargar el archivo original. Inténtalo de nuevo.');
    }
    const blob = await response.blob();
    triggerBlobDownload(blob, responseFileName(response, 'archivo-original'));
    return {downloaded: true};
  };

  /**
   * Documento individual (incluye archivados) en formato del store, ya
   * registrado como confirmado por el servidor; null si no existe o no está
   * compartido en este canal.
   */
  window.__bardoFetchDocument = async documentId => {
    const version = visibility.version();
    let data;
    try {
      data = await request(`/api/docs/${encodeURIComponent(documentId)}`);
    } catch (error) {
      if (error?.status === 404 || error?.status === 403) return null;
      throw error;
    }
    const item = data?.id ? data : (data?.document || null);
    if (item?.id !== documentId) throw new Error('Respuesta de documento incompleta.');
    // La lectura comprueba el acceso aunque haya cambios pendientes. Una
    // respuesta antigua nunca sustituye el cuerpo ni la base de esa edición.
    if (!visibility.grant(item.space || 'channel', [documentId], version)) throw new Error('Vuelve a comprobar el acceso.');
    const pendingItem = docsSync.pending.get(documentId)?.doc;
    if (pendingItem) {
      if (item.role !== 'viewer') docsSync.retryAuthorized(documentId);
      return {...pendingItem, space: item.space, role: item.role, ownerId: item.ownerId, linkAccess: item.linkAccess};
    }
    docsSync.registerRemote([item]);
    queuePendingImports([item]);
    const failure = readImportFailures()[item.id];
    const local = serverDocToLocal(item);
    return local.importStatus === 'pending' && isFinalImportFailure(failure)
      ? {...local, importStatus: 'failed', importError: failure.message || ''}
      : local;
  };

  // Los resúmenes paginados nunca entran al motor de edición: carecen del
  // cuerpo y no constituyen una versión confirmada de un documento.
  window.__bardoFetchDocumentPage = async ({space, archived, query, cursor, signal}) => {
    const version = visibility.version();
    const params = new URLSearchParams({space, summary: '1'});
    if (archived) params.set('archived', '1');
    if (query) params.set('q', query);
    if (cursor) params.set('cursor', cursor);
    else params.set('counts', '1');
    let data;
    try { data = await request(`/api/docs?${params}`, {signal}); }
    catch (error) {
      if (!signal?.aborted && error.status === 403) denySpace(space, 403);
      throw error;
    }
    if (!Array.isArray(data?.documents) || !('nextCursor' in data)) throw new Error('Página de documentos incompleta.');
    const rows = data.documents.map(item => ({...item, origin: item.sourceName ? 'Desde Discord' : 'Creado en Bardo'}));
    if (signal?.aborted || !visibility.grant(space, rows.map(row => row.id), version)) throw new Error('Vuelve a comprobar el acceso.');
    rows.filter(row => row.role !== 'viewer').forEach(row => docsSync.retryAuthorized(row.id));
    return {rows, counts: data.counts || null, nextCursor: data.nextCursor};
  };

  window.__bardoDeleteDocumentPermanent = async documentId => {
    try {
      await request(`/api/docs/${encodeURIComponent(documentId)}/permanent`, {method:'DELETE'});
    } catch (error) {
      if (error?.status === 404) {
        docsSync.forget(documentId);
        return null;
      }
      const code = error?.data?.error;
      const message = error?.status === 403
        ? 'Solo quien creó el documento o quien modera el canal puede eliminarlo definitivamente.'
        : error?.status === 409 && code === 'not_archived'
          ? 'Archiva el documento antes de eliminarlo definitivamente.'
          : userFacingError(error, 'No se pudo eliminar el documento. Inténtalo de nuevo.');
      const wrapped = new Error(message);
      wrapped.status = error?.status;
      throw wrapped;
    }
    docsSync.forget(documentId);
    return null;
  };

  // Planner persistence is owned by activity-app/src/planner/planner-sync.js,
  // which PlannerModule drives explicitly: debounced PATCH with baseUpdatedAt,
  // 409/404 handling, retries, and live pushes scoped by an explicit session
  // id. Mirroring every localStorage write here caused per-keystroke PATCHes,
  // phantom sessions and live state posted under the wrong session id, so the
  // localStorage hooks for planner keys are intentionally no-ops.
  async function syncPlannerStore(_nextJson) {}

  async function syncLiveSessionStore(_nextJson) {}

  Storage.prototype.setItem = function patchedSetItem(key, value) {
    nativeSetItem.call(this, key, value);
    if (this === localStorage && window.__BARDO_PRODUCTION__) {
      // Los documentos se sincronizan explícitamente vía window.__bardoSyncDocs.
      if (key === PLANNER_STORE_KEY) {
        syncChain = syncChain.then(() => syncPlannerStore(String(value))).catch(error => console.error('Bardo Planner: error sincronizando D1', error));
      } else if (key === LIVE_SESSION_STORE_KEY) {
        syncChain = syncChain.then(() => syncLiveSessionStore(String(value))).catch(error => console.error('Bardo Live: error sincronizando D1', error));
      }
    }
  };

  void observeParticipants(sdk);
  return true;
}
