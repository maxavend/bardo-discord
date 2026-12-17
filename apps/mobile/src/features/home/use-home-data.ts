// Datos de Inicio: reuniones, tablero y documentos del canal abierto, en
// paralelo y tolerando que falle una parte (como Home.jsx de la web). Las
// tareas se actualizan cada 30 s mientras Inicio está a la vista
// (useKanbanPolling de la web) y todo se refresca al volver a la pestaña o a la app.
import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { channelJson } from '@/core';
import { getKanbanEngine, reloadKanban, useKanbanPolling, useKanbanSnapshot } from '@/features/kanban/runtime';
import { toPlannerEvent } from '@bardo/shared/planner/planner-store.js';
import { setHomeStatus } from '@/shell';

export interface HomeColumn { id: string; name: string; isDone?: boolean }
export interface HomeCard {
  id: string;
  number: number;
  title: string;
  columnId: string;
  dueDate?: string | null;
  assignee?: { id: string; name?: string } | null;
  archivedAt?: string | null;
}

export interface HomeData {
  meetings: any[];
  cards: HomeCard[];
  columns: HomeColumn[];
  docs: any[];
}

export interface TasksState {
  loaded: boolean;
  /** Estado HTTP del último error (0 = sin conexión), o null. */
  error: number | null;
}

const TASKS_POLL_MS = 30_000;

export function useHomeData() {
  const [content, setContent] = useState<Pick<HomeData, 'meetings' | 'docs'>>({ meetings: [], docs: [] });
  const [loading, setLoading] = useState(true);
  const [focused, setFocused] = useState(false);
  const generation = useRef(0);
  const { view, loaded, loadError } = useKanbanSnapshot();
  useKanbanPolling(focused, TASKS_POLL_MS);

  const load = useCallback(async () => {
    const request = ++generation.current;
    setLoading(true);
    setHomeStatus('docs', 'loading');
    setHomeStatus('planner', 'loading');
    const [planner, docs] = await Promise.allSettled([
      channelJson<{ sessions?: any[] }>('/api/planner/sessions'),
      channelJson<{ documents?: any[] }>('/api/docs'),
    ]);
    if (request !== generation.current) return;
    setHomeStatus('planner', planner.status === 'fulfilled' ? 'ready' : 'error');
    setHomeStatus('docs', docs.status === 'fulfilled' ? 'ready' : 'error');
    setContent(current => ({
      ...current,
      meetings: planner.status === 'fulfilled' ? (planner.value.sessions ?? []).filter(item => item.status !== 'archived' && !item.archivedAt).map(toPlannerEvent) : current.meetings,
      docs: docs.status === 'fulfilled' ? (docs.value.documents ?? []).filter(doc => !doc.archived) : current.docs,
    }));
    setLoading(false);
  }, []);

  useFocusEffect(useCallback(() => {
    setFocused(true);
    void load();
    const engine = getKanbanEngine();
    if (engine.getSnapshot().loaded) void engine.poll();
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') void load();
    });
    return () => {
      generation.current++;
      setFocused(false);
      sub.remove();
    };
  }, [load]));

  const data: HomeData = {
    ...content,
    cards: Object.values(view.cards).filter(card => !card.archivedAt),
    columns: view.board?.columns ?? [],
  };
  const tasks = { loaded, error: loadError ? loadError.status ?? 0 : null };
  const reload = () => Promise.all([load(), reloadKanban()]);
  return { data, tasks, loading, reload, reloadTasks: reloadKanban };
}
