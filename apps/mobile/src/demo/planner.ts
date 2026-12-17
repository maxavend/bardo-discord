// Demo de Reuniones. EQUIPO: planner.
// Mismas rutas, validaciones y formas de respuesta que src/planner-api.js del
// Worker: historial con ?archived=1&q=&cursor=&limit=, crear, leer, editar con
// baseUpdatedAt (409 conflict), archivar, restaurar, eliminar definitivo,
// estado en vivo y acuerdos por MD. Los datos viven en memoria por canal.
import * as meetingTime from '@bardo/shared/../../src/meeting-time.js';

import { DEMO_MEMBERS, DEMO_TIME_ZONE, DEMO_USER, HOUR, isoDay, topics } from './seed';
import { demoChannelFor, unauthorized } from './app';
import { fail, ok, route, type DemoRequest, type DemoResult } from './router';

const resolveMeetingTime = meetingTime.resolveMeetingTime as (
  date: string, startTime: string, zone: string, preferred?: string | null,
) => { error?: string; timeZone?: string; scheduledAt?: string };

export interface DemoPlannerSession {
  id: string;
  guildId: string;
  channelId: string;
  title: string;
  hostId: string | null;
  hostName: string | null;
  date: string;
  startTime: string;
  timeZone: string | null;
  scheduledAt: string | null;
  targetDuration: number;
  description: string;
  mentions: string;
  blocks: any[];
  status: string;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
}

interface ChannelPlanner {
  sessions: Map<string, DemoPlannerSession>;
  live: Map<string, Record<string, unknown>>;
}

const channels = new Map<string, ChannelPlanner>();
const PAGE_SIZE = 25;
const notFound = () => fail(404, 'not_found', 'Esta reunión ya no existe en este canal.');

function timeIn(zone: string, at: number) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit', minute: '2-digit', hour12: false }).format(at);
}

function nextUpdatedAt(previous?: string | null) {
  const previousMs = Date.parse(previous || '') || 0;
  return new Date(Math.max(Date.now(), previousMs + 1)).toISOString();
}

function block(id: string, title: string, durationMinutes: number, extra: Record<string, unknown> = {}) {
  return { id, title, durationMinutes, introDesc: '', leader: '', participants: '', subpoints: [], decisions: [], ...extra };
}

function topic(id: string, title: string, presenter = '', description = '') {
  return { id, title, presenter, description, status: 'pending' };
}

function seedSession(guildId: string, channelId: string, id: string, title: string, startOffsetMs: number, dayOffset: number, status: string, blocks: any[], extra: Partial<DemoPlannerSession> = {}): DemoPlannerSession {
  const now = Date.now();
  const tomorrow = status === 'scheduled' && timeIn(DEMO_TIME_ZONE, now) >= '09:00';
  const day = isoDay(dayOffset + (tomorrow ? 1 : 0), DEMO_TIME_ZONE, now);
  const start = resolveMeetingTime(day, status === 'completed' ? '15:00' : '10:00', DEMO_TIME_ZONE);
  const rounded = start.scheduledAt ? Date.parse(start.scheduledAt) : now + startOffsetMs;
  const stamp = new Date(Date.now() - Math.abs(dayOffset) * 3_600_000).toISOString();
  return {
    id,
    guildId,
    channelId,
    title,
    hostId: DEMO_USER.id,
    hostName: DEMO_USER.global_name,
    date: isoDay(0, DEMO_TIME_ZONE, rounded),
    startTime: timeIn(DEMO_TIME_ZONE, rounded),
    timeZone: DEMO_TIME_ZONE,
    scheduledAt: new Date(rounded).toISOString(),
    targetDuration: blocks.reduce((total, item) => total + item.durationMinutes, 0),
    description: '',
    mentions: '',
    blocks,
    status,
    createdAt: stamp,
    createdBy: DEMO_USER.id,
    updatedAt: stamp,
    updatedBy: DEMO_USER.id,
    ...extra,
  };
}

function seed(guildId: string, channelId: string): ChannelPlanner {
  const ana = DEMO_MEMBERS[1]?.globalName || 'Cami';
  const plan = topics[channelId];
  const sessions = plan ? [
    seedSession(guildId, channelId, 'ses-' + channelId, plan[0], 24 * HOUR, 1, 'scheduled', [
      block('agenda-' + channelId, 'Próximos pasos', 30, {
        subpoints: [topic('first', plan[1]), topic('second', plan[2])],
      }),
    ]),
  ] : [
    seedSession(guildId, channelId, 'ses-semanal', 'Reunión semanal de producto', 2 * HOUR, 0, 'scheduled', [
      block('b-semanal-1', 'Estado del sprint', 15, {
        introDesc: 'Qué terminamos y qué quedó bloqueado.',
        leader: DEMO_USER.global_name,
        subpoints: [topic('p-semanal-1', 'Entregas de la semana', ana), topic('p-semanal-2', 'Bloqueos')],
      }),
      block('b-semanal-2', 'Descanso', 5, { type: 'break', isBreak: true }),
      block('b-semanal-3', 'Prioridades', 25, {
        subpoints: [topic('p-semanal-3', 'Roadmap del trimestre'), topic('p-semanal-4', 'Próximas entregas')],
      }),
    ], { description: 'Revisamos el avance y acordamos las prioridades de la semana.', mentions: `@${ana}` }),
    seedSession(guildId, channelId, 'ses-diseno', 'Revisión de diseño', 26 * HOUR, 1, 'scheduled', [
      block('b-diseno-1', 'Pantallas nuevas', 30, { subpoints: [topic('p-diseno-1', 'Flujo de alta'), topic('p-diseno-2', 'Estados vacíos')] }),
    ]),
    seedSession(guildId, channelId, 'ses-retro', 'Retro del sprint', -22 * HOUR, -1, 'completed', [
      block('b-retro-1', 'Qué salió bien', 15, {
        subpoints: [topic('p-retro-1', 'Lanzamiento a tiempo')],
        decisions: [{ id: 'd-retro-1', blockId: 'b-retro-1', pointId: 'p-retro-1', content: 'Mantener la revisión de diseño los martes', owner: ana, ownerId: DEMO_MEMBERS[1].id, timestamp: Date.parse(resolveMeetingTime(isoDay(-1), '15:10', DEMO_TIME_ZONE).scheduledAt!) }],
      }),
      block('b-retro-2', 'Qué mejorar', 15, { subpoints: [topic('p-retro-2', 'Pruebas antes de publicar')] }),
    ]),
    seedSession(guildId, channelId, 'ses-kickoff', 'Kickoff del proyecto', -15 * 24 * HOUR, -15, 'archived', [
      block('b-kickoff-1', 'Objetivos', 20),
    ]),
  ];
  return { sessions: new Map(sessions.map(session => [session.id, session])), live: new Map() };
}

function channelFor(request: DemoRequest) {
  const entry = demoChannelFor(request) as { guildId: string; channelId: string } | null;
  if (!entry) return null;
  const key = `${entry.guildId}:${entry.channelId}`;
  let planner = channels.get(key);
  if (!planner) {
    planner = seed(entry.guildId, entry.channelId);
    channels.set(key, planner);
  }
  return { entry, planner };
}

function cleanString(value: unknown, max: number) {
  return value === undefined || value === null ? undefined : String(value).slice(0, max);
}

function cleanDuration(value: unknown, fallback: number) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.min(Math.round(number), 24 * 60) : fallback;
}

function resolveStatus(requested: unknown, current?: string) {
  if (current === 'archived') return 'archived';
  if (typeof requested !== 'string' || !requested.trim()) return current || 'scheduled';
  const status = requested.trim().slice(0, 32);
  return status === 'archived' ? current || 'scheduled' : status;
}

/** Igual que sessionFromPayload del Worker (host es alias de hostName). */
function sessionFromPayload(payload: any, base: Partial<DemoPlannerSession>) {
  const hostName = payload.hostName ?? payload.host;
  const sameWallClock = (!payload.date || payload.date === base.date) && (!payload.startTime || payload.startTime === base.startTime);
  let schedule = { date: base.date as string, startTime: base.startTime as string, timeZone: base.timeZone ?? null, scheduledAt: base.scheduledAt ?? null };
  if (!base.id || !sameWallClock || (payload.timeZone && payload.timeZone !== base.timeZone) || (payload.scheduledAt && payload.scheduledAt !== base.scheduledAt)) {
    const zone = payload.timeZone ?? base.timeZone ?? DEMO_TIME_ZONE;
    const date = payload.date || base.date || isoDay(0, zone);
    const startTime = payload.startTime || base.startTime || '10:00';
    const resolved = resolveMeetingTime(date, startTime, zone, payload.scheduledAt);
    if (resolved.error) return { error: fail(422, 'invalid_schedule', resolved.error) };
    schedule = { date, startTime, timeZone: resolved.timeZone ?? zone, scheduledAt: resolved.scheduledAt ?? null };
  }
  return {
    fields: {
      ...base,
      title: cleanString(payload.title, 200)?.trim() || base.title || 'Nueva sesión',
      hostId: payload.hostId !== undefined ? cleanString(payload.hostId, 64) || null : base.hostId ?? DEMO_USER.id,
      hostName: hostName !== undefined ? cleanString(hostName, 200) || null : base.hostName ?? DEMO_USER.global_name,
      ...schedule,
      targetDuration: cleanDuration(payload.targetDuration, base.targetDuration || 60),
      description: payload.description !== undefined ? cleanString(payload.description, 2000) ?? '' : base.description || '',
      mentions: payload.mentions !== undefined ? cleanString(payload.mentions, 4000) ?? '' : base.mentions || '',
      blocks: Array.isArray(payload.blocks) ? payload.blocks : base.blocks || [],
      status: resolveStatus(payload.status, base.status),
    },
  };
}

const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value));

/** Orden del Worker: activas por fecha (más nuevas primero); archivadas por última edición. */
function sortedSessions(planner: ChannelPlanner, archived: boolean) {
  return [...planner.sessions.values()]
    .filter(session => (session.status === 'archived') === archived)
    .sort((a, b) => (archived
      ? b.updatedAt.localeCompare(a.updatedAt) || b.id.localeCompare(a.id)
      : b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)));
}

function normalize(value: string) {
  return value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** Para Inicio y pruebas: reuniones activas del primer canal de demostración. */
export function demoSessions(guildId = 'demo', channelId = 'demo') {
  const key = `${guildId}:${channelId}`;
  const planner = channels.get(key) || seed(guildId, channelId);
  return sortedSessions(planner, false).map(clone);
}

export function otherMeetingChannel(guildId: string, channelId: string, id: string) {
  if ((channels.get(guildId + ':' + channelId) ?? seed(guildId, channelId)).sessions.has(id)) return false;
  return [...channels.values()].some(group => group.sessions.get(id)?.guildId === guildId);
}

export function resetDemoPlanner() {
  channels.clear();
}

route('GET', '/api/planner/sessions', request => {
  const scope = channelFor(request);
  if (!scope) return unauthorized();
  const archived = request.query.archived === '1' || request.query.status === 'archived';
  const query = String(request.query.q || '').trim();
  if (query.length > 100) return fail(400, 'invalid_query', 'Busca por un título de hasta 100 caracteres.');
  const limit = Number(request.query.limit ?? PAGE_SIZE);
  if (!Number.isInteger(limit) || limit < 1 || limit > PAGE_SIZE) return fail(400, 'invalid_limit', 'El tamaño de página debe ser de 1 a 25 reuniones.');
  let rows = sortedSessions(scope.planner, archived);
  const range = request.query.from !== undefined || request.query.until !== undefined;
  const blockMinutes = (session: DemoPlannerSession) =>
    session.blocks.reduce((sum, item) => sum + (Number(item?.durationMinutes) || 0), 0);
  if (range) {
    const from = Date.parse(request.query.from);
    const until = Date.parse(request.query.until);
    if (archived || query || !Number.isFinite(from) || !Number.isFinite(until) || until <= from || until - from > 45 * 86_400_000) {
      return fail(400, 'invalid_range', 'Elige un período válido de hasta 45 días.');
    }
    rows = rows.filter(row => {
      const instant = Date.parse(row.scheduledAt || '');
      return instant < until && instant + Math.max(row.targetDuration, blockMinutes(row)) * 60_000 > from;
    });
  }
  if (query) rows = rows.filter(session => normalize(session.title).includes(normalize(query)));
  let start = 0;
  if (request.query.cursor) {
    const index = rows.findIndex(session => session.id === request.query.cursor);
    if (index < 0) return fail(400, 'invalid_cursor', 'Vuelve a abrir la lista para actualizar el historial.');
    start = index + 1;
  }
  const sessions = rows.slice(start, start + limit);
  const nextCursor = rows.length > start + limit ? sessions[sessions.length - 1].id : null;
  if (range) {
    const summaries = sessions.map(row => ({
      id: row.id, date: row.date, startTime: row.startTime, timeZone: row.timeZone, title: row.title,
      scheduledAt: row.scheduledAt, targetDuration: row.targetDuration, blocksMinutes: blockMinutes(row),
      status: row.status, createdAt: row.createdAt, updatedAt: row.updatedAt,
    }));
    return ok({ sessions: summaries, nextCursor });
  }
  return ok({ sessions: sessions.map(clone), nextCursor });
});

route('POST', '/api/planner/sessions', request => {
  const scope = channelFor(request);
  if (!scope) return unauthorized();
  const payload = request.body;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return fail(400, 'invalid_json', 'No se pudo leer la solicitud. Inténtalo de nuevo.');
  const id = typeof payload.id === 'string' && payload.id.trim() ? payload.id.trim().slice(0, 128) : `ses-${Date.now().toString(36)}`;
  for (const [key, other] of channels) {
    if (key !== `${scope.entry.guildId}:${scope.entry.channelId}` && other.sessions.has(id)) {
      return fail(409, 'exists', 'Esta reunión pertenece a otro canal. Ábrela desde ese canal.');
    }
  }
  const existing = scope.planner.sessions.get(id) || null;
  const now = nextUpdatedAt(existing?.updatedAt);
  const result = sessionFromPayload(payload, existing || {});
  if ('error' in result) return result.error as ReturnType<typeof fail>;
  const record: DemoPlannerSession = {
    ...(result.fields as DemoPlannerSession),
    id,
    guildId: scope.entry.guildId,
    channelId: scope.entry.channelId,
    createdAt: existing?.createdAt || now,
    createdBy: existing?.createdBy || DEMO_USER.id,
    updatedAt: now,
    updatedBy: DEMO_USER.id,
  };
  scope.planner.sessions.set(id, record);
  const saved = clone(record);
  return ok({ ...saved, session: saved }, existing ? 200 : 201);
});

type Found =
  | { error: DemoResult }
  | { scope: NonNullable<ReturnType<typeof channelFor>>; meeting: DemoPlannerSession };

function single(request: DemoRequest): Found {
  const scope = channelFor(request);
  if (!scope) return { error: unauthorized() };
  const meeting = scope.planner.sessions.get(request.params.id);
  if (!meeting) return { error: notFound() };
  return { scope, meeting };
}

route('GET', '/api/planner/sessions/:id', request => {
  const found = single(request);
  if ('error' in found) return found.error;
  return ok(clone(found.meeting));
});

for (const method of ['PATCH', 'PUT']) {
  route(method, '/api/planner/sessions/:id', request => {
    const found = single(request);
    if ('error' in found) return found.error;
    const { scope, meeting } = found;
    const payload = request.body || {};
    const base = typeof payload.baseUpdatedAt === 'string' && payload.baseUpdatedAt.trim() ? payload.baseUpdatedAt.trim() : null;
    if ((base && base !== meeting.updatedAt) || (payload.reschedule === true && meeting.status !== 'scheduled')) {
      return fail(409, 'conflict', 'Otra persona guardó cambios en esta reunión al mismo tiempo.', { session: clone(meeting) });
    }
    const result = sessionFromPayload(payload, meeting);
    if ('error' in result) return result.error as ReturnType<typeof fail>;
    const updated: DemoPlannerSession = {
      ...(result.fields as DemoPlannerSession),
      id: meeting.id,
      guildId: meeting.guildId,
      channelId: meeting.channelId,
      updatedBy: DEMO_USER.id,
      updatedAt: nextUpdatedAt(meeting.updatedAt),
    };
    scope.planner.sessions.set(meeting.id, updated);
    return ok({ session: clone(updated) });
  });
}

route('DELETE', '/api/planner/sessions/:id', request => {
  const found = single(request);
  if ('error' in found) return found.error;
  const { scope, meeting } = found;
  scope.planner.sessions.set(meeting.id, { ...meeting, status: 'archived', updatedAt: nextUpdatedAt(meeting.updatedAt), updatedBy: DEMO_USER.id });
  return ok({ ok: true, archived: true, id: meeting.id });
});

route('POST', '/api/planner/sessions/:id/restore', request => {
  const found = single(request);
  if ('error' in found) return found.error;
  const { scope, meeting } = found;
  const live = scope.planner.live.get(meeting.id) as { status?: string } | undefined;
  const status = live?.status === 'completed' ? 'completed' : 'scheduled';
  scope.planner.sessions.set(meeting.id, { ...meeting, status, updatedAt: nextUpdatedAt(meeting.updatedAt), updatedBy: DEMO_USER.id });
  return ok({ ok: true, restored: true, id: meeting.id });
});

route('DELETE', '/api/planner/sessions/:id/permanent', request => {
  const found = single(request);
  if ('error' in found) return found.error;
  const { scope, meeting } = found;
  if (meeting.status !== 'archived') return fail(409, 'not_archived', 'Archiva la reunión antes de eliminarla definitivamente.');
  scope.planner.sessions.delete(meeting.id);
  scope.planner.live.delete(meeting.id);
  return ok({ ok: true, deleted: true, id: meeting.id });
});

route('GET', '/api/planner/sessions/:id/live', request => {
  const found = single(request);
  if ('error' in found) return found.error;
  const stored = found.scope.planner.live.get(found.meeting.id);
  return ok({ liveState: stored ? clone(stored) : null });
});

for (const method of ['POST', 'PATCH']) {
  route(method, '/api/planner/sessions/:id/live', request => {
    const found = single(request);
    if ('error' in found) return found.error;
    const body = request.body;
    if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(400, 'invalid_json', 'No se pudo leer la solicitud. Inténtalo de nuevo.');
    const payload: Record<string, unknown> = { ...body, plannerSessionId: found.meeting.id };
    if (typeof payload.sessionId !== 'string' || !payload.sessionId) payload.sessionId = found.meeting.id;
    if (typeof payload.updatedAt !== 'string' || !payload.updatedAt) payload.updatedAt = new Date().toISOString();
    found.scope.planner.live.set(found.meeting.id, payload);
    return ok({ ok: true, liveState: clone(payload) });
  });
}

route('POST', '/api/planner/sessions/:id/agreements/dm', request => {
  const found = single(request);
  if ('error' in found) return found.error;
  const items = request.body?.items;
  if (!Array.isArray(items) || !items.length) return fail(400, 'invalid_items', 'Elige al menos un acuerdo con responsable.');
  const requested = items.map((item: any) => ({ agreementId: String(item?.agreementId ?? '').trim(), assigneeId: String(item?.assigneeId ?? '').trim() }));
  if (requested.some(item => !item.agreementId || item.agreementId.length > 128 || !/^\d{1,25}$/.test(item.assigneeId))) {
    return fail(400, 'invalid_items', 'Elige un acuerdo guardado y un responsable de Discord en cada fila.');
  }
  const counts = new Map<string, number>();
  for (const item of requested) counts.set(item.assigneeId, (counts.get(item.assigneeId) || 0) + 1);
  return ok({
    results: [...counts].map(([assigneeId, count]) => ({ assigneeId, ok: true, code: null, count })),
    itemResults: requested.map(item => ({ ...item, ok: true, code: null })),
  });
});
