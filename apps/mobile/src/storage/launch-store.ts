import Storage, { SQLiteStorage } from 'expo-sqlite/kv-store';

// Una instalación de demo parte limpia y jamás vacía el almacenamiento real.
// La capa web y el código nativo deben compartir la misma base de preferencias.
const demo = process.env.EXPO_PUBLIC_BARDO_DEMO === '1';
export const launchStore = demo ? new SQLiteStorage('BardoDemo-v2.sqlite') : Storage;

if (demo && process.env.EXPO_OS !== 'web') {
  const local = {
    get length() { return launchStore.getLengthSync(); },
    key: (index: number) => launchStore.getKeyByIndexSync(index),
    getItem: (key: string) => launchStore.getItemSync(key),
    setItem: (key: string, value: string) => launchStore.setItemSync(key, String(value)),
    removeItem: (key: string) => launchStore.removeItemSync(key),
    clear: () => launchStore.clearSync(),
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: local });
}
