// Estado compartido del grabador personal (use-personal-recorder.jsx +
// PersonalRecorder.jsx): vista abierta (fuentes, revisión, elegir nota,
// ajustes de sonido), grabación en curso, grabación por revisar y callbacks
// del editor (afterSave / afterPick). Un solo estado por app; las pantallas lo
// leen con useVoiceSession(). EQUIPO: voice.
import { router } from 'expo-router';
import { useSyncExternalStore } from 'react';

import { channelStore } from '@/core';
import { toast } from '@/lib/toast';
import { syncRecordingActivity } from './live-activity';
import { fileDurationMs } from './audio-engine';
import type { VoiceNote } from './model';
import { RECORDING_STATUS, RecordingController, type Capture, type RecordingEntity, type RecordingStatus } from './recorder';
import { recoverInterrupted, voiceStorageFor, type VoiceStorage } from './storage';

export const PERSONAL_SESSION = 'personal-audio';

export type VoiceView = null | 'source' | 'review' | 'pick' | 'sound';

/** Nota elegida o grabada para insertar en un documento. */
export interface PickedVoiceNote {
  id: string;
  name: string;
  durationMs: number;
}

export interface VoiceSessionState {
  userId: string | null;
  view: VoiceView;
  status: RecordingStatus;
  review: RecordingEntity | null;
  reviewName: string;
  message: string;
  saving: boolean;
  /** Sube cuando cambian las notas guardadas (la biblioteca recarga). */
  revision: number;
  /** Hay un «Guardar e insertar» pendiente. */
  inserting: boolean;
}

let state: VoiceSessionState = {
  userId: null,
  view: null,
  status: RECORDING_STATUS.IDLE,
  review: null,
  reviewName: '',
  message: '',
  saving: false,
  revision: 0,
  inserting: false,
};
const listeners = new Set<() => void>();
let busy = false;
let afterSave: ((note: PickedVoiceNote) => void) | null = null;
let afterPick: ((note: PickedVoiceNote) => void) | null = null;
const recovering = new Map<string, Promise<void>>();

function set(patch: Partial<VoiceSessionState>) {
  state = { ...state, ...patch };
  listeners.forEach(listener => listener());
}

export function getVoiceSession() {
  return state;
}

export function useVoiceSession() {
  return useSyncExternalStore(
    listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
    () => state,
  );
}

function storage(): VoiceStorage | null {
  return state.userId ? voiceStorageFor(state.userId) : null;
}

const controller = new RecordingController({
  onStatusChange: status => {
    set({ status });
    syncRecordingActivity(status, controller.getElapsedRecordingMs());
  },
  onAutoFinalized: recording => reviewRecording(recording),
  onStarted: meta => {
    void storage()?.putInProgress({ ...meta, sessionId: PERSONAL_SESSION });
  },
  sizeOf: uri => storage()?.sizeOf(uri) ?? 0,
});

// Descarta una actividad huérfana tras un cierre imprevisto.
syncRecordingActivity(controller.status, controller.getElapsedRecordingMs());

export function voiceController() {
  return controller;
}

/** Cambia de cuenta: lo de la anterior no se mezcla (la web recrea el grabador por usuario). */
export function setVoiceUser(userId: string | null) {
  if (state.userId === userId) return;
  const previous = state.userId;
  if (controller.isActive()) void controller.finalizeRecording().then(recording => {
    if (recording && previous) void voiceStorageFor(previous).clearInProgress(recording.id);
  });
  busy = false;
  afterSave = null;
  afterPick = null;
  set({ userId, view: null, review: null, reviewName: '', message: '', saving: false, inserting: false });
}

function open(view: VoiceView) {
  set({ view });
}

/** «Grabar audio» / «Grabar nota». Con `onSaved`, al guardar se inserta en el documento. */
export function recordVoiceNote(onSaved?: (note: PickedVoiceNote) => void) {
  if (busy) {
    toast('Termina la grabación en curso para crear otra nota.');
    return false;
  }
  afterSave = onSaved ?? null;
  set({ inserting: Boolean(onSaved) });
  open('source');
  return true;
}

/** «Insertar nota de voz»: abre la biblioteca para elegir. */
export function pickVoiceNote(onPick: (note: PickedVoiceNote) => void) {
  afterPick = onPick;
  open('pick');
}

export function openSoundSettings() {
  open('sound');
}

export function openReview() {
  open('review');
}

/** Cerrar la vista abierta (onOpenChange(false) de cada diálogo). */
export function closeVoiceView() {
  if (state.view === 'source' && !busy) {
    afterSave = null;
    set({ inserting: false });
  }
  if (state.view === 'pick') afterPick = null;
  open(null);
}

/** «Mis grabaciones» del diálogo de fuentes. */
export function openLibraryFromSource() {
  if (afterSave) {
    afterPick = afterSave;
    afterSave = null;
    set({ inserting: false });
    open('pick');
  } else {
    closeVoiceView();
    if (channelStore.getState().session) router.navigate('/voice');
  }
}

export function pickNote(note: VoiceNote) {
  const insert = afterPick;
  afterPick = null;
  open(null);
  insert?.({ id: note.id, name: note.name, durationMs: note.durationMs });
}

export async function startRecording(capture: Capture) {
  busy = true;
  set({ view: null, message: '' });
  const title = 'Nota de voz';
  try {
    const store = storage();
    if (!store) throw new Error('Sesión no disponible');
    await recovering.get(store.scope);
    if (storage()?.scope !== store.scope) {
      capture.close();
      return;
    }
    await controller.startRecording(capture, title);
  } catch (error) {
    capture.close();
    busy = false;
    toast(error instanceof Error && error.name === 'MicrophoneError' ? error.message : 'No pudimos empezar a grabar. Prueba las fuentes de nuevo.');
  }
}

export function togglePause() {
  if (controller.status === RECORDING_STATUS.PAUSED) controller.resumeRecording();
  else controller.pauseRecording();
}

export async function stopRecording() {
  const recording = await controller.finalizeRecording();
  reviewRecording(recording);
}

function reviewRecording(recording: RecordingEntity | null) {
  if (!recording?.fileSize) {
    if (recording?.id) void storage()?.clearInProgress(recording.id);
    busy = false;
    toast('No se recibió audio. Prepara las fuentes y vuelve a intentarlo.');
    return;
  }
  set({
    review: recording,
    reviewName: recording.name,
    message: recording.interrupted ? `${recording.interruptionReason} Puedes guardar lo que se grabó.` : '',
    view: 'review',
  });
}

export function setReviewName(reviewName: string) {
  set({ reviewName });
}

function clearReview() {
  busy = false;
  set({ review: null, message: '', view: null, reviewName: '' });
}

export async function finishReview(save: boolean) {
  const review = state.review;
  const store = storage();
  if (state.saving || !review || !store) return;
  set({ saving: true });
  try {
    if (save) {
      const name = state.reviewName.trim() || review.name;
      await store.savePersonal({
        id: review.id,
        name,
        durationMs: review.durationMs,
        createdAt: review.createdAt,
        mimeType: review.mimeType,
        fileSize: review.fileSize,
        sourcesLabel: review.sourcesLabel,
      }, { uri: review.uri, move: true });
      const insert = afterSave;
      afterSave = null;
      clearReview();
      set({ revision: state.revision + 1, inserting: false });
      if (insert) insert({ id: review.id, name, durationMs: review.durationMs });
      else {
        toast('Grabación guardada en este dispositivo.');
        if (channelStore.getState().session) router.navigate('/voice');
      }
    } else {
      await store.clearInProgress(review.id);
      afterSave = null;
      set({ inserting: false });
      clearReview();
    }
  } catch {
    set({ message: 'No pudimos completar la acción. Puedes descargar el audio antes de cerrar.' });
  } finally {
    set({ saving: false });
  }
}

/** Avisa a la biblioteca que las notas cambiaron (importar, extracto, borrar). */
export function bumpRevision() {
  set({ revision: state.revision + 1 });
}

export function isRecorderBusy() {
  return busy;
}

/** Recupera grabaciones interrumpidas al abrir la biblioteca o el selector. */
export async function recoverPersonal() {
  const store = storage();
  if (!store) return;
  const previous = recovering.get(store.scope);
  if (previous) return previous;
  if (busy || controller.isActive() || state.review) return;
  const recovery = recoverInterrupted(store, PERSONAL_SESSION, fileDurationMs)
    .then(count => { if (count && storage()?.scope === store.scope) bumpRevision(); })
    .catch(() => {
      if (storage()?.scope === store.scope) toast('No pudimos recuperar las grabaciones interrumpidas.');
    })
    .finally(() => { recovering.delete(store.scope); });
  recovering.set(store.scope, recovery);
  return recovery;
}
