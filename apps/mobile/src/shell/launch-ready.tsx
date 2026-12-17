import { useFocusEffect } from 'expo-router';
import { createContext, useCallback, useContext } from 'react';

// Solo la primera ruta visible puede abrir la máscara. Las pestañas precargadas
// siguen montadas y no deben adelantar la salida de la pantalla en primer plano.
export const LaunchReady = createContext<(() => void) | null>(null);

export function useLaunchReady(ready: boolean) {
  const signal = useContext(LaunchReady);
  useFocusEffect(useCallback(() => {
    if (!ready || !signal) return;
    const frame = requestAnimationFrame(signal);
    return () => cancelAnimationFrame(frame);
  }, [ready, signal]));
}
