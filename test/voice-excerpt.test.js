import test from 'node:test';
import assert from 'node:assert/strict';
import {createAudioExcerpt, waveformPeaks} from '../activity-app/src/voice/audio-excerpt.js';

const channels = [
  Float32Array.from([0, 0.5, -0.5, 1, 0.25, 0, 0, 0]),
  Float32Array.from([1, 0, 1, -1, -0.25, 0, 0, 0]),
];
const buffer = {
  length: 8, sampleRate: 8, duration: 1, numberOfChannels: channels.length,
  getChannelData: channel => channels[channel],
};

test('el extracto conserva solamente las muestras elegidas de ambos canales en un WAV válido', async () => {
  const {blob, durationMs} = createAudioExcerpt(buffer, 0.25, 0.625);
  assert.equal(durationMs, 375);
  assert.equal(blob.type, 'audio/wav');
  const wav = new DataView(await blob.arrayBuffer());
  assert.equal(wav.byteLength, 44 + 12);
  assert.equal(wav.getUint16(22, true), 2);
  assert.equal(wav.getUint32(24, true), 8);
  assert.equal(wav.getUint32(40, true), 12);
  assert.deepEqual(Array.from({length: 6}, (_, i) => wav.getInt16(44 + i * 2, true)), [-16384, 32767, 32767, -32768, 8191, -8192]);
  assert.equal(channels[0][0], 0);
});

test('rangos vacíos, invertidos, inválidos o fuera del audio no producen archivos', () => {
  for (const range of [[0.5, 0.4], [0.5, 0.5], [0, 0.01], [NaN, 1], [0, Infinity], [-1, 0.5], [0.5, 1.1]]) {
    assert.throws(() => createAudioExcerpt(buffer, ...range), RangeError);
  }
});

test('la forma de onda incluye todos los canales y conserva el silencio', () => {
  assert.deepEqual(waveformPeaks(buffer, 4), [1, 1, 0.25, 0]);
});
