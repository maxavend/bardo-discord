// Hooks de React sobre docs-store: documento, estado de guardado y carga.
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import type { BardoDocument } from '../model/doc';
import type { SyncHttpError, SyncStatus } from './docs-sync';
import {
  docSyncStatus,
  docsVersion,
  documentRevision,
  ensureDocsScope,
  fetchDocument,
  getDocument,
  isDocumentMissing,
  retrySync,
  subscribeDocs,
} from './docs-store';

export function useDocsVersion() {
  return useSyncExternalStore(subscribeDocs, docsVersion, docsVersion);
}

// La versión forma parte de la lectura. Si sólo aparece en el array de
// dependencias React Compiler puede reutilizar el primer resultado (null).
function readSnapshot(id: string | null | undefined, version: number) {
  return {
    version,
    doc: id ? getDocument(id) : null,
    revision: id ? documentRevision(id) : 0,
    status: id ? docSyncStatus(id) : { state: 'saved' as const },
  };
}

export type DocumentLoadState = 'idle' | 'loading' | 'ready' | 'missing' | 'error';

export interface UseDocumentResult {
  doc: BardoDocument | null;
  revision: number;
  status: SyncStatus;
  load: DocumentLoadState;
  reload: () => void;
}

/**
 * Documento del canal: muestra al instante la copia local (o la que entregó
 * Docs) y la verifica con GET /api/docs/:id, como el lector de la web
 * (App.jsx:1544-1569). `verify:false` evita el GET (documento local recién creado).
 */
export function useDocument(id: string | null | undefined, { verify = true }: { verify?: boolean } = {}): UseDocumentResult {
  const version = useDocsVersion();
  const [load, setLoad] = useState<DocumentLoadState>('loading');
  const [attempt, setAttempt] = useState(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!id || !ensureDocsScope()) return;
    if (!verify) return;
    let cancelled = false;
    fetchDocument(id)
      .then(doc => {
        if (cancelled || !mounted.current) return;
        setLoad(doc ? 'ready' : 'missing');
      })
      .catch((error: SyncHttpError) => {
        if (cancelled || !mounted.current) return;
        if (getDocument(id)) {
          // Sin red: se queda con la copia local.
          setLoad(isDocumentMissing(id) ? 'missing' : 'ready');
          return;
        }
        setLoad(error?.status === 404 || error?.status === 403 ? 'missing' : 'error');
      });
    return () => {
      cancelled = true;
    };
  }, [id, verify, attempt]);

  // Al volver la app al frente: reintentar lo pendiente (la web lo hace con `online`).
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') void retrySync();
    });
    return () => subscription.remove();
  }, []);

  const reload = useCallback(() => {
    setLoad('loading');
    setAttempt(value => value + 1);
  }, []);
  // El id es estable durante una carga. El resultado depende también de la
  // versión de la caché externa (incluye respuestas GET y cambios de la cola).
  const snapshot = useMemo(() => readSnapshot(id, version), [id, version]);
  const { doc, revision, status } = snapshot;
  return {
    doc, revision, status,
    load: !id ? 'idle' : !verify ? (doc ? 'ready' : 'missing') : doc && load !== 'missing' ? 'ready' : load,
    reload,
  };
}
