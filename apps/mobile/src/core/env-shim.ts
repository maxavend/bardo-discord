// Puente para el código compartido de la web (Vite) que corre en Hermes:
// - `import.meta.env.*` → babel.config.js lo reescribe a este objeto global.
// - AbortSignal.timeout / AbortSignal.any, que la web usa en sus fetch y Hermes
//   no siempre trae.
// Se importa primero en app/_layout.tsx.
declare global {
  // eslint-disable-next-line no-var
  var __BARDO_IMPORT_META_ENV__: Record<string, unknown> | undefined;
}

globalThis.__BARDO_IMPORT_META_ENV__ = {
  DEV: __DEV__,
  PROD: !__DEV__,
  MODE: __DEV__ ? 'development' : 'production',
  BASE_URL: '/',
  SSR: false,
};

type SignalCtor = typeof AbortSignal & {
  timeout?: (ms: number) => AbortSignal;
  any?: (signals: AbortSignal[]) => AbortSignal;
};
const Signal = (globalThis as { AbortSignal?: SignalCtor }).AbortSignal;

if (Signal && typeof Signal.timeout !== 'function') {
  Signal.timeout = (ms: number) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), ms);
    return controller.signal;
  };
}

if (Signal && typeof Signal.any !== 'function') {
  Signal.any = (signals: AbortSignal[]) => {
    const controller = new AbortController();
    for (const signal of signals) {
      if (signal.aborted) {
        controller.abort();
        break;
      }
      signal.addEventListener('abort', () => controller.abort(), { once: true });
    }
    return controller.signal;
  };
}

export {};
