import {useEffect, useRef, useState} from 'react';
import {ArrowLeft, AudioLines, RotateCcw, RotateCw, ClipboardCopy, Download, FilePlus, Mic, MoreHorizontal, Pause, Pencil, Play, Scissors, Search, SlidersHorizontal, Trash2, Upload} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle} from '@/components/ui/dialog';
import {DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger} from '@/components/ui/dropdown-menu';
import {Empty, EmptyDescription, EmptyHeader, EmptyTitle} from '@/components/ui/empty';
import {IconButton} from '@/components/ui/icon-button.jsx';
import {Input} from '@/components/ui/input';
import {InputGroup, InputGroupAddon, InputGroupInput} from '@/components/ui/input-group';
import {VoiceSelect} from './VoiceSelect.jsx';
import {VoicePanelSize} from './VoicePanelSize.jsx';
import {AudioWaveform} from './AudioWaveform.jsx';
import {waveformPeaks} from './audio-excerpt.js';
import './voice-library.css';
import {cn} from '@/lib/utils';
import {toast} from '@/lib/toast';
import {copyTextToClipboard} from '../docs-clipboard.js';
import {downloadBlob, extensionForMimeType, sanitizeFileName} from '../planner/audio-exporter.js';
import {formatMsToClock} from '../planner/session-assistant-engine.js';
import {ExcerptEditor} from './ExcerptEditor.jsx';
import {audioFileAccept, importAudioFile} from './import-audio.js';

const date = new Intl.DateTimeFormat('es', {day: 'numeric', month: 'short', year: 'numeric'});
const playbackSpeeds = [0.5, 0.75, 1, 1.25, 1.5, 2].map(value => ({value, label: value + '×'}));
const newest = (a, b) => b.createdAt - a.createdAt;
const searchText = value => String(value || '').normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('es');
const displayDate = value => Number.isFinite(value) ? date.format(value) : '';

function NotePlayer({src, note, blob}) {
  const player = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [length, setLength] = useState(note.durationMs / 1000 || 0);
  const [speed, setSpeed] = useState(1);
  const [error, setError] = useState(false);

  const [peaks, setPeaks] = useState(null);
  useEffect(() => {
    // Long sessions keep a normal seek bar without decoding the whole file just to draw a preview.
    const Decoder = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!Decoder || blob.size > 24 * 1024 * 1024 || note.durationMs > 15 * 60 * 1000) return;
    let live = true;
    async function load() {
      const bytes = await blob.arrayBuffer();
      if (!live) return;
      const buffer = await new Decoder(1, 1, 8000).decodeAudioData(bytes);
      if (live) setPeaks(waveformPeaks(buffer));
    }
    void load().catch(() => {});
    return () => { live = false; };
  }, [blob, note.durationMs]);

  function seek(seconds) {
    if (!player.current) return;
    const position = Math.min(length, Math.max(0, seconds));
    player.current.currentTime = position;
    setTime(position);
  }

  return <div className="voice-player t-panel-slide" data-open="true">
    <audio ref={player} src={src} preload="metadata" onPlay={() => setPlaying(true)}
      onPause={() => setPlaying(false)} onTimeUpdate={event => setTime(event.currentTarget.currentTime)}
      onDurationChange={event => {
        const duration = event.currentTarget.duration;
        if (Number.isFinite(duration) && duration > 0) setLength(duration);
      }} onError={() => setError(true)} />
    <div className="voice-timeline" data-wave={Boolean(peaks)} style={{'--playhead': `${length ? Math.min(100, 100 * time / length) : 0}%`}}>
      {peaks && <AudioWaveform peaks={peaks} end={length ? time / length : 0} />}
      <input aria-label="Posición de reproducción" aria-valuetext={formatMsToClock(time * 1000)} type="range"
        min="0" max={length || 1} step="any" value={Math.min(time, length)} onChange={event => seek(Number(event.target.value))}
        disabled={!length || error} />
    </div>
    <div className="voice-transport">
      <div className="voice-transport-buttons">
        <IconButton label="Retroceder 5 segundos" disabled={error} onClick={() => seek(time - 5)}><RotateCcw aria-hidden="true" /></IconButton>
        <Button variant="secondary" size="icon" className="voice-play" aria-label={playing ? 'Pausar audio' : 'Reproducir audio'} disabled={error}
          onClick={() => {
            if (playing) player.current?.pause();
            else void player.current?.play().catch(() => toast('No se pudo reproducir el audio.'));
          }}>
          <span className="t-icon-swap" data-state={playing ? 'b' : 'a'} aria-hidden="true">
            <Play className="t-icon" data-icon="a" /><Pause className="t-icon" data-icon="b" />
          </span>
        </Button>
        <IconButton label="Avanzar 5 segundos" disabled={error} onClick={() => seek(time + 5)}><RotateCw aria-hidden="true" /></IconButton>
      </div>
      <span className="voice-times">{formatMsToClock(time * 1000)} / {formatMsToClock(length * 1000)}</span>
      <VoiceSelect aria-label="Velocidad de reproducción" size="sm" className="voice-speed" items={playbackSpeeds}
        value={speed} onValueChange={value => {
          player.current.playbackRate = value;
          setSpeed(value);
        }} />
    </div>
    {error && <p role="alert" className="text-xs text-destructive">Este formato no se puede reproducir aquí. Puedes descargarlo desde las opciones de la nota.</p>}
  </div>;
}

function NoteDetail({note, storage, onPick, onUpdate, onRemove, onSaved}) {
  const [audio, setAudio] = useState(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const [dialog, setDialog] = useState('');
  const [name, setName] = useState(note.name);
  const [busy, setBusy] = useState(false);
  const operation = useRef(false);

  useEffect(() => {
    let live = true;
    let url = '';
    async function open() {
      try {
        const blob = await storage.get(note.id);
        if (!live) return;
        if (!blob?.size) throw Error();
        url = URL.createObjectURL(blob);
        setAudio({blob, url});
      } catch {
        if (live) setError('El audio no está disponible en este dispositivo.');
      }
    }
    void open();
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [note.id, storage]);

  async function applyChange() {
    if (operation.current) return;
    operation.current = true;
    setBusy(true);
    try {
      if (dialog === 'delete') {
        await storage.delete(note.id);
        onRemove(note.id);
        toast('Nota eliminada.');
      } else {
        const next = name.trim();
        if (!next || !await storage.renamePersonal(note.id, next)) throw Error();
        onUpdate({...note, name: next});
        toast('Nombre guardado.');
      }
      setDialog('');
    } catch {
      toast('No se pudo guardar el cambio. Vuelve a intentarlo.');
    } finally {
      operation.current = false;
      setBusy(false);
    }
  }

  async function copy() {
    const copied = await copyTextToClipboard(`bardo-voice:${note.id}`);
    toast(copied ? 'Nota copiada. Pégala en cualquier documento de Bardo.' : 'El navegador no permitió copiar la nota.');
  }

  return <article aria-label="Detalle de la nota" className="voice-detail t-panel-slide" data-open="true">
    <header className="mb-4 flex min-w-0 items-start gap-2">
      <div className="min-w-0 flex-1">
        <h2 className="voice-note-title">{note.name}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{displayDate(note.createdAt)}{note.sourcesLabel && ` · ${note.sourcesLabel}`}</p>
        {note.excerptOf && <p className="mt-1 text-xs text-muted-foreground wrap-anywhere">
          De «{note.excerptOf.name}» · {formatMsToClock(note.excerptOf.startMs)}–{formatMsToClock(note.excerptOf.endMs)}
        </p>}
      </div>
      {audio && !editing && <div className="flex shrink-0 items-center gap-1">
        <IconButton label="Editar audio" variant="secondary" onClick={() => setEditing(true)}>
          <Scissors aria-hidden="true" />
        </IconButton>
        {!onPick && <IconButton label="Copiar para documento" variant="secondary" onClick={() => void copy()}>
          <ClipboardCopy aria-hidden="true" />
        </IconButton>}
      </div>}
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label="Opciones de la nota"><MoreHorizontal /></Button>} />
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={() => {setName(note.name); setDialog('rename');}}><Pencil />Cambiar nombre</DropdownMenuItem>
          <DropdownMenuItem disabled={!audio} onClick={() => downloadBlob(audio.blob, `${sanitizeFileName(note.name, 'Nota de voz')}.${extensionForMimeType(audio.blob.type || note.mimeType)}`)}><Download />Descargar audio</DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={() => setDialog('delete')}><Trash2 />Eliminar nota</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </header>
    <VoicePanelSize>
    {error ? <p role="alert" className="text-sm text-destructive">{error}</p>
      : !audio ? <p role="status" className="text-sm text-muted-foreground">Cargando audio…</p>
      : editing ? <ExcerptEditor note={note} storage={storage} blob={audio.blob} onClose={() => setEditing(false)} onSaved={onSaved} />
      : <>
        <NotePlayer note={note} src={audio.url} blob={audio.blob} />
        {onPick && <div className="voice-note-actions">
          <Button size="sm" onClick={() => onPick(note)}><FilePlus aria-hidden="true" />Insertar en documento</Button>
        </div>}
      </>}
    </VoicePanelSize>
    <Dialog open={Boolean(dialog)} onOpenChange={open => {if (!open && !busy) setDialog('');}}>
      <DialogContent showCloseButton={!busy}>
        <DialogHeader>
          <DialogTitle>{dialog === 'delete' ? '¿Eliminar esta nota?' : 'Cambiar nombre'}</DialogTitle>
          {dialog === 'delete' && <DialogDescription>Se eliminará «{note.name}» de este dispositivo. Los documentos que la usan perderán acceso a este audio.</DialogDescription>}
        </DialogHeader>
        {dialog === 'rename' && <Input aria-label="Nombre de la nota" value={name} maxLength={120} autoFocus
          onKeyDown={event => {if (event.key === 'Enter' && name.trim()) void applyChange();}}
          onChange={event => setName(event.target.value)} disabled={busy} />}
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={() => setDialog('')}>Cancelar</Button>
          <Button variant={dialog === 'delete' ? 'destructive' : 'default'} disabled={busy || (dialog === 'rename' && !name.trim())}
            onClick={() => void applyChange()}>{dialog === 'delete' ? 'Eliminar nota' : 'Guardar nombre'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </article>;
}

export function VoiceLibrary({storage, onRecord, onPick, onSoundSettings, revision}) {
  const [notes, setNotes] = useState(null);
  const [problem, setProblem] = useState('');
  const [retry, setRetry] = useState(0);
  const [id, setId] = useState('');
  const [query, setQuery] = useState('');
  const [mobileDetail, setMobileDetail] = useState(false);
  const [detailSession, setDetailSession] = useState(0);
  const back = useRef(null);
  const selectedRow = useRef(null);
  const fileInput = useRef(null);
  const importJob = useRef(null);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState('');

  useEffect(() => {
    setImporting(false);
    setImportError('');
    return () => {
      importJob.current?.abort();
      importJob.current = null;
    };
  }, [storage]);

  useEffect(() => {
    let live = true;
    async function load() {
      try {
        const list = await storage.listPersonal();
        if (live) {setNotes(list.sort(newest)); setProblem('');}
      } catch {
        if (live) setProblem('No pudimos leer tus notas en este dispositivo.');
      }
    }
    void load();
    return () => {live = false;};
  }, [storage, revision, retry]);

  const search = searchText(query.trim());
  const matches = (notes || []).filter(note => searchText(note.name).includes(search));
  const selected = matches.find(note => note.id === id) || matches[0];
  const hasNotes = Boolean(notes?.length);

  function showNote(nextId) {
    setId(nextId);
    setMobileDetail(true);
    requestAnimationFrame(() => {
      if (back.current?.offsetParent) back.current.focus();
    });
  }

  async function importFile(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || importJob.current) return;
    const job = new AbortController();
    importJob.current = job;
    setImporting(true);
    setImportError('');
    try {
      const {blob, ...note} = await importAudioFile(file, job.signal);
      job.signal.throwIfAborted();
      try {
        await storage.savePersonal({...note, blob});
      } catch {
        throw Error('No se pudo guardar este archivo. Revisa el espacio disponible y vuelve a intentarlo.');
      }
      if (job.signal.aborted) return;
      setQuery('');
      setNotes(list => [note, ...(list || [])].sort(newest));
      showNote(note.id);

    } catch (error) {
      if (!job.signal.aborted) setImportError(error.message || 'No se pudo importar el audio.');
    } finally {
      if (importJob.current === job) {
        importJob.current = null;
        setImporting(false);
      }
    }
  }

  function returnToList() {
    // Unmount the player and any excerpt preview when leaving the mobile detail.
    setDetailSession(value => value + 1);
    setMobileDetail(false);
    requestAnimationFrame(() => selectedRow.current?.focus());
  }

  const actions = !onPick && <div className="home-create voice-create">
    {onRecord && <Button size="sm" onClick={onRecord}><Mic aria-hidden="true" />Grabar nota</Button>}
    <Button variant="ghost" size="sm" disabled={importing || notes === null || Boolean(problem)} onClick={() => fileInput.current?.click()}>
      <Upload aria-hidden="true" />{importing ? 'Importando…' : 'Importar audio'}</Button>
  </div>;

  return <section aria-label={onPick ? 'Elegir una nota de voz' : 'Biblioteca de notas de voz'}
    className={cn('@container voice-library', !onPick && 'voice-workspace library-inner')}>
    {!onPick && <>
      <input ref={fileInput} type="file" hidden aria-label="Archivo de audio" accept={audioFileAccept} onChange={event => void importFile(event)} />
      <header className="home-header voice-header">
        <div className="home-intro"><h1 id="voice-title">Notas de voz</h1>
          <p className="home-context">{notes?.length ? `${notes.length} ${notes.length === 1 ? 'nota' : 'notas'} en este dispositivo` : 'Biblioteca de este dispositivo'}</p></div>
        <div className="voice-header-actions">
          {hasNotes && actions}
          {onSoundSettings && <IconButton label="Ajustes de sonido" onClick={onSoundSettings}><SlidersHorizontal aria-hidden="true" /></IconButton>}
        </div>
      </header>
    </>}
    {importError && <p className="mb-4 text-sm text-destructive" role="alert">{importError}</p>}
    {problem ? <div role="alert" className="grid justify-items-start gap-3 text-sm">
      <p>{problem}</p><Button size="sm" variant="secondary" onClick={() => setRetry(retry + 1)}>Volver a intentar</Button></div>
      : notes === null ? <p role="status" className="text-sm text-muted-foreground">Cargando notas…</p>
      : !hasNotes ? <Empty className="voice-empty">
        <EmptyHeader>
          <EmptyTitle>{onPick ? 'Aún no hay notas de voz' : 'Tu primera nota de voz'}</EmptyTitle>
          <EmptyDescription>{onRecord ? 'Graba una idea o importa un audio. Después puedes recortarlo y llevar un extracto a tus documentos.' : 'Las notas que guardes en este dispositivo aparecerán aquí.'}</EmptyDescription>
        </EmptyHeader>
        {actions}
      </Empty>
      : <div className="voice-columns" data-detail={mobileDetail && Boolean(selected)}>
        <div className="voice-list-pane">
          <InputGroup className="voice-search">
            <InputGroupAddon><Search aria-hidden="true" /></InputGroupAddon>
            <InputGroupInput type="search" aria-label="Buscar notas de voz" placeholder="Buscar por nombre" value={query}
              onChange={event => setQuery(event.target.value)} />
          </InputGroup>
          {matches.length ? <ul aria-label="Notas guardadas" className="home-list voice-list">
            {matches.map(note => <li key={note.id}><button type="button" ref={note.id === selected?.id ? selectedRow : null}
              aria-current={note.id === selected?.id || undefined} onClick={() => showNote(note.id)}
              className="home-item voice-row">
              {note.excerptOf ? <Scissors aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" /> : <AudioLines aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />}
              <span className="min-w-0 flex-1"><span className="block truncate text-sm font-medium">{note.name}</span>
                <span className="block truncate text-xs text-muted-foreground">{displayDate(note.createdAt)}</span></span>
              <span className="text-xs text-muted-foreground tabular-nums">{formatMsToClock(note.durationMs)}</span>
            </button></li>)}
          </ul> : <p className="p-4 text-sm text-muted-foreground" role="status">No se encontraron notas con ese nombre.</p>}
        </div>
        {selected && <div className="voice-detail-pane" onFocusCapture={() => setMobileDetail(true)} onPointerDownCapture={() => setMobileDetail(true)}>
          <Button ref={back} variant="ghost" size="sm" className="voice-back" onClick={returnToList}><ArrowLeft aria-hidden="true" />Volver a las notas</Button>
          <NoteDetail key={`${selected.id}:${detailSession}`} note={selected} storage={storage} onPick={onPick}
            onUpdate={updated => {setQuery(''); setId(updated.id); setNotes(list => list.map(item => item.id === updated.id ? updated : item));}}
            onRemove={removed => {setNotes(list => list.filter(item => item.id !== removed)); setId(''); returnToList();}}
            onSaved={clip => {
              setNotes(list => [clip, ...list].sort(newest)); setQuery(''); showNote(clip.id); toast(clip.excerptOf ? 'Extracto guardado como una nueva nota.' : 'Copia editada guardada.');
            }} />
        </div>}
      </div>}
  </section>;
}

export default VoiceLibrary;
