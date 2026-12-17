// Demo de Notas de voz. EQUIPO: voice.
// Las notas de voz son 100 % locales (no hay API en el Worker): este archivo
// solo ofrece metadatos de ejemplo. src/features/voice/demo-seed.ts genera un
// WAV de tono por nota y las guarda en el almacenamiento local de la cuenta demo
// con la misma forma de fila que la web (recording-storage.js).
import { DAY, HOUR } from './seed';

export interface DemoVoiceNote {
  id: string;
  name: string;
  durationMs: number;
  createdAt: string;
  source: 'mic' | 'meeting' | 'import';
  /** Texto de fuentes de la web («Micrófono», «Micrófono y audio de la reunión»). */
  sourcesLabel: string;
  /** Frecuencia del tono generado, para que cada nota suene distinta. */
  tone: number;
}

export const demoVoiceNotes: DemoVoiceNote[] = [
  { id: 'voz-idea-onboarding', name: 'Idea para el onboarding', durationMs: 48_000, createdAt: new Date(Date.now() - 3 * HOUR).toISOString(), source: 'mic', sourcesLabel: 'Micrófono', tone: 440 },
  // La grabación real duraría 31 min; en demo se acorta a 3 min para no generar un WAV enorme.
  { id: 'meeting-ses-retro', name: 'Retro del sprint (grabación)', durationMs: 3 * 60_000, createdAt: new Date(Date.now() - DAY).toISOString(), source: 'meeting', sourcesLabel: 'Micrófono y audio de la reunión', tone: 330 },
  { id: 'voz-recordatorio', name: 'Recordatorio: llamar a proveedores', durationMs: 12_000, createdAt: new Date(Date.now() - 4 * DAY).toISOString(), source: 'mic', sourcesLabel: 'Micrófono', tone: 523 },
];
