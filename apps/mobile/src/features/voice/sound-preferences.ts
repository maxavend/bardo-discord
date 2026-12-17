// Preferencias de sonido por cuenta: sound-settings.js de la web tal cual
// (clave 'bardo-sound-settings-v1:<userId>' en localStorage, que en la app es
// el polyfill de expo-sqlite instalado en app/_layout.tsx). EQUIPO: voice.
import { readSoundSettings, RECORDING_QUALITIES, saveSoundSettings, VOICE_CONTROLS } from '@bardo/shared/voice/sound-settings.js';

import type { SoundPreferences } from './recorder';

export const recordingQualities: { value: number; label: string }[] = RECORDING_QUALITIES;
export const voiceControls: { key: 'echoCancellation' | 'noiseSuppression' | 'autoGainControl'; label: string; help: string }[] = VOICE_CONTROLS as typeof voiceControls;

/** Sin cuenta, los valores por defecto (no se guarda nada). */
export function readPreferences(userId: string | null | undefined): SoundPreferences {
  return readSoundSettings(userId || '') as SoundPreferences;
}

/** true si se guardó; false si solo vive mientras la app está abierta. */
export function savePreferences(userId: string | null | undefined, values: SoundPreferences): boolean {
  return saveSoundSettings(userId || '', values);
}
