// Almacenamiento clave-valor síncrono (expo-sqlite/kv-store), el equivalente de
// localStorage para preferencias propias de la app. El código web compartido
// sigue usando `localStorage`, que instala expo-sqlite/localStorage/install en
// app/_layout.tsx. Nunca guardes tokens aquí: van en expo-secure-store.
import { launchStore as Storage } from './launch-store';

export interface KvBackend {
  getItemSync(key: string): string | null;
  setItemSync(key: string, value: string): void;
  removeItemSync(key: string): unknown;
}

let backend: KvBackend = Storage;

/** Solo para pruebas: reemplaza el almacenamiento por uno en memoria. */
export function setKvBackend(next: KvBackend) {
  backend = next;
}

export function memoryKv(initial: Record<string, string> = {}): KvBackend {
  const map = new Map(Object.entries(initial));
  return {
    getItemSync: key => (map.has(key) ? map.get(key)! : null),
    setItemSync: (key, value) => void map.set(key, value),
    removeItemSync: key => map.delete(key),
  };
}

export const kv = {
  get(key: string): string | null {
    try {
      return backend.getItemSync(key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string) {
    try {
      backend.setItemSync(key, value);
    } catch {
      // Sin espacio o base bloqueada: la preferencia no se guarda, la app sigue.
    }
  },
  remove(key: string) {
    try {
      backend.removeItemSync(key);
    } catch {
      // Igual que set: nunca rompe la pantalla por una preferencia.
    }
  },
  getJSON<T>(key: string, fallback: T): T {
    const raw = kv.get(key);
    if (raw == null) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  },
  setJSON(key: string, value: unknown) {
    kv.set(key, JSON.stringify(value));
  },
};

/**
 * Clave con alcance por servidor, canal y persona, igual que la web
 * (`bardo.sync.pending.v1@guild:channel:user`). Evita que los datos de un canal
 * se filtren a otro al cambiar de canal sin recargar.
 */
export function scopedKey(base: string, scope: { guildId?: string | null; channelId?: string | null; userId?: string | null }) {
  return `${base}@${scope.guildId || 'local'}:${scope.channelId || 'local'}:${scope.userId || 'anon'}`;
}
