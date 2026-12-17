// Grabación de notas de voz (PersonalRecorder.jsx + recording-controller.js +
// audio-sources.js de la web) sobre expo-audio (AVAudioRecorder), el dueño de la
// sesión de audio. Vive fuera de React: la grabación sigue aunque cambies de
// pestaña o la pantalla se desmonte.
//
// - El archivo se escribe como AAC en contenedor ADTS (.aac): si la app se
//   cierra a mitad, lo grabado sigue siendo reproducible y se recupera como
//   «Nota de voz (recuperada)», igual que los fragmentos de IndexedDB en la web.
// - iOS no captura audio del sistema ni de pestañas: la única fuente es el
//   micrófono (supportsSystem = false en la web).
// EQUIPO: voice.
import { AudioModule, AudioQuality, IOSOutputFormat } from 'expo-audio';
import type { AudioRecorder, RecorderState, RecordingOptions } from 'expo-audio';
import { randomUUID } from 'expo-crypto';

import { ensureMicrophone, prepareRecording, MicrophoneError } from './audio-engine';
import { newNoteId, signalFromMetering, type Signal } from './model';
import { fileSystem } from './storage';

function createRecorder(audio: typeof AudioModule, options: Partial<RecordingOptions>) {
  return new audio.AudioRecorder(options);
}

export const RECORDING_STATUS = {
  IDLE: 'idle',
  STARTING: 'starting',
  RECORDING: 'recording',
  PAUSED: 'paused',
  FINALIZING: 'finalizing',
} as const;
export type RecordingStatus = (typeof RECORDING_STATUS)[keyof typeof RECORDING_STATUS];

export interface SoundPreferences {
  deviceId: string;
  audioBitsPerSecond: number;
  echoCancellation?: boolean;
  noiseSuppression?: boolean;
  autoGainControl?: boolean;
}

export interface CaptureInput {
  id: 'microphone';
  label: string;
  signal(): Signal;
}

/** Equivalente de prepareAudioCapture: el micrófono abierto, con medidor, antes de grabar. */
export interface Capture {
  inputs: CaptureInput[];
  preferences: SoundPreferences;
  /** Llamado si el micrófono deja de estar disponible mientras está preparado. */
  onEnded(listener: () => void): () => void;
  close(): void;
}

const FORMATS = [
  { extension: '.aac', mimeType: 'audio/aac' },
  { extension: '.m4a', mimeType: 'audio/mp4' },
] as const;

function recordingOptions(preferences: SoundPreferences, extension: string, fileName: string, directory: 'document' | 'cache') {
  // Forma plana que espera AudioModule.AudioRecorder en iOS (createRecordingOptions de expo-audio).
  return {
    extension,
    sampleRate: 44100,
    numberOfChannels: 1,
    bitRate: preferences.audioBitsPerSecond || 128000,
    isMeteringEnabled: true,
    directory,
    fileName,
    outputFormat: IOSOutputFormat.MPEG4AAC,
    audioQuality: AudioQuality.HIGH,
  } as unknown as Partial<RecordingOptions>;
}

async function openRecorder(preferences: SoundPreferences, fileName: string, directory: 'document' | 'cache') {
  let lastError: unknown = null;
  for (const format of FORMATS) {
    const recorder: AudioRecorder = createRecorder(AudioModule, recordingOptions(preferences, format.extension, fileName, directory));
    try {
      await recorder.prepareToRecordAsync();
      if (preferences.deviceId) {
        try {
          recorder.setInput(preferences.deviceId);
        } catch {
          throw new MicrophoneError('El micrófono elegido ya no está disponible. Elige otra entrada en los ajustes de sonido.');
        }
      }
      return { recorder, mimeType: format.mimeType };
    } catch (error) {
      lastError = error;
      try {
        recorder.release();
      } catch {
        // Nada que liberar.
      }
      if (error instanceof MicrophoneError) throw error;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('No se pudo usar el micrófono.');
}

function status(recorder: AudioRecorder | null): RecorderState | null {
  try {
    return recorder?.getStatus() ?? null;
  } catch {
    return null;
  }
}

let captureInUse = false;

/**
 * Abre el micrófono y empieza a medir (AVAudioRecorder solo mide mientras
 * graba, así que el medidor usa una toma de prueba en caché que se descarta).
 */
export async function prepareAudioCapture(preferences: SoundPreferences): Promise<Capture> {
  if (captureInUse) throw new MicrophoneError('Tu micrófono está ocupado por otra aplicación o no responde. Cierra esa aplicación o vuelve a conectar el micrófono e inténtalo de nuevo.');
  captureInUse = true;
  let release: (() => void) | null = null;
  try {
    await ensureMicrophone();
    release = await prepareRecording();
    const { recorder } = await openRecorder(preferences, `monitor-${randomUUID()}`, 'cache');
    recorder.record();
    let closed = false;
    const endedListeners = new Set<() => void>();
    let misses = 0;
    const watch = setInterval(() => {
      const state = status(recorder);
      misses = state?.isRecording ? 0 : misses + 1;
      if (misses >= 4) endedListeners.forEach(listener => listener());
    }, 250);
    const capture: Capture = {
      preferences,
      inputs: [{ id: 'microphone', label: 'Micrófono', signal: () => signalFromMetering(status(recorder)?.metering) }],
      onEnded(listener) {
        endedListeners.add(listener);
        return () => endedListeners.delete(listener);
      },
      close() {
        if (closed) return;
        closed = true;
        clearInterval(watch);
        captureInUse = false;
        void recorder.stop().catch(() => {}).finally(() => {
          const uri = recorder.uri;
          try {
            recorder.release();
          } catch {
            // Ya liberado.
          }
          if (uri) fileSystem.removeUri(uri);
          release?.();
        });
      },
    };
    return capture;
  } catch (error) {
    captureInUse = false;
    release?.();
    if (error instanceof MicrophoneError) throw error;
    throw new MicrophoneError('Tu micrófono está ocupado por otra aplicación o no responde. Cierra esa aplicación o vuelve a conectar el micrófono e inténtalo de nuevo.');
  }
}

/** Grabación terminada, lista para revisar. */
export interface RecordingEntity {
  id: string;
  name: string;
  blockTitle: string;
  durationMs: number;
  createdAt: number;
  startedAt: number;
  sourcesLabel: string;
  mimeType: string;
  fileSize: number;
  uri: string;
  interrupted?: boolean;
  interruptionReason?: string;
}

export interface ActiveMeta {
  id: string;
  uri: string;
  mimeType: string;
  blockTitle: string;
  sourcesLabel: string;
  startedAt: number;
}

interface ControllerOptions {
  onStatusChange(status: RecordingStatus): void;
  /** La grabación terminó sola (interrupción, error del micrófono). */
  onAutoFinalized(recording: RecordingEntity | null): void;
  /** Persistir la grabación en curso para poder recuperarla. */
  onStarted(meta: ActiveMeta): void;
  sizeOf(uri: string): number;
}

/** Máquina de estados de recording-controller.js para una sola fuente. */
export class RecordingController {
  status: RecordingStatus = RECORDING_STATUS.IDLE;
  private recorder: AudioRecorder | null = null;
  private meta: ActiveMeta | null = null;
  private startTime = 0;
  private pausedAt = 0;
  private pausedTotal = 0;
  private watch: ReturnType<typeof setInterval> | null = null;
  private releaseSession: (() => void) | null = null;
  private misses = 0;

  constructor(private readonly options: ControllerOptions) {}

  private setStatus(next: RecordingStatus) {
    this.status = next;
    this.options.onStatusChange(next);
  }

  isActive() {
    return this.status !== RECORDING_STATUS.IDLE;
  }

  get sourcesLabel() {
    return this.meta?.sourcesLabel ?? '';
  }

  getElapsedRecordingMs(now = Date.now()) {
    if (!this.startTime) return 0;
    const pausing = this.pausedAt ? now - this.pausedAt : 0;
    return Math.max(0, now - this.startTime - this.pausedTotal - pausing);
  }

  signal(): Signal {
    return signalFromMetering(status(this.recorder)?.metering);
  }

  async startRecording(capture: Capture, blockTitle: string) {
    if (this.isActive()) throw new Error('Ya hay una grabación en curso.');
    this.setStatus(RECORDING_STATUS.STARTING);
    const preferences = capture.preferences;
    // Libera el medidor antes de abrir la grabación real.
    capture.close();
    try {
      this.releaseSession = await prepareRecording();
      const id = newNoteId(randomUUID);
      const { recorder, mimeType } = await openRecorder(preferences, id, 'document');
      this.recorder = recorder;
      recorder.record();
      this.startTime = Date.now();
      this.pausedAt = 0;
      this.pausedTotal = 0;
      this.misses = 0;
      this.meta = { id, uri: recorder.uri || '', mimeType, blockTitle, sourcesLabel: 'Micrófono', startedAt: this.startTime };
      this.options.onStarted(this.meta);
      this.watch = setInterval(() => this.check(), 250);
      this.setStatus(RECORDING_STATUS.RECORDING);
    } catch (error) {
      this.teardown();
      this.setStatus(RECORDING_STATUS.IDLE);
      throw error;
    }
  }

  /** Detecta interrupciones (llamada, Siri, micrófono desconectado) y termina la grabación. */
  private check() {
    if (this.status !== RECORDING_STATUS.RECORDING) return;
    const state = status(this.recorder);
    this.misses = state?.isRecording ? 0 : this.misses + 1;
    if (this.misses >= 4) {
      void this.finalizeRecording({ interrupted: true, interruptionReason: 'La grabación se detuvo de forma inesperada.' })
        .then(recording => this.options.onAutoFinalized(recording));
    }
  }

  pauseRecording() {
    if (this.status !== RECORDING_STATUS.RECORDING || !this.recorder) return;
    this.recorder.pause();
    this.pausedAt = Date.now();
    this.setStatus(RECORDING_STATUS.PAUSED);
  }

  resumeRecording() {
    if (this.status !== RECORDING_STATUS.PAUSED || !this.recorder) return;
    this.recorder.record();
    this.pausedTotal += Date.now() - this.pausedAt;
    this.pausedAt = 0;
    this.misses = 0;
    this.setStatus(RECORDING_STATUS.RECORDING);
  }

  async finalizeRecording(extra: { interrupted?: boolean; interruptionReason?: string } = {}): Promise<RecordingEntity | null> {
    if (!this.recorder || !this.meta || this.status === RECORDING_STATUS.FINALIZING || this.status === RECORDING_STATUS.IDLE) return null;
    const endTime = Date.now();
    const durationMs = this.getElapsedRecordingMs(endTime);
    this.setStatus(RECORDING_STATUS.FINALIZING);
    const recorder = this.recorder;
    const meta = this.meta;
    await Promise.race([
      recorder.stop().catch(() => {}),
      new Promise(resolve => setTimeout(resolve, 4000)),
    ]);
    const uri = recorder.uri || meta.uri;
    const fileSize = uri ? this.options.sizeOf(uri) : 0;
    this.teardown();
    this.setStatus(RECORDING_STATUS.IDLE);
    return {
      id: meta.id,
      name: meta.blockTitle,
      blockTitle: meta.blockTitle,
      durationMs,
      createdAt: endTime,
      startedAt: meta.startedAt,
      sourcesLabel: meta.sourcesLabel,
      mimeType: meta.mimeType,
      fileSize,
      uri,
      ...extra,
    };
  }

  private teardown() {
    if (this.watch) clearInterval(this.watch);
    this.watch = null;
    try {
      this.recorder?.release();
    } catch {
      // Ya liberado.
    }
    this.recorder = null;
    this.meta = null;
    this.startTime = 0;
    this.pausedAt = 0;
    this.pausedTotal = 0;
    this.releaseSession?.();
    this.releaseSession = null;
  }
}

/** Entradas disponibles del micrófono para «Micrófono de entrada» (sin grabar). */
export async function listInputs(): Promise<{ uid: string; name: string }[]> {
  try {
    const recorder: AudioRecorder = createRecorder(AudioModule, recordingOptions({ deviceId: '', audioBitsPerSecond: 64000 }, '.m4a', `inputs-${randomUUID()}`, 'cache'));
    try {
      await recorder.prepareToRecordAsync();
      return recorder.getAvailableInputs().map(input => ({ uid: input.uid, name: input.name }));
    } finally {
      const uri = recorder.uri;
      recorder.release();
      if (uri) fileSystem.removeUri(uri);
    }
  } catch {
    return [];
  }
}

/** Toma corta para la prueba de sonido (8 s): devuelve el archivo y la frecuencia de muestreo. */
export async function startTestRecording(preferences: SoundPreferences) {
  await ensureMicrophone();
  const release = await prepareRecording();
  try {
    const { recorder, mimeType } = await openRecorder(preferences, `prueba-${randomUUID()}`, 'cache');
    recorder.record();
    let input = 'Micrófono';
    try {
      input = (await recorder.getCurrentInput()).name || input;
    } catch {
      // Sin nombre de entrada.
    }
    return {
      mimeType,
      label: input,
      signal: () => signalFromMetering(status(recorder)?.metering),
      isRecording: () => Boolean(status(recorder)?.isRecording),
      async stop() {
        await Promise.race([recorder.stop().catch(() => {}), new Promise(resolve => setTimeout(resolve, 4000))]);
        const uri = recorder.uri;
        recorder.release();
        release();
        return uri;
      },
      cancel() {
        void recorder.stop().catch(() => {}).finally(() => {
          const uri = recorder.uri;
          recorder.release();
          release();
          if (uri) fileSystem.removeUri(uri);
        });
      },
    };
  } catch (error) {
    release();
    throw error;
  }
}
