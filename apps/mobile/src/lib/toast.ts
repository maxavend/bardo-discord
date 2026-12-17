// Misma API que activity-app/src/lib/toast.js — toast(msg, options),
// toast.success, toast.error, subscribeToast — sobre sonner-native.
// El <Toaster/> de src/ui/toaster.tsx se suscribe y pinta con los tokens de Bardo.
// Si nada está suscrito (pruebas), deja el mensaje en la consola como la web.
import * as Haptics from 'expo-haptics';

export type ToastType = 'default' | 'success' | 'error' | 'warning' | 'info';

export interface ToastOptions {
  type?: ToastType;
  description?: string;
  /** ms; por defecto 4000 como el Toaster web. */
  duration?: number;
  action?: { label: string; onClick: () => void };
  id?: string | number;
}

type Listener = (text: string, options: ToastOptions) => void;
let listeners: Listener[] = [];

function emit(message: unknown, options: ToastOptions = {}) {
  const text = typeof message === 'string'
    ? message
    : (message as { description?: string } | null)?.description || String(message);
  listeners.forEach(listener => listener(text, options));
  if (listeners.length === 0) console.log(`[Toast Notification]: ${text}`);
  if (options.type === 'error') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
  else if (options.type === 'success') Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
}

export const toast = Object.assign(emit, {
  success: (message: unknown, options: Omit<ToastOptions, 'type'> = {}) => emit(message, { ...options, type: 'success' }),
  error: (message: unknown, options: Omit<ToastOptions, 'type'> = {}) => emit(message, { ...options, type: 'error' }),
});

export function subscribeToast(listener: Listener) {
  listeners.push(listener);
  return () => {
    listeners = listeners.filter(item => item !== listener);
  };
}
