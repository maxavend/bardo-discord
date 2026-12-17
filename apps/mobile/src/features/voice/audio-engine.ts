// Motor de audio de Notas de voz, con un solo dueño de la AVAudioSession.
//
// - expo-audio es el dueño de la sesión: categoría y modo con setAudioModeAsync,
//   activación con setIsAudioActiveAsync. También reproduce (AVPlayer) y graba
//   (AVAudioRecorder).
// - react-native-audio-api decodifica, calcula la forma de onda y reproduce la
//   selección del editor (AudioContext). Su gestión de sesión se desactiva
//   (AudioManager.disableSessionManagement) para que nunca cambie la categoría
//   que dejó expo-audio.
// - Mientras hay una grabación activa la sesión queda en playAndRecord; pedir
//   modo de reproducción en ese momento no hace nada (setAudioModeAsync con
//   allowsRecording:false detendría la grabación).
// EQUIPO: voice.
import { getRecordingPermissionsAsync, requestRecordingPermissionsAsync, setAudioModeAsync, setIsAudioActiveAsync } from 'expo-audio';
import { AudioContext, AudioManager, decodeAudioData, getAudioDuration, type AudioBufferSourceNode } from 'react-native-audio-api';
import { Linking } from 'react-native';

import { PcmBuffer, toPcm } from './pcm';
import { waveformPeaks, type PcmLike } from './model';

type SessionMode = 'playback' | 'record';
let mode: SessionMode | null = null;
let recordingHolds = 0;
let managementClaimed = false;
let pending: Promise<void> = Promise.resolve();

function claimSession() {
  if (managementClaimed) return;
  managementClaimed = true;
  try {
    AudioManager.disableSessionManagement();
  } catch {
    // Sin módulo nativo (pruebas): nada que ceder.
  }
}

function configure(next: SessionMode) {
  pending = pending.catch(() => {}).then(async () => {
    if (mode === next) return;
    await setAudioModeAsync({
      playsInSilentMode: true,
      interruptionMode: 'doNotMix',
      allowsRecording: next === 'record',
      shouldPlayInBackground: next === 'record',
      allowsBackgroundRecording: next === 'record',
      shouldRouteThroughEarpiece: false,
    });
    mode = next;
  });
  return pending;
}

/** Sesión lista para reproducir (no toca la sesión si hay una grabación activa). */
export async function preparePlayback() {
  claimSession();
  if (recordingHolds > 0) return;
  await configure('playback');
}

/** Sesión lista para grabar. Devuelve la función que libera la grabación. */
export async function prepareRecording() {
  claimSession();
  recordingHolds++;
  try {
    await configure('record');
    await setIsAudioActiveAsync(true);
  } catch (error) {
    recordingHolds = Math.max(0, recordingHolds - 1);
    throw error;
  }
  let released = false;
  return () => {
    if (released) return;
    released = true;
    recordingHolds = Math.max(0, recordingHolds - 1);
  };
}

export function isRecordingSessionHeld() {
  return recordingHolds > 0;
}

// --- Permiso del micrófono ----------------------------------------------------

export const MIC_PERMISSION_DENIED = 'Bardo no tiene permiso para usar tu micrófono. Ábrelo en Ajustes → Bardo → Micrófono y vuelve a intentarlo.';

export class MicrophoneError extends Error {
  source = 'microphone' as const;
  constructor(message: string, readonly canOpenSettings = false) {
    super(message);
    this.name = 'MicrophoneError';
  }
}

/** Pide el micrófono; lanza MicrophoneError con la copia en español si se niega. */
export async function ensureMicrophone() {
  let status = await getRecordingPermissionsAsync().catch(() => null);
  if (!status?.granted && status?.canAskAgain !== false) status = await requestRecordingPermissionsAsync().catch(() => null);
  if (!status?.granted) throw new MicrophoneError(MIC_PERMISSION_DENIED, true);
}

export function openMicrophoneSettings() {
  return Linking.openSettings().catch(() => {});
}

/** iOS siempre puede grabar con el micrófono (sin audio del sistema ni de pestañas). */
export function canRecordAudio() {
  return true;
}

// --- Decodificación -----------------------------------------------------------

/** Decodifica un archivo a PCM en JS. `sampleRate` opcional (8 kHz para la onda). */
export async function decodeFile(uri: string, sampleRate?: number): Promise<PcmBuffer> {
  const buffer = await decodeAudioData(uri, sampleRate);
  return toPcm(buffer as unknown as PcmLike);
}

/** Picos de la forma de onda (96 barras a 8 kHz como la web). */
export async function filePeaks(uri: string, bars = 96) {
  const buffer = await decodeAudioData(uri, 8000);
  return waveformPeaks(buffer as unknown as PcmLike, bars);
}

/** Duración real en ms (para recuperar grabaciones interrumpidas). */
export async function fileDurationMs(uri: string) {
  try {
    const seconds = await getAudioDuration(uri);
    if (Number.isFinite(seconds) && seconds > 0) return seconds * 1000;
  } catch {
    // Formatos sin cabecera de duración: decodificar.
  }
  const buffer = await decodeAudioData(uri, 8000);
  return buffer.duration * 1000;
}

// --- Escucha de la selección del editor --------------------------------------

export interface PreviewHandle {
  /** Segundos de escucha desde que empezó (más el desplazamiento inicial). */
  elapsed(): number;
  stop(): void;
}

let previewContext: AudioContext | null = null;

function context() {
  claimSession();
  if (!previewContext || previewContext.state === 'closed') previewContext = new AudioContext();
  return previewContext;
}

/**
 * Reproduce `buffer` desde `offset` durante `duration` segundos. `onEnded` se
 * llama solo si termina sola (no al detenerla).
 */
export async function startPreview(buffer: PcmLike, offset: number, duration: number, onEnded: () => void): Promise<PreviewHandle> {
  await preparePlayback();
  await setIsAudioActiveAsync(true).catch(() => {});
  const ctx = context();
  const native = ctx.createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate);
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    native.copyToChannel(buffer.getChannelData(channel) as Float32Array<ArrayBuffer>, channel);
  }
  const source: AudioBufferSourceNode = ctx.createBufferSource();
  source.buffer = native;
  source.connect(ctx.destination);
  let stopped = false;
  source.onended = () => {
    if (stopped) return;
    stopped = true;
    source.disconnect();
    onEnded();
  };
  const startedAt = ctx.currentTime;
  source.start(startedAt, offset, duration);
  await ctx.resume().catch(() => {});
  return {
    elapsed: () => Math.max(0, ctx.currentTime - startedAt + offset),
    stop: () => {
      if (stopped) return;
      stopped = true;
      source.onended = null;
      try {
        source.stop();
      } catch {
        // Ya terminó.
      }
      source.disconnect();
    },
  };
}

/** Libera el AudioContext del editor (al cerrar el editor). */
export function releasePreview() {
  const ctx = previewContext;
  previewContext = null;
  if (ctx && ctx.state !== 'closed') void ctx.close().catch(() => {});
}
