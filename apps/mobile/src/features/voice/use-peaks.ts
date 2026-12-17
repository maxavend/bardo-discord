import { loadWaveform } from '@bardo/shared/voice/waveform-cache.js';
import { useEffect, useState } from 'react';
import { useSession } from '@/shell';
import { filePeaks } from './audio-engine';
import type { AudioFile } from './model';
import { voiceStorageFor } from './storage';

export function usePeaks(id: string, audio: AudioFile, enabled: boolean) {
  const { user } = useSession();
  const scope = user?.id ? voiceStorageFor(user.id).scope : '';
  const { uri, size } = audio;
  const revision = JSON.stringify([scope, id, uri, size]);
  const [wave, setWave] = useState<{ revision: string; values: number[] }>();
  useEffect(() => {
    if (!scope || !enabled) return;
    let live = true;
    loadWaveform({ user: scope, scope: 'personal', id, revision }, () => live, () => filePeaks(uri))
      .then((values?: number[]) => { if (live && values) setWave({ revision, values }); })
      .catch(() => {}); // La barra de progreso funciona sin forma de onda.
    return () => { live = false; };
  }, [scope, id, revision, uri, enabled]);
  return enabled && wave?.revision === revision ? wave.values : null;
}
