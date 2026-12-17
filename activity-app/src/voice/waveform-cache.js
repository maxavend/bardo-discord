// Solo picos normalizados. Nunca conservar Blob, PCM ni promesas de decodificación
// completadas. La revisión viene de la misma lectura de IndexedDB que el audio.
const peaks = new Map();
const LIMIT = 64;
let tail = Promise.resolve();

export function forgetWaveform(user, id) {
  for (const [key, entry] of peaks) {
    if (entry.user === user && entry.id === id) peaks.delete(key);
  }
}

export function loadWaveform({user, scope, id, revision}, isCurrent, decode) {
  const key = JSON.stringify([user, scope, id]);
  const previous = peaks.get(key);
  if (previous?.revision === revision && previous?.values) return Promise.resolve(previous.values);

  // Una sola decodificación a la vez. Al recibir el turno, otro reproductor
  // del mismo documento puede haber resuelto la onda o la vista puede haber salido.
  const work = tail.then(async () => {
    if (!isCurrent()) return;
    const cached = peaks.get(key);
    if (cached?.revision === revision && cached?.values) return cached.values;
    const entry = {user, id, revision};
    peaks.set(key, entry);
    if (peaks.size > LIMIT) peaks.delete(peaks.keys().next().value);
    try {
      const values = await decode();
      if (!isCurrent() || peaks.get(key) !== entry) return;
      entry.values = values;
      return values;
    } finally {
      if (!entry.values && peaks.get(key) === entry) peaks.delete(key);
    }
  });
  tail = work.then(() => {}, () => {});
  return work;
}
