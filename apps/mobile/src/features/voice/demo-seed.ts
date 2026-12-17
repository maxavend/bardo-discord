// Siembra las notas de ejemplo en el almacenamiento local de la cuenta demo
// (una sola vez por cuenta; si el usuario las borra, no vuelven). EQUIPO: voice.
import { demoVoiceNotes } from '@/demo/voice';
import { kv } from '@/storage/kv';
import { synthesizedWavBytes } from './pcm';
import type { VoiceStorage } from './storage';

const SEEDED_KEY = 'bardo-voice-demo-seeded-v1@';
let seeding: Promise<boolean> | null = null;

/** true si se agregaron notas. */
export function seedDemoVoiceNotes(storage: VoiceStorage): Promise<boolean> {
  if (kv.getJSON<boolean>(SEEDED_KEY + storage.scope, false)) return Promise.resolve(false);
  seeding ??= (async () => {
    try {
      const existing = new Set((await storage.listPersonal()).map(note => note.id));
      for (const demo of demoVoiceNotes) {
        if (existing.has(demo.id)) continue;
        const bytes = synthesizedWavBytes(demo.durationMs, 8000, demo.tone);
        await storage.savePersonal({
          id: demo.id,
          name: demo.name,
          createdAt: Date.parse(demo.createdAt),
          durationMs: demo.durationMs,
          mimeType: 'audio/wav',
          fileSize: bytes.length,
          sourcesLabel: demo.sourcesLabel,
        }, { bytes });
      }
      kv.setJSON(SEEDED_KEY + storage.scope, true);
      return true;
    } catch {
      return false;
    } finally {
      seeding = null;
    }
  })();
  return seeding;
}
