// Globales que el código compartido de la web lee (window.__BARDO_*,
// window.__bardoChannelContext…). En React Native `window` es el objeto global,
// así que los módulos con `typeof window !== 'undefined'` corren: hay que darles
// los valores del canal abierto. Se actualizan solos desde channelStore.
import { channelStore } from './instance';
import type { ChannelState } from './channel';

type Globals = Record<string, unknown>;
const g = globalThis as unknown as Globals;

function apply(state: ChannelState) {
  const session = state.session;
  g.__BARDO_PRODUCTION__ = Boolean(session);
  g.__BARDO_WEB__ = false;
  g.__BARDO_DESKTOP__ = false;
  g.__BARDO_MOBILE__ = true;
  g.__BARDO_SESSION_TOKEN__ = session?.token ?? null;
  g.__BARDO_GUILD_ID__ = session?.guildId ?? null;
  g.__BARDO_CHANNEL_ID__ = session?.channelId ?? null;
  g.__BARDO_USER__ = session?.user ?? null;
  g.__BARDO_CUSTOM_ID__ = null;
  g.__BARDO_INSTANCE_ID__ = null;
  g.__bardoChannelContext = state.context ?? undefined;
  g.__bardoChannelAccessFailure = state.accessLost ?? undefined;
}

let installed = false;

export function installRuntimeGlobals() {
  if (installed) return;
  installed = true;
  apply(channelStore.getState());
  channelStore.subscribe(() => apply(channelStore.getState()));
}
