// Bus de eventos que reemplaza los CustomEvent de window de la web
// (bardo-home-status, bardo-sync-status, bardo-participants-change,
// bardo-channel-access-lost, bardo-theme-change…). Mismo nombre de evento.
type Listener<T> = (detail: T) => void;

export interface BardoEvents {
  'bardo-home-status': Record<string, unknown>;
  'bardo-sync-status': Record<string, unknown>;
  'bardo-participants-change': unknown;
  /** 401 (sesión vencida) o 403 (sin acceso) en una lectura del canal entero. */
  'bardo-channel-access-lost': 401 | 403;
  'bardo-theme-change': 'light' | 'dark' | 'system';
  /** La sesión de la app terminó (vencida, revocada o cerrada). */
  'bardo-signed-out': 'expired' | 'signed_out';
  /** Se dejó el canal: cada módulo limpia su estado. */
  'bardo-channel-leave': { guildId: string; channelId: string };
}

const listeners = new Map<string, Set<Listener<unknown>>>();

export const bardoEvents = {
  on<K extends keyof BardoEvents>(name: K, listener: Listener<BardoEvents[K]>) {
    let set = listeners.get(name);
    if (!set) listeners.set(name, (set = new Set()));
    set.add(listener as Listener<unknown>);
    return () => void set.delete(listener as Listener<unknown>);
  },
  emit<K extends keyof BardoEvents>(name: K, detail: BardoEvents[K]) {
    for (const listener of [...(listeners.get(name) || [])]) {
      try {
        listener(detail);
      } catch (error) {
        if (__DEV__) console.warn(`[bardoEvents] ${name}`, error);
      }
    }
  },
};
