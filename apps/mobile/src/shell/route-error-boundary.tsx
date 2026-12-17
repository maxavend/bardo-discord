// ErrorBoundary de expo-router con la pantalla de error de Bardo.
import type { ErrorBoundaryProps } from 'expo-router';

import { ErrorShell } from './error-shell';

export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  if (__DEV__) console.warn('[Bardo] Error de pantalla', error);
  return <ErrorShell kind="unknown" onPrimary={() => void retry()} />;
}
