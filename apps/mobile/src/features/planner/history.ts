// Historial de reuniones (Reuniones / Archivadas, búsqueda por título y
// páginas). Port de activity-app/src/planner/use-planner-history.js sin
// window ni URLSearchParams. EQUIPO: planner.
import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';

import { plannerRequest, toPlannerEvent } from './shared';

export type PlannerEvent = Record<string, any> & { eventId: string; id?: string; title?: string };

export function normalizeSearchText(value = '') {
  return String(value ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLocaleLowerCase('es')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Ruta del historial: ?archived=1&q=…&cursor=… (sin URLSearchParams). */
export function historyPath({ archived = false, query = '', cursor = null }: { archived?: boolean; query?: string; cursor?: string | null } = {}) {
  const params: string[] = [];
  if (archived) params.push('archived=1');
  if (query) params.push(`q=${encodeURIComponent(query)}`);
  if (cursor) params.push(`cursor=${encodeURIComponent(cursor)}`);
  return `/api/planner/sessions${params.length ? `?${params.join('&')}` : ''}`;
}

export async function fetchPlannerHistory({ archived = false, query = '', cursor = null, signal }: { archived?: boolean; query?: string; cursor?: string | null; signal?: AbortSignal } = {}) {
  const data = await plannerRequest(historyPath({ archived, query, cursor }), { signal });
  if (!Array.isArray(data?.sessions)) throw new Error('No se recibió el historial de reuniones.');
  return {
    events: data.sessions.map((session: any) => (archived
      ? { ...toPlannerEvent(session), archived: true, archivedAt: session.updatedAt }
      : toPlannerEvent(session))) as PlannerEvent[],
    nextCursor: (data.nextCursor || null) as string | null,
  };
}

export function appendEvents(previous: PlannerEvent[], incoming: PlannerEvent[]) {
  const existing = new Set(previous.map(event => event.eventId));
  return [...previous, ...incoming.filter(event => !existing.has(event.eventId))];
}

export function historyReadError(error: any) {
  if (error?.status === 401) return 'Tu sesión venció. Vuelve a entrar a Bardo.';
  if (error?.status === 403) return 'Ya no tienes acceso a las reuniones de este canal.';
  if (error?.status === 404) return 'Esta reunión ya no existe en este canal.';
  return 'No se pudieron cargar las reuniones. Revisa la conexión e inténtalo de nuevo.';
}

/** Filtro local por título (todas las palabras, sin tildes). */
export function filterByTitle(list: PlannerEvent[], query: string) {
  const terms = normalizeSearchText(query).split(' ').filter(Boolean);
  return list.filter(event => {
    const title = normalizeSearchText(event.title);
    return terms.every(term => title.includes(term));
  });
}

interface Page {
  key: string;
  matches: PlannerEvent[];
  next: string | null;
  busy: boolean;
  error: string;
}

export type MeetingHistory = ReturnType<typeof usePlannerHistory>;

/** Cursores de lista separados de los de búsqueda; descarta respuestas viejas al cambiar de pestaña o búsqueda. */
export function usePlannerHistory(
  events: PlannerEvent[],
  archivedEvents: PlannerEvent[],
  setEvents: Dispatch<SetStateAction<PlannerEvent[]>>,
  setArchivedEvents: Dispatch<SetStateAction<PlannerEvent[]>>,
  remote = true,
) {
  const [tab, setTab] = useState<'active' | 'archived'>('active');
  const [input, setInput] = useState('');
  const query = input.trim();
  const key = JSON.stringify([tab, query]);
  const cursors = useRef<{ active: string | null | undefined; archived: string | null | undefined }>({ active: undefined, archived: undefined });
  const pending = useRef<AbortController | null>(null);
  const replaceNext = useRef(false);
  const [revision, setRevision] = useState(0);
  const [accessError, setAccessError] = useState('');
  // Sin una lectura correcta del historial no se escribe nada en el servidor.
  const [verified, setVerified] = useState(!remote);
  const [page, setPage] = useState<Page>({ key: '', matches: [], next: null, busy: false, error: '' });

  const confirmAccess = useCallback(() => {
    setVerified(true);
    setAccessError('');
  }, []);
  const denyAccess = useCallback((error: unknown) => {
    pending.current?.abort();
    const message = historyReadError(error);
    setVerified(false);
    setAccessError(message);
    setEvents([]);
    setArchivedEvents([]);
    cursors.current = { active: undefined, archived: undefined };
    setPage(previous => ({ ...previous, next: null, matches: [], busy: false, error: message }));
  }, [setEvents, setArchivedEvents]);

  const load = useCallback(async (cursor: string | null = null) => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setPage(previous => ({ key, matches: cursor ? previous.matches : [], next: cursor, busy: true, error: '' }));
    try {
      const data = await fetchPlannerHistory({ archived: tab === 'archived', query, cursor, signal: controller.signal });
      if (controller.signal.aborted) return;
      if (!query) {
        const setList = tab === 'active' ? setEvents : setArchivedEvents;
        // Conserva lo creado o cambiado en local mientras llegaba la respuesta;
        // al actualizar a mano, la primera página reemplaza la lista.
        const replace = replaceNext.current && !cursor;
        replaceNext.current = false;
        setList(previous => (replace ? appendEvents(data.events, previous.filter(event => event.localOnly)) : appendEvents(previous, data.events)));
        cursors.current[tab] = data.nextCursor;
      }
      confirmAccess();
      setPage(previous => ({
        key, next: data.nextCursor, busy: false, error: '',
        matches: cursor ? appendEvents(previous.matches, data.events) : data.events,
      }));
    } catch (error: any) {
      if (controller.signal.aborted) return;
      if ([401, 403].includes(error?.status)) denyAccess(error);
      else setPage(previous => ({ ...previous, busy: false, error: historyReadError(error) }));
    }
  }, [key, query, tab, setEvents, setArchivedEvents, denyAccess, confirmAccess]);

  useEffect(() => {
    const cached = cursors.current[tab];
    const fetchFirst = remote && (Boolean(query) || cached === undefined);
    setPage({ key, matches: [], next: query ? null : (cached ?? null), busy: Boolean(fetchFirst), error: '' });
    const timer = fetchFirst ? setTimeout(() => { void load(); }, query ? 250 : 0) : null;
    return () => {
      if (timer) clearTimeout(timer);
      pending.current?.abort();
    };
  }, [remote, key, tab, query, load, revision]);

  const list = tab === 'active' ? events : archivedEvents;
  const current = page.key === key;
  const visible = remote && query ? (current ? page.matches : []) : query ? filterByTitle(list, query) : list;

  /** Vuelve a pedir la búsqueda (tras archivar/restaurar) o la primera página. */
  const refreshSearch = useCallback(() => {
    if (query) setRevision(value => value + 1);
  }, [query]);

  /** Recarga completa (gesto de tirar para actualizar). */
  const reload = useCallback(() => {
    cursors.current = { active: undefined, archived: undefined };
    replaceNext.current = true;
    setRevision(value => value + 1);
  }, []);

  return {
    tab, setTab, input, setInput, query, remote,
    visible: accessError ? [] : visible,
    denied: Boolean(accessError),
    verified,
    denyAccess, confirmAccess, refreshSearch, reload,
    busy: !current || page.busy,
    error: (current && page.error) || accessError,
    next: current ? page.next : null,
    activeCount: remote && cursors.current.active === undefined && !events.length
      ? null : `${events.length}${cursors.current.active ? '+' : ''}`,
    archivedCount: remote && cursors.current.archived === undefined && !archivedEvents.length
      ? null : `${archivedEvents.length}${cursors.current.archived ? '+' : ''}`,
    loadMore: () => {
      if (current && !page.busy) void load(page.next || null);
    },
  };
}
