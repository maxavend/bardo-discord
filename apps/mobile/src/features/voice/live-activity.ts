import { requireOptionalNativeModule } from 'expo';

const activity = requireOptionalNativeModule<{
  sync(status: string, elapsedMs: number): Promise<void>;
}>('BardoActivity');

// Serializar pausa, reanudación y cierre. ActivityKit calcula el tiempo en iOS.
// Un permiso denegado o un dispositivo sin soporte nunca debe impedir grabar.
let pending = Promise.resolve();
export function syncRecordingActivity(status: string, elapsedMs: number) {
  if (!activity) return;
  pending = pending.then(() => activity.sync(status, elapsedMs)).catch(error => {
    if (__DEV__) console.warn('No se pudo actualizar la actividad de voz', error);
  });
}
