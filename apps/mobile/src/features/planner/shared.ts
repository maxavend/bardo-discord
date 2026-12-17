// Lógica pura de Reuniones compartida con la web (activity-app/src/planner/*).
// Se reexporta sin tipos estrictos: son módulos JS y su forma la define la web.
// EQUIPO: planner.
import * as agendaEdits from '@bardo/shared/planner/agenda-edits.js';
import * as assistant from '@bardo/shared/planner/session-assistant-engine.js';
import * as copyTokens from '@bardo/shared/planner/copy-tokens.js';
import * as dateUtils from '@bardo/shared/planner/date-utils.js';
import * as runner from '@bardo/shared/planner/session-runner.js';
import * as store from '@bardo/shared/planner/planner-store.js';
import * as sync from '@bardo/shared/planner/planner-sync.js';
import * as timeEngine from '@bardo/shared/planner/time-engine.js';
import * as meetingTime from '@bardo/shared/../../src/meeting-time.js';

type Fn = (...args: any[]) => any;
const any = <T = Fn>(value: unknown) => value as T;

// session-runner
export const SESSION_STATUS = any<Record<'IDLE' | 'RUNNING' | 'PAUSED' | 'COMPLETED' | 'INTERRUPTED', string>>(runner.SESSION_STATUS);
export const POINT_STATUS = any<Record<'PENDING' | 'ACTIVE' | 'DONE' | 'SKIPPED', string>>(runner.POINT_STATUS);
export const createLiveSession = any(runner.createLiveSession);
export const pauseLiveSession = any(runner.pauseLiveSession);
export const resumeLiveSession = any(runner.resumeLiveSession);
export const advanceLiveSession = any(runner.advanceLiveSession);
export const advanceToNextBlock = any(runner.advanceToNextBlock);
export const skipActivePoint = any(runner.skipActivePoint);
export const skipActiveBlock = any(runner.skipActiveBlock);
export const extendActiveBlock = any(runner.extendActiveBlock);
export const setUnlimitedActiveBlock = any(runner.setUnlimitedActiveBlock);
export const resumeInterruptedSession = any(runner.resumeInterruptedSession);
export const reopenLiveSession = any(runner.reopenLiveSession);
export const finishLiveSessionWith = any(runner.finishLiveSessionWith);
export const getPointCounts = any(runner.getPointCounts);
export const saveFinalizedRecording = any(runner.saveFinalizedRecording);
export const renameRecordingInSession = any(runner.renameRecordingInSession);
export const deleteRecordingFromSession = any(runner.deleteRecordingFromSession);
export const dismissRecordingPrompt = any(runner.dismissRecordingPrompt);
export const getElapsedSessionMs = any(runner.getElapsedSessionMs);
export const getElapsedActiveBlockMs = any(runner.getElapsedActiveBlockMs);
export const getElapsedActivePointMs = any(runner.getElapsedActivePointMs);
export const getBlockPlannedMs = any(runner.getBlockPlannedMs);
export const setPointStatus = any(runner.setPointStatus);
export const getActiveBlock = any(runner.getActiveBlock);
export const getActivePoint = any(runner.getActivePoint);

// session-assistant-engine
export const ASSISTANT_EVENT = any<Record<string, string>>(assistant.ASSISTANT_EVENT);
export const formatMsToClock = any<(ms: number, showPositiveSign?: boolean) => string>(assistant.formatMsToClock);
export const evaluateSessionAssistant = any(assistant.evaluateSessionAssistant);
export const getLivePrimaryAction = any<(planner: any, session: any) => { key: 'next' | 'finish' | string; label: string }>(assistant.getLivePrimaryAction);
export const getLiveBlockClock = any(assistant.getLiveBlockClock);
export const getAssistantContextDetails = any(assistant.getAssistantContextDetails);
export const computeSessionRecap = any(assistant.computeSessionRecap);
export const minutesUntilMeeting = any<(planner: any, now?: number) => number>(assistant.minutesUntilMeeting);

// time-engine
export const computePlannerTimes = any(timeEngine.computePlannerTimes);
export const getPlannedSchedule = any(timeEngine.getPlannedSchedule);
export const meetingClockAfter = any<(meeting: any, minutes: number) => string>(timeEngine.meetingClockAfter);
export const durationUntil = any<(start: string, end: string, meeting: any) => number | null>(timeEngine.durationUntil);
export const isBreakBlock = any<(block: any) => boolean>(timeEngine.isBreakBlock);
export const parseCustomDurationMinutes = any<(value: string) => number | null>(timeEngine.parseCustomDurationMinutes);
export const CUSTOM_DURATION_MAX_MINUTES = any<number>(timeEngine.CUSTOM_DURATION_MAX_MINUTES);
export const formatSpokenDuration = any<(minutes: number) => string>(timeEngine.formatSpokenDuration);
export const wasMeetingLeftOpen = any<(actual: number, planned: number) => boolean>(timeEngine.wasMeetingLeftOpen);

// agenda-edits
export const removeBlock = any(agendaEdits.removeBlock);
export const removeTopic = any(agendaEdits.removeTopic);
export const removeAgreement = any(agendaEdits.removeAgreement);
export const restoreRemoved = any(agendaEdits.restoreRemoved);
export const restoreSessionAgreement = any(agendaEdits.restoreSessionAgreement);
export const createAgendaBlock = any(agendaEdits.createAgendaBlock);
export const createBreakBlock = any(agendaEdits.createBreakBlock);

// copy-tokens
export const MEETING_COPY = any<Record<string, string>>(copyTokens.MEETING_COPY);
export const facilitatorsText = any<(host: string, separator?: string) => string>(copyTokens.facilitatorsText);
export const liveStatusLabel = any<(status: string) => string>(copyTokens.liveStatusLabel);
export const eventStatusLabel = any<(status: string) => string>(copyTokens.eventStatusLabel);
export const formatMeetingDuration = any<(minutes: number) => string>(copyTokens.formatMeetingDuration);
export const upcomingStartLabel = any<(minutes: number) => string>(copyTokens.upcomingStartLabel);
export const formatTopicsCountLabel = any<(n: number) => string>(copyTokens.formatTopicsCountLabel);
export const formatAgreementsCountLabel = any<(n: number) => string>(copyTokens.formatAgreementsCountLabel);
export const formatRecordingsCountLabel = any<(n: number) => string>(copyTokens.formatRecordingsCountLabel);

// date-utils
export const displayMeetingTime = any<(meeting: any, options?: { endTime?: string }) => string>(dateUtils.displayMeetingTime);
export const todayLocalIso = any<(now?: Date, timeZone?: string) => string>(dateUtils.todayLocalIso);

// planner-store
export const DEFAULT_MEETING_TITLE = any<string>(store.DEFAULT_MEETING_TITLE);
export const loadPlannerState = any(store.loadPlannerState);
export const savePlannerState = any(store.savePlannerState);
export const loadLiveSessionState = any(store.loadLiveSessionState);
export const saveLiveSessionState = any(store.saveLiveSessionState);
export const resetToCleanSession = any(store.resetToCleanSession);
export const createCleanPlannerSession = any(store.createCleanPlannerSession);
export const createEmptyLiveSession = any(store.createEmptyLiveSession);
export const stampLiveState = any(store.stampLiveState);
export const serializeLiveSessionState = any(store.serializeLiveSessionState);
export const isMeaningfulLiveState = any<(state: any) => boolean>(store.isMeaningfulLiveState);
export const reconcileLiveState = any(store.reconcileLiveState);
export const normalizeServerSession = any(store.normalizeServerSession);
export const toPlannerEvent = any(store.toPlannerEvent);
export const isDefaultEmptySession = any<(state: any) => boolean>(store.isDefaultEmptySession);
export const getHomeTopSection = any<(args: { plannerState: any; sessionStatus?: string; events?: any[] }) => 'empty' | 'current' | 'none'>(store.getHomeTopSection);
export const deletePlannerSessionById = any(store.deletePlannerSessionById);
export const restorePlannerSessionById = any(store.restorePlannerSessionById);
export const deletePlannerSessionPermanentlyById = any(store.deletePlannerSessionPermanentlyById);
export const formatMeetingDateLong = any<(iso: string) => string>(store.formatMeetingDateLong);
export const generateDiscordAnnouncement = any<(state: any) => string>(store.generateDiscordAnnouncement);
export const generateAgendaMarkdown = any<(state: any) => string>(store.generateAgendaMarkdown);
export const generateMinutesMarkdown = any<(state: any, session?: any) => string>(store.generateMinutesMarkdown);
export const collectMeetingAgreements = any<(state: any, session?: any) => any[]>(store.collectMeetingAgreements);

// planner-sync
export const createPlannerSyncEngine = any(sync.createPlannerSyncEngine);
export const plannerRequest = any<(path: string, init?: Record<string, unknown>) => Promise<any>>(sync.plannerRequest);
export const describeSyncError = any<(error: unknown, options?: { retrying?: boolean }) => string>(sync.describeSyncError);
export const isPlannerRemoteEnabled = any<() => boolean>(sync.isPlannerRemoteEnabled);



// Zonas horarias: las de shell/time-zones.ts (sin `shortOffset`, que Hermes no tiene).
export { currentTimeZone, describeTimeZone, listTimeZones, SUGGESTED_TIME_ZONES } from '@/shell/time-zones';
export const resolveMeetingTime = any<(date: string, startTime: string, zone: string, preferred?: string | null) => { error?: string; timeZone?: string; scheduledAt?: string; instants?: string[] }>(meetingTime.resolveMeetingTime);

/** minutes-doc.js trae el editor de la web: solo su constante. */
export const AGENDA_DOC_ORIGIN = 'Agenda de reunión';
