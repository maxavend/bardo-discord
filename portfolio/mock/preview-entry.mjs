import {createRecordingStorage} from '../../activity-app/src/planner/recording-storage.js';
import {buildPreviewSeed, VOICE_NOTES} from './preview-data.mjs';

const seedKey = 'bardo.lumen-demo.seed.v1';
const audioKey = 'bardo.lumen-demo.audio.v1';
const anchor = Number(localStorage.getItem(seedKey)) || Date.now();
const {storage, globals} = buildPreviewSeed(anchor);

// The dedicated demo origin is the only place this entry point runs.
if (!localStorage.getItem(seedKey)) {
  for (const [key, value] of Object.entries(storage)) {
    if (localStorage.getItem(key) === null) {
      localStorage.setItem(key, typeof value === 'string' ? value : JSON.stringify(value));
    }
  }
  localStorage.setItem(seedKey, String(anchor));
}
Object.assign(window, globals);

if (!localStorage.getItem(audioKey)) {
  try {
    const account = globals.__BARDO_USER__.id;
    const recordings = createRecordingStorage(indexedDB, `personal:${account}`);
    const decoder = new OfflineAudioContext(1, 1, 44100);
    await Promise.all(VOICE_NOTES.map(async ({id, name}, index) => {
      const response = await fetch(`/__lumen-audio/${id}.mp3`);
      if (!response.ok) throw new Error(`No pudimos cargar ${name}.`);
      const blob = await response.blob();
      const audio = await decoder.decodeAudioData(await blob.arrayBuffer());
      await recordings.savePersonal({
        id, name, blob, durationMs: Math.round(audio.duration * 1000),
        sourcesLabel: 'Audio de ejemplo', createdAt: anchor - index * 86_400_000, mimeType: blob.type,
      });
    }));
    localStorage.setItem(audioKey, '1');
  } catch (error) {
    console.warn('No pudimos preparar las notas de voz de la demo.', error);
  }
}

await import('../../activity-app/src/main.jsx');
