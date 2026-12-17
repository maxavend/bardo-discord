import { canonicalMeetingZone, civilMeetingTime, resolveMeetingTime } from './meeting-time.js';
import { requireDocsSession } from './discord-auth.js';
import { canEditPrivateSpace, privateMembers } from './private-members.js';
import { loadEffectiveSettings, loadUserSettings } from './settings-db.js';
import { buildAgreementDmPayload } from './components.js';
import { getChannel, sendDirectMessage } from './discord-bot.js';
import { sessionWorkspaceName, settingsDefaults } from './settings-api.js';
import { MAX_DM_AGREEMENTS, MAX_DM_PEOPLE } from './limits.js';
import { decodeHistoryCursor, encodeHistoryCursor } from './history-cursor.js';
import {
  canUserViewChannel,
  createDiscordPermissionChecker,
  discordUnavailableResponse,
  getUserChannelContext,
  searchGuildMembers,
  isDiscordUnavailableError,
} from './discord-permissions.js';
import {
  archivePlannerSession,
  claimAgreementDm,
  finishAgreementDm,
  restorePlannerSession,
  deletePlannerSessionPermanently,
  listPlannerSessionsForChannel,
  listArchivedPlannerSessionsForChannel,
  loadLiveSessionState,
  loadPlannerSession,
  loadPlannerSessionOwner,
  saveLiveSessionState,
  savePlannerSession,
  updatePlannerSession,
} from './db.js';

const PLANNER_PREFIX = '/api/planner';

// Búsquedas de miembros por persona (por isolate): protege el límite del bot,
// que comparten todos los servidores.
const MEMBER_SEARCHES_PER_MINUTE = 40;
const memberSearchLog = new Map();

function memberSearchWaitMs(userId, now = Date.now()) {
  const recent = (memberSearchLog.get(userId) || []).filter(at => now - at < 60_000);
  if (recent.length >= MEMBER_SEARCHES_PER_MINUTE) {
    memberSearchLog.set(userId, recent);
    return 60_000 - (now - recent[0]);
  }
  recent.push(now);
  memberSearchLog.set(userId, recent);
  if (memberSearchLog.size > 5_000) memberSearchLog.delete(memberSearchLog.keys().next().value);
  return 0;
}
const DISCORD_CONTEXT_PATH = '/api/discord/channel-context';
export const MAX_PLANNER_JSON_BYTES = 512 * 1024;
const encoder = new TextEncoder();

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function apiError(status, error, message, extra = {}) {
  return json({ error, ...(message ? { message } : {}), ...extra }, status);
}

const notFound = () => apiError(404, 'not_found', 'Esta reunión ya no existe en este canal.');
const methodNotAllowed = () => apiError(405, 'method_not_allowed', 'Esta acción no está disponible.');

function parsePlannerRoute(pathname) {
  if (pathname === `${PLANNER_PREFIX}/sessions` || pathname === `${PLANNER_PREFIX}/sessions/`) {
    return { type: 'sessions', collection: true };
  }
  if (!pathname.startsWith(`${PLANNER_PREFIX}/sessions/`)) return null;

  const rest = pathname.slice(`${PLANNER_PREFIX}/sessions/`.length);
  const parts = rest.split('/').filter(Boolean);
  let id;
  try {
    id = parts[0] ? decodeURIComponent(parts[0]).trim() : '';
  } catch {
    return { invalid: true };
  }
  if (!id) return null;
  if (parts.length === 1) {
    return { type: 'sessions', collection: false, id, action: null };
  }
  if (parts.length === 2 && ['live', 'restore', 'permanent'].includes(parts[1])) {
    return { type: 'sessions', collection: false, id, action: parts[1] };
  }
  if (parts.length === 3 && parts[1] === 'agreements' && parts[2] === 'dm') {
    return { type: 'sessions', collection: false, id, action: 'agreements-dm' };
  }
  return null;
}

/** Reads a JSON body enforcing the 512 KB planner limit on the raw bytes. */
async function readJsonBody(request) {
  let text;
  try {
    text = await request.text();
  } catch {
    return { error: apiError(400, 'invalid_json', 'No se pudo leer el cuerpo de la solicitud.') };
  }
  if (encoder.encode(text).byteLength > MAX_PLANNER_JSON_BYTES) {
    return { error: apiError(413, 'too_large', 'La reunión es demasiado grande para guardarla. Acorta la agenda o el acta e inténtalo de nuevo.') };
  }
  try {
    const payload = JSON.parse(text);
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new Error('not an object');
    return { payload, text };
  } catch {
    return { error: apiError(400, 'invalid_json', 'No se pudo leer la solicitud. Inténtalo de nuevo.') };
  }
}

function jsonFieldTooLarge(...values) {
  return values.some(value => encoder.encode(JSON.stringify(value ?? null)).byteLength > MAX_PLANNER_JSON_BYTES);
}

function nextUpdatedAt(previous) {
  const previousMs = Date.parse(previous || '') || 0;
  return new Date(Math.max(Date.now(), previousMs + 1)).toISOString();
}

function cleanString(value, max) {
  return value === undefined || value === null ? undefined : String(value).slice(0, max);
}

function cleanDuration(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? Math.min(Math.round(number), 24 * 60) : fallback;
}

/**
 * Status changes coming from the editor. 'archived' can only be set/cleared
 * through the archive/restore endpoints, never by a PATCH/POST body.
 */
function resolveStatus(requested, current) {
  if (current === 'archived') return 'archived';
  if (typeof requested !== 'string' || !requested.trim()) return current || 'scheduled';
  const status = requested.trim().slice(0, 32);
  return status === 'archived' ? (current || 'scheduled') : status;
}

/** Maps a client payload onto the stored session, accepting `host` as alias of `hostName`. */
async function sessionFromPayload(payload, base, session, env) {
  const hostName = payload.hostName ?? payload.host;
  const sameWallClock = (!payload.date || payload.date === base.date) && (!payload.startTime || payload.startTime === base.startTime);
  let schedule = {date: base.date, startTime: base.startTime, timeZone: base.timeZone ?? null, scheduledAt: base.scheduledAt ?? null};
  if (!base.id || !sameWallClock || (payload.timeZone && payload.timeZone !== base.timeZone) ||
      (payload.scheduledAt && payload.scheduledAt !== base.scheduledAt)) {
    const zone = payload.timeZone ?? base.timeZone ?? (await loadEffectiveSettings(env.DB, session.guildId, session.channelId, settingsDefaults(env))).timeZone;
    if (!canonicalMeetingZone(zone)) return {error: apiError(422, 'invalid_schedule', 'Elige una zona horaria válida para la reunión.')};
    const date = payload.date || base.date || civilMeetingTime(Date.now(), zone).date;
    const startTime = payload.startTime || base.startTime || '10:00';
    const resolved = resolveMeetingTime(date, startTime, zone, payload.scheduledAt);
    if (resolved.error) return {error: apiError(422, 'invalid_schedule', resolved.error)};
    schedule = {date, startTime, timeZone: resolved.timeZone, scheduledAt: resolved.scheduledAt};
  }
  return {
    ...base,
    title: cleanString(payload.title, 200)?.trim() || base.title || 'Nueva sesión',
    hostId: payload.hostId !== undefined ? cleanString(payload.hostId, 64) || null : base.hostId ?? session.userId,
    hostName: hostName !== undefined ? cleanString(hostName, 200) || null : base.hostName ?? (session.username || 'Organizador'),
    ...schedule,
    targetDuration: cleanDuration(payload.targetDuration, base.targetDuration || 60),
    description: payload.description !== undefined ? cleanString(payload.description, 2000) : (base.description || ''),
    mentions: payload.mentions !== undefined ? cleanString(payload.mentions, 4000) : (base.mentions || ''),
    blocks: Array.isArray(payload.blocks) ? payload.blocks : (base.blocks || []),
    status: resolveStatus(payload.status, base.status),
  };
}

async function handleCollection(request, url, env, session) {
  if (request.method === 'GET') {
    const archived = url.searchParams.get('archived') === '1' || url.searchParams.get('status') === 'archived';
    const query = (url.searchParams.get('q') || '').trim();
    if (query.length > 100) return apiError(400, 'invalid_query', 'Busca por un título de hasta 100 caracteres.');
    const scope = ['meetings', session.guildId, session.channelId, session.userId, archived, query];
    // A calendar fetch covers the visible interval, independently of history pagination.
    let range = null;
    if (url.searchParams.has('from') || url.searchParams.has('until')) {
      const from = Date.parse(url.searchParams.get('from'));
      const until = Date.parse(url.searchParams.get('until'));
      if (archived || query || !Number.isFinite(from) || !Number.isFinite(until) ||
          until <= from || until - from > 45 * 86400_000) {
        return apiError(400, 'invalid_range', 'Elige un período válido de hasta 45 días.');
      }
      range = {from: new Date(from).toISOString(), until: new Date(until).toISOString()};
      scope.push(range.from, range.until);
    }
    let before = null;
    try {
      const cursor = decodeHistoryCursor(url.searchParams.get('cursor'), scope);
      if (cursor) {
        const keys = JSON.parse(cursor.time);
        // Dates in older clients were saved as free text. Preserve their exact SQLite ordering.
        if (!Array.isArray(keys) || keys.length !== 2 || !keys.every(key => typeof key === 'string' && key.length <= 64)) {
          throw new RangeError('invalid_sort_key');
        }
        before = [...keys, cursor.id];
      }
    } catch {
      return apiError(400, 'invalid_cursor', 'Vuelve a abrir la lista para actualizar el historial.');
    }
    const pageSize = Number(url.searchParams.get('limit') ?? 25);
    if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > 25) {
      return apiError(400, 'invalid_limit', 'El tamaño de página debe ser de 1 a 25 reuniones.');
    }
    const list = archived ? listArchivedPlannerSessionsForChannel : listPlannerSessionsForChannel;
    const rows = await list(env.DB, session.guildId, session.channelId, pageSize + 1, {query, before, range});
    const sessions = rows.slice(0, pageSize);
    const last = sessions.at(-1);
    const nextCursor = rows.length > pageSize
      ? encodeHistoryCursor(scope, JSON.stringify(archived ? [last.updatedAt, last.date] : [last.date, last.createdAt]), last.id)
      : null;
    return json({sessions, nextCursor});
  }

  if (request.method !== 'POST') return methodNotAllowed();

  const body = await readJsonBody(request);
  if (body.error) return body.error;
  const payload = body.payload;
  if (jsonFieldTooLarge(payload.blocks, payload.decisions)) {
    return apiError(413, 'too_large', 'La reunión es demasiado grande para guardarla. Acorta la agenda o el acta e inténtalo de nuevo.');
  }

  const id = (typeof payload.id === 'string' && payload.id.trim())
    ? payload.id.trim().slice(0, 128)
    : crypto.randomUUID();

  const owner = await loadPlannerSessionOwner(env.DB, id);
  if (owner && (owner.guildId !== session.guildId || owner.channelId !== session.channelId)) {
    return apiError(409, 'exists', 'Esta reunión pertenece a otro canal. Ábrela desde ese canal.');
  }

  const existing = owner ? await loadPlannerSession(env.DB, id, session.guildId, session.channelId) : null;
  const now = nextUpdatedAt(existing?.updatedAt);
  const fields = await sessionFromPayload(payload, existing || {}, session, env);
  if (fields.error) return fields.error;
  const record = {
    ...fields,
    id,
    guildId: session.guildId,
    channelId: session.channelId,
    createdAt: existing?.createdAt || now,
    createdBy: existing?.createdBy || session.userId,
    updatedAt: now,
    updatedBy: session.userId,
  };

  const written = await savePlannerSession(env.DB, record);
  if (!written) return apiError(409, 'exists', 'Esta reunión pertenece a otro canal. Ábrela desde ese canal.');

  const saved = await loadPlannerSession(env.DB, id, session.guildId, session.channelId);
  // `session` is the canonical key; the flat fields are kept for older clients.
  return json({ ...saved, session: saved }, existing ? 200 : 201);
}

/** Derives the legacy live columns from the full client state when possible. */
function legacyLiveColumns(payload) {
  const number = value => (value === null || value === undefined || value === '' ? null : Number(value) || null);
  const recordings = Array.isArray(payload.recordings)
    ? payload.recordings
    : (Array.isArray(payload.recordingsMeta) ? payload.recordingsMeta : []);
  return {
    status: typeof payload.status === 'string' ? payload.status.slice(0, 32) : 'idle',
    activeBlockId: payload.liveActiveBlockId ?? payload.activeBlockId ?? null,
    activePointId: payload.liveActivePointId ?? payload.activePointId ?? null,
    blockStartedAt: number(payload.activeBlockStartedAt ?? payload.blockStartedAt),
    blockElapsedBeforePauseMs: Number(payload.blockElapsedBeforePauseMs || 0),
    sessionStartedAt: number(payload.sessionStartedAt),
    sessionPausedAt: number(payload.pausedAt ?? payload.sessionPausedAt),
    totalPausedMs: Number(payload.accumulatedPausedMs ?? payload.totalPausedMs ?? 0) || 0,
    decisions: Array.isArray(payload.decisions) ? payload.decisions : [],
    recordingsMeta: recordings,
  };
}

async function handleLive(request, env, session, sessionId) {
  const meeting = await loadPlannerSession(env.DB, sessionId, session.guildId, session.channelId);
  if (!meeting) return notFound();

  if (request.method === 'GET') {
    const liveState = await loadLiveSessionState(env.DB, sessionId);
    return json({ liveState: liveState || null });
  }

  if (request.method !== 'POST' && request.method !== 'PATCH') {
    return methodNotAllowed();
  }

  const body = await readJsonBody(request);
  if (body.error) return body.error;
  // Keep the client's own `sessionId` (its recording run id); the planner id
  // is stored as `plannerSessionId` so recordings can be recovered by run id.
  const payload = { ...body.payload, plannerSessionId: sessionId };
  if (typeof payload.sessionId !== 'string' || !payload.sessionId) payload.sessionId = sessionId;
  if (typeof payload.updatedAt !== 'string' || !payload.updatedAt) payload.updatedAt = new Date().toISOString();
  const stateJson = JSON.stringify(payload);
  if (encoder.encode(stateJson).byteLength > MAX_PLANNER_JSON_BYTES) {
    return apiError(413, 'too_large', 'La reunión en curso es demasiado grande para guardarla. Acorta el acta e inténtalo de nuevo.');
  }

  const columns = legacyLiveColumns(payload);
  try {
    await saveLiveSessionState(env.DB, {
      ...columns,
      sessionId,
      guildId: session.guildId,
      channelId: session.channelId,
      updatedBy: session.userId,
      stateJson,
    });
  } catch (error) {
    // The meeting may have been deleted between the check and the write.
    if (/FOREIGN KEY constraint failed/i.test(String(error?.message))) return notFound();
    throw error;
  }

  const liveState = await loadLiveSessionState(env.DB, sessionId);
  return json({ ok: true, liveState });
}

/** Acuerdos guardados de la reunión (agenda + estado en vivo), por id. */
async function storedAgreements(env, meeting) {
  const byId = new Map();
  const blocks = Array.isArray(meeting.blocks) ? meeting.blocks : [];
  const add = (decision, block) => {
    if (!decision?.id || !decision.content || byId.has(String(decision.id))) return;
    const point = (block?.subpoints || []).find(candidate => candidate.id === decision.pointId);
    const blockTitle = block?.title || 'Reunión';
    byId.set(String(decision.id), {
      content: String(decision.content),
      origin: point?.title ? `${blockTitle} → ${point.title}` : blockTitle,
    });
  };
  for (const block of blocks) for (const decision of block?.decisions || []) add(decision, block);
  const live = await loadLiveSessionState(env.DB, meeting.id).catch(() => null);
  for (const decision of live?.decisions || []) add(decision, blocks.find(block => block?.id === decision.blockId));
  return byId;
}

/**
 * Sends each person the acuerdos left in their charge (one DM per person).
 * The text always comes from the meeting as saved, never from the request;
 * only whoever can write in the channel may send, each acuerdo reaches a person
 * at most once, and there is an hourly cap per sender. Recipients must see the
 * channel and not have turned Bardo's DMs off.
 */
async function handleAgreementDms(request, env, session, meeting) {
  const body = await readJsonBody(request);
  if (body.error) return body.error;
  const items = body.payload.items;
  if (!Array.isArray(items) || !items.length) return apiError(400, 'invalid_items', 'Elige al menos un acuerdo con responsable.');
  if (items.length > MAX_DM_AGREEMENTS) return apiError(422, 'too_many_agreements', `Puedes enviar hasta ${MAX_DM_AGREEMENTS} acuerdos a la vez.`);
  const requested = items.map(item => ({agreementId: String(item?.agreementId ?? '').trim(), assigneeId: String(item?.assigneeId ?? '').trim()}));
  if (requested.some(item => !item.agreementId || item.agreementId.length > 128 || !/^\d{5,25}$/.test(item.assigneeId))) {
    return apiError(400, 'invalid_items', 'Elige un acuerdo guardado y un responsable de Discord en cada fila.');
  }
  if (new Set(requested.map(item => item.assigneeId)).size > MAX_DM_PEOPLE) {
    return apiError(422, 'too_many_people', `Puedes enviar acuerdos a un máximo de ${MAX_DM_PEOPLE} personas a la vez.`);
  }
  if (!String(env.DISCORD_TOKEN || '').trim()) {
    return apiError(503, 'bot_not_configured', 'Bardo no está configurado para enviar mensajes. Avisa a quien administra el bot.');
  }
  const checker = createDiscordPermissionChecker(env, session.guildId, session.userId);
  if (!(await checker.canSendMessages(session.channelId))) {
    return apiError(403, 'send_forbidden', 'Necesitas permiso para escribir en este canal para enviar acuerdos por MD.');
  }

  const agreements = await storedAgreements(env, meeting);
  const results = [];
  const itemResults = [];
  const seen = new Set();
  const byPerson = new Map();
  for (const item of requested) {
    const key = `${item.assigneeId}:${item.agreementId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const agreement = agreements.get(item.agreementId);
    if (!agreement) {
      itemResults.push({...item, ok: false, code: 'not_saved'});
      results.push({assigneeId: item.assigneeId, agreementId: item.agreementId, ok: false, code: 'not_saved', count: 1});
      continue;
    }
    byPerson.set(item.assigneeId, [...(byPerson.get(item.assigneeId) || []), {...agreement, agreementId: item.agreementId}]);
  }

  const channel = await getChannel(env, session.channelId);
  // Sequential: DMs have stricter rate limits than channel messages.
  for (const [assigneeId, list] of byPerson) {
    let code = null;
    try {
      if (!(await canUserViewChannel(env, session.guildId, assigneeId, session.channelId))) code = 'no_access';
      else if (!(await loadUserSettings(env.DB, assigneeId)).taskDmNotices) code = 'opted_out';
    } catch (error) {
      code = isDiscordUnavailableError(error) ? 'discord_unavailable' : 'verification_unavailable';
    }
    const counts = new Map();
    const record = (agreementId, reason) => {
      itemResults.push({assigneeId, agreementId, ok: !reason, code: reason});
      counts.set(reason, (counts.get(reason) || 0) + 1);
    };
    const claimed = [];
    for (const item of list) {
      if (code) {
        record(item.agreementId, code);
        continue;
      }
      const key = {sessionId: meeting.id, agreementId: item.agreementId, assigneeId, actorId: session.userId};
      const claim = await claimAgreementDm(env.DB, key);
      if (claim === 'claimed') claimed.push(item);
      else record(item.agreementId, claim);
    }
    if (claimed.length) {
      const sent = await sendDirectMessage(env, assigneeId, buildAgreementDmPayload({
        items: claimed,
        meetingTitle: meeting.title,
        guildId: session.guildId,
        channelId: session.channelId,
        actorName: session.username || null,
        channelName: channel.ok ? channel.data?.name || null : null,
      }));
      if (!sent.ok) code = sent.code || 'failed';
      for (const item of claimed) {
        await finishAgreementDm(env.DB, {sessionId: meeting.id, agreementId: item.agreementId, assigneeId}, sent.ok);
        record(item.agreementId, code);
      }
    }
    for (const [reason, count] of counts) results.push({assigneeId, ok: !reason, code: reason, count});
  }
  return json({results, itemResults});
}

async function handleSingle(request, env, session, route) {
  const sessionId = route.id;

  // Ownership is verified before ANY mutation (including deletes).
  const existing = await loadPlannerSession(env.DB, sessionId, session.guildId, session.channelId);
  if (!existing) return notFound();

  if (route.action === 'agreements-dm') {
    if (request.method !== 'POST') return methodNotAllowed();
    return handleAgreementDms(request, env, session, existing);
  }

  if (route.action === 'restore') {
    if (request.method !== 'POST') return methodNotAllowed();
    await restorePlannerSession(env.DB, sessionId, session.guildId, session.channelId, session.userId);
    return json({ ok: true, restored: true, id: sessionId });
  }

  if (route.action === 'permanent') {
    if (request.method !== 'DELETE') return methodNotAllowed();
    // Same rule as documents: archived first, and only its author or a moderator.
    if (existing.status !== 'archived') {
      return apiError(409, 'not_archived', 'Archiva la reunión antes de eliminarla definitivamente.');
    }
    const isAuthor = existing.createdBy && String(existing.createdBy) === String(session.userId);
    const canDelete = isAuthor || (session.privateSpace ? session.privateSpace.role === 'owner'
      : await createDiscordPermissionChecker(env, session.guildId, session.userId).canModerateDocuments(session.channelId));
    if (!canDelete) {
      return apiError(403, 'forbidden', 'Solo quien creó la reunión o quien administra el espacio puede eliminarla definitivamente.');
    }
    const deleted = await deletePlannerSessionPermanently(env.DB, sessionId, session.guildId, session.channelId);
    if (!deleted) return notFound();
    return json({ ok: true, deleted: true, id: sessionId });
  }

  if (request.method === 'GET') return json(existing);

  if (request.method === 'PATCH' || request.method === 'PUT') {
    const body = await readJsonBody(request);
    if (body.error) return body.error;
    const payload = body.payload;
    if (jsonFieldTooLarge(payload.blocks, payload.decisions)) {
      return apiError(413, 'too_large', 'La reunión es demasiado grande para guardarla. Acorta la agenda o el acta e inténtalo de nuevo.');
    }

    const baseUpdatedAt = typeof payload.baseUpdatedAt === 'string' && payload.baseUpdatedAt.trim()
      ? payload.baseUpdatedAt.trim()
      : null;
    if (baseUpdatedAt && baseUpdatedAt !== existing.updatedAt) {
      return apiError(409, 'conflict', 'Otra persona guardó cambios en esta reunión al mismo tiempo.', { session: existing });
    }

    const fields = await sessionFromPayload(payload, existing, session, env);
    if (fields.error) return fields.error;
    const updated = {
      ...fields,
      id: sessionId,
      guildId: session.guildId,
      channelId: session.channelId,
      updatedBy: session.userId,
      updatedAt: nextUpdatedAt(existing.updatedAt),
    };

    const written = await updatePlannerSession(env.DB, updated, {
      baseUpdatedAt: baseUpdatedAt || existing.updatedAt,
      scheduledOnly: payload.reschedule === true,
    });
    const refreshed = await loadPlannerSession(env.DB, sessionId, session.guildId, session.channelId);
    if (!written) {
      if (!refreshed) return notFound();
      return apiError(409, 'conflict', 'Otra persona guardó cambios en esta reunión al mismo tiempo.', { session: refreshed });
    }
    return json({ session: refreshed });
  }

  if (request.method === 'DELETE') {
    await archivePlannerSession(env.DB, sessionId, session.guildId, session.channelId, session.userId);
    return json({ ok: true, archived: true, id: sessionId });
  }

  return methodNotAllowed();
}

async function privateContext(db, session) {
  const {privateSpace, guildId, channelId} = session;
  const {members, truncated} = await privateMembers(db, session);
  const isOwner = privateSpace.role === 'owner';
  const canEdit = canEditPrivateSpace(privateSpace);
  return {
    guildId, channelId, channelName: null, guildName: null, guildIcon: null,
    memberDirectory: {mode: 'list', complete: !truncated},
    roles: [], members,
    permissions: {canView: true, canManage: isOwner && canEdit, isHost: canEdit, isOwner, canEdit},
  };
}

async function routePlannerApi(request, url, env) {
  const isContextRoute = url.pathname === DISCORD_CONTEXT_PATH;
  const isMemberSearch = url.pathname === '/api/discord/members';
  const plannerRoute = parsePlannerRoute(url.pathname);

  if (!isContextRoute && !isMemberSearch && !plannerRoute) return null;
  if (plannerRoute?.invalid) return apiError(400, 'invalid_route', 'La dirección de esta reunión no es válida. Ábrela de nuevo desde Reuniones.');

  const auth = await requireDocsSession(request, env);
  if (auth.error) return auth.error;
  const { session } = auth;

  if (!session.guildId || !session.channelId) {
    return apiError(403, 'channel_required', 'Abre Bardo desde un canal de Discord.');
  }

  // History and shared links can outlive a channel grant. Recheck membership on each read.
  const freshRead = plannerRoute?.collection || (plannerRoute && !plannerRoute.action && url.searchParams.get('fresh') === '1');
  const checkChannel = isContextRoute && request.method === 'HEAD';
  const accessEnv = checkChannel || (freshRead && request.method === 'GET')
    ? {...env, DISCORD_PERMISSION_CACHE_TTL_MS: 0}
    : env;
  if (session.privateSpace) {
    if (plannerRoute?.action === 'agreements-dm') {
      return apiError(403, 'discord_only', 'Los mensajes directos solo están disponibles en Discord.');
    }
    if (plannerRoute && request.method !== 'GET' && !canEditPrivateSpace(session.privateSpace)) {
      return apiError(403, 'forbidden', 'Solo puedes consultar las reuniones de este espacio.');
    }
  } else if (!(await canUserViewChannel(accessEnv, session.guildId, session.userId, session.channelId))) {
    return apiError(403, 'forbidden', 'No tienes permiso para acceder a este canal de Discord.');
  }
  if (checkChannel) {
    const headers = new Headers({'Cache-Control': 'private, no-store'});
    if (session.privateSpace) {
      headers.set('X-Bardo-Space-Role', session.privateSpace.role);
      headers.set('X-Bardo-Space-Archived', session.privateSpace.archivedAt ? '1' : '0');
    }
    return new Response(null, {status: 200, headers});
  }

  if (isMemberSearch) {
    if (request.method !== 'GET') return methodNotAllowed();
    const query = (url.searchParams.get('query') || '').trim();
    if (query.length < 2 || query.length > 100) return apiError(400, 'invalid_query', 'Escribe entre 2 y 100 caracteres para buscar por nombre o apodo.');
    const waitMs = memberSearchWaitMs(session.userId);
    if (waitMs) return apiError(429, 'rate_limited', 'Estás buscando muy rápido. Espera unos segundos.', { retryAfterMs: waitMs });
    return json(session.privateSpace ? await privateMembers(env.DB, session, {query})
      : await searchGuildMembers(env, session.guildId, query));
  }

  // 1. Channel Context: roles, members, permissions
  if (isContextRoute && request.method === 'GET') {
    const context = session.privateSpace ? await privateContext(env.DB, session)
      : await getUserChannelContext(env, session.guildId, session.userId, session.channelId);
    const [workspaceName, settings] = env.DB
      ? await Promise.all([
        sessionWorkspaceName(env.DB, session),
        loadEffectiveSettings(env.DB, session.guildId, session.channelId, settingsDefaults(env)),
      ])
      : [null, null];
    return json({
      ...context,
      workspaceName,
      timeZone: settings?.timeZone || null,
      timeZoneSource: settings?.sources?.timeZone || null,
    });
  }
  if (isContextRoute) return methodNotAllowed();


  if (!env.DB) {
    return apiError(503, 'database_unavailable', 'Bardo no está disponible en este momento. Inténtalo de nuevo en unos minutos.');
  }

  if (plannerRoute.collection) return handleCollection(request, url, env, session);
  if (plannerRoute.action === 'live') return handleLive(request, env, session, plannerRoute.id);
  return handleSingle(request, env, session, plannerRoute);
}

export async function handlePlannerApi(request, url, env) {
  try {
    return await routePlannerApi(request, url, env);
  } catch (error) {
    if (isDiscordUnavailableError(error)) return discordUnavailableResponse(error);
    throw error;
  }
}
