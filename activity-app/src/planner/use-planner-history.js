import {useCallback, useEffect, useRef, useState} from 'react';
import {fetchPlannerHistory} from './planner-store.js';
import {isPlannerRemoteEnabled} from './planner-sync.js';
import {normalizeSearchText} from '../docs-text.js';

function appendEvents(previous, incoming) {
  const existing = new Set(previous.map(event => event.eventId));
  return [...previous, ...incoming.filter(event => !existing.has(event.eventId))];
}

export function historyReadError(error) {
  if (error?.status === 401) return 'Tu sesión venció. Vuelve a entrar a Bardo.';
  if (error?.status === 403) return 'Ya no tienes acceso a las reuniones de este canal.';
  if (error?.status === 404) return 'Esta reunión ya no existe en este canal.';
  return 'No se pudieron cargar las reuniones. Revisa la conexión e inténtalo de nuevo.';
}

/** Keep list cursors separate from search cursors and discard outdated responses on tab or query changes. */
export function usePlannerHistory(events, archivedEvents, setEvents, setArchivedEvents) {
  const remote = isPlannerRemoteEnabled();
  const [tab, setTab] = useState('active');
  const [input, setInput] = useState('');
  const query = input.trim();
  const key = JSON.stringify([tab, query]);
  const cursors = useRef({active: window.__bardoPlannerHistoryCursor, archived: undefined});
  const pending = useRef(null);
  const [revision, setRevision] = useState(0);
  const [accessError, setAccessError] = useState(window.__bardoPlannerAccessError || '');
  const [verified, setVerified] = useState(!remote || window.__bardoHomeStatus?.planner === 'ready');
  const [page, setPage] = useState({key: '', matches: [], next: null, busy: false, error: ''});
  const confirmAccess = useCallback(() => {
    setVerified(true);
    setAccessError('');
    window.__bardoPlannerAccessError = '';
  }, []);
  const denyAccess = useCallback(error => {
    pending.current?.abort();
    const message = historyReadError(error);
    setVerified(false);
    setAccessError(message);
    window.__bardoPlannerAccessError = message;
    setEvents([]);
    setArchivedEvents([]);
    cursors.current = {active: undefined, archived: undefined};
    window.__bardoPlannerHistoryCursor = undefined;
    window.__bardoChannelSessions = [];
    window.__bardoHomeStatus = {...window.__bardoHomeStatus, planner: 'error'};
    window.dispatchEvent(new CustomEvent('bardo-home-status', {detail: window.__bardoHomeStatus}));
    setPage(previous => ({...previous, next: null, matches: [], busy: false, error: message}));
  }, [setEvents, setArchivedEvents]);

  const load = useCallback(async (cursor = null) => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setPage(previous => ({
      key, matches: cursor ? previous.matches : [], next: cursor, busy: true, error: '',
    }));
    try {
      const data = await fetchPlannerHistory({archived: tab === 'archived', query, cursor, signal: controller.signal});
      if (controller.signal.aborted) return;
      if (!query) {
        const setList = tab === 'active' ? setEvents : setArchivedEvents;
        // Preserve local creates or pending changes made while the request was running.
        setList(previous => appendEvents(previous, data.events));
        cursors.current[tab] = data.nextCursor;
        if (tab === 'active') {
          window.__bardoPlannerHistoryCursor = data.nextCursor;
          window.__bardoHomeStatus = {...window.__bardoHomeStatus, planner: 'ready'};
          window.dispatchEvent(new CustomEvent('bardo-home-status', {detail: window.__bardoHomeStatus}));
        }
      }
      confirmAccess();
      setPage(previous => ({
        key, next: data.nextCursor, busy: false, error: '',
        matches: cursor ? appendEvents(previous.matches, data.events) : data.events,
      }));
    } catch (error) {
      if (controller.signal.aborted) return;
      if ([401, 403].includes(error?.status)) {
        denyAccess(error);
      } else {
        setPage(previous => ({...previous, busy: false, error: historyReadError(error)}));
      }
    }
  }, [key, query, tab, setEvents, setArchivedEvents, denyAccess, confirmAccess]);

  useEffect(() => {
    const cached = cursors.current[tab];
    const fetchFirst = remote && (query || cached === undefined);
    setPage({key, matches: [], next: query ? null : cached, busy: Boolean(fetchFirst), error: ''});
    const timer = fetchFirst ? setTimeout(() => { void load(); }, query ? 250 : 0) : null;
    return () => {
      clearTimeout(timer);
      pending.current?.abort();
    };
  }, [remote, key, tab, query, load, revision]);

  const list = tab === 'active' ? events : archivedEvents;
  const current = page.key === key;
  const terms = normalizeSearchText(query).split(' ');
  const visible = remote && query ? (current ? page.matches : [])
    : query ? list.filter(event => {
      const title = normalizeSearchText(event.title);
      return terms.every(term => title.includes(term));
    }) : list;
  const refreshSearch = useCallback(() => { if (query) setRevision(value => value + 1); }, [query]);
  return {
    tab, setTab, input, setInput, query, visible: accessError ? [] : visible, remote,
    denied: Boolean(accessError), verified, denyAccess, confirmAccess, refreshSearch,
    busy: !current || page.busy, error: (current && page.error) || accessError, next: current && page.next,
    activeCount: remote && cursors.current.active === undefined && !events.length
      ? null : events.length + (cursors.current.active ? '+' : ''),
    archivedCount: remote && cursors.current.archived === undefined && !archivedEvents.length
      ? null : archivedEvents.length + (cursors.current.archived ? '+' : ''),
    loadMore: () => { if (current && !page.busy) void load(page.next || null); },
  };
}
