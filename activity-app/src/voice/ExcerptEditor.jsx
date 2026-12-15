import {useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {Check, ChevronLeft, ChevronRight, Crop, Minus, MoreHorizontal, Play, Plus, Redo as Redo2, Replace, Scissors, Search, Square, Undo as Undo2, X} from '@keyline-icons/react';
import { Trash2 } from '@keyline-icons/react/shadcn';
import {ButtonGroup, ButtonGroupSeparator} from '@/components/ui/button-group';
import {Button} from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup,
  DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {Switch} from '@/components/ui/switch';
import {Input} from '@/components/ui/input';
import {Field, FieldLabel} from '@/components/ui/field';
import {AudioReplacement} from './AudioReplacement.jsx';
import {joinAudio, replaceAudioRange, speechRanges, timelineRange} from './audio-timeline.js';
import {AudioWaveform} from './AudioWaveform.jsx';
import {createAudioExcerpt, waveformPeaks} from './audio-excerpt.js';

function formatExcerptClock(tenths) {
  const minutes = Math.floor(tenths / 600);
  const wholeSeconds = String(Math.floor(tenths / 10) % 60).padStart(2, '0');
  return `${minutes}:${wholeSeconds},${tenths % 10}`;
}

function timelineLabel(seconds) {
  return formatExcerptClock(Math.floor(seconds * 10)).split(',')[0];
}

function TrimHandle({label, value, update, duration, disabled, overview = false}) {
  return <input className="voice-trim-handle" type="range" min="0" max={duration} step="0.001"
    aria-label={`Ajustar ${label}${overview ? ' en la onda completa' : ''}`} aria-valuetext={`${value} segundos`} disabled={disabled}
    value={value || 0} onChange={event => update(event.target.value)}
    onKeyDown={event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const delta = event.shiftKey ? 100 : 10;
      const milliseconds = Math.round(Number(value) * 1000);
      update((milliseconds + (event.key === 'ArrowLeft' ? -delta : delta)) / 1000);
    }} />;
}

export function ExcerptEditor({note, blob, storage, onSaved, onClose}) {
  const [audio, setAudio] = useState(null);
  const [problem, setProblem] = useState('');
  const [start, setStart] = useState('0');
  const [end, setEnd] = useState('');
  const [name, setName] = useState(() => `Extracto de ${note.name}`.slice(0, 120));
  const [skipSilence, setSkipSilence] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [previewElapsed, setPreviewElapsed] = useState(0);
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState([]);
  const [future, setFuture] = useState([]);
  const [marks, setMarks] = useState(() => note.cutPoints || []);
  const [edited, setEdited] = useState(false);
  const [blade, setBlade] = useState(false);
  const [cursor, setCursor] = useState(null);
  const [zoom, setZoom] = useState(1);
  const [scrollPosition, setScrollPosition] = useState(0);
  const scrollTrack = useRef(null);
  const zoomAnchor = useRef(0.5);
  const [replacing, setReplacing] = useState(false);
  const [feedback, setFeedback] = useState('');
  const gesture = useRef(null);
  const track = useRef(null);
  const replacementAttempt = useRef(0);
  const sourceRef = useRef(null);
  const previewStart = useRef({time: 0, offset: 0});
  const saveLock = useRef(false);

  useEffect(() => {
    let live = true;
    let context;
    async function decode() {
      try {
        const Context = window.AudioContext || window.webkitAudioContext;
        context = new Context();
        const buffer = await context.decodeAudioData(await blob.arrayBuffer());
        if (!live) return;
        setZoom(buffer.duration > 30 ? 2 : 1);
        setEnd(String(Math.floor(buffer.duration * 1000) / 1000 || buffer.duration));
        setAudio({context, buffer, peaks: waveformPeaks(buffer, 256)});
      } catch {
        if (live) setProblem('No pudimos abrir este audio para recortarlo. Puedes descargar la nota original.');
      }
    }
    void decode();
    return () => {
      live = false;
      replacementAttempt.current++;
      if (sourceRef.current) {
        sourceRef.current.onended = null;
        sourceRef.current.stop();
        sourceRef.current.disconnect();
        sourceRef.current = null;
      }
      if (context && context.state !== 'closed') void context.close().catch(() => {});
    };
  }, [blob]);

  const startSec = Number(start);
  const endSec = Number(end);
  const duration = audio?.buffer.duration || 0;
  const valid = Boolean(audio && start !== '' && end !== '' && startSec >= 0 && endSec <= duration &&
    Math.round(endSec * audio.buffer.sampleRate) > Math.round(startSec * audio.buffer.sampleRate));

  const [firstFrame, lastFrame] = audio && valid ? timelineRange(audio.buffer, startSec, endSec) : [0, 0];
  const partial = valid && (firstFrame > 0 || lastFrame < audio.buffer.length);
  const detectedSpeech = useMemo(() => audio ? speechRanges(audio.buffer) : null, [audio]);
  const speech = skipSilence ? detectedSpeech : null;
  function audibleRanges(first, last, keep = speech) {
    const ranges = keep?.map(([from, to]) => [Math.max(first, from), Math.min(last, to)])
      .filter(([from, to]) => to > from);
    return ranges?.length ? ranges : [[first, last]];
  }
  const selectedSeconds = audio ? audibleRanges(firstFrame, lastFrame)
    .reduce((length, [from, to]) => length + to - from, 0) / audio.buffer.sampleRate : 0;
  const tickGoal = duration / (4 * zoom);
  const tickUnit = 10 ** Math.floor(Math.log10(Math.max(1, tickGoal)));
  const spacing = ([1, 2, 5, 10].find(step => step * tickUnit >= tickGoal) || 10) * tickUnit;
  const ticks = Array.from({length: Math.ceil(duration / spacing)}, (_, index) => index * spacing);
  const position = seconds => `${Math.max(0, Math.min(100, seconds * 100 / duration))}%`;
  function timeOnWave(elapsed) {
    if (!speech) return startSec + elapsed;
    let frames = elapsed * audio.buffer.sampleRate;
    for (const [from, to] of audibleRanges(firstFrame, lastFrame)) {
      if (frames < to - from) return (from + frames) / audio.buffer.sampleRate;
      frames -= to - from;
    }
    return endSec;
  }
  const playhead = previewing ? timeOnWave(previewElapsed) : cursor ?? startSec;
  const clock = previewing ? formatExcerptClock(Math.floor(previewElapsed * 10))
    : selectedSeconds < 0.1 ? '< 0:00,1' : formatExcerptClock(Math.round(selectedSeconds * 10));

  useEffect(() => {
    if (!previewing || !audio) return undefined;
    const timer = setInterval(() => {
      setPreviewElapsed(Math.min(selectedSeconds, Math.max(0, audio.context.currentTime - previewStart.current.time + previewStart.current.offset)));
    }, 100);
    return () => clearInterval(timer);
  }, [audio, previewing, selectedSeconds]);

  function stopPreview() {
    if (sourceRef.current) {
      sourceRef.current.onended = null;
      sourceRef.current.stop();
      sourceRef.current.disconnect();
      sourceRef.current = null;
    }
    setPreviewing(false);
  }

  function togglePreview() {
    if (sourceRef.current) {
      stopPreview();
      return;
    }
    const from = cursor !== null && cursor >= startSec && cursor < endSec ? cursor : startSec;
    void startPreview(from, speech);
  }

  function toggleSilence(checked) {
    const playing = Boolean(sourceRef.current);
    const clock = previewStart.current;
    const from = playing ? timeOnWave(audio.context.currentTime - clock.time + clock.offset) : null;
    setSkipSilence(checked);
    if (playing) {
      stopPreview();
      if (from < endSec) void startPreview(from, checked ? detectedSpeech : null);
    }
  }

  async function startPreview(from, keep) {
    const {context, buffer} = audio;
    try {
      const ranges = keep ? audibleRanges(firstFrame, lastFrame, keep) : null;
      const offset = ranges
        ? ranges.reduce((frames, [start, end]) => frames + Math.max(0, Math.min(end, from * buffer.sampleRate) - start), 0) / buffer.sampleRate
        : from - startSec;
      const playback = ranges ? joinAudio(context, buffer, ranges.map(([start, end]) => ({source: buffer, start, end}))) : buffer;
      const remaining = ranges ? playback.duration - offset : endSec - from;
      if (remaining <= 0) return;
      const source = context.createBufferSource();
      source.buffer = playback;
      source.connect(context.destination);
      source.onended = () => {
        source.disconnect();
        sourceRef.current = null;
        setPreviewing(false);
      };
      sourceRef.current = source;
      previewStart.current = {time: context.currentTime, offset};
      setPreviewElapsed(offset);
      source.start(previewStart.current.time, ranges ? offset : from, remaining);
      setPreviewing(true);
      await context.resume();
    } catch {
      if (sourceRef.current) stopPreview();
      setProblem('No se pudo reproducir la selección.');
    }
  }

  function snapshot() {
    return {audio, marks, edited, start, end};
  }

  function remember() {
    const entry = snapshot();
    setFuture([]);
    // Keep undo useful without retaining unbounded decoded takes.
    const limit = audio.buffer.length * audio.buffer.numberOfChannels * 4 > 32 * 1024 * 1024 ? 1 : 5;
    setHistory(previous => [...previous, entry].slice(-limit));
  }

  function selectRange(from, to) {
    setStart(String(from));
    setEnd(String(to));
  }

  function undo() {
    const previous = history.at(-1);
    if (!previous) return;
    setFuture([...future, snapshot()]);
    setHistory(history.slice(0, -1));
    restore(previous, 'Cambio deshecho.');
  }

  function redo() {
    const next = future.at(-1);
    if (!next) return;
    setHistory([...history, snapshot()]);
    setFuture(future.slice(0, -1));
    restore(next, 'Cambio rehecho.');
  }

  function restore(previous, message) {
    stopPreview();
    setAudio(previous.audio);
    setMarks(previous.marks);
    setEdited(previous.edited);
    selectRange(previous.start, previous.end);
    setCursor(null);
    setBlade(false);
    setProblem('');
    setFeedback(message);
    if (!previous.edited && name === `Edición de ${note.name}`.slice(0, 120)) {
      setName(`Extracto de ${note.name}`.slice(0, 120));
    } else if (previous.edited && name === `Extracto de ${note.name}`.slice(0, 120)) {
      setName(`Edición de ${note.name}`.slice(0, 120));
    }
  }

  function markEdited() {
    if (!edited && name === `Extracto de ${note.name}`.slice(0, 120)) setName(`Edición de ${note.name}`.slice(0, 120));
    setEdited(true);
  }

  function commitAudio(buffer, nextMarks, message) {
    stopPreview();
    remember();
    setAudio({...audio, buffer, peaks: waveformPeaks(buffer, 256)});
    setMarks(nextMarks);
    selectRange(0, buffer.duration);
    setCursor(null);
    setBlade(false);
    setProblem('');
    setFeedback(message);
    markEdited();
  }

  function spliceMarks(replacementDuration = 0) {
    return marks.filter(mark => mark < startSec || mark > endSec)
      .map(mark => mark < startSec ? mark : mark - (endSec - startSec) + replacementDuration);
  }

  function trimToSelection() {
    if (!partial) return;
    try {
      const buffer = joinAudio(audio.context, audio.buffer, [{source: audio.buffer, start: firstFrame, end: lastFrame}]);
      const offset = firstFrame / audio.buffer.sampleRate;
      const kept = marks.filter(mark => mark > offset && mark < lastFrame / audio.buffer.sampleRate)
        .map(mark => mark - offset);
      commitAudio(buffer, kept, 'Recorte aplicado. Puedes deshacer el cambio.');
      setZoom(1);
    } catch {
      setProblem('No pudimos recortar la nota.');
    }
  }

  function updateStart(value) {
    stopPreview();
    setCursor(null);
    setStart(String(Math.max(0, Math.min(Number(value), endSec - 0.001))));
  }

  function updateEnd(value) {
    stopPreview();
    setCursor(null);
    setEnd(String(Math.min(duration, Math.max(Number(value), startSec + 0.001))));
  }

  function removeSelection() {
    if (!partial) return;
    try {
      const buffer = replaceAudioRange(audio.context, audio.buffer, firstFrame, lastFrame);
      commitAudio(buffer, spliceMarks(), 'Tramo quitado. Puedes deshacer el cambio.');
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
    replacementAttempt.current++;
    setReplacing(false);
  }

  async function replaceSelection(blob) {
    const attempt = ++replacementAttempt.current;
    let replacement;
    try {
      replacement = await audio.context.decodeAudioData(await blob.arrayBuffer());
    } catch {
      throw new Error('No pudimos abrir ese audio. Prueba con un archivo WAV, MP3 o M4A.');
    }
    if (attempt !== replacementAttempt.current) return;
    const buffer = replaceAudioRange(audio.context, audio.buffer, firstFrame, lastFrame, replacement);
    commitAudio(buffer, spliceMarks(replacement.duration), 'Tramo reemplazado. Puedes deshacer el cambio.');
    closeReplacement();
  }

  function splitAt(seconds) {
    const point = Math.round(seconds * audio.buffer.sampleRate) / audio.buffer.sampleRate;
    if (point <= 0 || point >= duration || marks.includes(point)) return;
    remember();
    setMarks([...marks, point].sort((a, b) => a - b));
    markEdited();
    setCursor(point);
    setBlade(false);
    setFeedback(`División en ${timelineLabel(point)}. Selecciona un tramo para editarlo.`);
  }

  function pointerTime(event) {
    const rect = track.current.getBoundingClientRect();
    const point = Math.max(0, Math.min(1, (event.clientX - rect.left - 14) / Math.max(1, rect.width - 28)));
    return Math.min(duration, Number((point * duration).toFixed(3)));
  }

  function startGesture(event) {
    if (event.button !== 0 || !event.isPrimary || event.target.closest('input') || saving) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const time = pointerTime(event);
    stopPreview();
    gesture.current = {time, x: event.clientX, dragged: false, start, end};
    setCursor(time);
  }

  function moveGesture(event) {
    const active = gesture.current;
    if (!active) return;
    const time = pointerTime(event);
    setCursor(time);
    if (blade) return;
    if (!active.dragged && Math.abs(event.clientX - active.x) < 4) return;
    active.dragged = true;
    selectRange(Math.min(time, active.time), Math.max(time, active.time));
  }

  function endGesture(event) {
    const active = gesture.current;
    gesture.current = null;
    if (!active) return;
    const time = pointerTime(event);
    if (blade) splitAt(time);
    else if (active.dragged) setCursor(null);
    else if (marks.length) {
      const from = marks.findLast(mark => mark <= time) ?? 0;
      selectRange(from, marks.find(mark => mark > time) ?? duration);
      setCursor(from);
    }
  }

  function cancelGesture() {
    const active = gesture.current;
    gesture.current = null;
    if (active?.dragged) selectRange(active.start, active.end);
    setCursor(null);
  }

  useLayoutEffect(() => {
    const pane = scrollTrack.current;
    if (pane) pane.scrollLeft = pane.scrollWidth * zoomAnchor.current - pane.clientWidth / 2;
  }, [zoom]);

  function changeZoom(next) {
    const pane = scrollTrack.current;
    zoomAnchor.current = partial ? (startSec + endSec) / (2 * duration)
      : (pane.scrollLeft + pane.clientWidth / 2) / pane.scrollWidth;
    setZoom(next);
  }

  function scrollTimeline(event) {
    const pane = event.currentTarget;
    const travel = pane.scrollWidth - pane.clientWidth;
    setScrollPosition(travel ? pane.scrollLeft / travel : 0);
  }

  function seekFromOverview(event) {
    const time = Number(event.target.value);
    const pane = scrollTrack.current;
    const timelineWidth = pane.firstElementChild.offsetWidth;
    const target = 14 + time / duration * (timelineWidth - 28);
    pane.scrollLeft = target - pane.clientWidth / 2;
    const resume = Boolean(sourceRef.current) && valid && time >= startSec && time < endSec;
    stopPreview();
    setCursor(time);
    if (resume) void startPreview(time, speech);
  }

  function moveCursor(event) {
    if (!blade || event.target !== event.currentTarget) return;
    if (event.key === 'Escape') {
      event.stopPropagation();
      setBlade(false);
      return;
    }
    if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      const point = cursor ?? (startSec + endSec) / 2;
      if (event.key === 'Enter' || event.key === ' ') splitAt(point);
      else setCursor(Math.max(0, Math.min(duration, point + (event.key === 'ArrowRight' ? 0.1 : -0.1))));
    }
  }

  async function save() {
    if ((!valid && !edited) || !name.trim() || saveLock.current) return;
    saveLock.current = true;
    setSaving(true);
    stopPreview();
    setProblem('');
    try {
      const whole = edited || (skipSilence && !partial);
      const ranges = audibleRanges(whole ? 0 : firstFrame, whole ? audio.buffer.length : lastFrame);
      const output = speech ? joinAudio(audio.context, audio.buffer, ranges.map(([start, end]) => ({source: audio.buffer, start, end}))) : audio.buffer;
      const {blob: excerpt, durationMs} = createAudioExcerpt(output, speech || whole ? 0 : startSec, speech ? output.duration : whole ? duration : endSec);
      let offset = 0;
      const cutPoints = ranges.flatMap(([from, to]) => {
        const points = marks.map(mark => Math.round(mark * audio.buffer.sampleRate)).filter(frame => frame > from && frame < to)
          .map(frame => (offset + frame - from) / audio.buffer.sampleRate);
        offset += to - from;
        return points;
      });
      const selected = {
        id: `rec-${crypto.randomUUID()}`, createdAt: Date.now(), name: name.trim(),
        durationMs, mimeType: excerpt.type, sourcesLabel: note.sourcesLabel, fileSize: excerpt.size,
        cutPoints,
        excerptOf: whole ? null : {id: note.id, name: note.name, startMs: Math.round(startSec * 1000), endMs: Math.round(endSec * 1000)},
      };
      await storage.savePersonal({...selected, blob: excerpt});
      onSaved(selected);
    } catch {
      setProblem('No se pudo guardar el extracto. Revisa el espacio disponible y vuelve a intentarlo.');
    } finally {
      saveLock.current = false;
      setSaving(false);
    }
  }

  const saveAsCopy = edited || (skipSilence && !partial);
  const saveLabel = saving ? 'Guardando…' : saveAsCopy ? 'Guardar copia' : 'Guardar extracto';
  return <section aria-label="Recortar nota" className="voice-excerpt t-panel-slide" data-open="true"
    onKeyDown={event => {
      if (event.defaultPrevented || saving || replacing || !(event.metaKey || event.ctrlKey) ||
        event.target.closest('input:not([type="range"])')) return;
      const key = event.key.toLowerCase();
      const redoKey = key === 'y' || (key === 'z' && event.shiftKey);
      if (redoKey ? future.length : key === 'z' && history.length) {
        event.preventDefault();
        if (redoKey) redo();
        else undo();
      }
    }}>
    <div className="voice-excerpt-save">
      {audio && <Field className="voice-excerpt-name">
        <FieldLabel htmlFor={`clip-name-${note.id}`}>{saveAsCopy ? 'Nombre de la copia' : 'Nombre del extracto'}</FieldLabel>
        <Input id={`clip-name-${note.id}`} value={name} maxLength={120} disabled={saving} onChange={event => setName(event.target.value)} />
      </Field>}
      <div className="voice-excerpt-actions">
        <Button variant="ghost" size="sm" aria-label="Cancelar" disabled={saving} onClick={onClose}>
          <span className="voice-save-text">Cancelar</span><X className="voice-save-icon" aria-hidden="true" />
        </Button>
        {audio && <Button size="sm" aria-label={saveLabel} disabled={(!valid && !edited) || !name.trim() || saving} onClick={() => void save()}>
          <span className="voice-save-text">{saveLabel}</span><Check className="voice-save-icon" aria-hidden="true" />
        </Button>}
      </div>
    </div>
    {!audio && !problem && <p role="status" className="text-sm text-muted-foreground">Preparando la forma de onda…</p>}
    {audio && <div className="voice-trim-surface">
      <div className="voice-timeline-tools" role="group" aria-label="Herramientas de edición">
        <ButtonGroup aria-label="Historial de edición">
          <Button variant="secondary" size="icon" disabled={!history.length || saving} aria-label="Deshacer" title="Deshacer" onClick={undo}><Undo2 /></Button>
          <ButtonGroupSeparator />
          <Button variant="secondary" size="icon" disabled={!future.length || saving} aria-label="Rehacer" title="Rehacer" onClick={redo}><Redo2 /></Button>
        </ButtonGroup>
        <Button variant={blade ? 'default' : 'secondary'} aria-pressed={blade} disabled={saving}
          title="Divide la pista donde pulses" onClick={() => {
            stopPreview();
            setBlade(!blade);
            if (!blade) track.current?.focus();
          }}><Scissors data-icon="inline-start" />Dividir</Button>
        <Button variant="secondary" className="voice-edit-inline" disabled={!valid || saving}
          onClick={openReplacement}><Replace data-icon="inline-start" />Reemplazar</Button>
        <Button variant="secondary" className="voice-edit-inline" disabled={!partial || saving}
          onClick={removeSelection}><Trash2 data-icon="inline-start" />Quitar tramo</Button>
        <label className="voice-silence-switch">
          <span>Omitir silencios</span>
          <Switch size="sm" checked={skipSilence} disabled={saving} onCheckedChange={toggleSilence} />
        </label>
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="secondary" size="icon" className="voice-edit-more"
            aria-label="Más opciones de edición" title="Más opciones de edición"><MoreHorizontal /></Button>} />
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuGroup>
              <DropdownMenuItem disabled={!valid || saving} onClick={openReplacement}><Replace />Reemplazar</DropdownMenuItem>
              <DropdownMenuItem disabled={!partial || saving} onClick={removeSelection}><Trash2 />Quitar tramo</DropdownMenuItem>
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuCheckboxItem checked={skipSilence} disabled={saving} onCheckedChange={toggleSilence}>
                Omitir silencios
              </DropdownMenuCheckboxItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div ref={scrollTrack} className="voice-timeline-scroll" onScroll={scrollTimeline}>
        <div style={{width: `${zoom * 100}%`, '--wave-zoom': zoom}}>
          <div ref={track} className="voice-trim voice-timeline-track" tabIndex={0} role="group"
            aria-label={blade ? 'Dividir activo. Usa las flechas y pulsa Intro para dividir.' : 'Línea de tiempo. Arrastra sobre la onda para seleccionar un tramo.'}
            data-blade={blade} data-partial={partial}
            onPointerDown={startGesture} onPointerMove={moveGesture} onPointerUp={endGesture} onPointerCancel={cancelGesture}
            onKeyDown={moveCursor}
            style={{'--trim-start': position(startSec), '--trim-end': position(duration - endSec)}}>
            <div className="voice-trim-signal">
              <AudioWaveform peaks={audio.peaks} start={partial ? startSec / duration : 0} end={partial ? endSec / duration : 0} />
              {marks.map(mark => <span key={mark} className="voice-timeline-split" aria-hidden="true" style={{left: position(mark)}} />)}
              <span className="voice-trim-playhead" aria-hidden="true" style={{left: position(playhead)}} />
            </div>
            <TrimHandle label="inicio" value={start} duration={duration} disabled={saving || blade} update={updateStart} />
            <TrimHandle label="fin" value={end} duration={duration} disabled={saving || blade} update={updateEnd} />
          </div>
          <div className="voice-timeline-ruler" aria-hidden="true">
            {ticks.filter(tick => tick === 0 || duration - tick > spacing * 0.75).map(tick =>
              <span key={tick} style={{left: position(tick)}}>{timelineLabel(tick)}</span>)}
            <span className="voice-timeline-ruler-end">{timelineLabel(duration)}</span>
          </div>
        </div>
      </div>
      <div className="voice-timeline-dock">
        <div className="voice-overview-heading">
          <div className="voice-timeline-zoom" role="group" aria-label="Zoom de la línea de tiempo">
            <Search className="voice-zoom-icon" aria-hidden="true" />
            <Button variant="ghost" size="icon-sm" title="Alejar" aria-label="Alejar línea de tiempo" disabled={zoom === 1} onClick={() => changeZoom(zoom / 2)}><Minus /></Button>
            <Button variant="ghost" size="icon-sm" title="Acercar" aria-label="Acercar línea de tiempo" disabled={zoom === 8} onClick={() => changeZoom(zoom * 2)}><Plus /></Button>
          </div>
        </div>
        <div className="voice-timeline-overview" role="group" aria-label="Onda completa para recortar">
          <div className="voice-overview-wave">
            <AudioWaveform peaks={audio.peaks} start={startSec / duration} end={endSec / duration} />
            <span className="voice-overview-selection" aria-hidden="true"
              style={{left: position(startSec), width: position(endSec - startSec)}} />
            {!blade && <>
              <span className="voice-overview-grip voice-overview-grip-start" aria-hidden="true" style={{left: position(startSec)}}>
                <ChevronLeft />
              </span>
              <span className="voice-overview-grip voice-overview-grip-end" aria-hidden="true" style={{left: position(endSec)}}>
                <ChevronRight />
              </span>
            </>}
            <span className="voice-trim-playhead voice-overview-playhead" aria-hidden="true" style={{left: position(playhead)}} />
            {zoom > 1 && <span className="voice-overview-viewport" aria-hidden="true"
              style={{left: `${scrollPosition * (100 - 100 / zoom)}%`, width: `${100 / zoom}%`}} />}
          </div>
          <input type="range" className="voice-overview-pan" min="0" max={duration} step="any" value={playhead}
            disabled={saving} aria-label="Ir a un punto de la grabación" aria-valuetext={timelineLabel(playhead)}
            onChange={seekFromOverview} />
          <TrimHandle overview label="inicio" value={start} duration={duration} disabled={saving || blade} update={updateStart} />
          <TrimHandle overview label="fin" value={end} duration={duration} disabled={saving || blade} update={updateEnd} />
        </div>
        <div className="voice-trim-controls">
          <Button variant="secondary" size="icon" className="voice-trim-play" disabled={!valid || saving}
            aria-label={previewing ? 'Detener selección' : 'Escuchar selección'} onClick={() => void togglePreview()}>
            {previewing ? <Square aria-hidden="true" /> : <Play className="voice-trim-play-glyph" aria-hidden="true" />}
          </Button>
          <Button variant="secondary" size="sm" className="voice-apply-trim" disabled={!partial || saving}
            onClick={trimToSelection}><Crop data-icon="inline-start" />Recortar</Button>
          {valid && <span className="voice-selection-duration" role="timer"
            aria-label={previewing ? 'Tiempo transcurrido del extracto' : 'Duración del extracto'}>{clock}</span>}
        </div>
      </div>
    </div>}
    {audio && !valid && <p className="text-sm text-destructive" role="status">Elige un inicio anterior al fin, dentro de la duración de la nota.</p>}
    {blade && <p role="status" className="text-xs text-muted-foreground">Pulsa sobre la onda donde quieras dividir.</p>}
    {feedback && <p role="status" className="text-xs text-muted-foreground">{feedback}</p>}
    <AudioReplacement open={replacing} onClose={closeReplacement} onReplace={replaceSelection} />
    {problem && <p className="text-sm text-destructive" role="alert">{problem}</p>}
  </section>;
}
