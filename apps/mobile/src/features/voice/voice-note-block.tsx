// DocumentVoicePlayer.jsx: el bloque «Nota de voz» dentro de un documento
// (nodo `voice_note` con noteId y noteName). Lo usa el equipo del editor; el
// audio sale del almacenamiento local de la cuenta. EQUIPO: voice.
import { isVoiceNoteId, voiceNoteName } from '@bardo/shared/voice/document-voice-reference.js';
import { Download, Pause, Play, Volume2, VolumeX } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { View, type LayoutChangeEvent } from 'react-native';

import { LoadingSkeleton, useSession } from '@/shell';
import { useTokens } from '@/theme/theme';
import { Icon, IconButton, Select, Text } from '@/ui';
import { usePeaks } from './use-peaks';
import { AudioWaveform } from './audio-waveform';
import { shareAudio } from './files';
import { formatClock, playbackSpeeds, type AudioFile } from './model';
import { IconSwap } from './note-player';
import { Scrubber } from './scrubber';
import { voiceStorageFor } from './storage';
import { useNotePlayer } from './use-note-player';

const MAX_WAVE_BYTES = 12 * 1024 * 1024;

export interface VoiceNoteBlockProps {
  inline?: boolean;
  noteId: string;
  /** noteName del nodo (texto visible del bloque). */
  name: string;
}

export function VoiceNoteBlock({ noteId, name, inline }: VoiceNoteBlockProps) {
  const { user } = useSession();
  const userId = user?.id ?? null;
  return <AccountVoiceNote key={[userId, noteId].join(':')} userId={userId} inline={inline} noteId={noteId} name={name} />;
}

function AccountVoiceNote({ userId, noteId, name, inline }: VoiceNoteBlockProps & { userId: string | null }) {
  const [audio, setAudio] = useState<AudioFile | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const file = isVoiceNoteId(noteId) && userId ? await voiceStorageFor(userId).get(noteId) : null;
        if (!live) return;
        if (!file) {
          setStatus('Esta nota no está disponible en esta cuenta o dispositivo.');
          return;
        }
        setAudio(file);
        setStatus('');
      } catch {
        if (live) setStatus('No pudimos leer el audio de este dispositivo.');
      }
    })();
    return () => {
      live = false;
    };
  }, [noteId, userId]);

  const title = voiceNoteName(name);
  return (
    <View accessibilityLabel="Nota de voz" className={inline ? "min-w-0 gap-2" : "my-3 min-w-0 gap-2 rounded-xl border border-border bg-muted p-3"}>
      {audio ? <BlockPlayer noteId={noteId} audio={audio} title={title} /> : status === null ? <LoadingSkeleton variant="player" rows={1} /> : (
        <>
          <Text variant="small" weight="semibold">{title}</Text>
          {status ? <Text accessibilityLiveRegion="polite" variant="caption" tone="muted">{status}</Text> : null}
        </>
      )}
    </View>
  );
}

function BlockPlayer({ noteId, audio, title }: { noteId: string; audio: AudioFile; title: string }) {
  const tokens = useTokens();
  const { playing, time, duration, error, speed, muted, toggle, seek, changeSpeed, setMuted } = useNotePlayer(audio.uri);
  const peaks = usePeaks(noteId, audio, audio.size <= MAX_WAVE_BYTES);
  const [narrow, setNarrow] = useState(false);

  const play = (
    <IconButton variant="default" label={playing ? 'Pausar nota de voz' : 'Reproducir nota de voz'} onPress={toggle}>
      <IconSwap active={playing ? 'b' : 'a'} a={Play} b={Pause} color={tokens.primaryForeground} />
    </IconButton>
  );
  const wave = (
    <View className="min-w-0 flex-1">
      <Scrubber
        duration={duration}
        time={time}
        onSeek={seek}
        step={1}
        disabled={!duration}
        accessibilityLabel="Posición de reproducción"
        variant={peaks ? 'wave' : 'track'}
      >
        {peaks ? <AudioWaveform peaks={peaks} end={duration ? time / duration : 0} height={25} /> : null}
      </Scrubber>
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" className="mt-0.5 flex-row justify-between">
        <Text variant="caption" tone="muted" style={{ fontSize: 11, fontVariant: ['tabular-nums'] }}>{formatClock(time * 1000)}</Text>
        <Text variant="caption" tone="muted" style={{ fontSize: 11, fontVariant: ['tabular-nums'] }}>{formatClock(duration * 1000)}</Text>
      </View>
    </View>
  );
  const tools = (
    <View className="flex-row items-center justify-end" style={{ gap: narrow ? 1 : 3 }}>
      <Select accessibilityLabel="Velocidad de reproducción" value={speed}
        options={playbackSpeeds} onValueChange={changeSpeed} />
      <IconButton label="Silenciar audio" accessibilityState={{ selected: muted }} onPress={() => setMuted(!muted)}>
        <Icon as={muted ? VolumeX : Volume2} />
      </IconButton>
      <IconButton label="Descargar audio" onPress={() => void shareAudio(audio, title)}>
        <Icon as={Download} />
      </IconButton>
    </View>
  );

  return (
    <View onLayout={(event: LayoutChangeEvent) => setNarrow(event.nativeEvent.layout.width <= 360)} className="gap-2">
      {narrow ? (
        <>
          <View className="flex-row items-center gap-2">
            <Text variant="small" weight="semibold" className="min-w-0 flex-1">{title}</Text>
            {tools}
          </View>
          <View className="flex-row items-start gap-2">{play}{wave}</View>
        </>
      ) : (
        <>
          <Text variant="small" weight="semibold">{title}</Text>
          <View className="flex-row items-start gap-2.5">
            {play}
            {wave}
            {tools}
          </View>
        </>
      )}
      {error ? <Text accessibilityLiveRegion="polite" variant="caption" tone="muted">No se pudo reproducir este archivo de audio.</Text> : null}
    </View>
  );
}
