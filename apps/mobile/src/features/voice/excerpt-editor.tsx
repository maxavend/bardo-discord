// ExcerptEditor.jsx: recortar, dividir, quitar o reemplazar tramos, omitir
// silencios, deshacer/rehacer, zoom con vista general y guardar como extracto
// o copia editada. La edición usa audio-timeline.js de la web sin cambios sobre
// PCM en JS; la escucha va por react-native-audio-api. Los gestos corren en el
// hilo de UI y React solo se entera al soltar. EQUIPO: voice.
import { joinAudio, replaceAudioRange, speechRanges, timelineRange } from '@bardo/shared/voice/audio-timeline.js';
import { randomUUID } from 'expo-crypto';
import * as Haptics from 'expo-haptics';
import { ChevronLeft, ChevronRight, Crop, Minus, Play, Plus, Redo2, Replace, Scissors, Search, Square, Trash2, Undo2 } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { ScrollView, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import { GestureDetector, useExclusiveGestures, usePanGesture, useTapGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useDerivedValue, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { useTokens } from '@/theme/theme';
import { Button, IconButton, ToolbarButton, MenuIcon, DropdownMenu, Field, FieldLabel, Icon, Input, Skeleton, Switch, Text } from '@/ui';
import { decodeFile, releasePreview, startPreview, type PreviewHandle } from './audio-engine';
import { AudioReplacement } from './audio-replacement';
import { AudioWaveform } from './audio-waveform';
import {
  audibleRanges, editedName, excerptName, historyLimit, newNoteId, offsetInRanges, rangesSeconds, remapCutPoints, rulerTicks,
  segmentAt, selectionClock, spliceMarks, splitPoint, timeOnWave, timelineLabel, trimMarks, waveformPeaks,
  type AudioFile, type Range, type VoiceNote,
} from './model';
import { createAudioExcerpt, pcmContext, type PcmBuffer } from './pcm';
import type { VoiceStorage } from './storage';
import { panelSlide } from './voice-motion';

const INSET = 14;
const HANDLE = 28;
/** Bajo 38rem las acciones secundarias pasan al menú «⋯»; bajo 34rem guardar/cancelar son íconos. */
const TOOLS_COLLAPSE = 608;
const SAVE_COMPACT = 544;

interface Decoded {
  buffer: PcmBuffer;
  peaks: number[];
}

interface Snapshot {
  audio: Decoded;
  marks: number[];
  edited: boolean;
  start: number;
  end: number;
}

export interface ExcerptEditorProps {
  note: VoiceNote;
  audio: AudioFile;
  storage: VoiceStorage;
  onSaved(note: VoiceNote): void;
  onClose(): void;
}

function timeAt(x: number, width: number, duration: number) {
  'worklet';
  const point = Math.max(0, Math.min(1, (x - INSET) / Math.max(1, width - 2 * INSET)));
  return Math.min(duration, Math.round(point * duration * 1000) / 1000);
}

export function ExcerptEditor({ note, audio: file, storage, onSaved, onClose }: ExcerptEditorProps) {
  const tokens = useTokens();
  const { height: windowHeight } = useWindowDimensions();
  const [audio, setAudio] = useState<Decoded | null>(null);
  const [problem, setProblem] = useState('');
  const [start, setStart] = useState(0);
  const [end, setEnd] = useState(0);
  const [name, setName] = useState(() => excerptName(note.name));
  const [skipSilence, setSkipSilence] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [previewElapsed, setPreviewElapsed] = useState(0);
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState<Snapshot[]>([]);
  const [future, setFuture] = useState<Snapshot[]>([]);
  const [marks, setMarks] = useState<number[]>(() => note.cutPoints || []);
  const [edited, setEdited] = useState(false);
  const [blade, setBlade] = useState(false);
  const [cursor, setCursor] = useState<number | null>(null);
  const [zoom, setZoom] = useState(1);
  const [replacing, setReplacing] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [width, setWidth] = useState(0);
  const [scrollPosition, setScrollPosition] = useState(0);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const scrollX = useRef(0);
  const zoomAnchor = useRef(0.5);
  const replacementAttempt = useRef(0);
  const preview = useRef<PreviewHandle | null>(null);
  const previewTimer = useRef<ReturnType<typeof setInterval> | null>(null);
  const saveLock = useRef(false);

  // --- Decodificar --------------------------------------------------------------
  useEffect(() => {
    let live = true;
    // Notas largas se editan a 22,05 kHz para no agotar la memoria del iPhone.
    const rate = note.durationMs > 10 * 60 * 1000 ? 22050 : undefined;
    decodeFile(file.uri, rate).then(buffer => {
      if (!live) return;
      setZoom(buffer.duration > 30 ? 2 : 1);
      setStart(0);
      setEnd(Math.floor(buffer.duration * 1000) / 1000 || buffer.duration);
      setAudio({ buffer, peaks: waveformPeaks(buffer, 256) });
    }).catch(() => {
      if (live) setProblem('No pudimos abrir este audio para recortarlo. Puedes descargar la nota original.');
    });
    return () => {
      live = false;
      replacementAttempt.current += 1;
      preview.current?.stop();
      preview.current = null;
      if (previewTimer.current) clearInterval(previewTimer.current);
      releasePreview();
    };
  }, [file.uri, note.durationMs]);

  const buffer = audio?.buffer ?? null;
  const duration = buffer?.duration || 0;
  const sampleRate = buffer?.sampleRate || 1;
  const valid = Boolean(buffer && start >= 0 && end <= duration + 1e-9 && Math.round(end * sampleRate) > Math.round(start * sampleRate));
  const [firstFrame, lastFrame]: Range = buffer && valid ? (timelineRange(buffer, start, end) as Range) : [0, 0];
  const partial = valid && Boolean(buffer) && (firstFrame > 0 || lastFrame < buffer!.length);
  const detectedSpeech = useMemo<Range[] | null>(() => (buffer ? (speechRanges(buffer) as Range[]) : null), [buffer]);
  const speech = skipSilence ? detectedSpeech : null;
  const selectedSeconds = buffer ? rangesSeconds(audibleRanges(firstFrame, lastFrame, speech), sampleRate) : 0;
  const wave = (elapsed: number) => timeOnWave(elapsed, { startSec: start, endSec: end, sampleRate, ranges: speech ? audibleRanges(firstFrame, lastFrame, speech) : null });
  const playhead = previewing ? wave(previewElapsed) : cursor ?? start;
  const clock = selectionClock(selectedSeconds, previewing, previewElapsed);
  const { ticks } = rulerTicks(duration, zoom);
  const compactTools = width < TOOLS_COLLAPSE;
  const compactSave = width < SAVE_COMPACT;
  const trackHeight = Math.min(280, Math.max(112, windowHeight * 0.25));
  const contentWidth = Math.max(1, width * zoom);

  // --- Escucha --------------------------------------------------------------------
  function stopPreview() {
    preview.current?.stop();
    preview.current = null;
    if (previewTimer.current) clearInterval(previewTimer.current);
    previewTimer.current = null;
    setPreviewing(false);
  }

  async function beginPreview(from: number, keep: Range[] | null) {
    if (!buffer) return;
    try {
      const ranges = keep ? audibleRanges(firstFrame, lastFrame, keep) : null;
      const offset = ranges ? offsetInRanges(from, ranges, sampleRate) : from - start;
      const playback = ranges ? joinAudio(pcmContext, buffer, ranges.map(([a, b]) => ({ source: buffer, start: a, end: b }))) : buffer;
      const remaining = ranges ? playback.duration - offset : end - from;
      if (remaining <= 0) return;
      const handle = await startPreview(playback, ranges ? offset : from, remaining, () => {
        preview.current = null;
        if (previewTimer.current) clearInterval(previewTimer.current);
        previewTimer.current = null;
        setPreviewing(false);
      });
      preview.current = handle;
      // Como la web: transcurrido = currentTime − inicio + desplazamiento en la selección.
      const elapsed = () => (ranges ? handle.elapsed() : handle.elapsed() - start);
      const limit = selectedSeconds;
      setPreviewElapsed(offset);
      setPreviewing(true);
      previewTimer.current = setInterval(() => {
        setPreviewElapsed(Math.min(limit, Math.max(0, elapsed())));
      }, 100);
    } catch {
      stopPreview();
      setProblem('No se pudo reproducir la selección.');
    }
  }

  function togglePreview() {
    if (preview.current) {
      stopPreview();
      return;
    }
    const from = cursor !== null && cursor >= start && cursor < end ? cursor : start;
    void beginPreview(from, speech);
  }

  function toggleSilence(checked: boolean) {
    const playing = Boolean(preview.current);
    const from = playing ? wave(previewElapsed) : null;
    setSkipSilence(checked);
    if (playing) {
      stopPreview();
      if (from !== null && from < end) void beginPreview(from, checked ? detectedSpeech : null);
    }
  }

  // --- Historial ----------------------------------------------------------------
  function snapshot(): Snapshot {
    return { audio: audio!, marks, edited, start, end };
  }

  function remember() {
    const entry = snapshot();
    setFuture([]);
    const limit = historyLimit(buffer!);
    setHistory(previous => [...previous, entry].slice(-limit));
  }

  function selectRange(from: number, to: number) {
    setStart(from);
    setEnd(to);
  }

  function restore(previous: Snapshot, message: string) {
    stopPreview();
    setAudio(previous.audio);
    setMarks(previous.marks);
    setEdited(previous.edited);
    selectRange(previous.start, previous.end);
    setCursor(null);
    setBlade(false);
    setProblem('');
    setFeedback(message);
    if (!previous.edited && name === editedName(note.name)) setName(excerptName(note.name));
    else if (previous.edited && name === excerptName(note.name)) setName(editedName(note.name));
  }

  function undo() {
    const previous = history[history.length - 1];
    if (!previous) return;
    setFuture([...future, snapshot()]);
    setHistory(history.slice(0, -1));
    restore(previous, 'Cambio deshecho.');
  }

  function redo() {
    const next = future[future.length - 1];
    if (!next) return;
    setHistory([...history, snapshot()]);
    setFuture(future.slice(0, -1));
    restore(next, 'Cambio rehecho.');
  }

  function markEdited() {
    if (!edited && name === excerptName(note.name)) setName(editedName(note.name));
    setEdited(true);
  }

  function commitAudio(next: PcmBuffer, nextMarks: number[], message: string) {
    stopPreview();
    remember();
    setAudio({ buffer: next, peaks: waveformPeaks(next, 256) });
    setMarks(nextMarks);
    selectRange(0, next.duration);
    setCursor(null);
    setBlade(false);
    setProblem('');
    setFeedback(message);
    markEdited();
  }

  // --- Ediciones ----------------------------------------------------------------
  function trimToSelection() {
    if (!partial || !buffer) return;
    try {
      const next = joinAudio(pcmContext, buffer, [{ source: buffer, start: firstFrame, end: lastFrame }]);
      commitAudio(next, trimMarks(marks, firstFrame, lastFrame, sampleRate), 'Recorte aplicado. Puedes deshacer el cambio.');
      setZoom(1);
    } catch {
      setProblem('No pudimos recortar la nota.');
    }
  }

  function removeSelection() {
    if (!partial || !buffer) return;
    try {
      const next = replaceAudioRange(pcmContext, buffer, firstFrame, lastFrame);
      commitAudio(next, spliceMarks(marks, start, end), 'Tramo quitado. Puedes deshacer el cambio.');
    } catch {
      setProblem('No pudimos quitar el tramo.');
    }
  }

  function openReplacement() {
    stopPreview();
    setBlade(false);
    setReplacing(true);
  }

  function closeReplacement() {
    replacementAttempt.current += 1;
    setReplacing(false);
  }

  async function replaceSelection(uri: string) {
    if (!buffer) return;
    const attempt = ++replacementAttempt.current;
    let replacement: PcmBuffer;
    try {
      replacement = await decodeFile(uri, sampleRate);
    } catch {
      throw new Error('No pudimos abrir ese audio. Prueba con un archivo WAV, MP3 o M4A.');
    }
    if (attempt !== replacementAttempt.current) return;
    const next = replaceAudioRange(pcmContext, buffer, firstFrame, lastFrame, replacement);
    commitAudio(next, spliceMarks(marks, start, end, replacement.duration), 'Tramo reemplazado. Puedes deshacer el cambio.');
    closeReplacement();
  }

  function splitAt(seconds: number) {
    const point = splitPoint(seconds, sampleRate, duration, marks);
    if (point === null) return;
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    remember();
    setMarks([...marks, point].sort((a, b) => a - b));
    markEdited();
    setCursor(point);
    setBlade(false);
    setFeedback(`División en ${timelineLabel(point)}. Selecciona un tramo para editarlo.`);
  }

  function updateStart(value: number) {
    stopPreview();
    setCursor(null);
    setStart(Math.max(0, Math.min(value, end - 0.001)));
  }

  function updateEnd(value: number) {
    stopPreview();
    setCursor(null);
    setEnd(Math.min(duration, Math.max(value, start + 0.001)));
  }

  // --- Línea de tiempo: valores en el hilo de UI --------------------------------
  const selStart = useSharedValue(0);
  const selEnd = useSharedValue(0);
  const cursorValue = useSharedValue(0);
  const trackWidth = useSharedValue(0);
  const dragging = useSharedValue(false);
  const anchor = useSharedValue(0);

  useEffect(() => {
    if (dragging.value) return;
    selStart.set(start);
    selEnd.set(end);
  }, [start, end, dragging, selStart, selEnd]);
  useEffect(() => {
    if (!dragging.value) cursorValue.set(playhead);
  }, [playhead, dragging, cursorValue]);
  useEffect(() => {
    trackWidth.value = contentWidth;
  }, [contentWidth, trackWidth]);

  function onDragStart(time: number) {
    stopPreview();
    setCursor(time);
  }
  function onDragEnd(from: number, to: number, canceled: boolean, previous: Range) {
    if (canceled) {
      selectRange(previous[0], previous[1]);
      setCursor(null);
      return;
    }
    selectRange(from, to);
    setCursor(null);
  }
  function onTap(time: number) {
    stopPreview();
    if (blade) {
      splitAt(time);
      return;
    }
    if (marks.length) {
      const [from, to] = segmentAt(marks, time, duration);
      selectRange(from, to);
      setCursor(from);
    } else {
      setCursor(time);
    }
  }

  const trackPan = usePanGesture({
    enabled: Boolean(buffer) && !saving,
    activeOffsetX: [-4, 4],
    failOffsetY: [-10, 10],
    onActivate: event => {
      'worklet';
      dragging.set(true);
      const origin = timeAt(event.x - event.translationX, trackWidth.value, duration);
      anchor.value = origin;
      cursorValue.set(timeAt(event.x, trackWidth.value, duration));
      scheduleOnRN(onDragStart, origin);
    },
    onUpdate: event => {
      'worklet';
      const time = timeAt(event.x, trackWidth.value, duration);
      cursorValue.set(time);
      if (blade) return;
      selStart.set(Math.min(time, anchor.value));
      selEnd.set(Math.max(time, anchor.value));
    },
    onDeactivate: event => {
      'worklet';
      dragging.set(false);
      if (blade) {
        scheduleOnRN(onTap, cursorValue.value);
        return;
      }
      scheduleOnRN(onDragEnd, selStart.value, selEnd.value, event.canceled, [start, end] as Range);
    },
  });
  const trackTap = useTapGesture({
    enabled: Boolean(buffer) && !saving,
    onActivate: event => {
      'worklet';
      scheduleOnRN(onTap, timeAt(event.x, trackWidth.value, duration));
    },
  });
  const trackGesture = useExclusiveGestures(trackPan, trackTap);

  const handleSpan = useDerivedValue(() => Math.max(1, trackWidth.value - 2 * INSET));
  const handleEnabled = Boolean(buffer) && !saving && !blade;
  const startHandle = useRangeDrag({ value: selStart, which: 'start', selStart, selEnd, dragging, pixels: handleSpan, duration, enabled: handleEnabled, onCommit: updateStart });
  const endHandle = useRangeDrag({ value: selEnd, which: 'end', selStart, selEnd, dragging, pixels: handleSpan, duration, enabled: handleEnabled, onCommit: updateEnd });

  const ratio = (seconds: number) => {
    'worklet';
    return duration ? Math.max(0, Math.min(1, seconds / duration)) : 0;
  };
  const inkStart = useDerivedValue(() => {
    const isPartial = selStart.value > 0.0005 || selEnd.value < duration - 0.0005;
    return isPartial ? ratio(selStart.value) : 0;
  });
  const inkEnd = useDerivedValue(() => {
    const isPartial = selStart.value > 0.0005 || selEnd.value < duration - 0.0005;
    return isPartial ? ratio(selEnd.value) : 0;
  });
  const overviewStart = useDerivedValue(() => ratio(selStart.value));
  const overviewEnd = useDerivedValue(() => ratio(selEnd.value));

  const span = (w: number) => {
    'worklet';
    return Math.max(1, w - 2 * INSET);
  };
  const tintStyle = useAnimatedStyle(() => {
    const isPartial = selStart.value > 0.0005 || selEnd.value < duration - 0.0005;
    const s = span(trackWidth.value);
    return {
      opacity: isPartial ? 1 : 0,
      left: INSET + ratio(selStart.value) * s,
      width: Math.max(0, (ratio(selEnd.value) - ratio(selStart.value)) * s),
    };
  });
  const startHandleStyle = useAnimatedStyle(() => ({ transform: [{ translateX: INSET + ratio(selStart.value) * span(trackWidth.value) - HANDLE / 2 }] }));
  const endHandleStyle = useAnimatedStyle(() => ({ transform: [{ translateX: INSET + ratio(selEnd.value) * span(trackWidth.value) - HANDLE / 2 }] }));
  const playheadStyle = useAnimatedStyle(() => ({ transform: [{ translateX: INSET + ratio(cursorValue.value) * span(trackWidth.value) - 1 }] }));

  // --- Zoom y vista general -----------------------------------------------------
  useEffect(() => {
    if (!width) return;
    const x = Math.max(0, Math.min(contentWidth - width, contentWidth * zoomAnchor.current - width / 2));
    requestAnimationFrame(() => scroll.current?.scrollTo({ x, animated: false }));
  }, [zoom, width, contentWidth]);

  function changeZoom(next: number) {
    zoomAnchor.current = partial ? (start + end) / (2 * duration) : (scrollX.current + width / 2) / contentWidth;
    setZoom(next);
  }

  function seekFromOverview(time: number) {
    const target = INSET + (time / duration) * (contentWidth - 2 * INSET);
    const x = Math.max(0, Math.min(contentWidth - width, target - width / 2));
    scroll.current?.scrollTo({ x, animated: false });
    const resume = Boolean(preview.current) && valid && time >= start && time < end;
    stopPreview();
    setCursor(time);
    if (resume) void beginPreview(time, speech);
  }

  const overviewWidth = useSharedValue(0);
  const overviewPan = usePanGesture({
    enabled: Boolean(buffer) && !saving,
    minDistance: 0,
    onBegin: event => {
      'worklet';
      cursorValue.set(Math.max(0, Math.min(1, event.x / Math.max(1, overviewWidth.value))) * duration);
    },
    onUpdate: event => {
      'worklet';
      cursorValue.set(Math.max(0, Math.min(1, event.x / Math.max(1, overviewWidth.value))) * duration);
    },
    onFinalize: () => {
      'worklet';
      scheduleOnRN(seekFromOverview, Math.round(cursorValue.value * 1000) / 1000);
    },
  });
  const overviewStartGrip = useRangeDrag({ value: selStart, which: 'start', selStart, selEnd, dragging, pixels: overviewWidth, duration, enabled: handleEnabled, onCommit: updateStart });
  const overviewEndGrip = useRangeDrag({ value: selEnd, which: 'end', selStart, selEnd, dragging, pixels: overviewWidth, duration, enabled: handleEnabled, onCommit: updateEnd });

  const overviewSelection = useAnimatedStyle(() => ({
    left: overviewStart.value * overviewWidth.value,
    width: Math.max(0, overviewEnd.value - overviewStart.value) * overviewWidth.value,
  }));
  const overviewStartGripStyle = useAnimatedStyle(() => ({ transform: [{ translateX: overviewStart.value * overviewWidth.value - 14 }] }));
  const overviewEndGripStyle = useAnimatedStyle(() => ({ transform: [{ translateX: overviewEnd.value * overviewWidth.value }] }));
  const overviewPlayhead = useAnimatedStyle(() => ({ transform: [{ translateX: ratio(cursorValue.value) * overviewWidth.value - 1.5 }] }));

  // --- Guardar --------------------------------------------------------------------
  async function save() {
    if ((!valid && !edited) || !name.trim() || saveLock.current || !buffer) return;
    saveLock.current = true;
    setSaving(true);
    stopPreview();
    setProblem('');
    try {
      const whole = edited || (skipSilence && !partial);
      const ranges = audibleRanges(whole ? 0 : firstFrame, whole ? buffer.length : lastFrame, speech);
      const output = speech ? joinAudio(pcmContext, buffer, ranges.map(([a, b]) => ({ source: buffer, start: a, end: b }))) : buffer;
      const excerpt = createAudioExcerpt(output, speech || whole ? 0 : start, speech ? output.duration : whole ? duration : end);
      const selected: VoiceNote = {
        id: newNoteId(randomUUID),
        createdAt: Date.now(),
        name: name.trim(),
        durationMs: excerpt.durationMs,
        mimeType: excerpt.mimeType,
        sourcesLabel: note.sourcesLabel,
        fileSize: excerpt.bytes.length,
        cutPoints: remapCutPoints(marks, ranges, sampleRate),
        excerptOf: whole ? null : { id: note.id, name: note.name, startMs: Math.round(start * 1000), endMs: Math.round(end * 1000) },
      };
      const stored = await storage.savePersonal(selected, { bytes: excerpt.bytes });
      onSaved(stored);
    } catch {
      setProblem('No se pudo guardar el extracto. Revisa el espacio disponible y vuelve a intentarlo.');
    } finally {
      saveLock.current = false;
      setSaving(false);
    }
  }

  const saveAsCopy = edited || (skipSilence && !partial);
  const saveLabel = saving ? 'Guardando…' : saveAsCopy ? 'Guardar copia' : 'Guardar extracto';
  const canSave = (valid || edited) && Boolean(name.trim()) && !saving;

  return (
    <Animated.View
      entering={panelSlide}
      accessibilityLabel="Recortar nota"
      className="gap-3.5 border-t border-border py-4"
      onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)}
    >
      <View className={compactSave ? 'flex-row items-end gap-2' : 'flex-row flex-wrap items-end gap-3'}>
        {audio ? (
          <Field className="min-w-0 flex-1">
            <FieldLabel>{saveAsCopy ? 'Nombre de la copia' : 'Nombre del extracto'}</FieldLabel>
            <Input
              accessibilityLabel={saveAsCopy ? 'Nombre de la copia' : 'Nombre del extracto'}
              value={name}
              maxLength={120}
              editable={!saving}
              onChangeText={setName}
            />
          </Field>
        ) : <View className="flex-1" />}
        <View className="flex-row gap-2">
          {compactSave ? (
            <>
              <ToolbarButton secondary icon="xmark" label="Cancelar" busy={saving} onPress={onClose} />
              {audio ? (
                <ToolbarButton icon="checkmark" label={saving ? 'Guardando…' : saveLabel} busy={!canSave || saving} onPress={() => void save()} />
              ) : null}
            </>
          ) : (
            <>
              <Button variant="ghost" size="sm" disabled={saving} onPress={onClose}>Cancelar</Button>
              {audio ? <Button size="sm" disabled={!canSave} haptic onPress={() => void save()}>{saveLabel}</Button> : null}
            </>
          )}
        </View>
      </View>

      {!audio && !problem ? <View accessibilityRole="progressbar" accessibilityLabel="Preparando la forma de onda…" className="gap-3">
        <Skeleton width="100%" height={108} className="rounded-2xl" />
        <Skeleton width="65%" height={16} />
      </View> : null}

      {audio ? (
        <View className="gap-3">
          <View accessibilityRole="toolbar" accessibilityLabel="Herramientas de edición" className="flex-row flex-wrap items-center gap-2">
            <View accessibilityRole="toolbar" accessibilityLabel="Historial de edición" className="flex-row gap-1">
              <IconButton variant="secondary" disabled={!history.length || saving} label="Deshacer" onPress={undo}>
                <Icon as={Undo2} />
              </IconButton>
              <IconButton variant="secondary" disabled={!future.length || saving} label="Rehacer" onPress={redo}>
                <Icon as={Redo2} />
              </IconButton>
            </View>
            <Button
              variant={blade ? 'default' : 'secondary'}
              accessibilityState={{ selected: blade }}
              accessibilityHint="Divide la pista donde pulses"
              disabled={saving}
              onPress={() => {
                stopPreview();
                setBlade(!blade);
              }}
            >
              <Icon as={Scissors} />
              Dividir
            </Button>
            {compactTools ? (
              <DropdownMenu
                accessibilityLabel="Más opciones de edición"
                trigger={<MenuIcon secondary />}
                items={[
                  { label: 'Reemplazar', icon: 'arrow.left.arrow.right', disabled: !valid || saving, onSelect: openReplacement },
                  { label: 'Quitar tramo', icon: 'trash', disabled: !partial || saving, onSelect: removeSelection },
                  { type: 'separator' },
                  { type: 'checkbox', label: 'Omitir silencios', checked: skipSilence, disabled: saving, onCheckedChange: toggleSilence },
                ]}
              />
            ) : (
              <>
                <Button variant="secondary" disabled={!valid || saving} onPress={openReplacement}>
                  <Icon as={Replace} />
                  Reemplazar
                </Button>
                <Button variant="secondary" disabled={!partial || saving} onPress={removeSelection}>
                  <Icon as={Trash2} />
                  Quitar tramo
                </Button>
                <View className="min-h-11 flex-row items-center gap-2 rounded-full bg-muted px-3">
                  <Text variant="small">Omitir silencios</Text>
                  <Switch size="sm" accessibilityLabel="Omitir silencios" checked={skipSilence} disabled={saving} onCheckedChange={toggleSilence} />
                </View>
              </>
            )}
          </View>

          <ScrollView
            ref={scroll}
            horizontal
            scrollEnabled={false}
            showsHorizontalScrollIndicator={false}
            scrollEventThrottle={16}
            onScroll={event => {
              const x = event.nativeEvent.contentOffset.x;
              scrollX.current = x;
              const travel = contentWidth - width;
              setScrollPosition(travel > 0 ? x / travel : 0);
            }}
            className="rounded-xl"
          >
            <View style={{ width: contentWidth }}>
              <GestureDetector gesture={trackGesture}>
                <View
                  accessible
                  accessibilityLabel={blade ? 'Dividir activo. Toca la onda donde quieras dividir.' : 'Línea de tiempo. Arrastra sobre la onda para seleccionar un tramo.'}
                  accessibilityActions={blade ? [{ name: 'activate', label: 'Dividir aquí' }] : []}
                  onAccessibilityAction={() => splitAt(cursor ?? (start + end) / 2)}
                  style={{ height: trackHeight, backgroundColor: tokens.muted, borderRadius: 10, overflow: 'visible' }}
                >
                  <Animated.View pointerEvents="none" style={[{ position: 'absolute', top: 0, bottom: 0, backgroundColor: tokens.primary10 }, tintStyle]} />
                  <View pointerEvents="none" style={{ position: 'absolute', top: 0, bottom: 0, left: INSET, right: INSET }}>
                    <AudioWaveform
                      peaks={audio.peaks}
                      startValue={inkStart}
                      endValue={inkEnd}
                      height={trackHeight}
                      strokeWidth={Math.min(3, Math.max(0.6, (width * zoom) / 465))}
                    />
                    {marks.map(mark => (
                      <View
                        key={mark}
                        style={{ position: 'absolute', top: -8, bottom: -8, width: 1, left: `${(mark / duration) * 100}%`, backgroundColor: tokens.primary, opacity: 0.85 }}
                      >
                        <View style={{ position: 'absolute', top: 0, left: -2, width: 5, height: 4, backgroundColor: tokens.primary }} />
                      </View>
                    ))}
                  </View>
                  <Animated.View
                    pointerEvents="none"
                    style={[{ position: 'absolute', top: -3, bottom: -3, width: 2, backgroundColor: tokens.foreground, borderColor: tokens.background, borderWidth: 0.5 }, playheadStyle]}
                  />
                  {!blade ? (
                    <>
                      <TrimGrip style={startHandleStyle} gesture={startHandle} label="Ajustar inicio" value={start} onNudge={delta => updateStart(Math.round((start + delta) * 1000) / 1000)} color={tokens.primary} />
                      <TrimGrip style={endHandleStyle} gesture={endHandle} label="Ajustar fin" value={end} onNudge={delta => updateEnd(Math.round((end + delta) * 1000) / 1000)} color={tokens.primary} />
                    </>
                  ) : null}
                </View>
              </GestureDetector>
              <View accessible={false} importantForAccessibility="no-hide-descendants" style={{ height: 24, marginHorizontal: INSET }}>
                {ticks.map(tick => (
                  <Text key={tick} variant="caption" tone="muted" style={{ position: 'absolute', top: 6, left: `${(tick / duration) * 100}%`, fontSize: 10, fontVariant: ['tabular-nums'] }}>
                    {timelineLabel(tick)}
                  </Text>
                ))}
                <Text variant="caption" tone="muted" style={{ position: 'absolute', top: 6, right: 0, fontSize: 10, fontVariant: ['tabular-nums'] }}>
                  {timelineLabel(duration)}
                </Text>
              </View>
            </View>
          </ScrollView>

          <View className="gap-2 bg-background py-1">
            <View accessibilityRole="toolbar" accessibilityLabel="Zoom de la línea de tiempo" className="flex-row items-center justify-end gap-1">
              <Icon as={Search} size={14} color="mutedForeground" />
              <IconButton variant="ghost" label="Alejar línea de tiempo" disabled={zoom === 1} onPress={() => changeZoom(zoom / 2)}>
                <Icon as={Minus} />
              </IconButton>
              <IconButton variant="ghost" label="Acercar línea de tiempo" disabled={zoom === 8} onPress={() => changeZoom(zoom * 2)}>
                <Icon as={Plus} />
              </IconButton>
            </View>
            <GestureDetector gesture={overviewPan}>
              <View
                accessible
                accessibilityRole="adjustable"
                accessibilityLabel="Ir a un punto de la grabación"
                accessibilityValue={{ text: timelineLabel(playhead) }}
                accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
                onAccessibilityAction={event => seekFromOverview(Math.max(0, Math.min(duration, playhead + (event.nativeEvent.actionName === 'increment' ? 1 : -1))))}
                onLayout={event => {
                  overviewWidth.value = event.nativeEvent.layout.width;
                }}
                style={{ marginHorizontal: 16, height: 44, borderRadius: 6, backgroundColor: tokens.muted, overflow: 'visible' }}
              >
                <AudioWaveform peaks={audio.peaks} startValue={overviewStart} endValue={overviewEnd} height={44} />
                <Animated.View
                  pointerEvents="none"
                  style={[{ position: 'absolute', top: 0, bottom: 0, borderWidth: 1, borderColor: tokens.primary, backgroundColor: `${tokens.primary}26` }, overviewSelection]}
                />
                {!blade ? (
                  <>
                    <GestureDetector gesture={overviewStartGrip}>
                      <Animated.View
                        accessible
                        accessibilityRole="adjustable"
                        accessibilityLabel="Ajustar inicio en la onda completa"
                        accessibilityValue={{ text: `${start} segundos` }}
                        hitSlop={{ left: 15, right: 15 }}
                        style={[{ position: 'absolute', top: 0, bottom: 0, width: 14, borderTopLeftRadius: 6, borderBottomLeftRadius: 6, backgroundColor: tokens.primary, alignItems: 'center', justifyContent: 'center' }, overviewStartGripStyle]}
                      >
                        <Icon as={ChevronLeft} size={12} color="primaryForeground" />
                      </Animated.View>
                    </GestureDetector>
                    <GestureDetector gesture={overviewEndGrip}>
                      <Animated.View
                        accessible
                        accessibilityRole="adjustable"
                        accessibilityLabel="Ajustar fin en la onda completa"
                        accessibilityValue={{ text: `${end} segundos` }}
                        hitSlop={{ left: 15, right: 15 }}
                        style={[{ position: 'absolute', top: 0, bottom: 0, width: 14, borderTopRightRadius: 6, borderBottomRightRadius: 6, backgroundColor: tokens.primary, alignItems: 'center', justifyContent: 'center' }, overviewEndGripStyle]}
                      >
                        <Icon as={ChevronRight} size={12} color="primaryForeground" />
                      </Animated.View>
                    </GestureDetector>
                  </>
                ) : null}
                <Animated.View pointerEvents="none" style={[{ position: 'absolute', top: 0, bottom: 0, width: 3, backgroundColor: tokens.foreground }, overviewPlayhead]} />
                {zoom > 1 ? (
                  <View
                    pointerEvents="none"
                    style={{ position: 'absolute', top: 0, height: 2, left: `${scrollPosition * (100 - 100 / zoom)}%`, width: `${100 / zoom}%`, backgroundColor: tokens.mutedForeground, opacity: 0.7 }}
                  />
                ) : null}
              </View>
            </GestureDetector>
            <View className="flex-row flex-wrap items-center gap-2">
              <IconButton
                variant="secondary"
                disabled={!valid || saving}
                label={previewing ? 'Detener selección' : 'Escuchar selección'}
                onPress={togglePreview}
              >
                {previewing ? <Icon as={Square} fill={tokens.secondaryForeground} /> : <View style={{ marginLeft: 1 }}><Icon as={Play} /></View>}
              </IconButton>
              <Button variant="secondary" size="sm" disabled={!partial || saving} onPress={trimToSelection}>
                <Icon as={Crop} />
                Recortar
              </Button>
              {valid ? (
                <Text
                  accessibilityRole="timer"
                  accessibilityLabel={`${previewing ? 'Tiempo transcurrido del extracto' : 'Duración del extracto'}: ${clock}`}
                  heading
                  weight="semibold"
                  style={{ fontSize: 24, lineHeight: 31, letterSpacing: -0.84, fontVariant: ['tabular-nums'] }}
                >
                  {clock}
                </Text>
              ) : null}
            </View>
          </View>
        </View>
      ) : null}

      {audio && !valid ? <Text accessibilityLiveRegion="polite" tone="destructive">Elige un inicio anterior al fin, dentro de la duración de la nota.</Text> : null}
      {blade ? <Text accessibilityLiveRegion="polite" variant="caption" tone="muted">Pulsa sobre la onda donde quieras dividir.</Text> : null}
      {feedback ? <Text accessibilityLiveRegion="polite" variant="caption" tone="muted">{feedback}</Text> : null}
      {replacing ? <AudioReplacement onClose={closeReplacement} onReplace={replaceSelection} /> : null}
      {problem ? <Text accessibilityRole="alert" tone="destructive">{problem}</Text> : null}
    </Animated.View>
  );
}

/** Asa de recorte: 28 pt de ancho a toda altura; línea de 1 pt y puntos de 8 pt arriba y abajo. */
function TrimGrip({ style, gesture, label, value, onNudge, color }: {
  style: ReturnType<typeof useAnimatedStyle>;
  gesture: ReturnType<typeof usePanGesture>;
  label: string;
  value: number;
  onNudge(delta: number): void;
  color: string;
}) {
  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={label}
        accessibilityValue={{ text: `${value} segundos` }}
        accessibilityActions={[
          { name: 'increment' },
          { name: 'decrement' },
          { name: 'forward', label: 'Mover 0,1 s adelante' },
          { name: 'back', label: 'Mover 0,1 s atrás' },
        ]}
        onAccessibilityAction={event => {
          const name = event.nativeEvent.actionName;
          onNudge(name === 'increment' ? 0.01 : name === 'decrement' ? -0.01 : name === 'forward' ? 0.1 : -0.1);
        }}
        hitSlop={{ left: 8, right: 8 }}
        style={[{ position: 'absolute', top: 0, bottom: 0, left: 0, width: HANDLE, alignItems: 'center' }, style]}
      >
        <View style={{ position: 'absolute', top: 0, bottom: 0, width: 1, backgroundColor: color }} />
        <View style={{ position: 'absolute', top: -4, width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
        <View style={{ position: 'absolute', bottom: -4, width: 8, height: 8, borderRadius: 4, backgroundColor: color }} />
      </Animated.View>
    </GestureDetector>
  );
}

/** Arrastre de un extremo de la selección (asa de la pista o de la vista general). */
function useRangeDrag({ value, which, selStart, selEnd, dragging, pixels, duration, enabled, onCommit }: {
  value: SharedValue<number>;
  which: 'start' | 'end';
  selStart: SharedValue<number>;
  selEnd: SharedValue<number>;
  dragging: SharedValue<boolean>;
  /** Puntos que ocupa la duración completa. */
  pixels: SharedValue<number>;
  duration: number;
  enabled: boolean;
  onCommit(seconds: number): void;
}) {
  const origin = useSharedValue(0);
  return usePanGesture({
    enabled,
    minDistance: 0,
    onBegin: () => {
      'worklet';
      dragging.set(true);
      origin.value = value.value;
    },
    onUpdate: event => {
      'worklet';
      const next = origin.value + (event.translationX / Math.max(1, pixels.value)) * duration;
      value.set(which === 'start'
        ? Math.max(0, Math.min(next, selEnd.value - 0.001))
        : Math.min(duration, Math.max(next, selStart.value + 0.001)));
    },
    onFinalize: () => {
      'worklet';
      dragging.set(false);
      scheduleOnRN(onCommit, Math.round(value.value * 1000) / 1000);
    },
  });
}
