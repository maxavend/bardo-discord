// Audio decodificado en JS (Float32Array por canal), con la forma de AudioBuffer
// que esperan audio-timeline.js y audio-excerpt.js de la web. Las ediciones
// (recortar, quitar, reemplazar, omitir silencios) corren sobre estos búferes
// con el código de la web sin cambios; solo la escucha copia a un AudioBuffer
// nativo de react-native-audio-api. El WAV se escribe como bytes (16 bits PCM),
// con la misma cabecera que audioBufferToWav. EQUIPO: voice.
import type { PcmLike } from './model';

export class PcmBuffer implements PcmLike {
  readonly length: number;
  readonly sampleRate: number;
  readonly numberOfChannels: number;
  readonly duration: number;
  readonly channels: Float32Array[];

  constructor(channels: Float32Array[], sampleRate: number) {
    this.channels = channels;
    this.numberOfChannels = channels.length;
    this.length = channels[0]?.length ?? 0;
    this.sampleRate = sampleRate;
    this.duration = this.length / sampleRate;
  }

  getChannelData(channel: number) {
    return this.channels[channel];
  }
}

/** Contexto mínimo para joinAudio / replaceAudioRange (solo createBuffer). */
export const pcmContext = {
  createBuffer(numberOfChannels: number, length: number, sampleRate: number) {
    return new PcmBuffer(Array.from({ length: numberOfChannels }, () => new Float32Array(length)), sampleRate);
  },
};

/** Copia cualquier búfer con getChannelData a JS (no depende de vistas vivas nativas). */
export function toPcm(buffer: PcmLike): PcmBuffer {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, channel) => new Float32Array(buffer.getChannelData(channel)));
  return new PcmBuffer(channels, buffer.sampleRate);
}

function writeString(view: DataView, offset: number, text: string) {
  for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
}

/** audioBufferToWav de la web, devolviendo bytes. */
export function pcmToWavBytes(buffer: Pick<PcmLike, 'length' | 'sampleRate' | 'numberOfChannels' | 'getChannelData'>): Uint8Array {
  const numChannels = buffer.numberOfChannels;
  const blockAlign = numChannels * 2;
  const dataSize = buffer.length * blockAlign;
  const bytes = new Uint8Array(44 + dataSize);
  const view = new DataView(bytes.buffer);
  writeString(view, 0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeString(view, 8, 'WAVE');
  writeString(view, 12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, 16, true);
  writeString(view, 36, 'data');
  view.setUint32(40, dataSize, true);
  const channels = Array.from({ length: numChannels }, (_, c) => buffer.getChannelData(c));
  let offset = 44;
  for (let i = 0; i < buffer.length; i++) {
    for (let c = 0; c < numChannels; c++) {
      const sample = Math.max(-1, Math.min(1, channels[c][i]));
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return bytes;
}

/** createAudioExcerpt de audio-excerpt.js: codifica solo [startSec, endSec]. */
export function createAudioExcerpt(buffer: PcmLike, startSec: number, endSec: number) {
  if (!Number.isFinite(startSec) || !Number.isFinite(endSec) || startSec < 0 || endSec > buffer.duration + 1e-9) {
    throw new RangeError('La selección queda fuera de la nota.');
  }
  const start = Math.round(startSec * buffer.sampleRate);
  const end = Math.min(buffer.length, Math.round(endSec * buffer.sampleRate));
  if (end <= start) throw new RangeError('El fin debe ser posterior al inicio.');
  const bytes = pcmToWavBytes({
    length: end - start,
    sampleRate: buffer.sampleRate,
    numberOfChannels: buffer.numberOfChannels,
    getChannelData: channel => buffer.getChannelData(channel).subarray(start, end),
  });
  return { bytes, mimeType: 'audio/wav', durationMs: ((end - start) * 1000) / buffer.sampleRate };
}

/** Tono de 440 Hz con envolvente (createSynthesizedAudioBlob), para el modo demo. */
export function synthesizedWavBytes(durationMs = 3000, sampleRate = 8000, frequency = 440): Uint8Array {
  const length = Math.floor((durationMs / 1000) * sampleRate);
  const data = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const t = i / sampleRate;
    const envelope = Math.sin(Math.min(1, Math.max(0, (i / length) * Math.PI)));
    // Un poco de «habla»: ráfagas de 0,6 s separadas por silencios cortos.
    const syllable = Math.floor(t / 0.6) % 4 === 3 ? 0 : 1;
    data[i] = Math.sin(2 * Math.PI * frequency * t) * 0.25 * envelope * syllable;
  }
  return pcmToWavBytes(new PcmBuffer([data], sampleRate));
}
