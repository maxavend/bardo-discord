import test from 'node:test';
import assert from 'node:assert/strict';
import {microphoneConstraints, readSignal, describeSignal, readSoundSettings, saveSoundSettings} from '../activity-app/src/voice/sound-settings.js';

test('sound preferences survive reload per account and validate stale values', () => {
  const storage = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', {configurable: true, value: {
    setItem: (key, value) => storage.set(key, value), getItem: key => storage.get(key),
  }});
  try {
    const original = readSoundSettings('a');
    assert.equal(original.audioBitsPerSecond, 128000);
    assert.equal(saveSoundSettings('a', {...original, noiseSuppression: false, audioBitsPerSecond: 64000, deviceId: 'headset'}), true);
    assert.deepEqual(readSoundSettings('b'), original);
    assert.equal(readSoundSettings('a').audioBitsPerSecond, 64000);
    assert.deepEqual(microphoneConstraints(readSoundSettings('a'), {noiseSuppression: true}), {
      deviceId: {exact: 'headset'}, noiseSuppression: false,
    });
    storage.set('bardo-sound-settings-v1:b', '{"deviceId":72,"autoGainControl":"true","audioBitsPerSecond":0}');
    assert.deepEqual(readSoundSettings('b'), original);
    storage.set('bardo-sound-settings-v1:b', 'broken');
    assert.deepEqual(readSoundSettings('b'), original);
  } finally {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  }
});

test('signal analysis distinguishes silence, low volume, voice and near-clipping transients', () => {
  assert.equal(describeSignal(readSignal([0, 0])), 'Sin señal apreciable');
  assert.equal(readSignal([]).level, 0);
  assert.equal(describeSignal(readSignal([0.005, -0.005])), 'Nivel bajo');
  assert.equal(describeSignal(readSignal([-0.2, 0.2])), 'Nivel adecuado');
  const transient = Array(64).fill(0.05);
  transient[31] = -0.99;
  assert.equal(describeSignal(readSignal(transient)), 'Al límite');
  const atHalf = readSignal([-0.5, 0.5]);
  assert.ok(Math.abs(atHalf.db + 6.0206) < 0.001);
  assert.ok(atHalf.level < 1 && atHalf.level > 0.8);
});
