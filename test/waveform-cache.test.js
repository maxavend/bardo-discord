import test from 'node:test';
import assert from 'node:assert/strict';
import {loadWaveform, forgetWaveform} from '../activity-app/src/voice/waveform-cache.js';

const note = {id: 'audio', user: 'owner', scope: 'channel', revision: 1};
const visible = () => true;

test('la onda se calcula una vez por revisión, cuenta y espacio, y se invalida al borrar', async () => {
  let calls = 0;
  const load = (changes = {}) => loadWaveform({...note, ...changes}, visible, async () => [++calls]);
  assert.deepEqual(await Promise.all([load(), load()]), [[1], [1]]);
  assert.deepEqual(await load({revision: 2}), [2]);
  assert.deepEqual(await load({user: 'another'}), [3]);
  assert.deepEqual(await load({scope: 'private'}), [4]);
  forgetWaveform('owner', 'audio');
  assert.deepEqual(await load({scope: 'private'}), [5]);
  assert.deepEqual(await load({user: 'another'}), [3]);
  for (let i = 0; i < 64; i++) await load({id: String(i)});
  assert.deepEqual(await load({scope: 'private'}), [70]);
});

test('la cola descarta reproductores desconectados y continúa después de un error', async () => {
  const pending = Promise.withResolvers();
  const first = loadWaveform({...note, id: 'one'}, visible, () => pending.promise);
  let connected = true;
  const second = loadWaveform({...note, id: 'two'}, () => connected, () => assert.fail('no debe decodificar'));
  await Promise.resolve();
  connected = false;
  forgetWaveform('owner', 'one');
  pending.resolve([1]);
  assert.equal(await first, undefined);
  assert.equal(await second, undefined);
  await assert.rejects(loadWaveform(note, visible, () => { throw Error('invalid'); }), /invalid/);
  assert.deepEqual(await loadWaveform(note, visible, () => [2]), [2]);
});
