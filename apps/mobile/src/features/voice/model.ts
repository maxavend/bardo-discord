// Lógica pura de Notas de voz (sin React ni módulos nativos), con la misma
// semántica que activity-app/src/voice/*. Lo que la web ya expone como módulo
// puro se importa tal cual de @bardo/shared; aquí viven los cálculos que en la
// web están dentro de componentes (VoiceLibrary.jsx, ExcerptEditor.jsx,
// SoundSettings.jsx). EQUIPO: voice.
import { formatMsToClock } from '@bardo/shared/planner/session-assistant-engine.js';
import { extensionForMimeType, sanitizeFileName } from '@bardo/shared/planner/audio-exporter.js';
import { waveformPeaks as sharedWaveformPeaks } from '@bardo/shared/voice/audio-excerpt.js';
import { describeSignal as sharedDescribeSignal } from '@bardo/shared/voice/sound-settings.js';

export interface ExcerptOf {
  id: string;
  name: string;
  startMs: number;
  endMs: number;
}

/** Metadatos de una nota (personal-notes de recording-storage.js). */
export interface VoiceNote {
  id: string;
  name: string;
  durationMs: number;
  createdAt: number;
  mimeType: string;
  fileSize?: number;
  sourcesLabel?: string;
  excerptOf?: ExcerptOf | null;
  cutPoints?: number[];
  recovered?: boolean;
}

/** Audio guardado en el dispositivo (reemplaza al Blob de la web). */
export interface AudioFile {
  uri: string;
  mimeType: string;
  size: number;
}

// --- Biblioteca (VoiceLibrary.jsx) ------------------------------------------

const dateFormat = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short', year: 'numeric' });
export const playbackSpeeds = [0.5, 0.75, 1, 1.25, 1.5, 2].map(value => ({ value, label: `${value}×` }));
export const newest = (a: VoiceNote, b: VoiceNote) => b.createdAt - a.createdAt;
/** Búsqueda sin tildes ni mayúsculas. Hermes no siempre trae \p{M}: se quitan los diacríticos combinantes. */
export const searchText = (value: unknown) =>
  String(value || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLocaleLowerCase('es');
export const displayDate = (value: number) => (Number.isFinite(value) ? dateFormat.format(value) : '');

export function filterNotes(notes: VoiceNote[], query: string) {
  const search = searchText(query.trim());
  return notes.filter(note => searchText(note.name).includes(search));
}

export function libraryContext(count: number | null | undefined) {
  return count ? `${count} ${count === 1 ? 'nota' : 'notas'} en este dispositivo` : 'Biblioteca de este dispositivo';
}

/** formatMsToClock de la web (mm:ss o h:mm:ss). */
export function formatClock(ms: number): string {
  return formatMsToClock(ms);
}

export { extensionForMimeType, sanitizeFileName };

export function downloadName(name: string, mimeType: string, fallback = 'Nota de voz') {
  return `${sanitizeFileName(name, fallback)}.${extensionForMimeType(mimeType)}`;
}

/** UTI de iOS para la hoja de compartir. */
export function utiForMimeType(mimeType: string) {
  const ext = extensionForMimeType(mimeType);
  return ({ wav: 'com.microsoft.waveform-audio', m4a: 'com.apple.m4a-audio', aac: 'public.aac-audio', mp3: 'public.mp3', aiff: 'public.aiff-audio', flac: 'org.xiph.flac' } as Record<string, string>)[ext] || 'public.audio';
}

// --- Importar audio (import-audio.js) ---------------------------------------

export const audioTypes: Record<string, string> = {
  wav: 'audio/wav', wave: 'audio/wav', mp3: 'audio/mpeg', m4a: 'audio/mp4',
  aac: 'audio/aac', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/opus',
  flac: 'audio/flac', aif: 'audio/aiff', aiff: 'audio/aiff', webm: 'audio/webm',
  wma: 'audio/x-ms-wma',
};
const audioAliases: Record<string, string> = {
  'audio/wave': 'audio/wav', 'audio/vnd.wave': 'audio/wav', 'audio/x-wav': 'audio/wav',
  'audio/x-flac': 'audio/flac', 'audio/x-m4a': 'audio/mp4', 'audio/x-aiff': 'audio/aiff',
  'audio/mp3': 'audio/mpeg',
};
/** Formatos que AVPlayer (expo-audio) reproduce; el resto se normaliza a WAV al importar. */
const iosPlayable = new Set(['audio/wav', 'audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/aiff', 'audio/flac']);

export const IMPORT_ERRORS = {
  notAudio: 'Elige un archivo de audio, por ejemplo WAV, MP3 o M4A.',
  empty: 'Este archivo está vacío.',
  unreadable: 'No se pudo leer el audio. Prueba con una versión WAV, MP3 o M4A del archivo.',
  silent: 'El archivo no contiene sonido reproducible.',
  save: 'No se pudo guardar este archivo. Revisa el espacio disponible y vuelve a intentarlo.',
} as const;

export interface ImportPlan {
  /** MIME con el que se guarda si se conserva el archivo original. */
  mimeType: string | null;
  /** true = decodificar y guardar como WAV. */
  convert: boolean;
  name: string;
}

/** Valida el archivo elegido como importAudioFile (antes de decodificar). Lanza con la copia de la web. */
export function planImport(file: { name?: string | null; mimeType?: string | null; size?: number | null }): ImportPlan {
  const fileName = String(file.name || '');
  const extension = (fileName.split('.').pop() || '').toLowerCase();
  const type = String(file.mimeType || '').toLowerCase().split(';')[0];
  const guessedType = Object.prototype.hasOwnProperty.call(audioTypes, extension) ? audioTypes[extension] : null;
  const videoWebm = type === 'video/webm' && extension === 'webm';
  if (!type.startsWith('audio/') && !videoWebm && !(guessedType && (!type || type === 'application/octet-stream'))) {
    throw new Error(IMPORT_ERRORS.notAudio);
  }
  if (file.size === 0) throw new Error(IMPORT_ERRORS.empty);
  const declared = audioAliases[type] || Object.values(audioTypes).find(value => value === type) || null;
  const mime = type.startsWith('audio/') ? declared : guessedType;
  const convert = videoWebm || !mime || !iosPlayable.has(mime);
  return {
    mimeType: convert ? null : mime,
    convert,
    name: fileName.replace(/\.[^.]+$/, '').trim().slice(0, 120) || 'Audio importado',
  };
}

// --- Forma de onda (audio-excerpt.js waveformPeaks) --------------------------

export interface PcmLike {
  length: number;
  sampleRate: number;
  numberOfChannels: number;
  duration: number;
  getChannelData(channel: number): Float32Array;
}

/** waveformPeaks de audio-excerpt.js (96 barras por defecto, normalizadas a 0…1). */
export function waveformPeaks(buffer: PcmLike, bars = 96): number[] {
  return sharedWaveformPeaks(buffer, bars);
}

/** Trazo de AudioWaveform.jsx: barras cada 4 unidades alrededor de y=24 (viewBox w × 48). */
export function waveformPath(peaks: number[], { center = 24, scale = 22, min = 0.8, step = 4 } = {}) {
  return peaks.map((peak, index) => {
    const height = Math.max(min, peak * scale);
    return `M${index * step + step / 2} ${center - height}v${2 * height}`;
  }).join('');
}

// --- Editor (ExcerptEditor.jsx) ----------------------------------------------

export function formatExcerptClock(tenths: number) {
  const minutes = Math.floor(tenths / 600);
  const wholeSeconds = String(Math.floor(tenths / 10) % 60).padStart(2, '0');
  return `${minutes}:${wholeSeconds},${tenths % 10}`;
}

export function timelineLabel(seconds: number) {
  return formatExcerptClock(Math.floor(seconds * 10)).split(',')[0];
}

/** Reloj grande del editor: «< 0:00,1» si la selección dura menos de 0,1 s. */
export function selectionClock(selectedSeconds: number, previewing: boolean, previewElapsed: number) {
  if (previewing) return formatExcerptClock(Math.floor(previewElapsed * 10));
  return selectedSeconds < 0.1 ? '< 0:00,1' : formatExcerptClock(Math.round(selectedSeconds * 10));
}

/** Marcas de la regla (1/2/5/10 × 10^n apuntando a duración/(4·zoom)). */
export function rulerTicks(duration: number, zoom: number) {
  if (!duration) return { spacing: 1, ticks: [] as number[] };
  const tickGoal = duration / (4 * zoom);
  const tickUnit = 10 ** Math.floor(Math.log10(Math.max(1, tickGoal)));
  const spacing = ([1, 2, 5, 10].find(step => step * tickUnit >= tickGoal) || 10) * tickUnit;
  const ticks = Array.from({ length: Math.ceil(duration / spacing) }, (_, index) => index * spacing)
    .filter(tick => tick === 0 || duration - tick > spacing * 0.75);
  return { spacing, ticks };
}

export type Range = [number, number];

/** Tramos audibles dentro de [first, last] (frames). Sin «Omitir silencios», el tramo completo. */
export function audibleRanges(first: number, last: number, keep: Range[] | null): Range[] {
  const ranges = keep?.map(([from, to]) => [Math.max(first, from), Math.min(last, to)] as Range).filter(([from, to]) => to > from);
  return ranges?.length ? ranges : [[first, last]];
}

export function rangesSeconds(ranges: Range[], sampleRate: number) {
  return ranges.reduce((length, [from, to]) => length + to - from, 0) / sampleRate;
}

/** Tiempo de la onda que corresponde a `elapsed` segundos de escucha (saltando silencios). */
export function timeOnWave(elapsed: number, opts: { startSec: number; endSec: number; sampleRate: number; ranges: Range[] | null }) {
  if (!opts.ranges) return opts.startSec + elapsed;
  let frames = elapsed * opts.sampleRate;
  for (const [from, to] of opts.ranges) {
    if (frames < to - from) return (from + frames) / opts.sampleRate;
    frames -= to - from;
  }
  return opts.endSec;
}

/** Desplazamiento (s) dentro de la escucha unida que corresponde a `from` en la onda. */
export function offsetInRanges(from: number, ranges: Range[], sampleRate: number) {
  return ranges.reduce((frames, [start, end]) => frames + Math.max(0, Math.min(end, from * sampleRate) - start), 0) / sampleRate;
}

/** Marcas tras quitar o reemplazar [startSec, endSec] con `replacementDuration` segundos. */
export function spliceMarks(marks: number[], startSec: number, endSec: number, replacementDuration = 0) {
  return marks.filter(mark => mark < startSec || mark > endSec)
    .map(mark => (mark < startSec ? mark : mark - (endSec - startSec) + replacementDuration));
}

/** Marcas que quedan dentro del recorte, desplazadas al nuevo inicio. */
export function trimMarks(marks: number[], firstFrame: number, lastFrame: number, sampleRate: number) {
  const offset = firstFrame / sampleRate;
  return marks.filter(mark => mark > offset && mark < lastFrame / sampleRate).map(mark => mark - offset);
}

/** Puntos de corte del archivo guardado (remapeados a la salida unida). */
export function remapCutPoints(marks: number[], ranges: Range[], sampleRate: number) {
  let offset = 0;
  return ranges.flatMap(([from, to]) => {
    const points = marks.map(mark => Math.round(mark * sampleRate)).filter(frame => frame > from && frame < to)
      .map(frame => (offset + frame - from) / sampleRate);
    offset += to - from;
    return points;
  });
}

/** Tramo entre marcas que contiene `time` (toque sin arrastre cuando hay divisiones). */
export function segmentAt(marks: number[], time: number, duration: number): Range {
  let from = 0;
  for (const mark of marks) if (mark <= time) from = mark;
  const to = marks.find(mark => mark > time) ?? duration;
  return [from, to];
}

/** Punto de división redondeado al frame; null si no es válido. */
export function splitPoint(seconds: number, sampleRate: number, duration: number, marks: number[]) {
  const point = Math.round(seconds * sampleRate) / sampleRate;
  if (point <= 0 || point >= duration || marks.includes(point)) return null;
  return point;
}

/** Límite del historial: 1 si el audio decodificado supera 32 MB de float, si no 5. */
export function historyLimit(buffer: Pick<PcmLike, 'length' | 'numberOfChannels'>) {
  return buffer.length * buffer.numberOfChannels * 4 > 32 * 1024 * 1024 ? 1 : 5;
}

export const excerptName = (noteName: string) => `Extracto de ${noteName}`.slice(0, 120);
export const editedName = (noteName: string) => `Edición de ${noteName}`.slice(0, 120);

/** Tiempo (s, al ms) a partir de una x dentro de la pista con 14 pt de margen a cada lado. */
export function pointerTime(x: number, width: number, duration: number, inset = 14) {
  const point = Math.max(0, Math.min(1, (x - inset) / Math.max(1, width - 2 * inset)));
  return Math.min(duration, Number((point * duration).toFixed(3)));
}

// --- Ajustes de sonido (SoundSettings.jsx / SoundMeter.jsx) -----------------

export const TEST_SECONDS = 8;

export function testAdvice({ maxPeak, loudestDb }: { maxPeak: number; loudestDb: number }) {
  if (maxPeak >= 0.98) return 'La señal alcanzó el límite. Baja la ganancia o aléjate del micrófono y repite la prueba.';
  if (loudestDb < -55) return 'Apenas se detectó sonido. Comprueba que el micrófono esté activo y sea la entrada correcta.';
  if (loudestDb < -36) return 'La señal llegó baja. Acércate al micrófono y repite la prueba.';
  return 'La muestra tiene un nivel de voz adecuado. Escúchala para revisar el ruido o el eco.';
}

export interface Signal {
  db: number;
  peak: number;
  level: number;
}

/**
 * Señal a partir de la medición de AVAudioRecorder (potencia media en dBFS,
 * −160…0). No hay pico de muestra: se aproxima con la amplitud de la potencia
 * media, así «Al límite» aparece solo cuando la señal satura de verdad.
 */
export function signalFromMetering(metering: number | null | undefined): Signal {
  if (metering == null || !Number.isFinite(metering) || metering <= -160) return { db: -Infinity, peak: 0, level: 0 };
  const db = Math.min(0, metering);
  const peak = Math.min(1, 10 ** (db / 20) * Math.SQRT2);
  return { db, peak, level: Math.max(0, Math.min(1, (db + 60) / 60)) };
}

export function describeSignal(signal: Pick<Signal, 'db' | 'peak'>): string {
  return sharedDescribeSignal(signal);
}

export function meterText(signal: Signal) {
  return Number.isFinite(signal.db) ? `${Math.round(signal.db)} dBFS` : '−∞ dBFS';
}

/** Id nuevo `rec-<uuid>` como la web. */
export function newNoteId(uuid: () => string) {
  return `rec-${uuid()}`;
}
