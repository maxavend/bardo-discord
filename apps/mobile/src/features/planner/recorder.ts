// Grabación de reuniones en iPhone con expo-audio (solo micrófono). Hace lo
// mismo que RecordingController de la web: estado, pausa/reanudación, cambio de
// tema sin cortar la grabación y entidad finalizada. El audio se guarda en
// Documents/bardo/planner/<id>.m4a; los metadatos viajan en el estado en vivo
// con binaryStorage 'file'. EQUIPO: planner.
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from 'expo-audio';
import { File } from 'expo-file-system';
import { useCallback, useMemo, useRef, useState } from 'react';

import { deleteFile, fileIn } from '@/storage/files';

export const RECORDING_STATUS = {
  IDLE: 'idle',
  STARTING: 'starting',
  RECORDING: 'recording',
  PAUSED: 'paused',
  FINALIZING: 'finalizing',
  FINALIZED: 'finalized',
  ERROR: 'error',
} as const;
export type RecordingStatus = (typeof RECORDING_STATUS)[keyof typeof RECORDING_STATUS];

export interface RecordingContext {
  sessionId: string;
  plannerSessionId: string | null;
  blockId: string;
  blockTitle: string;
  pointId: string | null;
  pointTitle: string | null;
  recordingName?: string;
}

export interface RecordingEntity extends RecordingContext {
  id: string;
  name: string;
  durationMs: number;
  createdAt: number;
  mimeType: string;
  sourcesLabel: string;
  segmentsCount: number;
  segments: Array<{ startedAt: number; endedAt: number }>;
  tempUri: string | null;
  interruptionReason?: string;
}

/** Metadatos persistidos de una grabación (lo que guarda el estado en vivo). */
export type PersistedRecording = Omit<RecordingEntity, 'tempUri'> & {
  status: 'saved' | 'error';
  binaryStorage: 'file' | null;
  fileName: string | null;
  fileSize: number;
  blobUrl: string;
  persistenceError: string | null;
};

export const MICROPHONE_DENIED = 'Bardo no tiene permiso para usar el micrófono. Actívalo en Ajustes > Bardo > Micrófono y vuelve a intentarlo.';

export function recordingFileName(id: string) {
  return `${id}.m4a`;
}

export function createRecordingId(now = Date.now()) {
  return `rec-${now}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Mueve el audio temporal al área de Reuniones. Nunca lanza: devuelve 'error' con el motivo. */
export async function persistRecordingFile(entity: RecordingEntity): Promise<PersistedRecording> {
  const { tempUri, ...metadata } = entity;
  const fileName = recordingFileName(entity.id);
  try {
    if (!tempUri) throw new Error('missing');
    const source = new File(tempUri);
    const target = fileIn('planner', fileName);
    if (target.exists) target.delete();
    await source.move(target);
    return { ...metadata, status: 'saved', binaryStorage: 'file', fileName, fileSize: target.size ?? 0, blobUrl: target.uri, persistenceError: null };
  } catch {
    return {
      ...metadata,
      status: 'error',
      binaryStorage: null,
      fileName: null,
      fileSize: 0,
      blobUrl: tempUri || '',
      persistenceError: 'No se pudo guardar el audio en este dispositivo.',
    };
  }
}

/** Audio local de una grabación guardada, si sigue en el dispositivo. */
export function recordingFileUri(recording: { binaryStorage?: string | null; fileName?: string | null; id?: string }) {
  if (recording?.binaryStorage !== 'file') return null;
  try {
    const file = fileIn('planner', recording.fileName || recordingFileName(String(recording.id)));
    return file.exists ? file.uri : null;
  } catch {
    return null;
  }
}

export function deleteRecordingFile(recording: { fileName?: string | null; id?: string }) {
  return deleteFile('planner', recording.fileName || recordingFileName(String(recording.id)));
}

/** Completa blobUrl/estado de las grabaciones cuyo audio está en este iPhone. */
export function hydrateFileRecordings<T extends { recordings?: any[] }>(state: T): T {
  if (!state?.recordings?.length) return state;
  let changed = false;
  const recordings = state.recordings.map(recording => {
    if (recording?.binaryStorage !== 'file' || recording.blobUrl) return recording;
    const uri = recordingFileUri(recording);
    if (!uri) return recording;
    changed = true;
    return { ...recording, blobUrl: uri, status: 'saved', persistenceError: null };
  });
  return changed ? { ...state, recordings } : state;
}

interface Running {
  id: string;
  context: RecordingContext;
  createdAt: number;
  accumulatedMs: number;
  resumedAt: number | null;
  segments: Array<{ startedAt: number; endedAt: number }>;
}

/**
 * Un solo grabador por reunión abierta. La interfaz imita la de la web para que
 * el orquestador (planner-context) siga el mismo flujo.
 */
export function useMeetingRecorder() {
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [status, setStatusState] = useState<RecordingStatus>(RECORDING_STATUS.IDLE);
  const statusRef = useRef<RecordingStatus>(RECORDING_STATUS.IDLE);
  const running = useRef<Running | null>(null);

  const setStatus = useCallback((next: RecordingStatus) => {
    statusRef.current = next;
    setStatusState(next);
  }, []);

  const begin = useCallback(async (context: RecordingContext, startPaused = false) => {
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true, allowsBackgroundRecording: true });
    await recorder.prepareToRecordAsync();
    const now = Date.now();
    running.current = {
      id: createRecordingId(now),
      context: { ...context, recordingName: context.pointTitle || context.blockTitle },
      createdAt: now,
      accumulatedMs: 0,
      resumedAt: startPaused ? null : now,
      segments: [],
    };
    if (!startPaused) recorder.record();
    setStatus(startPaused ? RECORDING_STATUS.PAUSED : RECORDING_STATUS.RECORDING);
  }, [recorder, setStatus]);

  const stopCurrent = useCallback(async (): Promise<RecordingEntity | null> => {
    const current = running.current;
    if (!current) return null;
    const now = Date.now();
    if (current.resumedAt) {
      current.accumulatedMs += now - current.resumedAt;
      current.segments.push({ startedAt: current.resumedAt, endedAt: now });
      current.resumedAt = null;
    }
    running.current = null;
    try {
      await recorder.stop();
    } catch {
      // El archivo puede existir aunque stop() falle (interrupción del sistema).
    }
    const name = current.context.pointTitle || current.context.blockTitle || 'Grabación';
    return {
      ...current.context,
      id: current.id,
      name,
      durationMs: current.accumulatedMs,
      createdAt: current.createdAt,
      mimeType: 'audio/mp4',
      sourcesLabel: 'Micrófono',
      segmentsCount: Math.max(1, current.segments.length),
      segments: current.segments,
      tempUri: recorder.uri,
    };
  }, [recorder]);

  /** Pide permiso del micrófono. Lanza Error con un mensaje para la persona. */
  const prepare = useCallback(async () => {
    const permission = await requestRecordingPermissionsAsync();
    if (!permission.granted) throw new Error(MICROPHONE_DENIED);
  }, []);

  const startRecording = useCallback(async (context: RecordingContext) => {
    if (running.current) return;
    setStatus(RECORDING_STATUS.STARTING);
    try {
      await prepare();
      await begin(context);
    } catch (error) {
      running.current = null;
      setStatus(RECORDING_STATUS.ERROR);
      setStatus(RECORDING_STATUS.IDLE);
      throw error;
    }
  }, [begin, prepare, setStatus]);

  const pauseRecording = useCallback(() => {
    const current = running.current;
    if (!current || !current.resumedAt) return;
    recorder.pause();
    const now = Date.now();
    current.accumulatedMs += now - current.resumedAt;
    current.segments.push({ startedAt: current.resumedAt, endedAt: now });
    current.resumedAt = null;
    setStatus(RECORDING_STATUS.PAUSED);
  }, [recorder, setStatus]);

  const resumeRecording = useCallback(() => {
    const current = running.current;
    if (!current || current.resumedAt) return;
    recorder.record();
    current.resumedAt = Date.now();
    setStatus(RECORDING_STATUS.RECORDING);
  }, [recorder, setStatus]);

  const finalizeRecording = useCallback(async () => {
    if (!running.current) return null;
    setStatus(RECORDING_STATUS.FINALIZING);
    const entity = await stopCurrent();
    setStatus(entity ? RECORDING_STATUS.FINALIZED : RECORDING_STATUS.IDLE);
    setStatus(RECORDING_STATUS.IDLE);
    return entity;
  }, [setStatus, stopCurrent]);

  /** Cierra la parte actual y sigue grabando en el nuevo tema/bloque (pausa breve del micrófono). */
  const rolloverRecording = useCallback((next: RecordingContext & { startPaused?: boolean }) => {
    const previous = (async () => {
      const entity = await stopCurrent();
      try {
        await begin(next, Boolean(next.startPaused));
      } catch {
        setStatus(RECORDING_STATUS.IDLE);
      }
      return entity;
    })();
    return previous;
  }, [begin, setStatus, stopCurrent]);

  const discardRecording = useCallback((entity?: { tempUri?: string | null } | null) => {
    try {
      if (entity?.tempUri) new File(entity.tempUri).delete();
    } catch {
      // Ya no existe.
    }
    setStatus(RECORDING_STATUS.IDLE);
  }, [setStatus]);

  return useMemo(() => ({
    status,
    getStatus: () => statusRef.current,
    isActive: () => Boolean(running.current) || statusRef.current === RECORDING_STATUS.STARTING || statusRef.current === RECORDING_STATUS.FINALIZING,
    isRecording: () => Boolean(running.current?.resumedAt),
    isPaused: () => Boolean(running.current && !running.current.resumedAt),
    getElapsedRecordingMs: (now = Date.now()) => {
      const current = running.current;
      if (!current) return 0;
      return current.accumulatedMs + (current.resumedAt ? now - current.resumedAt : 0);
    },
    getCurrentContext: () => running.current?.context || null,
    prepare,
    startRecording,
    pauseRecording,
    resumeRecording,
    finalizeRecording,
    rolloverRecording,
    discardRecording,
  }), [status, prepare, startRecording, pauseRecording, resumeRecording, finalizeRecording, rolloverRecording, discardRecording]);
}

export type MeetingRecorder = ReturnType<typeof useMeetingRecorder>;
