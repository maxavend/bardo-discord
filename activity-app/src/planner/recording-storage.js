import {forgetWaveform} from '../voice/waveform-cache.js';
import {getDocsStorageScope} from '../docs-storage.js';

const DB_NAME = 'bardo-planner-recordings-v1';
const DB_VERSION = 2;
const PERSONAL_DB_VERSION = 3;
const PERSONAL_STORE = 'personal-notes';
const STORE_NAME = 'audio';
// Incremental capture: every MediaRecorder timeslice is written as it arrives so
// closing the Activity mid-recording keeps everything up to the last second.
const CHUNKS_STORE = 'chunks';
const IN_PROGRESS_STORE = 'inprogress';
const ALL_STORES = [STORE_NAME, CHUNKS_STORE, IN_PROGRESS_STORE];

export class RecordingStorageError extends Error {
  constructor(message, cause = null) {
    super(message);
    this.name = 'RecordingStorageError';
    this.cause = cause;
  }
}

function openDatabase(indexedDBImpl, scope) {
  if (!indexedDBImpl) {
    return Promise.reject(new RecordingStorageError('Este navegador no permite guardar audio en el dispositivo.'));
  }

  return new Promise((resolve, reject) => {
    let request;
    try {
      // Keep legacy audio intact in its original database. It has no verified
      // owner, so another account must never auto-recover it by meeting id.
      request = indexedDBImpl.open(scope ? `${DB_NAME}@${scope}` : DB_NAME, scope?.startsWith('personal:') ? PERSONAL_DB_VERSION : DB_VERSION);
    } catch (error) {
      reject(new RecordingStorageError('No se pudo abrir el espacio de audio de este dispositivo.', error));
      return;
    }

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, {keyPath: 'id'});
      }
      if (scope?.startsWith('personal:') && !db.objectStoreNames.contains(PERSONAL_STORE)) {
        const metadata = db.createObjectStore(PERSONAL_STORE, {keyPath: 'id'});
        const cursor = request.transaction.objectStore(STORE_NAME).openCursor();
        cursor.onsuccess = () => {
          const row = cursor.result;
          if (!row) return;
          if (row.value.metadata) metadata.put(row.value.metadata);
          row.continue();
        };
      }
      if (!db.objectStoreNames.contains(CHUNKS_STORE)) {
        db.createObjectStore(CHUNKS_STORE, {keyPath: 'key'});
      }
      if (!db.objectStoreNames.contains(IN_PROGRESS_STORE)) {
        db.createObjectStore(IN_PROGRESS_STORE, {keyPath: 'id'});
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new RecordingStorageError('No se pudo abrir el espacio de audio de este dispositivo.', request.error));
  });
}

function runTransaction(indexedDBImpl, scope, mode, operation, storeNames = STORE_NAME) {
  return openDatabase(indexedDBImpl, scope).then((db) => new Promise((resolve, reject) => {
    let transaction;
    let value;
    try {
      transaction = db.transaction(storeNames, mode);
      const store = Array.isArray(storeNames)
        ? Object.fromEntries(storeNames.map((name) => [name, transaction.objectStore(name)]))
        : transaction.objectStore(storeNames);
      operation(store, result => { value = result; }, reject);
    } catch (error) {
      // Un put puede lanzar sin abortar las escrituras previas (p. ej. metadatos).
      try { transaction?.abort(); } catch {}
      db.close();
      reject(new RecordingStorageError('Falló una operación del almacenamiento de audio.', error));
      return;
    }

    transaction.oncomplete = () => {
      db.close();
      resolve(value);
    };
    transaction.onerror = event => {
      db.close();
      reject(new RecordingStorageError('Falló una transacción del almacenamiento de audio.', event.target?.error || transaction.error));
    };
    transaction.onabort = () => {
      db.close();
      reject(new RecordingStorageError('Se canceló una transacción del almacenamiento de audio.', transaction.error));
    };
  }));
}

function restoreBlob(row) {
  return row?.blob ?? (row?.audioBytes ? new Blob([row.audioBytes], {type: row.audioType}) : null);
}

export function createRecordingStorage(indexedDBImpl = globalThis.indexedDB, storageScope) {
  const transact = (mode, operation, stores) => runTransaction(
    indexedDBImpl, storageScope ?? getDocsStorageScope(), mode, operation, stores,
  );
  // Algunos perfiles privados de WebKit permiten IndexedDB pero rechazan Blob.
  // Capturar el ámbito antes del primer intento para que el reintento nunca
  // escriba en otra cuenta si se cambia de canal durante la conversión.
  let needsBytes = false;
  const writeAudio = async (blob, write, stores) => {
    const scope = storageScope ?? getDocsStorageScope();
    const commit = data => runTransaction(indexedDBImpl, scope, 'readwrite',
      (store, resolve, reject) => write(store, data, resolve, reject), stores);
    if (!needsBytes) {
      try {
        return await commit({blob});
      } catch (error) {
        const cause = error.cause;
        if (cause?.name !== 'DataCloneError' &&
            !(cause?.name === 'UnknownError' && /blob/i.test(cause.message))) throw error;
      }
    }
    const saved = await commit({audioBytes: await blob.arrayBuffer(), audioType: blob.type});
    needsBytes = true;
    return saved;
  };
  const user = storageScope?.startsWith('personal:') ? storageScope.slice('personal:'.length) : null;
  const readAudio = id => transact('readonly', (store, resolve, reject) => {
    const request = store.get(id);
    request.onsuccess = () => {
      const row = request.result;
      resolve(row ? {blob: restoreBlob(row), revision: row.revision ?? row.savedAt} : null);
    };
    request.onerror = () => reject(new RecordingStorageError('No se pudo recuperar el audio.', request.error));
  });
  const personalStores = [...ALL_STORES, PERSONAL_STORE];
  return {
    async save(recordingId, blob) {
      if (!recordingId || !blob) throw new RecordingStorageError('Recording id y Blob son obligatorios.');
      return writeAudio(blob, (store, data, resolve, reject) => {
        const request = store.put({id: recordingId, ...data, savedAt: Date.now()});
        request.onsuccess = () => resolve(recordingId);
        request.onerror = () => reject(new RecordingStorageError('No se pudo guardar el audio.', request.error));
      });
    },

    async get(recordingId) {
      if (!recordingId) return null;
      return (await readAudio(recordingId))?.blob || null;
    },

    getAudioEntry: readAudio,

    async delete(recordingId) {
      if (!recordingId) return;
      return transact('readwrite', (stores, resolve, reject) => {
        const request = stores[STORE_NAME].delete(recordingId);
        stores[PERSONAL_STORE]?.delete(recordingId);
        stores[CHUNKS_STORE].delete(chunkRange(recordingId));
        stores[IN_PROGRESS_STORE].delete(recordingId);
        request.onsuccess = () => resolve();
        request.onerror = () => reject(new RecordingStorageError('No se pudo eliminar el audio.', request.error));
      }, storageScope?.startsWith('personal:') ? personalStores : ALL_STORES).then(() => {
        if (user) forgetWaveform(user, recordingId);
      });
    },

    async beginInProgress(meta) {
      if (!meta?.id) return;
      return transact('readwrite', (store, resolve, reject) => {
        const request = store.put({...meta, savedAt: Date.now()});
        request.onsuccess = () => resolve();
        request.onerror = () => reject(new RecordingStorageError('No se pudo registrar la grabación en curso.', request.error));
      }, IN_PROGRESS_STORE);
    },

    async appendChunk(recordingId, seq, blob) {
      if (!recordingId || !blob) return;
      return writeAudio(blob, (store, data, resolve, reject) => {
        const request = store.put({key: chunkKey(recordingId, seq), recordingId, seq, ...data});
        request.onsuccess = () => resolve();
        request.onerror = () => reject(new RecordingStorageError('No se pudo guardar un fragmento de audio.', request.error));
      }, CHUNKS_STORE);
    },

    async getChunks(recordingId) {
      if (!recordingId) return [];
      return transact('readonly', (store, resolve, reject) => {
        const request = store.getAll(chunkRange(recordingId));
        request.onsuccess = () => resolve((request.result || []).sort((a, b) => a.seq - b.seq).map(restoreBlob));
        request.onerror = () => reject(new RecordingStorageError('No se pudieron leer los fragmentos de audio.', request.error));
      }, CHUNKS_STORE);
    },

    async listInProgress() {
      return transact('readonly', (store, resolve, reject) => {
        const request = store.getAll();
        request.onsuccess = () => resolve(request.result || []);
        request.onerror = () => reject(new RecordingStorageError('No se pudieron listar las grabaciones en curso.', request.error));
      }, IN_PROGRESS_STORE);
    },

    async clearInProgress(recordingId) {
      if (!recordingId) return;
      return transact('readwrite', (stores, resolve) => {
        stores[CHUNKS_STORE].delete(chunkRange(recordingId));
        const request = stores[IN_PROGRESS_STORE].delete(recordingId);
        request.onsuccess = () => resolve();
        request.onerror = () => resolve();
      }, [CHUNKS_STORE, IN_PROGRESS_STORE]);
    },

    // Personal recordings have no meeting document to store their metadata.
    // Write both parts and remove the recovery chunks in one transaction.
    async savePersonal({id, blob, name, durationMs, sourcesLabel, createdAt, mimeType, recovered = false, excerptOf = null, cutPoints}) {
      return writeAudio(blob, (stores, data) => {
        const metadata = {id, name, durationMs, sourcesLabel, createdAt, mimeType, recovered, excerptOf, fileSize: blob.size, ...(cutPoints?.length ? {cutPoints} : {})};
        // WebKit puede dejar bloqueada la transacción si rechaza un Blob
        // después de otra escritura. Intentar primero el audio permite abortar
        // y reintentar con bytes sin separar los metadatos de su grabación.
        stores[STORE_NAME].put({id, ...data, revision: globalThis.crypto?.randomUUID?.() ?? Date.now()});
        stores[PERSONAL_STORE].put(metadata);
        stores[CHUNKS_STORE].delete(chunkRange(id));
        stores[IN_PROGRESS_STORE].delete(id);
      }, personalStores).then(() => forgetWaveform(user, id));
    },

    async getPersonalMetadata(id) {
      return transact('readonly', (store, resolve) => {
        const request = store.get(id);
        request.onsuccess = () => resolve(request.result || null);
      }, PERSONAL_STORE);
    },

    async listPersonal() {
      return transact('readonly', (store, resolve) => {
        const request = store.getAll();
        request.onsuccess = () => resolve(request.result);
      }, PERSONAL_STORE);
    },

    async renamePersonal(id, name) {
      return transact('readwrite', (store, resolve) => {
        const request = store.get(id);
        request.onsuccess = () => {
          const row = request.result;
          if (row) {
            store.put({...row, name});
            resolve(true);
          } else {
            resolve(false);
          }
        };
      }, PERSONAL_STORE);
    },
  };
}

function chunkKey(recordingId, seq) {
  return `${recordingId}:${String(seq).padStart(8, '0')}`;
}

function chunkRange(recordingId) {
  return globalThis.IDBKeyRange.bound(`${recordingId}:`, `${recordingId}:\uffff`);
}

/**
 * Chunk sink handed to RecordingController: writes metadata + every timeslice
 * to IndexedDB. Failures are reported but never interrupt the capture.
 */
export function createChunkSink(storage = recordingStorage, onError = () => {}) {
  const pending = new Map();
  function enqueue(id, write) {
    const operation = (pending.get(id) || Promise.resolve()).then(write).catch(onError);
    pending.set(id, operation);
    void operation.finally(() => {
      if (pending.get(id) === operation) pending.delete(id);
    }).catch(() => {});
    return operation;
  }
  return {
    begin: (meta) => enqueue(meta.id, () => storage.beginInProgress?.(meta)),
    append: (id, seq, blob) => enqueue(id, () => storage.appendChunk?.(id, seq, blob)),
    flush: id => pending.get(id),
  };
}

/**
 * Rebuilds recordings that were still being captured when the page died
 * (Activity closed, crash, reload). A capture is recovered when it belongs to
 * the live run `sessionId` OR to the agenda `plannerSessionId` (the run id may
 * change when the live state is reconciled with the server). Others stay
 * stored until their agenda is opened.
 *
 * `options.existingRecordingIds`: ids already present in the session. If one
 * of them already has its full audio stored, the leftover chunks are just
 * cleared (no duplicate, no partial copy replacing the complete one).
 * Returns persisted Recording metadata (status 'saved' or 'error').
 */
export async function recoverInProgressRecordings(sessionId, storage = recordingStorage, options = {}) {
  const {plannerSessionId = null, existingRecordingIds = []} = options || {};
  if ((!sessionId && !plannerSessionId) || typeof storage.listInProgress !== 'function') return [];
  const existing = new Set(existingRecordingIds || []);
  const metas = (await storage.listInProgress()).filter((meta) =>
    (sessionId && meta.sessionId === sessionId) ||
    (plannerSessionId && meta.plannerSessionId === plannerSessionId)
  );
  const recovered = [];
  for (const meta of metas) {
    if (existing.has(meta.id)) {
      let fullAudio = null;
      try {
        fullAudio = await storage.get(meta.id);
      } catch {
        fullAudio = null;
      }
      if (fullAudio) {
        await storage.clearInProgress(meta.id);
        continue;
      }
    }
    const chunks = await storage.getChunks(meta.id);
    if (!chunks.length) {
      await storage.clearInProgress(meta.id);
      continue;
    }
    const mimeType = meta.mimeType || chunks[0]?.type || 'audio/webm';
    const blob = new Blob(chunks, {type: mimeType});
    const baseName = meta.pointTitle || meta.blockTitle || 'Grabación';
    const durationMs = chunks.length * (meta.timesliceMs || 1000);
    const persisted = await persistRecordingBinary({
      id: meta.id,
      sessionId: meta.sessionId,
      plannerSessionId: meta.plannerSessionId || null,
      blockId: meta.blockId,
      blockTitle: meta.blockTitle,
      pointId: meta.pointId,
      pointTitle: meta.pointTitle,
      name: `${baseName} (recuperada)`,
      createdAt: meta.startedAt + durationMs,
      startedAt: meta.startedAt,
      endedAt: meta.startedAt + durationMs,
      durationMs,
      sources: meta.sources || ['microphone'],
      sourcesLabel: meta.sourcesLabel || 'Micrófono',
      segmentsCount: 1,
      segments: [],
      mimeType,
      fileSize: blob.size,
      storageKey: `sessions/${meta.sessionId}/blocks/${meta.blockId}/recordings/${meta.id}`,
      recovered: true,
      status: 'pending',
      binaryStorage: null,
      blob,
    }, storage);
    if (persisted.status === 'saved') await storage.clearInProgress(meta.id);
    recovered.push(persisted);
  }
  return recovered;
}

export const recordingStorage = createRecordingStorage();

// Una captura solicitada por el usuario nunca debe arrancar más tarde por
// sorpresa. La recuperación, en cambio, espera al cierre de la pestaña previa.
export function claimRecordingLock(scope) {
  if (!globalThis.navigator?.locks) return Promise.resolve(() => {});
  return new Promise((resolve, reject) => {
    navigator.locks.request(`bardo:audio:${scope}`, {ifAvailable: true}, lock => {
      if (!lock) return resolve(null);
      return new Promise(release => resolve(release));
    }).catch(reject);
  });
}

export async function withRecordingRecovery(scope, signal, recover) {
  if (signal.aborted) return null;
  if (!globalThis.navigator?.locks) return recover();
  try {
    return await navigator.locks.request(`bardo:audio:${scope}`, {signal}, () =>
      signal.aborted ? null : recover());
  } catch (error) {
    if (signal.aborted && error.name === 'AbortError') return null;
    throw error;
  }
}

/**
 * Persists a transient Recording entity returned by RecordingController and
 * returns serializable metadata. A Recording is never marked `saved` until its
 * binary Blob has actually been written.
 */
export async function persistRecordingBinary(recording, storage = recordingStorage) {
  if (!recording) return null;
  const {blob, blobUrl, ...metadata} = recording;
  if (!blob) {
    return {
      ...metadata,
      status: 'error',
      persistenceError: 'La grabación no tiene audio para guardar.',
    };
  }

  try {
    await storage.save(recording.id, blob);
    return {
      ...metadata,
      status: 'saved',
      binaryStorage: 'indexeddb',
      persistenceError: null,
      blobUrl: blobUrl || (typeof URL !== 'undefined' ? URL.createObjectURL(blob) : ''),
    };
  } catch (error) {
    return {
      ...metadata,
      status: 'error',
      binaryStorage: null,
      persistenceError: error?.message || 'No se pudo guardar el audio en este dispositivo.',
      blobUrl: blobUrl || '',
    };
  }
}

/**
 * Rehydrates persisted metadata with its binary Blob after reload.
 * The object URL is recreated for the current page lifecycle only.
 */
export async function hydrateRecordingBinary(
  recording,
  storage = recordingStorage,
  objectUrlFactory = (blob) => (typeof URL !== 'undefined' ? URL.createObjectURL(blob) : '')
) {
  if (!recording) return null;

  if (recording.binaryStorage !== 'indexeddb') {
    return {
      ...recording,
      blobUrl: '',
      status: 'error',
      persistenceError: recording.persistenceError || 'Esta grabación es de una versión anterior de Bardo y su audio no se puede recuperar.',
    };
  }

  try {
    const blob = await storage.get(recording.id);
    if (!blob) {
      return {
        ...recording,
        blobUrl: '',
        status: 'error',
        persistenceError: 'El audio de esta grabación ya no está en este dispositivo.',
      };
    }
    return {
      ...recording,
      blobUrl: objectUrlFactory(blob),
      status: 'saved',
      persistenceError: null,
    };
  } catch (error) {
    return {
      ...recording,
      blobUrl: '',
      status: 'error',
      persistenceError: error?.message || 'No se pudo recuperar el audio de esta grabación.',
    };
  }
}

export async function hydrateRecordings(recordings = [], storage = recordingStorage) {
  return Promise.all((recordings || []).map((recording) => hydrateRecordingBinary(recording, storage)));
}
