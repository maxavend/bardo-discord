// Calendario del canal. Sus páginas contienen resúmenes sin la agenda completa.
import { calendarMeeting } from '@bardo/shared/planner/calendar-model.js';
import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { AppState } from 'react-native';

import { encodeForm } from '@/core/query';
import { historyReadError } from './history';
import { usePlanner } from './planner-context';
import { plannerRequest } from './shared';

export interface CalendarFields {
  date: string;
  startTime: string;
  scheduledAt: string;
  timeZone: string;
  title: string;
  targetDuration: number;
}

export interface CalendarRow {
  id: string;
  updatedAt: string;
  timeZone?: string;
  host?: string;
  hostName?: string;
  targetDuration?: number;
  blocksMinutes?: number;
}

export type CalendarMeeting = NonNullable<ReturnType<typeof calendarMeeting>> & { row: CalendarRow };

interface CalendarResult {
  key: string;
  rows: CalendarRow[];
  error: string | null;
}

// Hermes usa el mismo codificador del historial en lugar de URLSearchParams.
export async function fetchCalendarRange(from: string, until: string, signal: AbortSignal) {
  const rows = new Map<string, CalendarRow>();
  const cursors = new Set<string>();
  let cursor: string | undefined;
  while (!signal.aborted) {
    const params = encodeForm({ from, until, cursor });
    const data = await plannerRequest(`/api/planner/sessions?${params}`, { signal });
    if (!Array.isArray(data?.sessions)) throw new Error('Respuesta incompleta.');
    for (const row of data.sessions) rows.set(row.id, row);
    if (!data.nextCursor) break;
    if (typeof data.nextCursor !== 'string' || cursors.has(data.nextCursor)) throw new Error('Página no válida.');
    cursors.add(data.nextCursor);
    cursor = data.nextCursor;
  }
  return [...rows.values()];
}

export function useCalendarMeetings(from: string, until: string, zone: string, watch = false, refreshKey = 0) {
  const { history, plannerState, sessionState } = usePlanner();
  const { denyAccess, confirmAccess, denied, reload } = history;
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<CalendarResult | null>(null);
  const refresh = useCallback(() => {
    if (denied) reload();
    setRevision(value => value + 1);
  }, [denied, reload]);
  const key = [from, until, revision, refreshKey].join('|');

  useFocusEffect(useCallback(() => {
    if (!from || !until || denied) return;
    const controller = new AbortController();
    const { signal } = controller;
    let loading = false;
    async function load() {
      if (loading || signal.aborted) return;
      loading = true;
      try {
        const rows = await fetchCalendarRange(from, until, signal);
        if (signal.aborted) return;
        confirmAccess();
        setResult({ key, rows, error: null });
      } catch (error: any) {
        if (signal.aborted) return;
        if ([401, 403].includes(error?.status)) denyAccess(error);
        setResult({ key, rows: [], error: historyReadError(error) });
      } finally {
        loading = false;
      }
    }
    void load();
    const timer = watch ? setInterval(() => {
      if (AppState.currentState === 'active') void load();
    }, 60_000) : null;
    const subscription = watch ? AppState.addEventListener('change', state => {
      if (state === 'active') void load();
    }) : null;
    return () => {
      controller.abort();
      if (timer) clearInterval(timer);
      subscription?.remove();
    };
  }, [from, until, key, watch, denied, denyAccess, confirmAccess]));

  const current = result?.key === key ? result : null;
  const rows = denied ? undefined : current?.rows;
  const activeId = plannerState?.id;
  const status = sessionState?.status;
  const meetings = useMemo(() => {
    const items: CalendarMeeting[] = [];
    for (const row of rows || []) {
      const item = calendarMeeting(row, zone);
      if (!item) continue;
      if (item.id === activeId && status && status !== 'idle') {
        item.status = status === 'completed' ? 'completed' : 'in_progress';
      }
      items.push(item);
    }
    return items.sort((a, b) => a.start.localeCompare(b.start));
  }, [rows, zone, activeId, status]);
  return {
    meetings, refresh,
    busy: Boolean(from && until && !current && !denied),
    error: denied ? history.error : (current?.error ?? null),
  };
}
