import {civilMeetingTime, discordMeetingTimestamp, meetingZoneLabel} from '../../../src/meeting-time.js';
import {currentTimeZone} from '../settings/settings-client.js';
import {scopedDocsKey} from '../docs-storage.js';
import {computePlannerTimes, getPlannedSchedule, wasMeetingLeftOpen} from './time-engine.js';
import {
  DEFAULT_LIVE_SESSION,
  POINT_STATUS,
  SESSION_STATUS,
  getElapsedSessionMs,
  getPointStatus,
  migrateLiveSessionState,
  normalizeLegacyLiveShape,
} from './session-runner.js';
import {todayLocalIso, parseLocalDateIso} from './date-utils.js';
import {facilitatorsText, formatMeetingDuration} from './copy-tokens.js';
import {plannerRequest, isPlannerRemoteEnabled} from './planner-sync.js';

export const PLANNER_STORE_KEY = 'bardo-planner-session-state-v1';
export const LIVE_SESSION_STORE_KEY = 'bardo-planner-live-session-v1';

export const DEFAULT_MEETING_TITLE = 'Nueva reunión';

export const DEFAULT_EMPTY_SESSION = {
  title: DEFAULT_MEETING_TITLE,
  host: '',
  date: todayLocalIso(),
  startTime: '10:00',
  targetDuration: 60,
  description: '',
  mentions: '',
  liveActiveBlockId: null,
  blocks: [
    {
      id: 'b-default-1',
      type: 'block',
      title: 'Apertura y objetivos',
      durationMinutes: 15,
      manualDuration: 15,
      leader: '',
      participants: '',
      phases: {context: 3, review: 10, closing: 2},
      subpoints: [],
      decisions: [],
    },
  ],
};

export const DEMO_PLANNER_FIXTURE = {
  title: 'Weekly Diseño & SD',
  host: 'Paula Molina',
  date: '2026-08-19',
  startTime: '17:45',
  targetDuration: 180,
  description: 'Revisión de los avances de proyectos, feedback y acuerdos del equipo para continuar la semana.',
  mentions: '@Nico G @Camila Carreño @Daniela @Javi Acuña @Max Avendaño @Carol T @Karola',
  liveActiveBlockId: null,
  blocks: [
    {
      id: 'b-1',
      title: 'Check-in, contexto y novedades',
      durationMinutes: 10,
      manualDuration: 10,
      leader: 'Todo el equipo',
      participants: 'Diseño & SD + Carol, Karola y Nico',
      introDesc: 'Puesta al día para alinearnos como equipo.',
      phases: {context: 2, review: 6, closing: 2},
      subpoints: [
        {id: 'p-1', title: 'Novedades del equipo y de proyectos', presenter: 'Todos', status: 'done', recordingDurationMs: 15000},
        {id: 'p-2', title: 'Coordinación sobre Minuta Weekly', presenter: 'Pau', status: 'done', recordingDurationMs: 42000},
        {id: 'p-3', title: 'Agenda de la sesión', presenter: 'Pau', status: 'done', recordingDurationMs: 11000},
      ],
      decisions: [{id: 'd-1', content: 'Se aprueba el nuevo flujo de minutas en Bardo Docs.', owner: 'Pau'}],
    },
    {
      id: 'b-2',
      title: 'Revisión de diseño | ORION',
      durationMinutes: 60,
      manualDuration: 60,
      leader: 'Cami y Pau',
      participants: 'Diseño & SD + Carol, Karola y Nico',
      phases: {context: 5, review: 50, closing: 5},
      subpoints: [
        {id: 'p-4', title: 'Prototipo navegable - Mi Plan', presenter: 'Maxi', status: 'pending'},
        {id: 'p-5', title: 'Flujo Bloqueo de SIM - Ayuda', presenter: 'Cami', status: 'pending'},
        {id: 'p-6', title: 'Propuestas para mejorar el proceso de diseño', presenter: 'Todos', status: 'pending'},
      ],
      decisions: [
        {id: 'd-2', content: 'Maxi actualizará los breadcrumbs de navegación del prototipo antes del viernes.', owner: 'Maxi'},
        {id: 'd-3', content: 'Compartir enlace al prototipo navegable Figma en el canal #orion.'},
      ],
    },
    {
      id: 'b-3',
      title: 'Descanso',
      type: 'break',
      isBreak: true,
      durationMinutes: 10,
      manualDuration: 10,
      leader: '',
      participants: '',
      introDesc: '',
      phases: {context: 0, review: 10, closing: 0},
      subpoints: [],
      decisions: [],
    },
    {
      id: 'b-4',
      title: 'Revisión de diseño | Ecommerce',
      durationMinutes: 40,
      manualDuration: 40,
      leader: 'Dani y Javi',
      participants: 'Diseño & SD + Nico',
      phases: {context: 5, review: 50, closing: 5},
      subpoints: [
        {id: 'p-7', title: 'Catálogo de equipos: comentarios de la Demo', presenter: 'Dani', status: 'pending'},
        {id: 'p-8', title: 'Landing Apple con Integración Claro Up', presenter: 'Javi', status: 'pending'},
        {id: 'p-9', title: 'Avance landing factibilidad (opcional)', presenter: 'Dani / Javi', status: 'pending'},
      ],
      decisions: [{id: 'd-4', content: 'Enviar especificaciones finales de Claro Up al equipo de desarrollo.', owner: 'Dani'}],
    },
    {
      id: 'b-5',
      title: 'Otros proyectos + Sistema de Diseño',
      durationMinutes: 40,
      manualDuration: 40,
      leader: 'Responsable de cada proyecto',
      participants: 'Diseño & SD, Nico y stakeholders',
      phases: {context: 5, review: 30, closing: 5},
      subpoints: [
        {id: 'p-10', title: 'Landing OTT Mascotas (avances y soluciones)', presenter: 'Responsable', status: 'pending'},
        {id: 'p-11', title: 'Pantallas SSO para el flujo de Registro', presenter: 'Pau / Maxi', status: 'pending'},
      ],
      decisions: [{id: 'd-5', content: 'Detalle de pedida SSO Registro entregado a Maxi para estimación.', owner: 'Pau'}],
    },
    {
      id: 'b-6',
      title: 'Revisión de producto y analítica',
      durationMinutes: 35,
      manualDuration: 35,
      leader: 'Nico G',
      participants: 'Diseño & SD + @Devs',
      introDesc: 'Cruzar señales de producto con las decisiones de diseño.',
      phases: {context: 5, review: 25, closing: 5},
      subpoints: [
        {id: 'p-12', title: 'Hallazgos de uso y embudo de activación', presenter: 'Nico G', status: 'pending'},
        {id: 'p-13', title: 'Eventos faltantes para medir el nuevo flujo', presenter: 'Max Avendaño', status: 'pending'},
        {id: 'p-14', title: 'Riesgos de instrumentación antes del release', presenter: 'Equipo de Desarrollo', status: 'pending'},
      ],
      decisions: [
        {id: 'd-6', content: 'Definir un dueño por evento antes de cerrar la especificación.', owner: 'Nico'},
      ],
    },
    {
      id: 'b-7',
      title: 'Priorización y próximos pasos',
      durationMinutes: 25,
      manualDuration: 25,
      leader: 'Paula Molina',
      participants: 'Todo el equipo',
      introDesc: 'Convertir la revisión en compromisos claros para la semana.',
      phases: {context: 3, review: 17, closing: 5},
      subpoints: [
        {id: 'p-15', title: 'Dependencias y bloqueos activos', presenter: 'Pau', status: 'pending'},
        {id: 'p-16', title: 'Responsables y fechas de seguimiento', presenter: 'Todos', status: 'pending'},
      ],
      decisions: [],
    },
    {
      id: 'b-8',
      title: 'Cierre y síntesis',
      durationMinutes: 10,
      manualDuration: 10,
      leader: 'Todo el equipo',
      participants: 'Diseño & SD',
      introDesc: 'Recapitular acuerdos y confirmar la próxima sesión.',
      phases: {context: 2, review: 5, closing: 3},
      subpoints: [
        {id: 'p-17', title: 'Confirmar acuerdos que pasan a la minuta', presenter: 'Pau', status: 'pending'},
      ],
      decisions: [{id: 'd-7', content: 'La minuta se comparte en el canal antes del cierre del día.', owner: 'Pau'}],
    },
  ],
};

function clonePlannerState(state) {
  return JSON.parse(JSON.stringify(state));
}

function createDemoEvent(eventId, overrides = {}) {
  const event = clonePlannerState(DEMO_PLANNER_FIXTURE);
  return {
    ...event,
    eventId,
    eventStatus: 'scheduled',
    ...overrides,
    blocks: overrides.blocks || event.blocks,
  };
}

// Home fixture: intentionally varied so the event index exercises dates,
// durations, participants, completed work and dense agendas together.
export const DEMO_PLANNER_EVENTS = [
  createDemoEvent('event-weekly-design', {
    eventStatus: 'scheduled',
    title: 'Weekly de diseño & SD',
    date: '2026-08-19',
    startTime: '17:45',
    description: 'Revisión semanal de avances, feedback y acuerdos del equipo.',
  }),
  createDemoEvent('event-orion-review', {
    eventStatus: 'in_progress',
    title: 'Revisión de producto · ORION',
    date: '2026-08-20',
    startTime: '10:00',
    host: 'Camila Carreño',
    description: 'Validación del flujo de Mi Plan y próximos ajustes del prototipo.',
    blocks: DEMO_PLANNER_FIXTURE.blocks.slice(1, 3).map((block) => clonePlannerState(block)),
  }),
  createDemoEvent('event-ecommerce-critique', {
    eventStatus: 'scheduled',
    title: 'Crítica de diseño · Ecommerce',
    date: '2026-08-21',
    startTime: '15:30',
    host: 'Daniela',
    description: 'Sesión de crítica para catálogo, landing y factibilidad comercial.',
    blocks: DEMO_PLANNER_FIXTURE.blocks.slice(3, 5).map((block) => clonePlannerState(block)),
  }),
  createDemoEvent('event-retro-release', {
    eventStatus: 'completed',
    title: 'Retro de release 2.0',
    date: '2026-08-22',
    startTime: '11:00',
    host: 'Paula Molina',
    description: 'Qué funcionó, qué debemos ajustar y qué llevamos al siguiente ciclo.',
    blocks: DEMO_PLANNER_FIXTURE.blocks.map((block) => ({
      ...clonePlannerState(block),
      subpoints: (block.subpoints || []).slice(0, 2).map((point) => ({...point, status: 'done'})),
    })),
  }),
];

/** An untouched meeting: default title and only the default bloque. */
export function isDefaultEmptySession(plannerState) {
  if (!plannerState) return true;
  const {title, blocks = []} = plannerState;
  const hasDefaultTitle = !title || title === DEFAULT_MEETING_TITLE || title === 'Nueva sesión de trabajo';
  const hasOnlyDefaultBlock = blocks.length === 1 && blocks[0]?.id === 'b-default-1';
  return hasDefaultTitle && hasOnlyDefaultBlock;
}

/**
 * What the top of the meetings Home shows:
 * - 'empty': no meetings at all → "Todavía no hay reuniones" + "Nueva reunión".
 * - 'current': the meeting currently open (anything the user created or opened).
 * - 'none': only the list (the open agenda is an untouched placeholder that was
 *   never saved, e.g. after archiving the open meeting).
 */
export function getHomeTopSection({plannerState, sessionStatus = SESSION_STATUS.IDLE, events = []} = {}) {
  const id = plannerState?.id || null;
  const isListed = Boolean(id) && (events || []).some((event) => (event?.eventId || event?.id) === id);
  const isPlaceholder = isDefaultEmptySession(plannerState) && !isListed && (!sessionStatus || sessionStatus === SESSION_STATUS.IDLE);
  if (!isPlaceholder) return 'current';
  return (events || []).length === 0 ? 'empty' : 'none';
}

export function isProductionActivity() {
  if (typeof window === 'undefined') return false;
  if (window.__BARDO_PRODUCTION__) return true;
  const params = new URLSearchParams(window.location.search);
  return params.has('instance_id') || params.has('frame_id') || /\.discordsays\.com$/i.test(window.location.hostname || '');
}

export function shouldLoadDemoFixture() {
  if (typeof window === 'undefined') return false;
  if (isProductionActivity()) return false;
  const params = new URLSearchParams(window.location.search);
  return params.get('demo') === '1';
}

// Huella de los datos de demostración: sus ids, descripciones y menciones
// exactas. No basta el título: un equipo puede tener su propia «Weekly».
const DEMO_IDS = new Set(['demo-session-weekly-design', ...DEMO_PLANNER_EVENTS.map((event) => event.eventId)]);
const DEMO_DESCRIPTIONS = new Set([DEMO_PLANNER_FIXTURE.description, ...DEMO_PLANNER_EVENTS.map((event) => event.description)]);

export function isDemoPlannerState(state) {
  if (!state || typeof state !== 'object') return false;
  const ids = [state.id, state.eventId, state.sessionId].filter(Boolean).map(String);
  return ids.some((id) => DEMO_IDS.has(id) || id.startsWith('demo-session-'))
    || DEMO_DESCRIPTIONS.has(state.description)
    || state.mentions === DEMO_PLANNER_FIXTURE.mentions
    || (state.host === 'Camila' && (state.mentions || '').includes('@diseño'));
}

/**
 * Maps a server planner session row ({hostName, status, …}) to the client
 * planner state shape ({host, eventId, …}). Idempotent for client shapes.
 */
export function normalizeServerSession(session) {
  if (!session || typeof session !== 'object') return session;
  const {status: _status, ...rest} = session;
  return {
    ...rest,
    ...(session.status === 'archived' ? {archived: true, eventStatus: 'archived'} : {}),
    timeZone: session.timeZone || null,
    scheduledAt: session.scheduledAt || null,
    eventId: session.eventId || session.id,
    host: session.host ?? session.hostName ?? '',
    mentions: session.mentions || '',
    description: session.description || '',
    blocks: Array.isArray(session.blocks) ? session.blocks.map(clonePlannerState) : [],
  };
}

export function toPlannerEvent(s) {
  return {
    eventId: s.id,
    id: s.id,
    eventStatus: s.status === 'live' ? 'in_progress' : (s.status || 'scheduled'),
    title: s.title,
    date: s.date,
    startTime: s.startTime,
    timeZone: s.timeZone || null,
    scheduledAt: s.scheduledAt || null,
    targetDuration: s.targetDuration,
    host: s.host ?? s.hostName ?? '',
    hostId: s.hostId || null,
    mentions: s.mentions || '',
    description: s.description || '',
    updatedAt: s.updatedAt || null,
    blocks: (s.blocks || []).map(clonePlannerState),
  };
}

const LOCAL_EVENTS_KEY = 'bardo-planner-events-v1';

export function saveLocalPlannerEvents(events) {
  if (isPlannerRemoteEnabled() || isProductionActivity() || shouldLoadDemoFixture()) return;
  localStorage.setItem(scopedDocsKey(LOCAL_EVENTS_KEY), JSON.stringify(events));
}

export function loadPlannerEvents() {
  if (typeof window !== 'undefined') {
    const channelSessions = window.__bardoChannelSessions || [];
    if (channelSessions.length > 0) {
      const events = channelSessions.map(toPlannerEvent);
      return shouldLoadDemoFixture() ? events : events.filter((event) => !isDemoPlannerState(event));
    }
    if (!shouldLoadDemoFixture()) {
      if (!isPlannerRemoteEnabled() && !isProductionActivity()) {
        try {
          const saved = JSON.parse(localStorage.getItem(scopedDocsKey(LOCAL_EVENTS_KEY)));
          if (Array.isArray(saved)) return saved.filter(event => event?.eventId && !isDemoPlannerState(event));
        } catch { /* No local history available. */ }
      }
      return [];
    }
  }
  if (!shouldLoadDemoFixture()) {
    return [];
  }
  return DEMO_PLANNER_EVENTS.map(clonePlannerState);
}

function currentUserName() {
  const user = typeof window !== 'undefined' ? window.__BARDO_USER__ : null;
  return user?.global_name || user?.username || '';
}

/**
 * Start of the next half hour after `now`, in local time: 10:07 → 10:30,
 * 10:30 → 11:00, 23:45 → 00:00 of the next day (the date follows).
 */
function nextHalfHourInstant(now, timeZone) {
  const value = new Date(now);
  const minutes = Number(civilMeetingTime(value, timeZone).startTime.slice(3));
  value.setUTCSeconds(0, 0);
  value.setUTCMinutes(value.getUTCMinutes() + 30 - minutes % 30);
  return value;
}

export function nextHalfHourSlot(now = new Date(), timeZone = currentTimeZone()) {
  return civilMeetingTime(nextHalfHourInstant(now, timeZone), timeZone);
}

/**
 * A new, untouched meeting: next half hour today, 60 min booked, one bloque.
 * Pure (no storage); callers decide whether to persist it.
 */
export function createCleanPlannerSession({now = new Date(), host = currentUserName(), timeZone = currentTimeZone()} = {}) {
  const instant = nextHalfHourInstant(now, timeZone);
  const slot = civilMeetingTime(instant, timeZone);
  const time = new Date(now instanceof Date ? now.getTime() : now).getTime();
  return computePlannerTimes({
    ...DEFAULT_EMPTY_SESSION,
    blocks: DEFAULT_EMPTY_SESSION.blocks.map((block) => ({...block, subpoints: [], decisions: []})),
    id: `sess-${time.toString(36)}`,
    host: host || DEFAULT_EMPTY_SESSION.host,
    date: slot.date,
    startTime: slot.startTime,
    timeZone,
    scheduledAt: instant.toISOString(),
    targetDuration: 60,
  });
}

export function loadPlannerState() {
  try {
    const raw = localStorage.getItem(scopedDocsKey(PLANNER_STORE_KEY));
    if (!raw) {
      if (shouldLoadDemoFixture()) {
        return computePlannerTimes(DEMO_PLANNER_FIXTURE);
      }
      return createCleanPlannerSession({host: currentUserName()});
    }
    const parsed = JSON.parse(raw);
    if (!shouldLoadDemoFixture() && isDemoPlannerState(parsed)) {
      try {
        localStorage.removeItem(scopedDocsKey(PLANNER_STORE_KEY));
      } catch {}
      const clean = createCleanPlannerSession({host: currentUserName()});
      savePlannerState(clean);
      return clean;
    }
    return computePlannerTimes(normalizeServerSession(parsed));
  } catch {
    if (shouldLoadDemoFixture()) {
      return computePlannerTimes(DEMO_PLANNER_FIXTURE);
    }
    return createCleanPlannerSession({host: currentUserName()});
  }
}

export function savePlannerState(state) {
  try {
    localStorage.setItem(scopedDocsKey(PLANNER_STORE_KEY), JSON.stringify(state));
  } catch {
    // Local storage persistence fallback.
  }
}

function normalizeReloadedRecording(recording) {
  if (!recording || typeof recording !== 'object') return recording;
  const {blobUrl: _blobUrl, blob: _blob, ...metadata} = recording;
  if (metadata.binaryStorage === 'indexeddb') {
    return {...metadata, blobUrl: '', status: 'pending', persistenceError: null};
  }
  return {
    ...metadata,
    blobUrl: '',
    status: 'error',
    persistenceError: metadata.persistenceError || 'El audio de esta grabación no se guardó en este dispositivo y no se puede recuperar.',
  };
}

export function createDemoLiveSession(_plannerState = DEMO_PLANNER_FIXTURE, now = Date.now()) {
  const activeBlockStartedAt = now - 85000;
  return {
    ...DEFAULT_LIVE_SESSION,
    sessionId: 'demo-session-weekly-design',
    status: SESSION_STATUS.RUNNING,
    scheduledStartAt: activeBlockStartedAt - 10 * 60 * 1000,
    sessionStartedAt: activeBlockStartedAt - 10 * 60 * 1000,
    liveActiveBlockId: 'b-2',
    liveActivePointId: 'p-4',
    activeBlockStartedAt,
    activePointStartedAt: activeBlockStartedAt,
    completedBlockIds: ['b-1'],
    skippedBlockIds: [],
    pointStatuses: {
      'p-1': POINT_STATUS.DONE,
      'p-2': POINT_STATUS.DONE,
      'p-3': POINT_STATUS.DONE,
      'p-4': POINT_STATUS.ACTIVE,
      'p-5': POINT_STATUS.PENDING,
      'p-6': POINT_STATUS.PENDING,
    },
    recordings: [
      {
        id: 'rec-demo-p-1',
        name: 'Tema: Novedades del equipo y de proyectos',
        blockId: 'b-1',
        blockTitle: 'Check-in, contexto y novedades',
        pointId: 'p-1',
        pointTitle: 'Novedades del equipo y de proyectos',
        durationMs: 15000,
        createdAt: activeBlockStartedAt - 8 * 60 * 1000,
        status: 'saved',
      },
      {
        id: 'rec-demo-p-2',
        name: 'Tema: Coordinación sobre Minuta Weekly',
        blockId: 'b-1',
        blockTitle: 'Check-in, contexto y novedades',
        pointId: 'p-2',
        pointTitle: 'Coordinación sobre Minuta Weekly',
        durationMs: 42000,
        createdAt: activeBlockStartedAt - 5 * 60 * 1000,
        status: 'saved',
      },
      {
        id: 'rec-demo-p-3',
        name: 'Tema: Agenda de la sesión',
        blockId: 'b-1',
        blockTitle: 'Check-in, contexto y novedades',
        pointId: 'p-3',
        pointTitle: 'Agenda de la sesión',
        durationMs: 11000,
        createdAt: activeBlockStartedAt - 2 * 60 * 1000,
        status: 'saved',
      },
    ],
    decisions: [
      {id: 'd-1', content: 'Se aprueba el nuevo flujo de minutas en Bardo Docs.', owner: 'Pau', pointId: 'p-2'},
      {id: 'd-2', content: 'Maxi actualizará los breadcrumbs de navegación del prototipo antes del viernes.', owner: 'Maxi', pointId: 'p-4'},
      {id: 'd-3', content: 'Compartir enlace al prototipo navegable Figma en el canal #orion.', pointId: 'p-4'},
    ],
  };
}

export function createEmptyLiveSession(plannerState = null) {
  return {...DEFAULT_LIVE_SESSION, plannerSessionId: plannerState?.id || null};
}

/**
 * True when a live state belongs to a different agenda than `plannerState`.
 * Legacy states without `plannerSessionId` are accepted (backwards compat).
 */
export function isLiveStateForOtherPlanner(liveState, plannerState) {
  const ownerId = liveState?.plannerSessionId || null;
  const plannerId = plannerState?.id || null;
  return Boolean(ownerId && plannerId && ownerId !== plannerId);
}

export function loadLiveSessionState(plannerState = null) {
  try {
    const raw = localStorage.getItem(scopedDocsKey(LIVE_SESSION_STORE_KEY));
    if (!raw) {
      if (shouldLoadDemoFixture() && (plannerState?.title === 'Weekly Diseño & SD' || plannerState?.title?.includes('Weekly Diseño'))) {
        return createDemoLiveSession(plannerState);
      }
      return createEmptyLiveSession(plannerState);
    }
    const parsed = JSON.parse(raw);
    if (!shouldLoadDemoFixture() && (parsed?.sessionId === 'demo-session-weekly-design' || parsed?.sessionId?.startsWith('demo-session-'))) {
      try {
        localStorage.removeItem(scopedDocsKey(LIVE_SESSION_STORE_KEY));
      } catch {}
      return createEmptyLiveSession(plannerState);
    }
    if (isLiveStateForOtherPlanner(parsed, plannerState)) {
      return createEmptyLiveSession(plannerState);
    }
    const migrated = migrateLiveSessionState(plannerState, parsed);
    return {
      ...migrated,
      plannerSessionId: migrated.plannerSessionId || plannerState?.id || null,
      recordings: (migrated.recordings || []).map(normalizeReloadedRecording),
    };
  } catch {
    return createEmptyLiveSession(plannerState);
  }
}

/** Full client live state minus transient binary fields (Blob / object URL). */
export function serializeLiveSessionState(sessionState) {
  return {
    ...sessionState,
    recordings: (sessionState?.recordings || []).map((recording) => {
      const {blob: _blob, blobUrl: _blobUrl, ...metadata} = recording;
      return metadata;
    }),
  };
}

export function stampLiveState(sessionState, now = Date.now()) {
  if (!sessionState) return sessionState;
  return {...sessionState, updatedAt: new Date(now).toISOString()};
}

/** Whether a live state carries anything worth persisting server-side. */
export function isMeaningfulLiveState(state) {
  if (!state || typeof state !== 'object') return false;
  if (state.status && state.status !== SESSION_STATUS.IDLE) return true;
  return Boolean(
    state.sessionStartedAt ||
    (state.recordings || []).length ||
    (state.decisions || []).length ||
    (state.completedBlockIds || []).length ||
    (state.skippedBlockIds || []).length
  );
}

const ACTIVE_STATUSES = new Set([SESSION_STATUS.RUNNING, SESSION_STATUS.PAUSED]);
// Fields that a running/paused session can never legitimately lose. A null in
// a remote copy is treated as "missing" and never clobbers a local value.
const PROTECTED_WHEN_ACTIVE = new Set([
  'liveActiveBlockId',
  'sessionStartedAt',
  'activeBlockStartedAt',
  'sessionId',
  'plannerSessionId',
]);

function timeOf(iso) {
  const value = Date.parse(iso || '');
  return Number.isFinite(value) ? value : 0;
}

function mergeRecordings(localRecordings = [], remoteRecordings = []) {
  const localById = new Map((localRecordings || []).map((recording) => [recording.id, recording]));
  const merged = (remoteRecordings || []).map((remote) => {
    const local = localById.get(remote.id);
    if (local?.blobUrl) return {...remote, blobUrl: local.blobUrl, status: local.status, persistenceError: local.persistenceError ?? null};
    return normalizeReloadedRecording(remote);
  });
  const remoteIds = new Set(merged.map((recording) => recording.id));
  // Recordings captured on this device that the remote copy does not know yet
  // are never dropped.
  for (const local of localRecordings || []) {
    if (!remoteIds.has(local.id) && (local.blobUrl || local.binaryStorage === 'indexeddb')) merged.push(local);
  }
  return merged;
}

/**
 * Reconciles the local live state with a copy fetched from the server.
 * - The remote copy is adopted only when it is newer (`updatedAt`) or the
 *   local state is empty / belongs to another agenda.
 * - Missing (undefined) remote fields never overwrite local ones, and null
 *   never clears structural fields of a running/paused session.
 * - `options.keepLocalSessionId`: when this device has captures in progress
 *   (tagged with the local run id), the local `sessionId` is never replaced.
 * Returns {state, source: 'local' | 'remote'}.
 */
export function reconcileLiveState(plannerState, localState, remoteState, options = {}) {
  const plannerId = plannerState?.id || null;
  const local = localState && !isLiveStateForOtherPlanner(localState, plannerState)
    ? localState
    : createEmptyLiveSession(plannerState);
  if (!remoteState || typeof remoteState !== 'object') return {state: local, source: 'local'};

  const remote = normalizeLegacyLiveShape(remoteState);
  if (isLiveStateForOtherPlanner(remote, plannerState)) return {state: local, source: 'local'};

  const localHasContent = isMeaningfulLiveState(local);
  const remoteTime = timeOf(remote.updatedAt);
  const localTime = timeOf(local.updatedAt);
  if (localHasContent && remoteTime <= localTime) return {state: local, source: 'local'};
  if (!isMeaningfulLiveState(remote) && localHasContent) return {state: local, source: 'local'};

  const merged = {...local};
  const remoteActive = ACTIVE_STATUSES.has(remote.status);
  for (const [key, value] of Object.entries(remote)) {
    if (value === undefined) continue;
    if (value === null && remoteActive && PROTECTED_WHEN_ACTIVE.has(key) && local[key] != null) continue;
    merged[key] = value;
  }
  if (options?.keepLocalSessionId && local.sessionId) merged.sessionId = local.sessionId;
  merged.recordings = mergeRecordings(local.recordings, Array.isArray(remote.recordings) ? remote.recordings : local.recordings);
  merged.plannerSessionId = merged.plannerSessionId || plannerId;
  if (!merged.updatedAt) merged.updatedAt = remote.updatedAt || local.updatedAt || null;

  const migrated = migrateLiveSessionState(plannerState, merged);
  return {
    state: {...migrated, plannerSessionId: migrated.plannerSessionId || plannerId, recordings: merged.recordings},
    source: 'remote',
  };
}

/**
 * Chooses which server session to open at Activity boot and whether the local
 * copy must be kept (unsynced local edits or local copy at least as new).
 */
export function choosePlannerBootSession(sessions = [], localPlanner = null, pendingEdits = {}, preferredId = null) {
  const list = Array.isArray(sessions) ? sessions : [];
  if (list.length === 0) return {session: null, keepLocal: false};
  const localId = localPlanner?.id || null;
  const live = list.filter((session) => session.status === 'live');
  // An explicit launch target (Discord button "planner-session:<id>") wins.
  const session = (preferredId && list.find((candidate) => candidate.id === preferredId))
    || live.find((candidate) => candidate.id === localId)
    || live[0]
    || list.find((candidate) => candidate.id === localId)
    || list[0];
  const sameAsLocal = Boolean(localId && session.id === localId);
  const keepLocal = sameAsLocal && (
    Boolean(pendingEdits?.[localId]) ||
    (timeOf(localPlanner?.updatedAt) > 0 && timeOf(localPlanner.updatedAt) >= timeOf(session.updatedAt))
  );
  return {session, keepLocal};
}

export function saveLiveSessionState(sessionState) {
  try {
    localStorage.setItem(scopedDocsKey(LIVE_SESSION_STORE_KEY), JSON.stringify(serializeLiveSessionState(sessionState)));
  } catch {
    // Local storage persistence fallback.
  }
}

export function clearLiveSessionState() {
  try {
    localStorage.removeItem(scopedDocsKey(LIVE_SESSION_STORE_KEY));
  } catch {
    // Local storage persistence fallback.
  }
}

export function resetToDemoFixture() {
  const computed = computePlannerTimes(DEMO_PLANNER_FIXTURE);
  savePlannerState(computed);
  const demoLive = createDemoLiveSession(computed);
  saveLiveSessionState(demoLive);
  return computed;
}

export function resetToCleanSession() {
  const computed = createCleanPlannerSession({host: currentUserName()});
  savePlannerState(computed);
  clearLiveSessionState();
  return computed;
}

/**
 * Server mutations for archive/restore/permanent delete. Each returns
 * `{ok: true}` or throws a PlannerApiError so callers can revert optimistic UI.
 * Outside Discord (no session token) they are local-only and succeed.
 */
export async function deletePlannerSessionById(sessionId) {
  if (!sessionId) return {ok: true};
  if (isPlannerRemoteEnabled()) {
    await plannerRequest(`/api/planner/sessions/${encodeURIComponent(sessionId)}`, {method: 'DELETE'});
  }
  if (typeof window !== 'undefined' && Array.isArray(window.__bardoChannelSessions)) {
    window.__bardoChannelSessions = window.__bardoChannelSessions.filter((s) => s.id !== sessionId);
  }
  return {ok: true};
}

export async function restorePlannerSessionById(sessionId) {
  if (!sessionId) return {ok: true};
  if (isPlannerRemoteEnabled()) {
    await plannerRequest(`/api/planner/sessions/${encodeURIComponent(sessionId)}/restore`, {method: 'POST'});
  }
  return {ok: true};
}

export async function deletePlannerSessionPermanentlyById(sessionId) {
  if (!sessionId) return {ok: true};
  if (isPlannerRemoteEnabled()) {
    await plannerRequest(`/api/planner/sessions/${encodeURIComponent(sessionId)}/permanent`, {method: 'DELETE'});
  }
  if (typeof window !== 'undefined' && Array.isArray(window.__bardoChannelSessions)) {
    window.__bardoChannelSessions = window.__bardoChannelSessions.filter((s) => s.id !== sessionId);
  }
  return {ok: true};
}

export async function fetchPlannerHistory({archived = false, query = '', cursor = null, signal} = {}) {
  const params = new URLSearchParams();
  if (archived) params.set('archived', '1');
  if (query) params.set('q', query);
  if (cursor) params.set('cursor', cursor);
  const data = await plannerRequest(`/api/planner/sessions${params.size ? `?${params}` : ''}`, {signal});
  if (!Array.isArray(data?.sessions)) throw new Error('No se recibió el historial de reuniones.');
  return {
    events: data.sessions.map(s => archived
      ? {...toPlannerEvent(s), archived: true, archivedAt: s.updatedAt}
      : toPlannerEvent(s)),
    nextCursor: data.nextCursor || null,
  };
}

/** "2026-10-08" → "jueves 8 de octubre" (es-CL); unknown values pass through. */
export function formatMeetingDateLong(iso) {
  const date = parseLocalDateIso(iso);
  if (!date) return iso || '';
  try {
    return new Intl.DateTimeFormat('es-CL', {weekday: 'long', day: 'numeric', month: 'long'}).format(date);
  } catch {
    return iso;
  }
}

export function generateDiscordAnnouncement(plannerState) {
  const computed = computePlannerTimes(plannerState);
  const mentions = (computed.mentions || '').trim();
  const dateStr = computed.date ? formatMeetingDateLong(computed.date) : 'Fecha por confirmar';
  const startStr = computed.startTime || '10:00';
  const localStamp = discordMeetingTimestamp(computed);
  const schedule = getPlannedSchedule(computed);

  let text = `📢 **Reunión: ${computed.title}**\n`;
  if (mentions) text += `👥 ${mentions}\n`;
  text += `📅 **Fecha:** ${dateStr} · ⏰ **Hora:** ${startStr} a ${schedule.plannedEnd} · ${meetingZoneLabel(computed)} (${formatMeetingDuration(schedule.plannedMinutes)})\n`;
  if (localStamp) text += `En tu zona: ${localStamp}\n`;
  if (computed.host) text += `👤 **${facilitatorsText(computed.host, ':** ')}\n`;
  if (computed.description) text += `\n> ${computed.description}\n`;

  text += `\n**📋 Agenda de la reunión:**\n`;
  let blockNumber = 0;
  for (const block of computed.blocks || []) {
    if (block.isBreak) {
      text += `☕ *${block.title || 'Descanso'} (${block.durationMinutes} min)*\n`;
      continue;
    }
    blockNumber += 1;
    text += `${blockNumber}. **${block.title || 'Bloque sin título'}** (${block.durationMinutes} min)`;
    if (block.leader) text += ` — *Facilita: ${block.leader}*`;
    text += '\n';
    for (const point of block.subpoints || []) {
      const presenter = point.presenter ? ` · ${point.presenter}` : '';
      text += `   • ${point.title}${presenter}\n`;
    }
  }
  return text;
}

/**
 * Agenda of a meeting as a document (Documentos): date, people, objective and
 * the topics per block. Shared to Discord as the meeting's own card.
 */
export function generateAgendaMarkdown(plannerState) {
  const computed = computePlannerTimes(plannerState);
  const schedule = getPlannedSchedule(computed);
  const mentions = (computed.mentions || '').trim();
  const lines = [];
  const meta = [
    `**Fecha:** ${computed.date ? formatMeetingDateLong(computed.date) : 'Por confirmar'}`,
    `**Hora:** ${computed.startTime || '10:00'} a ${schedule.plannedEnd} · ${meetingZoneLabel(computed)} (${formatMeetingDuration(schedule.plannedMinutes)})`,
  ];
  if (computed.host) meta.push(`**${facilitatorsText(computed.host, ':** ')}`);
  if (mentions) meta.push(`**Participan:** ${mentions}`);
  lines.push(`> ${meta.join(' | ')}`, '');
  if (computed.description) lines.push('## Objetivo', '', computed.description, '');

  lines.push('## Agenda', '');
  const blocks = computed.blocks || [];
  if (!blocks.length) lines.push('*Todavía no hay temas en la agenda.*', '');
  let blockNumber = 0;
  for (const block of blocks) {
    if (block.isBreak) {
      lines.push(`*☕ ${block.title || 'Descanso'} (${formatMeetingDuration(block.durationMinutes)})*`, '');
      continue;
    }
    blockNumber += 1;
    lines.push(`### ${blockNumber}. ${block.title || 'Bloque sin título'} (${formatMeetingDuration(block.durationMinutes)})`);
    if (block.leader) lines.push(`*Facilita: ${block.leader}*`);
    if (block.introDesc) lines.push('', block.introDesc);
    lines.push('');
    for (const point of block.subpoints || []) {
      const presenter = point.presenter ? ` · *${point.presenter}*` : '';
      lines.push(`- ${point.title || 'Tema sin título'}${presenter}`);
    }
    if ((block.subpoints || []).length) lines.push('');
  }
  return lines.join('\n');
}

/**
 * Acuerdos of a meeting, each once. The agenda (block.decisions) and the live
 * state (sessionState.decisions) hold the same acuerdo under the same id, so
 * they are merged by id (legacy entries without id: by bloque + text). Every
 * acuerdo keeps the id of its own bloque — never matched by title.
 */
export function collectMeetingAgreements(plannerState, sessionState = null) {
  const blocks = plannerState?.blocks || [];
  const byKey = new Map();
  const keyOf = (decision, blockId) => decision.id || `${blockId || ''}|${decision.content}`;
  const add = (decision, blockId) => {
    if (!decision?.content) return;
    const block = blocks.find((candidate) => candidate.id === blockId) || null;
    const point = (block?.subpoints || []).find((candidate) => candidate.id === decision.pointId) || null;
    const key = keyOf(decision, block?.id || null);
    const previous = byKey.get(key);
    byKey.set(key, {
      id: decision.id || previous?.id || null,
      content: decision.content,
      owner: decision.owner || previous?.owner || null,
      ownerId: decision.ownerId || previous?.ownerId || null,
      triage: decision.triage || previous?.triage || null,
      blockId: block?.id || previous?.blockId || null,
      blockTitle: block?.title || previous?.blockTitle || 'Reunión',
      pointTitle: point?.title || previous?.pointTitle || null,
    });
  };
  for (const block of blocks) {
    for (const decision of block.decisions || []) add(decision, block.id);
  }
  for (const decision of sessionState?.decisions || []) add(decision, decision.blockId);
  return [...byKey.values()].map((agreement) => ({
    ...agreement,
    origin: agreement.pointTitle ? `${agreement.blockTitle} → ${agreement.pointTitle}` : agreement.blockTitle,
  }));
}

export function generateMinutesMarkdown(plannerState, sessionState = null) {
  const computed = computePlannerTimes(plannerState);
  const agreements = collectMeetingAgreements(computed, sessionState);
  const ownerTag = (owner) => `@${String(owner).replace(/^@/, '')}`;

  const plannedMinutes = getPlannedSchedule(computed).plannedMinutes || computed.totalCalculatedDuration || 0;
  const actualMinutes = sessionState?.sessionStartedAt
    ? Math.round(getElapsedSessionMs(sessionState, sessionState.sessionEndedAt || Date.now()) / 60000)
    : 0;
  const duration = actualMinutes > 0 && !wasMeetingLeftOpen(actualMinutes, plannedMinutes)
    ? `**Duración:** ${formatMeetingDuration(actualMinutes)} (de ${formatMeetingDuration(plannedMinutes)} planificados)`
    : `**Duración planificada:** ${formatMeetingDuration(plannedMinutes)}`;

  let markdown = `# Acta: ${computed.title}\n\n`;
  markdown += `> **Fecha:** ${computed.date ? formatMeetingDateLong(computed.date) : 'Sin fecha'} | **${computed.host ? facilitatorsText(computed.host, ':** ') : 'Facilita:** Sin asignar'} | ${duration} | **Acuerdos:** ${agreements.length}\n\n`;
  markdown += `---\n\n`;

  markdown += '## 📋 Resumen de acuerdos\n\n';
  if (agreements.length > 0) {
    for (const agreement of agreements) {
      const ownerStr = agreement.owner ? ` | 👤 **Responsable:** ${ownerTag(agreement.owner)}` : '';
      markdown += `- ✅ **${agreement.content}**\n  *📌 Surgió en: ${agreement.origin}${ownerStr}*\n\n`;
    }
  } else {
    markdown += '*No se registraron acuerdos en esta reunión.*\n\n';
  }

  markdown += `---\n\n`;
  markdown += '## ⏱️ Agenda por bloques\n\n';

  if ((computed.blocks || []).length === 0) {
    markdown += '*La reunión no tenía bloques.*\n';
  } else {
    for (const [idx, block] of computed.blocks.entries()) {
      markdown += `### ${idx + 1}. ${block.title || (block.isBreak ? 'Descanso' : 'Bloque sin título')} (${block.durationMinutes} min)\n`;
      if (block.leader) markdown += `* **Facilita:** ${block.leader}\n`;
      if (block.introDesc) markdown += `* **Contexto:** ${block.introDesc}\n`;
      markdown += '\n';

      const blockAgreements = agreements.filter((agreement) => agreement.blockId === block.id);
      if (blockAgreements.length > 0) {
        markdown += `**Acuerdos de este bloque:**\n`;
        for (const agreement of blockAgreements) {
          const ownerStr = agreement.owner ? ` (${ownerTag(agreement.owner)})` : '';
          markdown += `- ✅ ${agreement.content}${ownerStr}\n`;
        }
        markdown += '\n';
      }

      if ((block.subpoints || []).length > 0) {
        markdown += `**Temas:**\n`;
        for (const point of block.subpoints) {
          const status = sessionState ? getPointStatus(sessionState, point.id) : point.status;
          const marker = status === POINT_STATUS.DONE ? '[x]' : status === POINT_STATUS.SKIPPED ? '[-]' : '[ ]';
          const presenter = point.presenter ? ` · *${point.presenter}*` : '';
          const statusText = status === POINT_STATUS.DONE ? ' *(Tratado)*' : status === POINT_STATUS.SKIPPED ? ' *(Saltado)*' : '';
          markdown += `- ${marker} ${point.title || 'Tema sin título'}${presenter}${statusText}\n`;
        }
        markdown += '\n';
      }

      markdown += `---\n\n`;
    }
  }

  return markdown;
}
