// Reproducción de una nota con expo-audio (el <audio> de la web): estado cada
// 100 ms, búsqueda, velocidad con corrección de tono, silencio. La sesión de
// audio la prepara audio-engine (un solo dueño). EQUIPO: voice.
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { useEffect, useRef, useState } from 'react';

import { toast } from '@/lib/toast';
import { preparePlayback } from './audio-engine';

function setPlayerMuted(player: ReturnType<typeof useAudioPlayer>, muted: boolean) {
  player.muted = muted;
}

export function useNotePlayer(uri: string | null, fallbackDurationMs = 0) {
  const player = useAudioPlayer(uri ? { uri } : null, { updateInterval: 100 });
  const status = useAudioPlayerStatus(player);
  const [speed, setSpeed] = useState(1);
  const [scrubbing, setScrubbing] = useState<number | null>(null);
  const [failed, setFailed] = useState(false);
  const loadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const duration = status.isLoaded && status.duration > 0 ? status.duration : fallbackDurationMs / 1000;
  const time = scrubbing ?? Math.min(status.currentTime || 0, duration || Infinity);
  const error = failed || status.playbackState === 'failed';

  useEffect(() => () => {
    if (loadTimer.current) clearTimeout(loadTimer.current);
  }, []);

  useEffect(() => {
    if (status.isLoaded && loadTimer.current) {
      clearTimeout(loadTimer.current);
      loadTimer.current = null;
    }
  }, [status.isLoaded]);

  async function play() {
    try {
      await preparePlayback();
      if (duration && status.currentTime >= duration - 0.05) await player.seekTo(0);
      player.play();
      if (!status.isLoaded && !loadTimer.current) {
        // AVPlayer no avisa con un error si el formato no se puede abrir.
        loadTimer.current = setTimeout(() => {
          loadTimer.current = null;
          if (!player.isLoaded) {
            setFailed(true);
            toast('No se pudo reproducir el audio.');
          }
        }, 4000);
      }
    } catch {
      toast('No se pudo reproducir el audio.');
    }
  }

  function pause() {
    player.pause();
  }

  function seek(seconds: number) {
    const position = Math.min(duration || seconds, Math.max(0, seconds));
    setScrubbing(position);
    void player.seekTo(position).finally(() => setScrubbing(null));
  }

  function changeSpeed(value: number) {
    player.setPlaybackRate(value, 'high');
    setSpeed(value);
  }

  function setMuted(muted: boolean) {
    setPlayerMuted(player, muted);
  }

  return {
    player,
    playing: status.playing,
    time,
    duration,
    error,
    speed,
    muted: status.mute,
    play,
    pause,
    toggle: () => (status.playing ? pause() : void play()),
    seek,
    changeSpeed,
    setMuted,
  };
}
