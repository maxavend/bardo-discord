import test from 'node:test';
import assert from 'node:assert/strict';
import {joinAudio, replaceAudioRange, speechRanges, timelineRange} from '../activity-app/src/voice/audio-timeline.js';

const context = {
  createBuffer(channels, length, sampleRate) {
    const planes = Array.from({length: channels}, () => new Float32Array(length));
    return {length, sampleRate, numberOfChannels: channels, duration: length / sampleRate, getChannelData: index => planes[index]};
  },
};

test('conserva el ritmo de las pausas cortas y detecta silencios en todos los canales', () => {
  const audio = context.createBuffer(2, 3200, 1000);
  audio.getChannelData(0).fill(0.2, 200, 800);
  audio.getChannelData(1).fill(0.2, 1100, 1400);
  audio.getChannelData(0).fill(0.2, 2200, 2500);
  const ranges = speechRanges(audio);
  assert.deepEqual(ranges, [[0, 1500], [2100, 2600]]);
  const shortened = joinAudio(context, audio, ranges.map(([start, end]) => ({source: audio, start, end})));
  assert.equal(shortened.length, 2000);
  assert.equal(shortened.getChannelData(0)[1650], audio.getChannelData(0)[2250]);
  assert.equal(shortened.getChannelData(1)[1200], audio.getChannelData(1)[1200]);
  assert.deepEqual(speechRanges(context.createBuffer(1, 1000, 1000)), []);
});

test('corta o reemplaza solamente los fotogramas seleccionados y conserva los canales', () => {
  const audio = context.createBuffer(2, 100, 1000);
  audio.getChannelData(0).fill(0.25);
  audio.getChannelData(1).fill(0.5);
  const [from, to] = timelineRange(audio, 0.02, 0.06);
  const shortened = replaceAudioRange(context, audio, from, to);
  assert.equal(shortened.length, 60);
  assert.equal(shortened.getChannelData(1)[40], 0.5);
  const replacement = context.createBuffer(1, 10, 1000);
  replacement.getChannelData(0).fill(0.75);
  const edited = replaceAudioRange(context, audio, from, to, replacement);
  assert.equal(edited.length, 70);
  assert.equal(edited.getChannelData(0)[25], 0.75);
  assert.equal(edited.getChannelData(1)[25], 0.75);
  assert.equal(audio.getChannelData(1)[25], 0.5);
  assert.throws(() => replaceAudioRange(context, audio, 0, audio.length), /al menos una parte/);
});
