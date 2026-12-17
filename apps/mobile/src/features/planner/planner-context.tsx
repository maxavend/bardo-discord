// Orquestador de Reuniones en iPhone: port de activity-app/src/planner/PlannerModule.jsx.
// Un solo estado por canal (agenda abierta, estado en vivo, historial, motor
// de sincronización, reloj, grabación, deshacer y diálogos) compartido por las
// pantallas del Stack de la pestaña. Las vistas web «home / agenda / recap»
// son rutas: /meetings, /meetings/<id> y /meetings/<id>/recap. EQUIPO: planner.
import { createCleanPlannerSession } from '@bardo/shared/planner/planner-store.js';
import { toPlannerPayload } from '@bardo/shared/planner/planner-sync.js';
import { civilMeetingTime } from '@bardo/shared/../../src/meeting-time.js';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Alert, AppState } from 'react-native';

import { bardoEvents, channelStore, useChannelState } from '@/core';
import { adoptServerDocument } from '@/features/editor/sync/docs-store';
import { setLiveParticipants, type LiveParticipant } from '@/shell/people/directory';
import { shareBardoLinkWithFeedback } from '@/shell/share-link';
import { docsApi, docsHref, docsLibrary, settleDocument, userFacingError } from '@/features/docs';
import { toast } from '@/lib/toast';

import type { CalendarFields, CalendarMeeting } from './calendar';
import { usePlannerHistory, historyReadError, type PlannerEvent } from './history';
import {
  persistRecordingFile,
  deleteRecordingFile,
  hydrateFileRecordings,
  RECORDING_STATUS,
  useMeetingRecorder,
  type PersistedRecording,
  type RecordingEntity,
} from './recorder';
import {
  ASSISTANT_EVENT,
  SESSION_STATUS,
  POINT_STATUS,
  advanceLiveSession,
  advanceToNextBlock,
  computePlannerTimes,
  createAgendaBlock,
  createBreakBlock,
  createEmptyLiveSession,
  createLiveSession,
  createPlannerSyncEngine,
  currentTimeZone,
  deletePlannerSessionById,
  deletePlannerSessionPermanentlyById,
  deleteRecordingFromSession,
  describeSyncError,
  dismissRecordingPrompt,
  evaluateSessionAssistant,
  extendActiveBlock,
  finishLiveSessionWith,
  formatMeetingDateLong,
  generateAgendaMarkdown,
  generateMinutesMarkdown,
  todayLocalIso,
  formatMsToClock,
  generateDiscordAnnouncement,
  getActiveBlock,
  getActivePoint,
  getLivePrimaryAction,
  isDefaultEmptySession,
  isMeaningfulLiveState,
  isPlannerRemoteEnabled,
  loadLiveSessionState,
  loadPlannerState,
  normalizeServerSession,
  pauseLiveSession,
  plannerRequest,
  reconcileLiveState,
  removeAgreement,
  removeBlock,
  removeTopic,
  renameRecordingInSession,
  reopenLiveSession,
  resetToCleanSession,
  resolveMeetingTime,
  restorePlannerSessionById,
  restoreRemoved,
  restoreSessionAgreement,
  resumeInterruptedSession,
  resumeLiveSession,
  saveFinalizedRecording,
  saveLiveSessionState,
  savePlannerState,
  serializeLiveSessionState,
  setPointStatus,
  setUnlimitedActiveBlock,
  skipActiveBlock,
  skipActivePoint,
  stampLiveState,
  toPlannerEvent,
} from './shared';

export const REMOTE_POLL_MS = 4000;
export const UNDO_TOAST_MS = 6000;

export type PlannerScreen = 'home' | 'agenda' | 'recap';
export type FinishMode = 'finish' | 'advance' | 'skip-point' | 'skip-block';

function timeOf(iso?: string | null) {
  const value = Date.parse(iso || '');
  return Number.isFinite(value) ? value : 0;
}

function createClientSessionId() {
  return `sess-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function eventIdOf(event: any): string | null {
  return event?.eventId || event?.id || null;
}

export const agendaHref = (id: string) => ({ pathname: '/meetings/[id]', params: { id } }) as any;
export const recapHref = (id: string) => ({ pathname: '/meetings/[id]/recap', params: { id } }) as any;

const g = globalThis as unknown as Record<string, any>;

function usePlannerRuntime() {
  const remote = isPlannerRemoteEnabled();
  const recorder = useMeetingRecorder();
  const recorderRef = useRef(recorder);
  useLayoutEffect(() => { recorderRef.current = recorder; }, [recorder]);

  const [plannerState, setPlannerState] = useState<any>(() => loadPlannerState());
  const [sessionState, setSessionState] = useState<any>(() => hydrateFileRecordings(loadLiveSessionState(plannerState)));
  const [plannerEvents, setPlannerEvents] = useState<PlannerEvent[]>([]);
  const [archivedPlannerEvents, setArchivedPlannerEvents] = useState<PlannerEvent[]>([]);
  const history = usePlannerHistory(plannerEvents, archivedPlannerEvents, setPlannerEvents, setArchivedPlannerEvents, remote);
  const { refreshSearch, denyAccess, confirmAccess, verified } = history;
  const [selectedEventId, setSelectedEventId] = useState<string | null>(() => plannerState?.eventId || null);
  const [nowTimestamp, setNowTimestamp] = useState(() => Date.now());
  const [isEditing, setIsEditing] = useState(false);
  const [syncStatus, setSyncStatus] = useState<{ state: string; message: string | null } | null>(null);
  const [pollError, setPollError] = useState('');
  const [recordingElapsedMs, setRecordingElapsedMs] = useState(0);
  const [dismissedUpcomingBanner, setDismissedUpcomingBanner] = useState(false);
  const [isTransitioning, setIsTransitioning] = useState(false);
  const [choosingRecordingSources, setChoosingRecordingSources] = useState(false);
  const [captureModal, setCaptureModal] = useState<{ isOpen: boolean; blockId: string | null }>({ isOpen: false, blockId: null });
  const [saveRecordingModal, setSaveRecordingModal] = useState<{ isOpen: boolean; recordingEntity: RecordingEntity | null }>({ isOpen: false, recordingEntity: null });
  const [interruptModal, setInterruptModal] = useState<{ isOpen: boolean; mode?: FinishMode }>({ isOpen: false });
  const [deleteSessionModal, setDeleteSessionModal] = useState<{ isOpen: boolean; session: any; action: 'archive' | 'permanent-delete' }>({ isOpen: false, session: null, action: 'archive' });
  const [undoToast, setUndoToast] = useState<{ id: string; message: string } | null>(null);
  const [linkState, setLinkState] = useState<{ id: string | null; error: { message: string; retry: boolean } | null }>({ id: null, error: null });

  const sessionStateRef = useRef(sessionState);
  const plannerStateRef = useRef(plannerState);
  const warned5MinBlockIdsRef = useRef(new Set<string>());
  const transitionLockRef = useRef(false);
  const recordingPausedBySessionRef = useRef(false);
  const syncEngineRef = useRef<any>(null);
  const liveReadyRef = useRef(new Set<string>());
  const conflictHandlerRef = useRef<((conflict: any) => void) | null>(null);
  const savedHandlerRef = useRef<((saved: any) => void) | null>(null);
  const undoActionsRef = useRef(new Map<string, { undo: () => void; plannerId: string | null }>());
  const [screenName, setScreenName] = useState<PlannerScreen>('home');
  const screenRef = useRef<{ name: PlannerScreen; id: string | null }>({ name: 'home', id: null });
  const openingRef = useRef<AbortController | null>(null);

  // ── Navegación (pestañas de la web → rutas del Stack) ─────────────────────

  const setScreen = useCallback((name: PlannerScreen, id: string | null = null) => {
    screenRef.current = { name, id };
    setScreenName(name);
  }, []);

  const handleTabChange = useCallback((tab: PlannerScreen) => {
    const id = plannerStateRef.current?.id || null;
    const screen = screenRef.current;
    if (tab === 'home') {
      if (screen.name !== 'home') router.dismissTo('/meetings' as any);
      return;
    }
    if (!id) return;
    if (tab === 'agenda') {
      if (screen.name === 'agenda' && screen.id === id) return;
      if (screen.name === 'recap' && screen.id === id) router.back();
      else if (screen.name === 'home') router.push(agendaHref(id));
      else router.replace(agendaHref(id));
      return;
    }
    if (screen.name === 'recap' && screen.id === id) return;
    router.push(recapHref(id));
  }, []);

  // ── Persistencia ──────────────────────────────────────────────────────────

  /** Aplica un cambio de agenda en local y programa el guardado en el servidor. */
  const updatePlanner = useCallback((mutator: any, { sync = true } = {}) => {
    const previous = plannerStateRef.current;
    const draft = typeof mutator === 'function' ? mutator(previous) : mutator;
    if (!draft || draft === previous) return previous;
    const next = computePlannerTimes(draft);
    plannerStateRef.current = next;
    setPlannerState(next);
    savePlannerState(next);
    if (sync) syncEngineRef.current?.schedulePlannerSave(next);
    return next;
  }, []);

  /** Reemplaza la agenda en local sin escribir en el servidor. */
  const replacePlannerLocally = useCallback((nextState: any) => {
    const next = computePlannerTimes(nextState);
    plannerStateRef.current = next;
    setPlannerState(next);
    savePlannerState(next);
    return next;
  }, []);

  const pushLive = useCallback((state: any) => {
    const engine = syncEngineRef.current;
    const plannerId = state?.plannerSessionId;
    if (!engine || !plannerId) return;
    // Hasta leer la copia del servidor nunca se escribe: un estado vacío no pisa una reunión en curso en otro equipo.
    if (!isMeaningfulLiveState(state)) return;
    if (!liveReadyRef.current.has(plannerId)) {
      engine.stageLiveState(plannerId, serializeLiveSessionState(state));
      return;
    }
    if (plannerStateRef.current?.id === plannerId) engine.rememberSnapshot(plannerStateRef.current);
    engine.pushLiveState(plannerId, serializeLiveSessionState(state));
  }, []);

  /** Guarda un estado en vivo: memoria + almacenamiento local (+ servidor si `push`). */
  const commitSessionState = useCallback((next: any, { push = true, stamp = true } = {}) => {
    if (!next) return;
    const plannerId = plannerStateRef.current?.id || null;
    let state = next.plannerSessionId || !plannerId ? next : { ...next, plannerSessionId: plannerId };
    if (stamp) state = stampLiveState(state);
    sessionStateRef.current = state;
    setSessionState(state);
    saveLiveSessionState(state);
    if (push) pushLive(state);
  }, [pushLive]);

  // ── Motor de sincronización ───────────────────────────────────────────────

  useEffect(() => {
    if (!remote || !verified) return undefined;
    let notifiedError: string | null = null;
    const engine = createPlannerSyncEngine({
      fetchImpl: (path: string, init: any) => globalThis.fetch(path, init),
      onStatus: (id: string | null, state: string, message?: string) => {
        bardoEvents.emit('bardo-sync-status', { scope: 'planner', id, state, ...(message ? { message } : {}) });
        if (id && id !== plannerStateRef.current?.id) return;
        setSyncStatus({ state, message: message || null });
        if (state === 'saved' || state === 'idle') notifiedError = null;
        const key = JSON.stringify([id, message]);
        if ((state === 'error' || state === 'offline') && notifiedError !== key) {
          notifiedError = key;
          toast(message ? `No se pudo guardar la reunión. ${message}` : 'No se pudo guardar la reunión. Lo intentaremos de nuevo en un momento.');
        }
      },
      onPlannerSaved: (saved: any) => savedHandlerRef.current?.(saved),
      onPlannerConflict: (conflict: any) => conflictHandlerRef.current?.(conflict),
      onError: (error: unknown) => {
        if (__DEV__) console.warn('Bardo Planner: error de sincronización', error);
      },
    });
    syncEngineRef.current = engine;
    engine.resumePending();
    // Al pasar a segundo plano se envía lo pendiente (equivale a visibilitychange/pagehide).
    const subscription = AppState.addEventListener('change', state => {
      if (state !== 'background') return;
      const id = plannerStateRef.current?.id;
      if (id && engine.hasPendingPlanner(id)) void engine.flushPlanner(id);
    });
    return () => {
      subscription.remove();
      engine.dispose({ flush: !g.__bardoChannelAccessFailure });
      if (syncEngineRef.current === engine) syncEngineRef.current = null;
    };
  }, [remote, verified]);

  /** Actualiza la fila del historial con la agenda completa. */
  const upsertPlannerEvent = useCallback((session: any) => {
    if (!session?.id || session.archived || session.status === 'archived' || session.eventStatus === 'archived') return;
    setPlannerEvents(previous => {
      const existing = previous.find(event => eventIdOf(event) === session.id);
      const entry = {
        ...toPlannerEvent(session),
        eventStatus: session.status
          ? (session.status === 'live' ? 'in_progress' : session.status)
          : (existing?.eventStatus || 'scheduled'),
      };
      if (existing) return previous.map(event => (eventIdOf(event) === session.id ? { ...event, ...entry } : event));
      return [entry, ...previous];
    });
  }, []);

  const saveCalendarMeeting = useCallback(async (meeting: CalendarMeeting | null, fields: CalendarFields, key: string) => {
    const channel = channelStore.getState().session;
    const engine = syncEngineRef.current;
    if (!channel || !verified || !engine) throw new Error('Espera a que se carguen las reuniones del canal.');
    const id = meeting?.id || key;
    if (engine.hasPendingPlanner(id) || engine.getPendingLive(id)) {
      throw new Error('Hay cambios pendientes en la agenda. Espera a que se guarden y vuelve a abrir la reunión.');
    }
    if (meeting && (!meeting.row?.updatedAt || meeting.status !== 'scheduled')) {
      throw Object.assign(new Error('La reunión cambió. Vuelve a abrirla.'), { status: 409 });
    }
    // La fecha del calendario puede estar en la zona del dispositivo. La
    // agenda siempre conserva su zona y el instante elegido en horas repetidas.
    const timeZone = meeting?.row.timeZone || fields.timeZone;
    const { date, startTime } = civilMeetingTime(fields.scheduledAt, timeZone);
    const schedule = { date, startTime, timeZone, scheduledAt: fields.scheduledAt,
      title: fields.title.trim(), targetDuration: fields.targetDuration };
    const payload = meeting
      ? { ...schedule, baseUpdatedAt: meeting.row.updatedAt, reschedule: true }
      : toPlannerPayload({ ...createCleanPlannerSession({ timeZone }), ...schedule, id });
    const path = meeting ? '/api/planner/sessions/' + encodeURIComponent(id) : '/api/planner/sessions';
    try {
      const result = await plannerRequest(path, { method: meeting ? 'PATCH' : 'POST', body: JSON.stringify(payload) });
      const saved = result?.session;
      if (!saved?.id || saved.id !== id) throw new Error('No se confirmó el guardado.');
      if (engine !== syncEngineRef.current || engine.hasPendingPlanner(id)) return saved;
      engine.setBaseVersion(id, saved.updatedAt);
      engine.rememberSnapshot(saved);
      if (plannerStateRef.current?.id === id) replacePlannerLocally(normalizeServerSession(saved));
      upsertPlannerEvent(saved);
      refreshSearch();
      return saved;
    } catch (error: any) {
      if ([401, 403].includes(error?.status) && engine === syncEngineRef.current) denyAccess(error);
      throw error;
    }
  }, [verified, replacePlannerLocally, upsertPlannerEvent, refreshSearch, denyAccess]);

  useLayoutEffect(() => {
    savedHandlerRef.current = (saved: any) => {
      if (!saved?.id) return;
      const current = plannerStateRef.current;
      if (current?.id === saved.id && saved.updatedAt && saved.updatedAt !== current.updatedAt) {
        const sameSchedule = current.date === saved.date && current.startTime === saved.startTime &&
          (!current.timeZone || current.timeZone === saved.timeZone) && (!current.scheduledAt || current.scheduledAt === saved.scheduledAt);
        const confirmed = sameSchedule ? { timeZone: saved.timeZone, scheduledAt: saved.scheduledAt } : {};
        replacePlannerLocally({ ...current, ...confirmed, updatedAt: saved.updatedAt });
      }
      upsertPlannerEvent(saved);
    };

    conflictHandlerRef.current = ({ id, local, server }: any) => {
      const engine = syncEngineRef.current;
      if (server && plannerStateRef.current?.id === id) {
        replacePlannerLocally(normalizeServerSession(server));
        engine?.setBaseVersion(id, server.updatedAt);
      }
      if (!local || !engine) {
        toast('Otra persona editó esta reunión al mismo tiempo. Ahora ves la versión más reciente.');
        return;
      }
      engine.createConflictCopy(local, createClientSessionId())
        .then((copy: any) => {
          if (copy) savedHandlerRef.current?.(copy);
          toast(`Otra persona editó esta reunión al mismo tiempo. Ahora ves la versión más reciente; tus cambios quedaron en «${local.title || 'Reunión'} (copia en conflicto)».`);
        })
        .catch(() => {
          try {
            localStorage.setItem(`bardo.planner.conflict.${id}.${Date.now()}`, JSON.stringify(local));
          } catch {
            // Sin almacenamiento local.
          }
          toast('Otra persona editó esta reunión al mismo tiempo. No se pudo crear una copia con tus cambios, pero quedaron guardados en este dispositivo.');
        });
    };
  }, [replacePlannerLocally, upsertPlannerEvent]);

  const syncRemoteLive = useCallback(async (plannerId: string) => {
    const engine = syncEngineRef.current;
    if (!engine || !plannerId) return;
    let remoteLive = null;
    try {
      remoteLive = await engine.fetchRemoteLive(plannerId);
    } catch (error: any) {
      if (error?.status === 404) {
        liveReadyRef.current.add(plannerId);
        return;
      }
      throw error;
    }
    if (engine !== syncEngineRef.current || g.__bardoChannelAccessFailure || plannerStateRef.current?.id !== plannerId || transitionLockRef.current) return;
    const firstLoad = !liveReadyRef.current.has(plannerId);
    liveReadyRef.current.add(plannerId);
    const { state, source } = reconcileLiveState(plannerStateRef.current, sessionStateRef.current, remoteLive, {
      keepLocalSessionId: recorderRef.current.isActive(),
    });
    if (source === 'remote') {
      commitSessionState(hydrateFileRecordings(state), { push: false, stamp: false });
      return;
    }
    if (firstLoad && isMeaningfulLiveState(state) && timeOf(state.updatedAt) > timeOf(remoteLive?.updatedAt)) pushLive(state);
  }, [commitSessionState, pushLive]);

  const syncRemotePlanner = useCallback(async (plannerId: string, fresh: boolean) => {
    const engine = syncEngineRef.current;
    if (!engine || !plannerId || (!fresh && engine.hasPendingPlanner(plannerId))) return;
    let remoteRow = null;
    try {
      remoteRow = await engine.fetchRemoteSession(plannerId, { fresh });
    } catch (error: any) {
      if (error?.status === 404) return;
      throw error;
    }
    const current = plannerStateRef.current;
    if (!remoteRow || engine !== syncEngineRef.current || g.__bardoChannelAccessFailure || current?.id !== plannerId || engine.hasPendingPlanner(plannerId)) return;
    if (timeOf(remoteRow.updatedAt) > timeOf(current.updatedAt)) {
      replacePlannerLocally({ ...normalizeServerSession(remoteRow), eventId: current.eventId || remoteRow.id });
      engine.setBaseVersion(plannerId, remoteRow.updatedAt);
    }
  }, [replacePlannerLocally]);

  // Lee la copia del servidor al abrir una agenda y luego cada 4 s (en primer plano).
  const plannerId = plannerState?.id;
  const pollInterval = screenName === 'home' && sessionState.status !== SESSION_STATUS.RUNNING &&
    sessionState.status !== SESSION_STATUS.PAUSED ? 20_000 : REMOTE_POLL_MS;
  useEffect(() => {
    if (!remote || !verified || !syncEngineRef.current || !plannerId) return undefined;
    let stopped = false;
    let busy = false;
    const poll = async (fresh: boolean) => {
      if (busy || AppState.currentState !== 'active' || transitionLockRef.current) return;
      busy = true;
      try {
        await Promise.all([syncRemoteLive(plannerId), syncRemotePlanner(plannerId, fresh)]);
        if (!stopped) setPollError('');
      } catch (error: any) {
        if (!stopped) {
          if ([401, 403].includes(error?.status)) denyAccess(error);
          else setPollError('No pudimos actualizar la reunión. Volveremos a intentarlo.');
        }
      } finally {
        busy = false;
      }
    };
    let interval: ReturnType<typeof setInterval> | undefined;
    const refresh = () => {
      clearInterval(interval);
      if (AppState.currentState !== 'active') return;
      void poll(true);
      interval = setInterval(() => { void poll(false); }, pollInterval);
    };
    refresh();
    const subscription = AppState.addEventListener('change', refresh);
    return () => {
      stopped = true;
      clearInterval(interval);
      subscription.remove();
    };
  }, [pollInterval, plannerId, remote, verified, syncRemoteLive, syncRemotePlanner, denyAccess]);

  // ── Reloj ─────────────────────────────────────────────────────────────────

  const clockInterval = sessionState.status === SESSION_STATUS.RUNNING || recorder.status === RECORDING_STATUS.RECORDING
    ? 1000 : sessionState.status === SESSION_STATUS.IDLE && !isEditing ? 60_000 : 0;
  useEffect(() => {
    if (!clockInterval) return undefined;
    let interval: ReturnType<typeof setInterval> | undefined;
    const tick = () => {
      const current = Date.now();
      setNowTimestamp(current);
      if (recorderRef.current.isActive()) setRecordingElapsedMs(recorderRef.current.getElapsedRecordingMs(current));
    };
    const refresh = () => {
      if (interval) clearInterval(interval);
      interval = undefined;
      if (AppState.currentState === 'background') return;
      tick();
      interval = setInterval(tick, clockInterval);
    };
    refresh();
    const subscription = AppState.addEventListener('change', refresh);
    return () => {
      if (interval) clearInterval(interval);
      subscription.remove();
    };
  }, [clockInterval]);

  // Audio local de grabaciones que llegaron sin blobUrl (del servidor o tras reabrir la app).
  const missingAudioKey = (sessionState.recordings || [])
    .filter((recording: any) => recording.binaryStorage === 'file' && !recording.blobUrl)
    .map((recording: any) => recording.id)
    .join('|');
  useEffect(() => {
    if (!missingAudioKey) return;
    const hydrated = hydrateFileRecordings(sessionStateRef.current);
    if (hydrated !== sessionStateRef.current) commitSessionState(hydrated, { push: false, stamp: false });
  }, [missingAudioKey, commitSessionState]);

  const assistantEvaluation = evaluateSessionAssistant(plannerState, sessionState, nowTimestamp);
  useEffect(() => {
    const block = assistantEvaluation.activeBlock;
    if (assistantEvaluation.event === ASSISTANT_EVENT.BLOCK_5_MIN_REMAINING && block && !warned5MinBlockIdsRef.current.has(block.id)) {
      warned5MinBlockIdsRef.current.add(block.id);
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
      toast(`⏱ Quedan 5 min en «${block.title}».`);
    }
  }, [assistantEvaluation]);

  // ── Transiciones ──────────────────────────────────────────────────────────

  const runAtomicTransition = useCallback(async <T,>(operation: () => Promise<T>): Promise<T | undefined> => {
    if (transitionLockRef.current) return undefined;
    transitionLockRef.current = true;
    setIsTransitioning(true);
    try {
      return await operation();
    } finally {
      transitionLockRef.current = false;
      setIsTransitioning(false);
    }
  }, []);

  const persistCapturedRecording = useCallback(async (entity: RecordingEntity | null): Promise<PersistedRecording | null> => {
    if (!entity) return null;
    const persisted = await persistRecordingFile(entity);
    if (persisted.status === 'error') toast('No se pudo guardar el audio en este dispositivo.');
    return persisted;
  }, []);

  const finalizeActiveRecording = useCallback(async () => {
    const controller = recorderRef.current;
    if (!controller.isActive()) return null;
    recordingPausedBySessionRef.current = false;
    const entity = await controller.finalizeRecording();
    return persistCapturedRecording(entity);
  }, [persistCapturedRecording]);

  /** Guarda una grabación en curso en la reunión actual antes de cambiar de agenda. */
  const finalizeIntoCurrentSession = useCallback(async () => {
    const recording = await finalizeActiveRecording();
    if (recording) {
      commitSessionState(saveFinalizedRecording(sessionStateRef.current, recording));
      if (recording.status === 'saved') toast(`Se guardó la grabación «${recording.name}» (${formatMsToClock(recording.durationMs)}).`);
    }
  }, [commitSessionState, finalizeActiveRecording]);

  const handleStartSession = useCallback(() => {
    const planner = plannerStateRef.current;
    if (!(planner?.blocks || []).length) {
      toast('Agrega al menos un bloque antes de iniciar la reunión.');
      return;
    }
    commitSessionState(createLiveSession(planner));
    handleTabChange('agenda');
    toast('Reunión iniciada');
  }, [commitSessionState, handleTabChange]);

  const handlePauseSession = useCallback(() => {
    commitSessionState(pauseLiveSession(sessionStateRef.current));
    if (recorderRef.current.isRecording()) {
      recorderRef.current.pauseRecording();
      recordingPausedBySessionRef.current = true;
      toast('Reunión y grabación en pausa');
    } else {
      toast('Reunión en pausa');
    }
  }, [commitSessionState]);

  const handleResumeSession = useCallback(() => {
    const current = sessionStateRef.current;
    const next = current.status === SESSION_STATUS.INTERRUPTED ? resumeInterruptedSession(current) : resumeLiveSession(current);
    commitSessionState(next);
    if (recordingPausedBySessionRef.current && recorderRef.current.isPaused()) {
      recorderRef.current.resumeRecording();
      toast('Reunión y grabación reanudadas');
    } else {
      toast('Reunión reanudada');
    }
    recordingPausedBySessionRef.current = false;
    handleTabChange('agenda');
  }, [commitSessionState, handleTabChange]);

  /**
   * Transición en vivo. Si se está grabando, la grabación sigue en el nuevo
   * tema/bloque: la parte anterior se guarda como su propio archivo.
   */
  const runLiveTransition = useCallback((transition: (planner: any, state: any) => any) => runAtomicTransition(async () => {
    const controller = recorderRef.current;
    const outgoing = sessionStateRef.current;
    const planner = plannerStateRef.current;
    let next = transition(planner, outgoing);
    const nextBlock = getActiveBlock(planner, next);
    const nextPoint = getActivePoint(planner, next);
    const stillLive = next.status === SESSION_STATUS.RUNNING || next.status === SESSION_STATUS.PAUSED;
    const continueMode = controller.isRecording()
      ? 'recording'
      : controller.isPaused() && recordingPausedBySessionRef.current ? 'paused-by-session' : null;

    commitSessionState(next);

    let recording: PersistedRecording | null = null;
    let continued = false;
    if (continueMode && stillLive && nextBlock) {
      const previous = await controller.rolloverRecording({
        sessionId: next.sessionId || outgoing.sessionId,
        plannerSessionId: next.plannerSessionId || planner.id || null,
        blockId: nextBlock.id,
        blockTitle: nextBlock.title,
        pointId: nextPoint?.id || null,
        pointTitle: nextPoint?.title || null,
        startPaused: continueMode === 'paused-by-session',
      });
      continued = recorderRef.current.isActive();
      setRecordingElapsedMs(0);
      recording = previous ? await persistCapturedRecording(previous) : null;
    } else {
      recording = await finalizeActiveRecording();
    }
    if (recording) {
      next = saveFinalizedRecording(sessionStateRef.current, recording);
      commitSessionState(next);
    }

    if (next.status === SESSION_STATUS.COMPLETED) {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      handleTabChange('recap');
      if (recording?.status !== 'error') toast(recording ? `Reunión terminada. Se guardó la grabación «${recording.name}».` : 'Reunión terminada. Este es el resumen.');
      return next;
    }
    const target = nextPoint?.title || nextBlock?.title || 'la reunión';
    if (continued && recording?.status !== 'error') toast(`Se guardó «${recording?.name || 'la grabación'}». La grabación sigue en «${target}».`);
    else if (recording?.status === 'saved') toast(`Se guardó la grabación «${recording.name}» (${formatMsToClock(recording.durationMs)}).`);
    return next;
  }), [commitSessionState, finalizeActiveRecording, handleTabChange, persistCapturedRecording, runAtomicTransition]);

  const handleAdvance = useCallback(async () => {
    const before = sessionStateRef.current;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    const next = await runLiveTransition((planner, state) => advanceLiveSession(planner, state));
    if (!next || next.status === SESSION_STATUS.COMPLETED) return;
    if (next.liveActiveBlockId === before.liveActiveBlockId) toast(`Siguiente tema: ${getActivePoint(plannerStateRef.current, next)?.title || 'Tema'}`);
    else toast(`Siguiente bloque: ${getActiveBlock(plannerStateRef.current, next)?.title || 'Bloque'}`);
  }, [runLiveTransition]);

  const handleAdvanceBlock = useCallback(async () => {
    const next = await runLiveTransition((planner, state) => advanceToNextBlock(planner, state));
    if (!next || next.status === SESSION_STATUS.COMPLETED) return;
    toast(`Siguiente bloque: ${getActiveBlock(plannerStateRef.current, next)?.title || 'Bloque'}`);
  }, [runLiveTransition]);

  // Saltar el último tema/bloque terminaría la reunión: siempre pasa por la confirmación.
  const handleSkipPoint = useCallback(async () => {
    const preview = skipActivePoint(plannerStateRef.current, sessionStateRef.current);
    if (preview?.status === SESSION_STATUS.COMPLETED) {
      setInterruptModal({ isOpen: true, mode: 'skip-point' });
      return;
    }
    const next = await runLiveTransition((planner, state) => skipActivePoint(planner, state));
    if (next && next.status !== SESSION_STATUS.COMPLETED) toast('Tema saltado');
  }, [runLiveTransition]);

  const handleSkipBlock = useCallback(async () => {
    const preview = skipActiveBlock(plannerStateRef.current, sessionStateRef.current);
    if (preview?.status === SESSION_STATUS.COMPLETED) {
      setInterruptModal({ isOpen: true, mode: 'skip-block' });
      return;
    }
    const next = await runLiveTransition((planner, state) => skipActiveBlock(planner, state));
    if (next && next.status !== SESSION_STATUS.COMPLETED) toast('Bloque saltado');
  }, [runLiveTransition]);

  const handleExtendBlock = useCallback((blockId: string, minutes = 5) => {
    commitSessionState(extendActiveBlock(sessionStateRef.current, blockId, minutes));
    toast(`Se sumaron ${minutes} min a este bloque`);
  }, [commitSessionState]);

  const handleSetUnlimited = useCallback((blockId: string) => {
    commitSessionState(setUnlimitedActiveBlock(sessionStateRef.current, blockId));
    toast('Este bloque ya no tiene límite de tiempo');
  }, [commitSessionState]);

  const handleRequestFinish = useCallback((mode: FinishMode = 'finish') => {
    setInterruptModal({ isOpen: true, mode });
  }, []);

  const handleConfirmFinish = useCallback(async () => {
    const mode = interruptModal.mode || 'finish';
    setInterruptModal({ isOpen: false });
    await runLiveTransition((planner, state) => finishLiveSessionWith(mode, planner, state));
  }, [interruptModal.mode, runLiveTransition]);

  /** Acción principal adaptable: Siguiente tema / Siguiente bloque / Terminar reunión. */
  const handleLivePrimary = useCallback(() => {
    const action = getLivePrimaryAction(plannerStateRef.current, sessionStateRef.current);
    if (action.key === 'finish') {
      handleRequestFinish('advance');
      return;
    }
    void handleAdvance();
  }, [handleAdvance, handleRequestFinish]);

  const handleReopenSession = useCallback(() => {
    const reopened = reopenLiveSession(plannerStateRef.current, sessionStateRef.current);
    if (reopened === sessionStateRef.current) return;
    commitSessionState(reopened);
    handleTabChange('agenda');
    toast('Reunión reabierta. El tiempo que estuvo cerrada no se cuenta.');
  }, [commitSessionState, handleTabChange]);

  // ── Grabación ─────────────────────────────────────────────────────────────

  const handleStartRecording = useCallback(async () => {
    setChoosingRecordingSources(false);
    const currentSession = sessionStateRef.current;
    const currentPlanner = plannerStateRef.current;
    const block = getActiveBlock(currentPlanner, currentSession);
    const point = getActivePoint(currentPlanner, currentSession);
    if (!block) {
      toast('Abre una reunión en curso para grabar su audio.');
      return;
    }
    try {
      recordingPausedBySessionRef.current = false;
      await recorderRef.current.startRecording({
        sessionId: currentSession.sessionId || `session-${Date.now()}`,
        plannerSessionId: currentSession.plannerSessionId || currentPlanner.id || null,
        blockId: block.id,
        blockTitle: block.title,
        pointId: point?.id || null,
        pointTitle: point?.title || null,
      });
      setRecordingElapsedMs(0);
      toast(`Grabación iniciada: ${point?.title || block.title}`);
    } catch (error: any) {
      toast(error?.message || 'No pudimos continuar la grabación. Revisa las fuentes de audio.');
    }
  }, []);

  const handleFinalizeRecording = useCallback(async () => {
    recordingPausedBySessionRef.current = false;
    const entity = await recorderRef.current.finalizeRecording();
    if (entity) setSaveRecordingModal({ isOpen: true, recordingEntity: entity });
  }, []);

  const handleSaveRecordingConfirmed = useCallback(async (finalized: RecordingEntity) => {
    setSaveRecordingModal({ isOpen: false, recordingEntity: null });
    const persisted = await persistCapturedRecording(finalized);
    if (!persisted) return;
    commitSessionState(saveFinalizedRecording(sessionStateRef.current, persisted));
    if (persisted.status === 'saved') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    toast(persisted.status === 'saved' ? 'Grabación guardada en la reunión' : 'La grabación terminó, pero no se pudo guardar en este dispositivo.');
  }, [commitSessionState, persistCapturedRecording]);

  const handleDiscardRecording = useCallback(() => {
    const entity = saveRecordingModal.recordingEntity;
    setSaveRecordingModal({ isOpen: false, recordingEntity: null });
    recorderRef.current.discardRecording(entity);
    toast('Grabación descartada');
  }, [saveRecordingModal.recordingEntity]);

  const handlePauseRecording = useCallback(() => {
    recordingPausedBySessionRef.current = false;
    recorderRef.current.pauseRecording();
  }, []);

  const handleResumeRecording = useCallback(() => {
    recordingPausedBySessionRef.current = false;
    recorderRef.current.resumeRecording();
  }, []);

  const handleDismissRecordingPrompt = useCallback(() => {
    commitSessionState(dismissRecordingPrompt(sessionStateRef.current));
  }, [commitSessionState]);

  const handleRenameRecording = useCallback((recordingId: string, newName: string) => {
    commitSessionState(renameRecordingInSession(sessionStateRef.current, recordingId, newName));
    toast('Grabación renombrada');
  }, [commitSessionState]);

  const handleDeleteRecording = useCallback((recordingId: string) => {
    const recording = (sessionStateRef.current.recordings || []).find((item: any) => item.id === recordingId);
    if (recording?.binaryStorage === 'file' && !deleteRecordingFile(recording)) {
      toast('Se quitó la grabación de la reunión, pero su audio no se pudo eliminar de este dispositivo.');
    }
    commitSessionState(deleteRecordingFromSession(sessionStateRef.current, recordingId));
    toast('Grabación eliminada');
  }, [commitSessionState]);

  // ── Temas y acuerdos ──────────────────────────────────────────────────────

  // Un tema se marca como tratado solo con su casilla y solo durante la reunión.
  const handleToggleSubpointStatus = useCallback((blockId: string, pointId: string, checked: boolean) => {
    const status = sessionStateRef.current.status;
    if (status !== SESSION_STATUS.RUNNING && status !== SESSION_STATUS.PAUSED) return;
    Haptics.selectionAsync().catch(() => {});
    commitSessionState(setPointStatus(sessionStateRef.current, pointId, checked ? POINT_STATUS.DONE : POINT_STATUS.PENDING));
  }, [commitSessionState]);

  const handleOpenDecisionCapture = useCallback((targetBlockId: string | null = null) => {
    const selected = targetBlockId || sessionStateRef.current.liveActiveBlockId || plannerStateRef.current.blocks?.[0]?.id || null;
    setCaptureModal({ isOpen: true, blockId: selected });
  }, []);

  const handleCaptureSubmit = useCallback(({ blockId, content, owner = null, ownerId = null }: { blockId: string | null; content: string; owner?: string | null; ownerId?: string | null }) => {
    const live = sessionStateRef.current;
    const resolvedBlockId = blockId || live.liveActiveBlockId || plannerStateRef.current.blocks?.[0]?.id;
    const pointId = live.liveActiveBlockId === resolvedBlockId ? live.liveActivePointId : null;
    const timestamp = Date.now();
    const cleanOwner = typeof owner === 'string' && owner.trim() ? owner.trim().replace(/^@/, '') : null;
    const decision = {
      id: `d-${timestamp}`,
      sessionId: live.sessionId || null,
      blockId: resolvedBlockId,
      pointId,
      content,
      owner: cleanOwner,
      ownerId: cleanOwner ? ownerId : null,
      timestamp,
    };
    updatePlanner((previous: any) => ({
      ...previous,
      blocks: previous.blocks.map((block: any) => (block.id === resolvedBlockId ? { ...block, decisions: [...(block.decisions || []), decision] } : block)),
    }));
    commitSessionState({ ...live, decisions: [...(live.decisions || []), decision] });
    const targetBlock = plannerStateRef.current.blocks.find((block: any) => block.id === resolvedBlockId);
    toast(targetBlock?.title ? `Acuerdo agregado a «${targetBlock.title}»` : 'Acuerdo agregado');
  }, [commitSessionState, updatePlanner]);

  // ── Deshacer (bloque, tema, acuerdo) ──────────────────────────────────────

  const offerUndo = useCallback((message: string, undo: () => void) => {
    const id = `undo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    undoActionsRef.current = new Map([[id, { undo, plannerId: plannerStateRef.current?.id || null }]]);
    setUndoToast({ id, message });
  }, []);

  const handleUndo = useCallback((id: string) => {
    const entry = undoActionsRef.current.get(id);
    undoActionsRef.current.delete(id);
    setUndoToast(current => (current?.id === id ? null : current));
    if (!entry) return;
    // Nunca se restaura en otra reunión distinta a la de origen.
    if (entry.plannerId !== (plannerStateRef.current?.id || null)) return;
    entry.undo();
  }, []);

  const handleDismissUndo = useCallback((id: string) => {
    undoActionsRef.current.delete(id);
    setUndoToast(current => (current?.id === id ? null : current));
  }, []);

  const clearUndo = useCallback(() => {
    undoActionsRef.current = new Map();
    setUndoToast(null);
  }, []);

  useEffect(() => {
    if (!undoToast) return undefined;
    const timer = setTimeout(() => handleDismissUndo(undoToast.id), UNDO_TOAST_MS);
    return () => clearTimeout(timer);
  }, [undoToast, handleDismissUndo]);

  const handleTriageAgreements = useCallback((id: string, marks: Record<string, string>) => {
    if (plannerStateRef.current?.id !== id) return;
    const mark = (item: any) => marks[item.id] ? { ...item, triage: marks[item.id] } : item;
    updatePlanner((previous: any) => ({
      ...previous,
      blocks: previous.blocks.map((block: any) => block.decisions?.length ? { ...block, decisions: block.decisions.map(mark) } : block),
    }));
    const live = sessionStateRef.current;
    if (live.decisions?.some((item: any) => marks[item.id])) {
      commitSessionState({ ...live, decisions: live.decisions.map(mark) });
    }
  }, [commitSessionState, updatePlanner]);

  const handleDeleteDecision = useCallback((blockId: string, decisionId: string) => {
    let removed: any = null;
    updatePlanner((previous: any) => {
      const result = removeAgreement(previous, blockId, decisionId);
      removed = result.removed;
      return result.state;
    });
    const liveDecision = (sessionStateRef.current.decisions || []).find((decision: any) => decision.id === decisionId) || null;
    if (liveDecision) {
      commitSessionState({
        ...sessionStateRef.current,
        decisions: (sessionStateRef.current.decisions || []).filter((decision: any) => decision.id !== decisionId),
      });
    }
    if (!removed && !liveDecision) return;
    offerUndo('Acuerdo eliminado', () => {
      if (removed) updatePlanner((previous: any) => restoreRemoved(previous, removed));
      if (liveDecision) commitSessionState(restoreSessionAgreement(sessionStateRef.current, liveDecision));
    });
  }, [commitSessionState, offerUndo, updatePlanner]);

  // ── Compartir ─────────────────────────────────────────────────────────────

  const handleCopyAnnouncement = useCallback(async () => {
    let copied = false;
    try {
      copied = await Clipboard.setStringAsync(generateDiscordAnnouncement(plannerStateRef.current));
    } catch {
      copied = false;
    }
    toast(copied ? 'Anuncio copiado. Pégalo en el canal de Discord.' : 'No se pudo copiar el anuncio. Inténtalo de nuevo.');
  }, []);

  /** Enlace que abre esta reunión (misma dirección que la web) con la hoja de compartir de iOS. */
  const handleShareMeetingLink = useCallback(async () => {
    const current = plannerStateRef.current;
    if (!current?.id) return;
    await shareBardoLinkWithFeedback('meeting', { id: current.id, title: current.title });
  }, []);

  // Nunca se pisa una edición en Docs sin confirmar ni sin verificar la versión.
  const saveMeetingDoc = useCallback(async (kind: 'agenda' | 'minutes') => {
    const planner = plannerStateRef.current;
    const meetingId = planner.id || planner.eventId || Date.now().toString(36);
    const isAgenda = kind === 'agenda';
    const id = `${isAgenda ? 'agenda' : 'minutes'}-${meetingId}`;
    const channel = channelStore.getState().session;
    if (!await settleDocument(id) || channelStore.getState().session !== channel) throw new Error();
    const existing = await docsApi.fetchDocument(id);
    const input = {
      title: isAgenda ? planner.title || 'Reunión' : `Acta: ${planner.title || 'Reunión'}`,
      description: isAgenda
        ? `Agenda de la reunión${planner.date ? ` del ${formatMeetingDateLong(planner.date)}` : ''}`
        : `Acta y acuerdos de la reunión del ${formatMeetingDateLong(planner.date || todayLocalIso())}`,
      markdown: isAgenda ? generateAgendaMarkdown(planner) : generateMinutesMarkdown(planner, sessionStateRef.current),
    };
    if (existing) {
      if (existing.archived || (existing.markdown === input.markdown && existing.title === input.title)) return { id, created: false };
      const replace = await new Promise<boolean>(resolve => {
        Alert.alert(isAgenda ? '¿Actualizar la agenda?' : '¿Actualizar el acta?', 'Se reemplazarán los cambios que hayas hecho en Documentos.', [
          { text: 'Cancelar', style: 'cancel', onPress: () => resolve(false) },
          { text: 'Actualizar', onPress: () => resolve(true) },
        ]);
      });
      if (!replace) return null;
    }
    if (channelStore.getState().session !== channel) return null;
    const saved = existing
      ? await docsApi.updateDocument(id, { ...input, baseUpdatedAt: existing.updatedAt })
      : await docsApi.createDocument({ id, ...input });
    if (channelStore.getState().session !== channel) return null;
    adoptServerDocument(saved);
    docsLibrary.remember([saved]);
    docsLibrary.refresh();
    return { id, created: true };
  }, []);

  const handleSaveMeetingDoc = useCallback(async (kind: 'agenda' | 'minutes') => {
    const isAgenda = kind === 'agenda';
    try {
      const result = await saveMeetingDoc(kind);
      if (!result) return;
      const { id, created } = result;
      toast(created ? `${isAgenda ? 'Agenda' : 'Acta'} guardada en Documentos` : `${isAgenda ? 'La agenda' : 'El acta'} ya está en Documentos.`);
      router.push(docsHref.reader(id) as any);
    } catch (error) {
      toast(userFacingError(error, `No se pudo guardar ${isAgenda ? 'la agenda' : 'el acta'}. Inténtalo de nuevo.`));
    }
  }, [saveMeetingDoc]);

  /** Agenda → documento del canal, y el lector ofrece compartirlo en Discord. */
  const handleShareMeeting = useCallback(async () => {
    try {
      const result = await saveMeetingDoc('agenda');
      if (!result) return;
      const { id } = result;
      router.push(docsHref.reader(id, { prompt: 'share' }) as any);
    } catch (error) {
      toast(userFacingError(error, 'No se pudo compartir la agenda. Inténtalo de nuevo.'));
    }
  }, [saveMeetingDoc]);

  // ── Abrir, crear, archivar ────────────────────────────────────────────────

  const handleSelectEvent = useCallback((event: any) => runAtomicTransition(async () => {
    const targetId = eventIdOf(event);
    if (!targetId) return;
    // Una grabación en curso pertenece a la agenda que se deja: se guarda allí.
    await finalizeIntoCurrentSession();
    if (g.__bardoChannelAccessFailure) return;
    const previousLive = sessionStateRef.current;
    const leaving = plannerStateRef.current;
    if (leaving?.id && leaving.id !== targetId && !isDefaultEmptySession(leaving)) upsertPlannerEvent(leaving);
    const keepLocal = leaving?.id === targetId && (
      !isPlannerRemoteEnabled() || syncEngineRef.current?.hasPendingPlanner(targetId) ||
      timeOf(leaving.updatedAt) >= timeOf(event.updatedAt)
    );
    const best = keepLocal ? leaving : event;
    const source = syncEngineRef.current?.materializeForOpen(best) || best;
    const next = replacePlannerLocally({ ...normalizeServerSession(source), id: event.id || targetId, eventId: targetId });
    setSelectedEventId(targetId);
    let live = createEmptyLiveSession(next);
    if (previousLive?.plannerSessionId === next.id) {
      live = previousLive;
    } else {
      const pendingLive = syncEngineRef.current?.getPendingLive(next.id);
      if (pendingLive) live = reconcileLiveState(next, live, pendingLive).state;
    }
    commitSessionState(hydrateFileRecordings(live), { push: false, stamp: false });
    clearUndo();
    setIsEditing(false);
    setDismissedUpcomingBanner(false);
    handleTabChange('agenda');
    toast(`Reunión abierta: «${next.title || 'Reunión sin título'}»`);
  }), [clearUndo, commitSessionState, finalizeIntoCurrentSession, handleTabChange, replacePlannerLocally, runAtomicTransition, upsertPlannerEvent]);

  /**
   * Abre una reunión por id (fila del historial, enlace o Inicio) con la
   * lectura del servidor que comprueba el acceso, como un enlace compartido.
   */
  const openMeetingById = useCallback(async (id: string) => {
    if (!id) return;
    openingRef.current?.abort();
    const controller = new AbortController();
    openingRef.current = controller;
    setLinkState({ id, error: null });
    try {
      let event: any;
      if (isPlannerRemoteEnabled() && syncEngineRef.current) {
        const meeting = await syncEngineRef.current.readForOpen(id, controller.signal);
        if (controller.signal.aborted) return;
        confirmAccess();
        event = toPlannerEvent(meeting);
      } else {
        const current = plannerStateRef.current;
        event = current?.id === id ? current : plannerEvents.find(item => eventIdOf(item) === id);
        if (!event) throw Object.assign(new Error('not_found'), { status: 404 });
      }
      if (!controller.signal.aborted) await handleSelectEvent(event);
      if (!controller.signal.aborted) setLinkState({ id: null, error: null });
    } catch (error: any) {
      if (controller.signal.aborted) return;
      if ([401, 403].includes(error?.status)) denyAccess(error);
      setLinkState({ id, error: { message: historyReadError(error), retry: error?.status !== 404 } });
    }
  }, [confirmAccess, denyAccess, handleSelectEvent, plannerEvents]);

  const handleCleanSession = useCallback(() => runAtomicTransition(async () => {
    await finalizeIntoCurrentSession();
    const leaving = plannerStateRef.current;
    if (leaving?.id && !isDefaultEmptySession(leaving)) upsertPlannerEvent(leaving);
    const clean = resetToCleanSession();
    plannerStateRef.current = clean;
    setPlannerState(clean);
    commitSessionState(createEmptyLiveSession(clean), { push: false, stamp: false });
    // Se guarda de inmediato: la reunión nueva queda en la lista de todos.
    syncEngineRef.current?.schedulePlannerSave(clean, { immediate: true });
    upsertPlannerEvent(clean);
    setSelectedEventId(clean.id);
    clearUndo();
    setDismissedUpcomingBanner(false);
    handleTabChange('agenda');
    setIsEditing(true);
    toast('Reunión creada');
  }), [clearUndo, commitSessionState, finalizeIntoCurrentSession, handleTabChange, runAtomicTransition, upsertPlannerEvent]);

  // Las reuniones abiertas solo se archivan; «Eliminar» existe solo para las archivadas.
  const handleDeleteSessionPrompt = useCallback((target: any = null, action: 'archive' | 'permanent-delete' = 'archive') => {
    const session = target || plannerStateRef.current;
    if (!session) return;
    setDeleteSessionModal({ isOpen: true, session, action: action === 'permanent-delete' ? 'permanent-delete' : 'archive' });
  }, []);

  const handleRestoreSession = useCallback(async (target: any) => {
    const targetId = target?.id || target?.eventId || target?.sessionId;
    if (!targetId) return;
    const restored = { ...target, eventStatus: target.eventStatus === 'archived' ? 'scheduled' : (target.eventStatus || 'scheduled'), archived: false };
    setArchivedPlannerEvents(previous => previous.filter(event => eventIdOf(event) !== targetId));
    setPlannerEvents(previous => [restored, ...previous.filter(event => eventIdOf(event) !== targetId)]);
    try {
      await restorePlannerSessionById(targetId);
      refreshSearch();
      toast('Reunión restaurada');
    } catch (error) {
      setPlannerEvents(previous => previous.filter(event => eventIdOf(event) !== targetId));
      setArchivedPlannerEvents(previous => [target, ...previous.filter(event => eventIdOf(event) !== targetId)]);
      toast(`No se pudo restaurar la reunión. ${describeSyncError(error, { retrying: false })}`);
    }
  }, [refreshSearch]);

  const closeDeleteModal = useCallback(() => setDeleteSessionModal({ isOpen: false, session: null, action: 'archive' }), []);

  const handleConfirmDeleteSession = useCallback(async () => {
    const target = deleteSessionModal.session;
    const action = deleteSessionModal.action;
    closeDeleteModal();
    if (!target) return;
    const targetId = target.id || target.eventId || target.sessionId;
    const currentId = plannerStateRef.current.id || plannerStateRef.current.eventId || plannerStateRef.current.sessionId;

    if (action === 'permanent-delete') {
      if (targetId) {
        setArchivedPlannerEvents(previous => previous.filter(event => eventIdOf(event) !== targetId));
        try {
          await deletePlannerSessionPermanentlyById(targetId);
          refreshSearch();
        } catch (error: any) {
          if (error?.status === 404) {
            refreshSearch();
            toast('Reunión eliminada');
            return;
          }
          setArchivedPlannerEvents(previous => [target, ...previous.filter(event => eventIdOf(event) !== targetId)]);
          toast(`No se pudo eliminar la reunión. ${describeSyncError(error, { retrying: false })}`);
          return;
        }
      }
      toast('Reunión eliminada');
      return;
    }

    const previousEvent = targetId ? plannerEvents.find(event => eventIdOf(event) === targetId) || target : target;
    let missingOnServer = false;
    if (targetId) {
      setPlannerEvents(previous => previous.filter(event => eventIdOf(event) !== targetId));
      setArchivedPlannerEvents(previous => [
        { ...target, eventId: targetId, archived: true, archivedAt: new Date().toISOString() },
        ...previous.filter(event => eventIdOf(event) !== targetId),
      ]);
      try {
        await deletePlannerSessionById(targetId);
        refreshSearch();
      } catch (error: any) {
        setArchivedPlannerEvents(previous => previous.filter(event => eventIdOf(event) !== targetId));
        if (error?.status === 404) {
          missingOnServer = true;
          refreshSearch();
        } else {
          setPlannerEvents(previous => [previousEvent, ...previous.filter(event => eventIdOf(event) !== targetId)]);
          toast(`No se pudo archivar la reunión. ${describeSyncError(error, { retrying: false })}`);
          return;
        }
      }
    }

    if (!targetId || targetId === currentId) {
      await finalizeIntoCurrentSession();
      const clean = resetToCleanSession();
      plannerStateRef.current = clean;
      setPlannerState(clean);
      commitSessionState(createEmptyLiveSession(clean), { push: false, stamp: false });
      setSelectedEventId(null);
      setIsEditing(false);
      clearUndo();
      handleTabChange('home');
    }
    toast(missingOnServer ? 'Reunión quitada de la lista.' : 'Reunión archivada. Puedes restaurarla desde «Archivadas».');
  }, [deleteSessionModal, closeDeleteModal, plannerEvents, clearUndo, commitSessionState, finalizeIntoCurrentSession, handleTabChange, refreshSearch]);

  const isEditingRef = useRef(isEditing);
  useLayoutEffect(() => { isEditingRef.current = isEditing; }, [isEditing]);

  /** «Editar» ↔ «Listo». «Listo» envía lo pendiente y solo dice «guardados» cuando el servidor lo confirmó. */
  const handleToggleEditMode = useCallback(async () => {
    if (!isEditingRef.current) {
      setIsEditing(true);
      return;
    }
    setIsEditing(false);
    const engine = syncEngineRef.current;
    const id = plannerStateRef.current?.id;
    if (!engine) {
      toast('Cambios guardados en este dispositivo');
      return;
    }
    if (!id || !engine.hasPendingPlanner(id)) return;
    await engine.flushPlanner(id);
    toast(engine.hasPendingPlanner(id) ? 'Los cambios aún no se guardaron. Lo intentaremos de nuevo en un momento.' : 'Cambios guardados');
  }, []);

  // ── Edición de la agenda ──────────────────────────────────────────────────

  const handleUpdateHeaderField = useCallback((field: string, value: any) => {
    if (['date', 'startTime', 'timeZone', 'scheduledAt'].includes(field)) {
      const next = { ...plannerStateRef.current, [field]: value };
      const resolved = resolveMeetingTime(next.date, next.startTime, next.timeZone || currentTimeZone(), field === 'scheduledAt' ? value : null);
      if (resolved.error) {
        toast(resolved.error);
        return;
      }
      updatePlanner((previous: any) => ({ ...previous, [field]: value, timeZone: resolved.timeZone, scheduledAt: resolved.scheduledAt }));
      return;
    }
    updatePlanner((previous: any) => ({ ...previous, [field]: value }));
  }, [updatePlanner]);

  const handleUpdateBlock = useCallback((blockId: string, updates: any) => {
    updatePlanner((previous: any) => ({ ...previous, blocks: previous.blocks.map((block: any) => (block.id === blockId ? { ...block, ...updates } : block)) }));
  }, [updatePlanner]);

  const handleAddBlock = useCallback(() => {
    const newBlock = createAgendaBlock({ id: `b-${Date.now().toString(36)}`, topicId: `p-${Date.now().toString(36)}` });
    updatePlanner((previous: any) => ({ ...previous, blocks: [...(previous.blocks || []), newBlock] }));
    toast('Bloque agregado');
  }, [updatePlanner]);

  /** Agenda vacía en modo lectura: agrega el primer bloque y pasa a editarlo. */
  const handleAddFirstBlock = useCallback(() => {
    handleAddBlock();
    setIsEditing(true);
  }, [handleAddBlock]);

  const handleAddBreak = useCallback(() => {
    const breakBlock = createBreakBlock({ id: `b-${Date.now().toString(36)}` });
    updatePlanner((previous: any) => ({ ...previous, blocks: [...(previous.blocks || []), breakBlock] }));
    toast('Descanso agregado');
  }, [updatePlanner]);

  const handleDeleteBlock = useCallback((blockId: string) => {
    let removed: any = null;
    updatePlanner((previous: any) => {
      const result = removeBlock(previous, blockId);
      removed = result.removed;
      return result.state;
    });
    if (!removed) return;
    const isBreak = removed.block?.type === 'break' || removed.block?.isBreak;
    offerUndo(isBreak ? 'Descanso eliminado' : 'Bloque eliminado', () => {
      updatePlanner((previous: any) => restoreRemoved(previous, removed));
    });
  }, [offerUndo, updatePlanner]);

  const handleMoveBlock = useCallback((blockId: string, direction: number) => {
    updatePlanner((previous: any) => {
      const blocks = [...previous.blocks];
      const index = blocks.findIndex((block: any) => block.id === blockId);
      const target = index + direction;
      if (index === -1 || target < 0 || target >= blocks.length) return previous;
      const [moved] = blocks.splice(index, 1);
      blocks.splice(target, 0, moved);
      return { ...previous, blocks };
    });
  }, [updatePlanner]);

  const handleAddSubpoint = useCallback((blockId: string) => {
    const id = `p-${Date.now()}`;
    updatePlanner((previous: any) => ({
      ...previous,
      blocks: previous.blocks.map((block: any) => (block.id !== blockId ? block : {
        ...block,
        subpoints: [...(block.subpoints || []), { id, title: '', presenter: '', status: 'pending' }],
      })),
    }));
  }, [updatePlanner]);

  const handleUpdateSubpoint = useCallback((blockId: string, pointId: string, updates: any) => {
    updatePlanner((previous: any) => ({
      ...previous,
      blocks: previous.blocks.map((block: any) => (block.id !== blockId ? block : {
        ...block,
        subpoints: (block.subpoints || []).map((point: any) => (point.id === pointId ? { ...point, ...updates } : point)),
      })),
    }));
  }, [updatePlanner]);

  const handleDeleteSubpoint = useCallback((blockId: string, pointId: string) => {
    let removed: any = null;
    updatePlanner((previous: any) => {
      const result = removeTopic(previous, blockId, pointId);
      removed = result.removed;
      return result.state;
    });
    if (!removed) return;
    offerUndo('Tema eliminado', () => updatePlanner((previous: any) => restoreRemoved(previous, removed)));
  }, [offerUndo, updatePlanner]);

  const handleMoveSubpoint = useCallback((blockId: string, pointId: string, direction: number) => {
    updatePlanner((previous: any) => {
      let changed = false;
      const blocks = previous.blocks.map((block: any) => {
        if (block.id !== blockId) return block;
        const subpoints = [...(block.subpoints || [])];
        const index = subpoints.findIndex((point: any) => point.id === pointId);
        const target = index + direction;
        if (index === -1 || target < 0 || target >= subpoints.length) return block;
        const [moved] = subpoints.splice(index, 1);
        subpoints.splice(target, 0, moved);
        changed = true;
        return { ...block, subpoints };
      });
      return changed ? { ...previous, blocks } : previous;
    });
  }, [updatePlanner]);

  // ── Derivados para las vistas ─────────────────────────────────────────────

  const isLive = sessionState.status === SESSION_STATUS.RUNNING || sessionState.status === SESSION_STATUS.PAUSED;
  const openMeetingId = plannerState?.id || plannerState?.eventId || plannerState?.sessionId;
  const openMeetingIsSaved = Boolean(openMeetingId) && plannerEvents.some(event => eventIdOf(event) === openMeetingId);
  const showUpcomingBanner = !isLive && openMeetingIsSaved && !isEditing && sessionState.status === SESSION_STATUS.IDLE &&
    !dismissedUpcomingBanner && assistantEvaluation.event === ASSISTANT_EVENT.SESSION_UPCOMING;

  return {
    // estado
    remote, verified, plannerState, sessionState, plannerEvents, archivedPlannerEvents, history, selectedEventId,
    nowTimestamp, isEditing, syncStatus, pollError, isTransitioning, isLive, showUpcomingBanner, linkState,
    recordingStatus: recorder.status, recordingElapsedMs, recordingContext: recorder.getCurrentContext(),
    hasActiveRecording: recorder.isActive(),
    undoToast, captureModal, saveRecordingModal, interruptModal, deleteSessionModal, choosingRecordingSources,
    // navegación
    setScreen, handleTabChange, openMeetingById, saveCalendarMeeting,
    // acciones
    setDismissedUpcomingBanner, setCaptureModal, setInterruptModal, setChoosingRecordingSources, closeDeleteModal,
    handleStartSession, handlePauseSession, handleResumeSession, handleAdvance, handleAdvanceBlock, handleSkipPoint,
    handleSkipBlock, handleExtendBlock, handleSetUnlimited, handleRequestFinish, handleConfirmFinish, handleLivePrimary,
    handleReopenSession, handleStartRecording, handleFinalizeRecording, handleSaveRecordingConfirmed,
    handleDiscardRecording, handlePauseRecording, handleResumeRecording, handleDismissRecordingPrompt,
    handleRenameRecording, handleDeleteRecording, handleToggleSubpointStatus, handleOpenDecisionCapture,
    handleCaptureSubmit, handleUndo, handleDismissUndo, handleDeleteDecision, handleTriageAgreements, handleCopyAnnouncement,
    handleShareMeetingLink, handleSaveMeetingDoc, handleShareMeeting, handleSelectEvent, handleCleanSession, handleDeleteSessionPrompt, handleRestoreSession,
    handleConfirmDeleteSession, handleToggleEditMode, handleUpdateHeaderField, handleUpdateBlock, handleAddBlock,
    handleAddFirstBlock, handleAddBreak, handleDeleteBlock, handleMoveBlock, handleAddSubpoint, handleUpdateSubpoint,
    handleDeleteSubpoint, handleMoveSubpoint,
  };
}

export type PlannerApi = ReturnType<typeof usePlannerRuntime>;

const PlannerContext = createContext<PlannerApi | null>(null);

export function usePlanner(): PlannerApi {
  const value = useContext(PlannerContext);
  if (!value) throw new Error('usePlanner() fuera de <PlannerProvider>');
  return value;
}

function PlannerRuntime({ children }: { children: ReactNode }) {
  const api = usePlannerRuntime();
  return <PlannerContext.Provider value={api}>{children}</PlannerContext.Provider>;
}

/**
 * Un estado por canal: al cambiar de canal se descarta todo (clave nueva) y el
 * almacenamiento local de Reuniones apunta al canal abierto antes de leerlo.
 */
export function PlannerProvider({ children }: { children: ReactNode }) {
  const { session, context } = useChannelState(channelStore);
  const key = session ? `${session.guildId}:${session.channelId}:${session.user?.id || ''}` : 'none';
  // Solo presencia confirmada. Quienes figuran en la agenda pueden no estar en la llamada.
  useEffect(() => {
    const participants = context?.liveParticipants;
    setLiveParticipants(Array.isArray(participants) ? participants as LiveParticipant[] : []);
    return () => setLiveParticipants([]);
  }, [context?.liveParticipants]);
  return <PlannerRuntime key={key}>{children}</PlannerRuntime>;
}
