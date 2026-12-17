// Reproducción de grabaciones de Reuniones con expo-audio: fila del resumen
// (PlannerAudioPlayer) y reproductor en línea de un tema tratado (agenda).
// «Descargar audio» abre la hoja de compartir de iOS (Guardar en Archivos).
import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import * as Sharing from 'expo-sharing';
import { Download, Info, Pause, Play } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, View, type LayoutChangeEvent } from 'react-native';

import {
  AlertDialog,
  Button,
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DropdownMenu, MenuIcon,
  Icon,
  IconButton,
  Input,
  Text,
  toast,
  type MenuItem,
} from '@/ui';

import { formatMsToClock } from '../shared';

export async function shareRecordingAudio(recording: { blobUrl?: string; mimeType?: string; name?: string } | null | undefined) {
  if (!recording?.blobUrl) {
    toast('El audio de esta grabación no está disponible en este dispositivo.');
    return;
  }
  try {
    if (!(await Sharing.isAvailableAsync())) throw new Error('unavailable');
    await Sharing.shareAsync(recording.blobUrl, { mimeType: recording.mimeType || 'audio/mp4', UTI: 'public.mpeg-4-audio', dialogTitle: recording.name || 'Grabación' });
  } catch {
    toast('No se pudo descargar el audio. Inténtalo de nuevo.');
  }
}

/** Reproductor de un archivo local: estado, alternar y buscar. */
export function useRecordingPlayback(uri: string | null | undefined, fallbackDurationMs = 0) {
  const player = useAudioPlayer(uri ? { uri } : null, { updateInterval: 250 });
  const status = useAudioPlayerStatus(player);
  const durationMs = status.duration > 0 ? status.duration * 1000 : fallbackDurationMs;
  const currentMs = (status.currentTime || 0) * 1000;

  useEffect(() => {
    if (status.didJustFinish) {
      player.pause();
      void player.seekTo(0);
    }
  }, [status.didJustFinish, player]);

  return {
    playing: status.playing,
    currentMs,
    durationMs,
    percent: durationMs > 0 ? Math.min(100, (currentMs / durationMs) * 100) : 0,
    toggle: async () => {
      if (!uri) return;
      if (status.playing) {
        player.pause();
        return;
      }
      try {
        await setAudioModeAsync({ playsInSilentMode: true });
      } catch {
        // Se reproduce igual.
      }
      player.play();
    },
    seek: (ratio: number) => {
      if (!uri || !(durationMs > 0)) return;
      void player.seekTo((Math.max(0, Math.min(1, ratio)) * durationMs) / 1000);
    },
  };
}

/** Barra de progreso que se puede tocar y ajustar con VoiceOver. */
export function SeekBar({ percent, onSeek, label, disabled }: { percent: number; onSeek: (ratio: number) => void; label: string; disabled?: boolean }) {
  const [width, setWidth] = useState(0);
  return (
    <Pressable
      accessibilityRole="adjustable"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(percent) }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={event => {
        const delta = event.nativeEvent.actionName === 'increment' ? 5 : -5;
        onSeek(Math.max(0, Math.min(100, percent + delta)) / 100);
      }}
      disabled={disabled}
      onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)}
      onPress={event => width > 0 && onSeek(event.nativeEvent.locationX / width)}
      className="min-h-11 min-w-0 flex-1 justify-center"
    >
      <View pointerEvents="none" className="h-1.5 overflow-hidden rounded-full bg-muted-80">
        <View className="h-full rounded-full bg-primary" style={{ width: `${percent}%` }} />
      </View>
    </Pressable>
  );
}

/** Reproductor en línea de un tema tratado (agenda en vivo/terminada). */
export function PointAudio({ recording, title }: { recording: any; title: string }) {
  const playback = useRecordingPlayback(recording?.blobUrl, recording?.durationMs || 0);
  const canPlay = Boolean(recording?.blobUrl);
  return (
    <View className="min-w-0 flex-1 flex-row items-center gap-2">
      <IconButton
        label={playback.playing ? 'Pausar audio' : 'Reproducir audio'}
        disabled={!canPlay}
        onPress={() => {
          if (!canPlay) toast('El audio de esta grabación no está disponible en este dispositivo.');
          else void playback.toggle();
        }}
      >
        <Icon as={playback.playing ? Pause : Play} color="primary" fill="currentColor" />
      </IconButton>
      <SeekBar percent={playback.percent} onSeek={playback.seek} label={`Progreso de audio de ${title}`} disabled={!canPlay} />
      <Text variant="caption" tone="muted" className="min-w-9" style={{ fontVariant: ['tabular-nums'] }}>{formatMsToClock(playback.currentMs)}</Text>
      <IconButton label={`Descargar audio de ${title}`} disabled={!canPlay} onPress={() => void shareRecordingAudio(recording)}>
        <Icon as={Download} color="mutedForeground" />
      </IconButton>
    </View>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <View className="flex-row justify-between gap-3 border-b border-border-50 py-1.5">
      <Text variant="caption" tone="muted">{label}</Text>
      <Text variant="caption" weight="semibold" className="shrink text-right">{value}</Text>
    </View>
  );
}

/** Fila de una grabación en el resumen: reproducir, buscar, descargar, renombrar, detalles y eliminar. */
export function PlannerAudioPlayer({ recording, onRename, onDelete }: { recording: any; onRename?: (id: string, name: string) => void; onDelete?: (id: string) => void }) {
  const playback = useRecordingPlayback(recording?.blobUrl, recording?.durationMs || 0);
  const [dialog, setDialog] = useState<null | 'tech' | 'rename' | 'delete'>(null);
  const [renameValue, setRenameValue] = useState(recording?.name || '');
  const canPlay = Boolean(recording?.blobUrl);
  const isPending = recording?.status === 'pending';
  const hasError = recording?.status === 'error';
  const segmentsCount = recording?.segmentsCount || recording?.segments?.length || 1;
  const fileSizeKb = recording?.fileSize ? Math.round(recording.fileSize / 1024) : 0;
  const name = recording?.name || recording?.pointTitle || recording?.blockTitle || 'Grabación';


  const confirmRename = () => {
    const trimmed = renameValue.trim();
    if (trimmed && onRename) onRename(recording.id, trimmed);
    setDialog(null);
  };

  const menu: MenuItem[] = [
    { label: 'Descargar audio', icon: 'square.and.arrow.down', disabled: !canPlay, onSelect: () => void shareRecordingAudio(recording) },
    ...(onRename ? [{ label: 'Renombrar', icon: 'pencil' as const, onSelect: () => { setRenameValue(recording?.name || ''); setDialog('rename'); } }] : []),
    { label: 'Detalles técnicos', icon: 'info.circle', onSelect: () => setDialog('tech') },
    ...(onDelete ? [{ type: 'separator' as const }, { label: 'Eliminar grabación', icon: 'trash' as const, destructive: true, onSelect: () => setDialog('delete') }] : []),
  ];

  return (
    <View className="gap-2 rounded-xl border border-border-60 bg-muted-50 p-3">
      <View className="min-w-0">
        <View className="flex-row flex-wrap items-center gap-1.5">
          <Text variant="caption" weight="semibold">{name}</Text>
          {recording?.pointTitle && recording?.name !== recording.pointTitle ? (
            <Text tone="muted" numberOfLines={1} className="text-11">· {recording.pointTitle}</Text>
          ) : null}
        </View>
        <View className="mt-0.5 flex-row flex-wrap items-center gap-2">
          <Text tone="muted" className="text-11">{formatMsToClock(recording?.durationMs || 0)}</Text>
          <Text tone="muted" className="text-11">·</Text>
          <Text tone="muted" className="text-11">{recording?.sourcesLabel || 'Micrófono'}</Text>
          {segmentsCount > 1 ? <Text tone="muted" className="text-11">· {segmentsCount} segmentos</Text> : null}
          {isPending ? <Text tone="muted" className="text-11">· Recuperando audio…</Text> : null}
          {hasError ? <Text tone="destructive" className="text-11">· Audio no guardado</Text> : null}
        </View>
      </View>
      <View className="flex-row items-center gap-2.5">
        <IconButton
          variant="secondary"
          disabled={!canPlay}
          label={playback.playing ? 'Pausar audio' : 'Reproducir audio'}
          onPress={() => void playback.toggle()}
        >
          <Icon as={playback.playing ? Pause : Play} />
        </IconButton>
        <SeekBar percent={playback.percent} onSeek={playback.seek} label="Progreso de reproducción de audio" disabled={!canPlay} />
        <Text tone="muted" className="text-2xs" style={{ fontVariant: ['tabular-nums'] }}>{formatMsToClock(playback.currentMs)}</Text>
        {onRename || onDelete ? (
          <DropdownMenu
            accessibilityLabel="Opciones de la grabación"
            trigger={<MenuIcon />}
            items={menu}
          />
        ) : null}
      </View>
      {hasError && recording?.persistenceError ? <Text tone="destructive" className="text-11">{recording.persistenceError}</Text> : null}

      <Dialog open={dialog === 'tech'} onOpenChange={open => setDialog(open ? 'tech' : null)}>
        <DialogHeader>
          <View className="flex-row items-center gap-2">
            <Icon as={Info} size={16} color="primary" />
            <DialogTitle>Detalles técnicos de la grabación</DialogTitle>
          </View>
        </DialogHeader>
        <View className="gap-1">
          <DetailRow label="Formato" value={recording?.mimeType || 'audio/mp4'} />
          <DetailRow label="Tamaño" value={`${fileSizeKb} KB`} />
          <DetailRow label="Segmentos" value={String(segmentsCount)} />
          <DetailRow label="Guardado" value={recording?.binaryStorage === 'file' && canPlay ? 'En este dispositivo' : 'No guardado'} />
          <DetailRow label="Estado" value={recording?.status || 'desconocido'} />
        </View>
        <DialogFooter>
          <Button variant="secondary" size="sm" onPress={() => setDialog(null)}>Cerrar</Button>
        </DialogFooter>
      </Dialog>

      <AlertDialog
        open={dialog === 'delete'}
        onOpenChange={open => setDialog(open ? 'delete' : null)}
        title="¿Eliminar esta grabación?"
        description={`Se eliminará «${recording?.name || 'Grabación'}» de este dispositivo. No se puede deshacer.`}
        confirmLabel="Eliminar grabación"
        onConfirm={() => {
          setDialog(null);
          onDelete?.(recording.id);
        }}
      />

      <Dialog open={dialog === 'rename'} onOpenChange={open => setDialog(open ? 'rename' : null)}>
        <DialogHeader>
          <DialogTitle>Renombrar grabación</DialogTitle>
        </DialogHeader>
        <Input
          value={renameValue}
          onChangeText={setRenameValue}
          placeholder="Nombre de la grabación"
          accessibilityLabel="Nombre de la grabación"
          autoFocus
          returnKeyType="done"
          onSubmitEditing={confirmRename}
        />
        <DialogFooter>
          <Button variant="ghost" size="sm" onPress={() => setDialog(null)}>Cancelar</Button>
          <Button size="sm" onPress={confirmRename}>Guardar nombre</Button>
        </DialogFooter>
      </Dialog>
    </View>
  );
}

