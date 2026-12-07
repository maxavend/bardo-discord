import {meetingStartMillis} from '../../src/meeting-time.js';
/**
 * Qué muestra Inicio y en qué orden, sin React: lo urgente primero (la reunión
 * de ahora, las tareas que vencen) y lo reciente después. Las fechas de tareas
 * son días ISO en la zona del espacio; cada reunión conserva su zona e instante de inicio.
 */

import {displayMeetingTime, toLocalDateIso} from './planner/date-utils.js';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
// Una reunión cuenta como «próxima» en Inicio si empieza dentro de una semana.
const FOCUS_WINDOW_MS = 7 * DAY;
const DEFAULT_MEETING_MINUTES = 60;

function addDaysIso(iso, days) {
  const [year, month, day] = iso.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
}

/**
 * Tareas agrupadas por urgencia: vencidas, hoy, esta semana, más adelante y sin
 * fecha. `cards` son las abiertas a mostrar (las asignadas a la persona, o las
 * del canal si no hay sesión). Devuelve como mucho `limit` tareas, sin grupos vacíos.
 */
export function groupTasksByUrgency(cards, today, {limit = 6} = {}) {
  const weekEnd = addDaysIso(today, 7);
  const groups = [
    {id: 'overdue', label: 'Vencidas', cards: []},
    {id: 'today', label: 'Hoy', cards: []},
    {id: 'week', label: 'Próximos 7 días', cards: []},
    {id: 'later', label: 'Más adelante', cards: []},
    {id: 'undated', label: 'Sin fecha', cards: []},
  ];
  const byId = Object.fromEntries(groups.map(group => [group.id, group]));
  const sorted = [...cards].sort((a, b) => (a.dueDate || '9999').localeCompare(b.dueDate || '9999') || a.number - b.number);
  for (const card of sorted) {
    const due = card.dueDate;
    const group = !due ? 'undated' : due < today ? 'overdue' : due === today ? 'today' : due <= weekEnd ? 'week' : 'later';
    byId[group].cards.push(card);
  }
  let left = limit;
  const shown = [];
  for (const group of groups) {
    if (!left || !group.cards.length) continue;
    shown.push({...group, cards: group.cards.slice(0, left), total: group.cards.length});
    left -= Math.min(left, group.cards.length);
  }
  return {
    groups: shown,
    total: cards.length,
    overdue: byId.overdue.cards.length,
    dueToday: byId.today.cards.length,
  };
}

export function meetingStart(meeting) {
  const time = meetingStartMillis(meeting);
  return Number.isNaN(time) ? null : time;
}

function meetingEnd(meeting, start) {
  const minutes = Number(meeting?.targetDuration) > 0 ? Number(meeting.targetDuration) : DEFAULT_MEETING_MINUTES;
  return start === null ? null : start + minutes * MINUTE;
}

const isLive = meeting => meeting?.eventStatus === 'in_progress' || meeting?.eventStatus === 'live';
const isClosed = meeting => ['finished', 'completed', 'archived'].includes(meeting?.eventStatus);

/**
 * La reunión que importa ahora: la que está en curso o, si no, la próxima que
 * empieza dentro de una semana (o que debía empezar y aún está en su horario).
 */
export function focusMeeting(meetings, now = Date.now()) {
  let nearest = null;
  let nearestStart = Infinity;
  for (const meeting of meetings) {
    if (isLive(meeting)) return meeting;
    if (isClosed(meeting)) continue;
    const start = meetingStart(meeting);
    if (start !== null && start < nearestStart && start - now <= FOCUS_WINDOW_MS && meetingEnd(meeting, start) > now) {
      nearest = meeting;
      nearestStart = start;
    }
  }
  return nearest;
}

/** Próximas (por fecha) y, si no hay, las últimas que terminaron. */
export function meetingList(meetings, now = Date.now(), {exclude = null, limit = 3} = {}) {
  const upcoming = [];
  const past = [];
  for (const meeting of meetings) {
    if ((meeting.id || meeting.eventId) === exclude || meeting.eventStatus === 'archived') continue;
    const start = meetingStart(meeting);
    if (!isClosed(meeting) && (meetingEnd(meeting, start) ?? Infinity) > now) {
      upcoming.push({meeting, start: start ?? Infinity});
    } else {
      past.push({meeting, start: start ?? 0});
    }
  }
  upcoming.sort((a, b) => a.start - b.start);
  const remaining = Math.max(0, limit - upcoming.length);
  if (remaining) past.sort((a, b) => b.start - a.start);
  return {
    upcoming: upcoming.slice(0, limit).map(item => item.meeting),
    past: past.slice(0, remaining).map(item => item.meeting),
  };
}

const timeFormat = new Intl.DateTimeFormat('es-CL', {hour: '2-digit', minute: '2-digit', hour12: false});
const dayFormat = new Intl.DateTimeFormat('es-CL', {weekday: 'short', day: 'numeric', month: 'short'});

/** «En curso», «En 25 min», «Hoy, 15:00», «Mañana, 10:00» o «jue, 30 oct, 10:00». */
export function meetingWhen(meeting, now = Date.now()) {
  if (isLive(meeting)) return meeting?.scheduledAt ? `En curso · ${displayMeetingTime(meeting)}` : 'En curso';
  const start = meetingStart(meeting);
  if (start === null) return meeting?.date ? `${meeting.date} · ${displayMeetingTime(meeting)}` : 'Sin fecha';
  const clock = meeting.scheduledAt ? displayMeetingTime(meeting) : (meeting.startTime ? timeFormat.format(start) : '');
  const diff = start - now;
  if (!isClosed(meeting) && diff <= 0 && meetingEnd(meeting, start) > now) return `Ahora${clock ? `, ${clock}` : ''}`;
  if (!isClosed(meeting) && diff > 0 && diff < 60 * MINUTE) return `En ${Math.max(1, Math.round(diff / MINUTE))} min${meeting.scheduledAt ? ` · ${clock}` : ''}`;
  const withClock = label => (clock ? `${label}, ${clock}` : label);
  const today = toLocalDateIso(now, meeting.timeZone || undefined);
  if (meeting.date === today) return withClock('Hoy');
  if (meeting.date === addDaysIso(today, 1)) return withClock('Mañana');
  if (meeting.date === addDaysIso(today, -1)) return withClock('Ayer');
  return withClock(meeting.timeZone ? new Intl.DateTimeFormat('es-CL', {timeZone: meeting.timeZone, weekday: 'short', day: 'numeric', month: 'short'}).format(start) : dayFormat.format(start));
}

/** Los documentos editados más recientemente, de cualquier espacio. */
export function recentDocuments(docs, limit = 5) {
  return docs.map(doc => ({doc, time: Date.parse(doc.updatedAt) || 0}))
    .sort((a, b) => b.time - a.time)
    .slice(0, limit)
    .map(item => item.doc);
}

const longDayFormat = new Intl.DateTimeFormat('es-CL', {weekday: 'long', day: 'numeric', month: 'long'});

/** «Martes 28 de octubre», con mayúscula inicial. */
export function longDate(now = Date.now()) {
  const text = longDayFormat.format(now).replace(',', '');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
