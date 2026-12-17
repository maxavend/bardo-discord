// PersonalRecorder.jsx + AudioSourcesDialog.jsx: diálogos «Grabar audio»,
// «Revisar grabación», «Insertar nota de voz» y «Ajustes de sonido», y el dock
// «Grabación en curso». La grabación vive en voice-session (nivel de módulo),
// así que sigue al cambiar de pestaña; este host solo la dibuja.
//
// Una sola instancia en la raíz del canal.
import { Mic, Pause, Play, Square } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import Animated, { interpolateColor, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { duration as durations, easing, useMotion } from '@/theme/motion';
import { layout } from '@/theme/tokens';
import { useTokens } from '@/theme/theme';
import { Button, SheetDialog, SheetScrollView, Skeleton, Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Field, FieldLabel, Icon, IconButton, Input, Text } from '@/ui';
import { MicrophoneError, openMicrophoneSettings } from './audio-engine';
import { shareAudio } from './files';
import { formatClock } from './model';
import { MiniPlayer } from './mini-player';
import { prepareAudioCapture, RECORDING_STATUS, type Capture } from './recorder';
import { SoundMeter } from './sound-meter';
import { readPreferences } from './sound-preferences';
import { SoundSettings } from './sound-settings';
import { voiceStorageFor } from './storage';
import { VoiceLibrary } from './voice-library';
import { dockEnter, panelSlide } from './voice-motion';
import {
  closeVoiceView, finishReview, getVoiceSession, openLibraryFromSource, openReview, pickNote, setReviewName, startRecording,
  stopRecording, togglePause, useVoiceSession, voiceController,
} from './voice-session';

export interface VoiceRecorderHostProps {
  /** Distancia extra sobre el borde inferior (p. ej. la barra de pestañas). */
  bottomOffset?: number;
}

export function VoiceRecorderHost({ bottomOffset }: VoiceRecorderHostProps) {
  const session = useVoiceSession();
  const active = session.status !== RECORDING_STATUS.IDLE;
  const showSource = session.view === 'source' && !active && !session.review;
  const showReview = Boolean(session.review && (session.view === 'review' || session.view === 'source'));
  const storage = session.userId ? voiceStorageFor(session.userId) : null;

  return (
    <>
      {showSource ? <AudioSourcesDialog userId={session.userId} onStart={capture => void startRecording(capture)} /> : null}
      {active ? <RecorderDock bottomOffset={bottomOffset} /> : null}
      {!showReview && session.review && !session.view ? (
        <FloatingReview bottomOffset={bottomOffset} />
      ) : null}
      {showReview && session.review ? <ReviewDialog /> : null}
      <SheetDialog open={session.view === 'pick' && Boolean(storage)} title="Insertar nota de voz" onOpenChange={open => { if (!open) closeVoiceView(); }}>
        <SheetScrollView contentContainerStyle={{ padding: 20, gap: 16 }} keyboardShouldPersistTaps="handled">
          <DialogDescription>El audio solo se reproduce en esta cuenta y dispositivo.</DialogDescription>
          {storage && session.view === 'pick' ? <VoiceLibrary storage={storage} revision={session.revision} onPick={pickNote} /> : null}
        </SheetScrollView>
      </SheetDialog>
      <SheetDialog open={session.view === 'sound'} title="Ajustes de sonido" onOpenChange={open => { if (!open) closeVoiceView(); }}>
        <SheetScrollView contentContainerStyle={{ padding: 20 }} keyboardShouldPersistTaps="handled">
          {session.view === 'sound' ? <SoundSettings userId={session.userId} /> : null}
        </SheetScrollView>
      </SheetDialog>
    </>
  );
}

function useDockBottom(bottomOffset?: number) {
  const insets = useSafeAreaInsets();
  return bottomOffset ?? insets.bottom + layout.hubBarHeight + layout.hubBarGap + 12;
}

// --- «Grabar audio» -------------------------------------------------------------
function AudioSourcesDialog({ userId, onStart }: { userId: string | null; onStart(capture: Capture): void }) {
  const [capture, setCapture] = useState<Capture | null>(null);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<{ message: string; settings: boolean } | null>(null);
  const active = useRef<Capture | null>(null);
  const attempt = useRef(0);

  useEffect(() => () => {
    attempt.current += 1;
    active.current?.close();
    active.current = null;
  }, []);

  useEffect(() => {
    if (!capture) return;
    return capture.onEnded(() => {
      capture.close();
      active.current = null;
      setCapture(null);
      setProblem({ message: 'Una fuente se desconectó. Vuelve a preparar el audio.', settings: false });
    });
  }, [capture]);

  async function prepare() {
    setPending(true);
    setProblem(null);
    const id = ++attempt.current;
    try {
      const opened = await prepareAudioCapture(readPreferences(userId));
      if (id !== attempt.current) {
        opened.close();
        return;
      }
      active.current = opened;
      setCapture(opened);
    } catch (error) {
      if (id === attempt.current) {
        setProblem({
          message: error instanceof Error ? error.message : 'No pudimos abrir el micrófono.',
          settings: error instanceof MicrophoneError && error.canOpenSettings,
        });
      }
    } finally {
      if (id === attempt.current) setPending(false);
    }
  }

  function start() {
    const opened = active.current;
    if (!opened) return;
    active.current = null;
    onStart(opened);
  }

  return (
    <SheetDialog initialHeight={260} open title="Grabar audio" onOpenChange={open => { if (!open) closeVoiceView(); }}>
      <SheetScrollView contentContainerStyle={{ padding: 20, gap: 20 }} keyboardShouldPersistTaps="handled">
      <DialogDescription>Elige qué quieres grabar. El audio queda en este dispositivo.</DialogDescription>
      {pending && !capture ? <Skeleton height={64} width="100%" className="rounded-2xl" /> : null}
      <View accessibilityRole="radiogroup" accessibilityLabel="Fuente de audio" className="min-w-0">
        <Text weight="medium" className="mb-2">Fuente de audio</Text>
        <View
          accessible
          accessibilityRole="radio"
          accessibilityState={{ checked: true, disabled: pending }}
          className="min-h-14 flex-row items-center gap-3 rounded-2xl bg-muted px-4 py-2"
        >
          <Icon as={Mic} color="mutedForeground" />
          <Text className="flex-1">Micrófono</Text>
        </View>
      </View>
      {capture ? (
        <Animated.View entering={panelSlide} accessibilityLabel="Entradas preparadas" className="gap-3 rounded-xl bg-muted/40 p-3">
          {capture.inputs.map(input => <SoundMeter key={input.id} input={input} />)}
          <Text variant="caption" tone="muted">Habla o reproduce un sonido para comprobar los niveles.</Text>
        </Animated.View>
      ) : null}
      {problem ? (
        <View className="items-start gap-2">
          <Text accessibilityRole="alert" variant="small" tone="destructive">{problem.message}</Text>
          {problem.settings ? (
            <Button variant="outline" size="sm" onPress={openMicrophoneSettings}>Abrir ajustes del micrófono</Button>
          ) : null}
        </View>
      ) : null}
      <DialogFooter>
        <Button variant="ghost" onPress={openLibraryFromSource}>Mis grabaciones</Button>
        {capture ? (
          <Button haptic onPress={start}>Empezar a grabar</Button>
        ) : (
          <Button disabled={pending} onPress={() => void prepare()}>{pending ? 'Preparando audio…' : 'Preparar audio'}</Button>
        )}
      </DialogFooter>
      </SheetScrollView>
    </SheetDialog>
  );
}

// --- Dock «Grabación en curso» --------------------------------------------------
function RecorderDock({ bottomOffset }: { bottomOffset?: number }) {
  const tokens = useTokens();
  const { reduced } = useMotion();
  const { status } = useVoiceSession();
  const controller = voiceController();
  const [elapsed, setElapsed] = useState(() => controller.getElapsedRecordingMs());
  const bottom = useDockBottom(bottomOffset);
  const paused = status === RECORDING_STATUS.PAUSED;
  const busy = status === RECORDING_STATUS.STARTING || status === RECORDING_STATUS.FINALIZING;
  const pausedValue = useSharedValue(paused ? 1 : 0);

  useEffect(() => {
    pausedValue.value = withTiming(paused ? 1 : 0, { duration: reduced ? 0 : durations.quick, easing: easing.smoothOut });
  }, [paused, pausedValue, reduced]);

  useEffect(() => {
    const tick = () => setElapsed(controller.getElapsedRecordingMs());
    tick();
    if (status !== RECORDING_STATUS.RECORDING) return;
    const interval = setInterval(tick, 250);
    return () => clearInterval(interval);
  }, [status, controller]);

  const dot = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(pausedValue.value, [0, 1], [tokens.destructive, tokens.mutedForeground]),
  }));

  const label = paused ? 'En pausa' : busy ? (status === RECORDING_STATUS.STARTING ? 'Preparando…' : 'Finalizando…') : 'Grabando';

  return (
    <Animated.View
      entering={dockEnter}
      accessibilityLabel="Grabación en curso"
      pointerEvents="box-none"
      style={{ position: 'absolute', left: 12, right: 12, bottom, alignItems: 'center', zIndex: 40 }}
    >
      <View
        className="max-w-full flex-row flex-wrap items-center gap-2 rounded-2xl border border-border bg-popover px-3 py-2"
        style={{ boxShadow: '0 10px 15px -3px rgba(0,0,0,0.1), 0 4px 6px -4px rgba(0,0,0,0.1)' }}
      >
        <View accessible accessibilityRole="text" accessibilityLiveRegion="polite" accessibilityLabel={label} className="flex-row items-center gap-2">
          <Animated.View style={[{ width: 8, height: 8, borderRadius: 4 }, dot]} />
          <Text variant="small" weight="medium">{label}</Text>
        </View>
        <Text
          accessibilityRole="timer"
          variant="small"
          style={{ fontFamily: 'Menlo', fontVariant: ['tabular-nums'] }}
        >
          {formatClock(elapsed)}
        </Text>
        <Text variant="caption" tone="muted" numberOfLines={1} style={{ maxWidth: 192 }}>{controller.sourcesLabel}</Text>
        <View className="ml-auto flex-row gap-1">
          <IconButton variant="ghost" disabled={busy} label={paused ? 'Reanudar grabación' : 'Pausar grabación'} onPress={togglePause}>
            <Icon as={paused ? Play : Pause} />
          </IconButton>
          <IconButton variant="secondary" haptic disabled={busy} label="Detener grabación" onPress={() => void stopRecording()}>
            <Icon as={Square} />
          </IconButton>
        </View>
      </View>
    </Animated.View>
  );
}

function FloatingReview({ bottomOffset }: { bottomOffset?: number }) {
  const bottom = useDockBottom(bottomOffset);
  return (
    <Animated.View entering={dockEnter} pointerEvents="box-none" style={{ position: 'absolute', right: 12, bottom, zIndex: 40 }}>
      <Button onPress={openReview} style={{ boxShadow: '0 10px 15px -3px rgba(0,0,0,0.1), 0 4px 6px -4px rgba(0,0,0,0.1)' }}>
        Revisar grabación
      </Button>
    </Animated.View>
  );
}

// --- «Revisar grabación» --------------------------------------------------------
function ReviewDialog() {
  const { review, reviewName, message, saving, inserting } = useVoiceSession();
  if (!review) return null;
  return (
    <Dialog
      open
      dismissible={!saving}
      accessibilityLabel="Revisar grabación"
      onOpenChange={open => {
        if (!open && !getVoiceSession().saving) closeVoiceView();
      }}
    >
      <DialogHeader>
        <DialogTitle>Revisar grabación</DialogTitle>
        <DialogDescription>{review.sourcesLabel} · {formatClock(review.durationMs)}</DialogDescription>
      </DialogHeader>
      {message ? <Text accessibilityLiveRegion="polite" variant="small" tone="muted">{message}</Text> : null}
      <MiniPlayer uri={review.uri} durationMs={review.durationMs} accessibilityLabel="Escuchar grabación" />
      <Field>
        <FieldLabel>Nombre</FieldLabel>
        <Input accessibilityLabel="Nombre" value={reviewName} maxLength={120} editable={!saving} onChangeText={setReviewName} />
      </Field>
      <DialogFooter>
        <Button variant="ghost" disabled={saving} onPress={() => void finishReview(false)}>Descartar</Button>
        <Button variant="outline" disabled={saving} onPress={() => void shareAudio(review, reviewName, review.name)}>Descargar</Button>
        <Button disabled={saving} haptic onPress={() => void finishReview(true)}>
          {saving ? 'Guardando…' : inserting ? 'Guardar e insertar' : 'Guardar grabación'}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
