import {useEffect, useMemo, useState} from 'react';
import {calendarMeeting, fetchCalendarRange} from './calendar-model.js';
import {historyReadError} from './use-planner-history.js';

export function useCalendarMeetings({from, until, zone, history, events, activeId, activeStatus, watch = false}) {
  const {remote, denyAccess} = history;
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState(null);
  const key = [from, until, revision].join('|');
  const refresh = () => setRevision(value => value + 1);

  useEffect(() => {
    if (!remote || !from || !until) return;
    const controller = new AbortController();
    const {signal} = controller;
    let loading = false;
    async function load() {
      if (loading) return;
      loading = true;
      try {
        const rows = await fetchCalendarRange(from, until, signal);
        if (!signal.aborted) setResult({key, rows});
      } catch (error) {
        if (signal.aborted) return;
        if ([401, 403].includes(error.status)) denyAccess(error);
        else setResult({key, error: historyReadError(error)});
      } finally {
        loading = false;
      }
    }
    function refreshVisible() {
      if (!document.hidden && navigator.onLine) void load();
    }
    void load();
    const interval = watch ? setInterval(refreshVisible, 60000) : null;
    if (watch) {
      document.addEventListener('visibilitychange', refreshVisible);
      window.addEventListener('online', refreshVisible);
    }
    return () => {
      controller.abort();
      clearInterval(interval);
      document.removeEventListener('visibilitychange', refreshVisible);
      window.removeEventListener('online', refreshVisible);
    };
  }, [key, from, until, denyAccess, remote, watch]);

  const current = result?.key === key ? result : null;
  const rows = remote ? current?.rows : events;
  const meetings = useMemo(() => (rows || []).map(row => {
    const item = calendarMeeting(row, zone);
    if (item && item.id === activeId && activeStatus && activeStatus !== 'idle') {
      item.status = activeStatus === 'completed' ? 'completed' : 'in_progress';
    }
    return item;
  }).filter(Boolean).sort((a, b) => a.start.localeCompare(b.start)), [rows, activeId, activeStatus, zone]);
  return {meetings, busy: remote && Boolean(from) && !current, error: current?.error, refresh};
}
