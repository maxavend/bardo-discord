import {createRecordingStorage} from '../planner/recording-storage.js';

export function currentUserId() {
  return window.__BARDO_USER__?.id || (import.meta.env.DEV && !window.__BARDO_PRODUCTION__ && 'local');
}

export function currentVoiceStorage() {
  const user = currentUserId();
  return user ? createRecordingStorage(globalThis.indexedDB, `personal:${user}`) : null;
}
