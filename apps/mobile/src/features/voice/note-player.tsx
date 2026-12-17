// NotePlayer de VoiceLibrary.jsx: forma de onda con cabezal, ±5 s, reproducir
// (cambio de ícono con fundido y escala .94), tiempos y velocidad.
// EQUIPO: voice.
import { Pause, Play, RotateCcw, RotateCw } from 'lucide-react-native';
import { View } from 'react-native';
import Animated, { useAnimatedStyle, withTiming } from 'react-native-reanimated';

import { duration as durations, easing, useMotion } from '@/theme/motion';
import { useTokens } from '@/theme/theme';
import { control, Icon, IconButton, Select, Text } from '@/ui';
import { usePeaks } from './use-peaks';
import { AudioWaveform } from './audio-waveform';
import { formatClock, playbackSpeeds, type AudioFile, type VoiceNote } from './model';
import { Scrubber } from './scrubber';
import { useNotePlayer } from './use-note-player';
import { panelSlide } from './voice-motion';

/** .t-icon-swap: el ícono oculto queda en opacidad 0 y escala .94 (150 ms). */
export function IconSwap({ active, a, b, color }: { active: 'a' | 'b'; a: typeof Play; b: typeof Play; color: string }) {
  const size = control.glyph;
  const { reduced } = useMotion();
  const config = { duration: reduced ? 0 : durations.quick, easing: easing.smoothOut };
  const first = useAnimatedStyle(() => ({
    opacity: withTiming(active === 'a' ? 1 : 0, config),
    transform: [{ scale: withTiming(active === 'a' || reduced ? 1 : 0.94, config) }],
  }));
  const second = useAnimatedStyle(() => ({
    opacity: withTiming(active === 'b' ? 1 : 0, config),
    transform: [{ scale: withTiming(active === 'b' || reduced ? 1 : 0.94, config) }],
  }));
  return (
    <View style={{ width: size, height: size }}>
      <Animated.View style={[{ position: 'absolute' }, first]}><Icon as={a} color={color} size={size} /></Animated.View>
      <Animated.View style={[{ position: 'absolute' }, second]}><Icon as={b} color={color} size={size} /></Animated.View>
    </View>
  );
}

const MAX_WAVE_BYTES = 24 * 1024 * 1024;
const MAX_WAVE_MS = 15 * 60 * 1000;

export function NotePlayer({ note, audio }: { note: VoiceNote; audio: AudioFile }) {
  const tokens = useTokens();
  const { playing, time, duration, error, speed, toggle, seek, changeSpeed } = useNotePlayer(audio.uri, note.durationMs);
  const peaks = usePeaks(note.id, audio, audio.size <= MAX_WAVE_BYTES && note.durationMs <= MAX_WAVE_MS);

  return (
    <Animated.View entering={panelSlide} style={{ paddingTop: 18, paddingBottom: 22, gap: 10 }}>
      <Scrubber
        duration={duration}
        time={time}
        onSeek={seek}
        disabled={!duration || error}
        accessibilityLabel="Posición de reproducción"
        variant={peaks ? 'wave' : 'track'}
        height={peaks ? 48 : 44}
      >
        {peaks ? <AudioWaveform peaks={peaks} end={duration ? time / duration : 0} height={48} /> : null}
      </Scrubber>
      <View className="flex-row flex-wrap items-center gap-2">
        <View className="flex-row items-center gap-2">
          <IconButton label="Retroceder 5 segundos" disabled={error} onPress={() => seek(time - 5)}>
            <Icon as={RotateCcw} />
          </IconButton>
          <IconButton variant="default" label={playing ? 'Pausar audio' : 'Reproducir audio'} disabled={error} onPress={toggle}>
            <IconSwap active={playing ? 'b' : 'a'} a={Play} b={Pause} color={tokens.primaryForeground} />
          </IconButton>
          <IconButton label="Avanzar 5 segundos" disabled={error} onPress={() => seek(time + 5)}>
            <Icon as={RotateCw} />
          </IconButton>
        </View>
        <Text variant="caption" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
          {formatClock(time * 1000)} / {formatClock(duration * 1000)}
        </Text>
        <View className="ml-auto">
          <Select
            accessibilityLabel="Velocidad de reproducción"
            value={speed}
            onValueChange={changeSpeed}
            options={playbackSpeeds}
          />
        </View>
      </View>
      {error ? (
        <Text accessibilityRole="alert" variant="caption" tone="destructive">
          Este formato no se puede reproducir aquí. Puedes descargarlo desde las opciones de la nota.
        </Text>
      ) : null}
    </Animated.View>
  );
}
