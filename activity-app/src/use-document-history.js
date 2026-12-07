import {useCallback, useEffect, useRef, useState} from 'react';

const empty = {rows: [], counts: null, nextCursor: null, state: 'loading', error: null};

// A slow request from a previous search, space, or tab cannot populate the
// current one. Keep the cursor on transient failures so "Reintentar" resumes.
export function useDocumentHistory({enabled, space, archived, query, revision}) {
  const key = JSON.stringify([space, archived, query.trim(), revision]);
  const [result, setResult] = useState(empty);
  const request = useRef(null);

  useEffect(() => {
    if (!enabled) return undefined;
    let active = true;
    const controller = new AbortController();
    let busy = false;
    let cursor = null;
    let rows = [];
    let counts = null;
    const publish = (state, error = null) => {
      if (active) setResult({key, rows, nextCursor: cursor, counts, state, error});
    };
    const load = async () => {
      if (!active || busy) return;
      busy = true;
      publish('loading');
      try {
        const page = await window.__bardoFetchDocumentPage({space, archived, query: query.trim(), cursor, signal: controller.signal});
        if (!active) return;
        const byId = new Map(rows.map(row => [row.id, row]));
        page.rows.forEach(row => byId.set(row.id, row));
        rows = [...byId.values()];
        counts = page.counts ?? counts;
        cursor = page.nextCursor;
        publish('ready');
      } catch (error) {
        if (error.status === 401 || error.status === 403) {
          rows = [];
          cursor = counts = null;
          publish('denied', error.message);
        } else {
          publish('error', 'No se pudo cargar el historial de documentos.');
        }
      } finally {
        busy = false;
      }
    };
    request.current = load;
    publish('loading');
    const timer = setTimeout(load, query.trim() ? 250 : 0);
    return () => {
      active = false;
      controller.abort();
      clearTimeout(timer);
      request.current = null;
    };
  }, [enabled, key, space, archived, query]);
  const loadMore = useCallback(() => request.current?.(), []);
  return enabled ? {...(result.key === key ? result : empty), loadMore} : null;
}
