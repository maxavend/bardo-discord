// Historial paginado de la biblioteca (use-document-history.js de la web) con
// `fetchPage` inyectado en lugar de window.__bardoFetchDocumentPage.
// - Una respuesta lenta de otra búsqueda, espacio o pestaña nunca llena la actual.
// - La búsqueda espera 250 ms; un fallo conserva el cursor para «Reintentar».
// - 401/403 = denegado: lista vacía.
// Diferencia con la web: al subir solo `revision` (volver a pedir tras un
// cambio) se conservan las filas mientras llega la lista nueva, sin parpadeo.
import { useCallback, useLayoutEffect, useEffect, useRef, useState } from 'react';

import { ApiError } from '@/core';

import type { DocCounts, DocPage, DocSpace, DocSummary } from './types';

export type HistoryState = 'loading' | 'ready' | 'error' | 'denied';

export interface HistoryResult {
  rows: DocSummary[];
  counts: DocCounts | null;
  nextCursor: string | null;
  state: HistoryState;
  error: string | null;
  /** true mientras se vuelve a pedir la lista conservando las filas. */
  refreshing: boolean;
  loadMore: () => void;
}

export type FetchPage = (input: { space: DocSpace; archived: boolean; query: string; cursor: string | null; signal: AbortSignal }) => Promise<DocPage>;

interface Snapshot {
  key: string;
  rows: DocSummary[];
  counts: DocCounts | null;
  nextCursor: string | null;
  state: HistoryState;
  error: string | null;
  refreshing: boolean;
}

const EMPTY: Omit<Snapshot, 'key'> = { rows: [], counts: null, nextCursor: null, state: 'loading', error: null, refreshing: false };

export function useDocumentHistory({ space, archived, query, revision, fetchPage, onPage }: {
  space: DocSpace;
  archived: boolean;
  query: string;
  revision: number;
  fetchPage: FetchPage;
  /** Cada página que llega (para recordar documentos vistos). */
  onPage?: (rows: DocSummary[], meta: { first: boolean; startedAt: number }) => void;
}): HistoryResult {
  const trimmed = query.trim();
  const key = JSON.stringify([space, archived, trimmed]);
  const [result, setResult] = useState<Snapshot>({ key, ...EMPTY });
  const request = useRef<(() => void) | null>(null);
  const resultRef = useRef(result);
  const onPageRef = useRef(onPage);
  const fetchRef = useRef(fetchPage);
  useLayoutEffect(() => {
    resultRef.current = result;
    onPageRef.current = onPage;
    fetchRef.current = fetchPage;
  }, [result, onPage, fetchPage]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    let busy = false;
    let cursor: string | null = null;
    let rows: DocSummary[] = [];
    let counts: DocCounts | null = null;
    let first = true;
    // Misma lista (solo cambió la revisión): se muestran las filas viejas hasta que llegue la nueva.
    const previous = resultRef.current.key === key && resultRef.current.rows.length ? resultRef.current : null;

    const publish = (state: HistoryState, error: string | null = null) => {
      if (!active) return;
      const keepOld = first && previous && state === 'loading';
      setResult(keepOld
        ? { ...previous!, key, state: 'ready', refreshing: true }
        : { key, rows, nextCursor: cursor, counts, state, error, refreshing: false });
    };

    const load = async () => {
      if (!active || busy) return;
      busy = true;
      const startedAt = Date.now();
      publish('loading');
      try {
        const page = await fetchRef.current({ space, archived, query: trimmed, cursor, signal: controller.signal });
        if (!active) return;
        // La primera página de una revisión reemplaza las filas; las siguientes se agregan.
        const byId = new Map((first ? [] : rows).map(row => [row.id, row]));
        page.rows.forEach(row => byId.set(row.id, row));
        rows = [...byId.values()];
        counts = page.counts ?? counts;
        cursor = page.nextCursor;
        onPageRef.current?.(page.rows, { first, startedAt });
        first = false;
        publish('ready');
      } catch (error) {
        if (!active) return;
        if (error instanceof ApiError && (error.status === 401 || error.status === 403)) {
          rows = [];
          cursor = counts = null;
          first = false;
          publish('denied', error.message);
        } else if (first && previous) {
          // Falló la actualización: se conservan las filas que ya se veían.
          setResult({ ...previous, key, state: 'ready', refreshing: false });
        } else {
          publish('error', 'No se pudo cargar el historial de documentos.');
        }
      } finally {
        busy = false;
      }
    };

    request.current = () => void load();
    if (!previous) publish('loading');
    const timer = setTimeout(() => void load(), trimmed ? 250 : 0);
    return () => {
      active = false;
      controller.abort();
      clearTimeout(timer);
      request.current = null;
    };
  }, [key, space, archived, trimmed, revision]);

  const loadMore = useCallback(() => request.current?.(), []);
  const current = result.key === key ? result : { key, ...EMPTY };
  return { ...current, loadMore };
}
