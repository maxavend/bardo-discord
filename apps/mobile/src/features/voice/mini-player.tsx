// Reproductor compacto (los <audio controls> de la revisión y de la prueba de
// sonido): reproducir/pausar, barra de posición y tiempo. EQUIPO: voice.
import { Pause, Play } from 'lucide-react-native';
import { View } from 'react-native';

import { useTokens } from '@/theme/theme';
import { IconButton, Text } from '@/ui';
import { formatClock } from './model';
import { IconSwap } from './note-player';
import { Scrubber } from './scrubber';
import { useNotePlayer } from './use-note-player';

export function MiniPlayer({ uri, durationMs = 0, accessibilityLabel }: { uri: string; durationMs?: number; accessibilityLabel: string }) {
  const tokens = useTokens();
  const { playing, time, duration, error, toggle, seek } = useNotePlayer(uri, durationMs);
  return (
    <View accessibilityLabel={accessibilityLabel} className="flex-row items-center gap-3 rounded-2xl bg-muted px-2 py-1.5">
      <IconButton variant="default" label={playing ? 'Pausar audio' : 'Reproducir audio'} disabled={error} onPress={toggle}>
        <IconSwap active={playing ? 'b' : 'a'} a={Play} b={Pause} color={tokens.primaryForeground} />
      </IconButton>
      <View className="min-w-0 flex-1">
        <Scrubber duration={duration} time={time} onSeek={seek} disabled={!duration || error} accessibilityLabel={accessibilityLabel} variant="track" step={1} />
      </View>
      <Text variant="caption" tone="muted" style={{ fontVariant: ['tabular-nums'] }}>
        {formatClock(time * 1000)} / {formatClock(duration * 1000)}
      </Text>
    </View>
  );
}
