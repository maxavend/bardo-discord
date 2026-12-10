const DEFAULTS = {
  deviceId: '',
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
  audioBitsPerSecond: 128000,
};

export const RECORDING_QUALITIES = [
  {value: 64000, label: 'Voz · 64 kb/s'},
  {value: 128000, label: 'Estándar · 128 kb/s'},
  {value: 192000, label: 'Alta · 192 kb/s'},
];

export const VOICE_CONTROLS = [
  {key: 'echoCancellation', label: 'Cancelar eco', help: 'Reduce el sonido de los altavoces que vuelve al micrófono.'},
  {key: 'noiseSuppression', label: 'Reducir ruido de fondo', help: 'Atenúa sonidos constantes, como un ventilador.'},
  {key: 'autoGainControl', label: 'Nivelar volumen de voz', help: 'Compensa los cambios de volumen al hablar.'},
];

const sessionPreferences = new Map();
const accountId = () => globalThis.window?.__BARDO_USER__?.id || (import.meta.env?.DEV && !globalThis.window?.__BARDO_PRODUCTION__ && 'local');
const storageKey = userId => 'bardo-sound-settings-v1:' + userId;

function normalize(value) {
  const result = {...DEFAULTS};
  if (typeof value?.deviceId === 'string') result.deviceId = value.deviceId;
  for (const {key} of VOICE_CONTROLS) {
    if (typeof value?.[key] === 'boolean') result[key] = value[key];
  }
  if (RECORDING_QUALITIES.some(({value: rate}) => rate === value?.audioBitsPerSecond)) {
    result.audioBitsPerSecond = value.audioBitsPerSecond;
  }
  return result;
}

export function readSoundSettings(userId = accountId()) {
  if (!userId) return {...DEFAULTS};
  if (sessionPreferences.has(userId)) return {...sessionPreferences.get(userId)};
  try {
    return normalize(JSON.parse(globalThis.localStorage.getItem(storageKey(userId))));
  } catch {
    return {...DEFAULTS};
  }
}

export function saveSoundSettings(userId = accountId(), values) {
  if (!userId) return false;
  const next = normalize(values);
  try {
    globalThis.localStorage.setItem(storageKey(userId), JSON.stringify(next));
    sessionPreferences.delete(userId);
    return true;
  } catch {
    sessionPreferences.set(userId, next);
    return false;
  }
}

export function microphoneConstraints(preferences, supported = globalThis.navigator?.mediaDevices?.getSupportedConstraints?.()) {
  const constraints = {};
  if (preferences.deviceId) constraints.deviceId = {exact: preferences.deviceId};
  for (const {key} of VOICE_CONTROLS) {
    if (!supported || supported[key]) constraints[key] = preferences[key];
  }
  return constraints;
}

export function readSignal(samples) {
  let squares = 0;
  let peak = 0;
  for (const sample of samples) {
    squares += sample * sample;
    peak = Math.max(peak, Math.abs(sample));
  }
  const db = samples.length && squares > 0 ? 10 * Math.log10(squares / samples.length) : -Infinity;
  return {db, peak, level: Math.max(0, Math.min(1, (db + 60) / 60))};
}

export function describeSignal({db, peak}) {
  if (peak >= 0.98) return 'Al límite';
  if (db < -55) return 'Sin señal apreciable';
  if (db < -36) return 'Nivel bajo';
  return 'Nivel adecuado';
}
