import {ModuleReveal} from '../loading/ModuleEntry.jsx';
import {useCallback, lazy, Suspense, useEffect, useMemo, useRef, useState} from 'react';
import {Pause, Play, Square} from '@keyline-icons/react';
import {Button} from '@/components/ui/button';
import {Field, FieldLabel} from '@/components/ui/field';
import {Input} from '@/components/ui/input';
import {Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle} from '@/components/ui/dialog';
import {toast} from '@/lib/toast';
import {LoadingSkeleton, ModuleSkeleton} from '../loading/LoadingSkeleton.jsx';
import {AudioSourcesDialog} from './AudioSourcesDialog.jsx';
import {downloadBlob, extensionForMimeType, sanitizeFileName} from './audio-exporter.js';
import {RecordingController, RECORDING_STATUS} from './recording-controller.js';
import {claimRecordingLock, createChunkSink, createRecordingStorage, withRecordingRecovery} from './recording-storage.js';
import {formatMsToClock} from './session-assistant-engine.js';

const PERSONAL_SESSION = 'personal-audio';
const VoiceLibrary = lazy(() => import('../voice/VoiceLibrary.jsx'));
const loadSoundSettings = () => import('../voice/SoundSettings.jsx');
const SoundSettings = lazy(loadSoundSettings);

function warmSoundSettings() {
  if (!navigator.connection?.saveData) void loadSoundSettings().catch(() => {});
}

async function recoverPersonal(storage) {
  const rows = await storage.listInProgress();
  for (const meta of rows.filter(row => row.sessionId === PERSONAL_SESSION)) {
    const chunks = await storage.getChunks(meta.id);
    if (!chunks.length) {
      await storage.clearInProgress(meta.id);
      continue;
    }
    const durationMs = chunks.length * (meta.timesliceMs || 1000);
    await storage.savePersonal({
      ...meta, durationMs, createdAt: meta.startedAt, recovered: true,
      name: `${meta.blockTitle || 'Grabación'} (recuperada)`,
      blob: new Blob(chunks, {type: meta.mimeType}),
    });
  }
}

export default function PersonalRecorder({userId, view, onViewChange, finalFocus, workspace, session, canRecord, onRecord}) {
  const scope = `personal:${userId}`;
  const storage = useMemo(() => createRecordingStorage(globalThis.indexedDB, scope), [scope]);
  const [status, setStatus] = useState(RECORDING_STATUS.IDLE);
  const [elapsed, setElapsed] = useState(0);
  const [review, setReview] = useState(null);
  const [reviewPreview, setReviewPreview] = useState(null);
  const [name, setName] = useState('');
  const [saving, setSaving] = useState(false);
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState('');
  const controllerRef = useRef(null);
  const releaseCapture = useRef(null);
  const pendingAudio = useRef(null);
  const active = [RECORDING_STATUS.STARTING, RECORDING_STATUS.RECORDING, RECORDING_STATUS.PAUSED, RECORDING_STATUS.FINALIZING].includes(status);
  const busy = status === RECORDING_STATUS.STARTING || status === RECORDING_STATUS.FINALIZING;
  const paused = status === RECORDING_STATUS.PAUSED;

  const reviewRecording = useCallback(recording => {
    if (!recording?.fileSize) {
      if (recording?.blobUrl) URL.revokeObjectURL(recording.blobUrl);
      if (recording?.id) void storage.clearInProgress(recording.id).catch(() => {});
      releaseCapture.current?.();
      session.current.busy = false;
      toast('No se recibió audio. Prepara las fuentes y vuelve a intentarlo.');
      return;
    }
    pendingAudio.current = recording;
    setReview(recording);
    setReviewPreview({blobUrl: recording.blobUrl, durationMs: recording.durationMs, sourcesLabel: recording.sourcesLabel});
    setName(recording.name);
    setMessage(recording.interrupted ? `${recording.interruptionReason} Puedes guardar lo que se grabó.` : '');
    onViewChange('review');
  }, [storage, onViewChange, session]);

  useEffect(() => {
    const controller = new RecordingController({
      // Las notas breves necesitan un primer fragmento antes de la recarga.
      timesliceMs: 500,
      onStatusChange: setStatus,
      onAutoFinalized: reviewRecording,
      chunkSink: createChunkSink(storage, () => {
        setMessage('El almacenamiento local está fallando. Descarga el audio al detener.');
      }),
    });
    controllerRef.current = controller;
    const onPageHide = () => {
      if (!controller.isActive()) return;
      void controller.finalizeRecording().then(recording => {
        if (controllerRef.current === controller) reviewRecording(recording);
      });
    };
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      controllerRef.current = null;
      controller.cleanup({clearContext: true});
      if (pendingAudio.current?.blobUrl) URL.revokeObjectURL(pendingAudio.current.blobUrl);
      releaseCapture.current?.();
    };
  }, [storage, reviewRecording]);

  useEffect(() => {
    if (status !== RECORDING_STATUS.RECORDING) return undefined;
    const tick = () => setElapsed(controllerRef.current?.getElapsedRecordingMs() || 0);
    const id = setInterval(tick, 250);
    return () => clearInterval(id);
  }, [status]);

  useEffect(() => {
    if ((!workspace && view !== 'pick') || active || review) return undefined;
    const pending = new AbortController();
    void withRecordingRecovery(scope, pending.signal, () => recoverPersonal(storage))
      .then(() => { if (!pending.signal.aborted) setRevision(value => value + 1); })
      .catch(() => { if (!pending.signal.aborted) toast('No pudimos recuperar las grabaciones interrumpidas.'); });
    return () => pending.abort();
  }, [workspace, view, active, review, scope, storage]);

  async function start(capture) {
    session.current.busy = true;
    onViewChange(null);
    setElapsed(0);
    setMessage('');
    const controller = controllerRef.current;
    try {
      const release = await claimRecordingLock(scope);
      if (!release) throw new Error('Ya hay otra pestaña grabando o recuperando audio. Inténtalo de nuevo.');
      if (!controller || controller !== controllerRef.current) {
        release();
        capture.close();
        return;
      }
      releaseCapture.current = () => {
        releaseCapture.current = null;
        release();
      };
      const title = capture.inputs.length === 1 && capture.inputs[0].id === 'microphone' ? 'Nota de voz' : 'Grabación';
      try {
        await controller.startRecording(PERSONAL_SESSION, 'personal', title, null, null, capture.inputs.map(input => input.id), {capture});
      } catch {
        throw new Error('No pudimos empezar a grabar. Prueba las fuentes de nuevo.');
      }
    } catch (error) {
      capture.close();
      releaseCapture.current?.();
      session.current.busy = false;
      toast(error.message);
    }
  }

  async function stop() {
    const controller = controllerRef.current;
    const recording = await controller?.finalizeRecording();
    if (controller !== controllerRef.current) return;
    reviewRecording(recording);
  }

  function togglePause() {
    const controller = controllerRef.current;
    if (paused) {
      controller?.resumeRecording();
    } else {
      controller?.pauseRecording();
      setElapsed(controller?.getElapsedRecordingMs() || 0);
    }
  }

  function clearReview(nextView) {
    URL.revokeObjectURL(review.blobUrl);
    pendingAudio.current = null;
    setReview(null);
    setMessage('');
    session.current.busy = false;
    releaseCapture.current?.();
    onViewChange(nextView);
  }

  async function finishReview(save) {
    if (saving) return;
    setSaving(true);
    try {
      if (save) {
        const savedName = name.trim() || review.name;
        await storage.savePersonal({...review, name: savedName});
        setRevision(value => value + 1);
        const insert = session.current.afterSave;
        clearReview(null);
        session.current.afterSave = null;
        if (insert) {
          insert({id: review.id, name: savedName, durationMs: review.durationMs});
        } else {
          toast('Grabación guardada en este dispositivo.');
          window.location.hash = 'voice';
        }
      } else {
        await storage.clearInProgress(review.id);
        session.current.afterSave = null;
        clearReview(null);
      }
    } catch {
      setMessage('No pudimos completar la acción. Puedes descargar el audio antes de cerrar.');
    } finally {
      setSaving(false);
    }
  }

  const showSource = view === 'source' && !active && !review;
  const showReview = Boolean(review && (view === 'review' || view === 'source'));
  const close = () => {
    if (view === 'source' && !session.current.busy) session.current.afterSave = null;
    if (view === 'pick') session.current.afterPick = null;
    onViewChange(null);
  };
  const openLibrary = () => {
    if (session.current.afterSave) {
      session.current.afterPick = session.current.afterSave;
      session.current.afterSave = null;
      onViewChange('pick');
    } else {
      close();
      window.location.hash = 'voice';
    }
  };
  const libraryProps = {storage, revision, onRecord: canRecord && !active && !review ? onRecord : undefined};

  return <>
    {workspace && (
      <Suspense fallback={<ModuleSkeleton variant="voice" label="Cargando notas de voz…" canRecord={canRecord} />}>
        <ModuleReveal as="section" className="library route-active">
          <VoiceLibrary {...libraryProps} onSoundSettings={canRecord ? () => onViewChange('sound') : undefined}
            onSoundSettingsIntent={warmSoundSettings} />
        </ModuleReveal>
      </Suspense>
    )}
    <Dialog open={view === 'pick'} onOpenChange={open => { if (!open) close(); }}>
      <DialogContent className="sm:max-w-3xl" finalFocus={finalFocus}>
        <DialogHeader><DialogTitle>Insertar nota de voz</DialogTitle>
          <DialogDescription>El audio solo se reproduce en esta cuenta y dispositivo.</DialogDescription></DialogHeader>
        <Suspense fallback={<LoadingSkeleton variant="library-rows" label="Cargando notas de voz…" />}>
          <VoiceLibrary storage={storage} revision={revision} onPick={note => {
            const insert = session.current.afterPick;
            session.current.afterPick = null;
            close();
            insert?.(note);
          }} />
        </Suspense>
      </DialogContent>
    </Dialog>
    <Dialog open={view === 'sound'} onOpenChange={open => { if (!open) close(); }}>
      <DialogContent className="sm:max-w-xl [&>[data-slot=scroll-area]]:h-[min(48rem,calc(100dvh-2rem))]" aria-describedby={undefined}>
        <DialogHeader><DialogTitle>Ajustes de sonido</DialogTitle></DialogHeader>
        <Suspense fallback={<LoadingSkeleton variant="sound-settings" label="Cargando ajustes de sonido…" />}>
          <SoundSettings userId={userId} />
        </Suspense>
      </DialogContent>
    </Dialog>
    <AudioSourcesDialog open={showSource} userId={userId} finalFocus={finalFocus} onClose={close} onStart={capture => void start(capture)} onLibrary={openLibrary} />
    {active && <section aria-label="Grabación en curso"
      data-open="true" className="t-panel-slide personal-recorder-dock fixed inset-x-3 z-40 mx-auto flex w-fit max-w-[calc(100%-1.5rem)] flex-wrap items-center gap-2 rounded-2xl border border-border bg-popover px-3 py-2 shadow-lg">
      <span className="inline-flex items-center gap-2 text-sm font-medium" role="status">
        <span aria-hidden="true" className={`size-2 rounded-full transition-colors ${paused ? 'bg-muted-foreground' : 'bg-destructive'}`} />
        {paused ? 'En pausa' : busy ? (status === RECORDING_STATUS.STARTING ? 'Preparando…' : 'Finalizando…') : 'Grabando'}
      </span>
      <span className="font-mono text-sm tabular-nums">{formatMsToClock(elapsed)}</span>
      <span className="max-w-48 truncate text-xs text-muted-foreground">{controllerRef.current?.getCurrentContext().sourcesLabel}</span>
      <div className="ml-auto flex gap-1">
        <Button size="icon-sm" variant="ghost" disabled={busy} onClick={togglePause} aria-label={paused ? 'Reanudar grabación' : 'Pausar grabación'}>
          {paused ? <Play aria-hidden="true" /> : <Pause aria-hidden="true" />}
        </Button>
        <Button size="icon-sm" variant="secondary" disabled={busy} onClick={() => void stop()} aria-label="Detener grabación">
          <Square aria-hidden="true" />
        </Button>
      </div>
    </section>}
    {!showReview && review && !view && <Button
      className="personal-recorder-dock fixed right-3 z-40 shadow-lg"
      onClick={() => onViewChange('review')}>Revisar grabación</Button>}
    {reviewPreview && <Dialog open={showReview} onOpenChange={open => { if (!open && !saving) close(); }}>
      <DialogContent finalFocus={finalFocus} showCloseButton={!saving}>
        <DialogHeader>
          <DialogTitle>Revisar grabación</DialogTitle>
          <DialogDescription>{reviewPreview.sourcesLabel} · {formatMsToClock(reviewPreview.durationMs)}</DialogDescription>
        </DialogHeader>
        {message && <p role="status" className="text-sm text-muted-foreground">{message}</p>}
        <audio controls src={reviewPreview.blobUrl} className="w-full" aria-label="Escuchar grabación" />
        <Field>
          <FieldLabel htmlFor="personal-recording-name">Nombre</FieldLabel>
          <Input id="personal-recording-name" value={name} maxLength={120} onChange={event => setName(event.target.value)} />
        </Field>
        <DialogFooter>
          <Button variant="ghost" disabled={saving} onClick={() => void finishReview(false)}>Descartar</Button>
          <Button variant="outline" disabled={saving} onClick={() => downloadBlob(review.blob, `${sanitizeFileName(name, review.name)}.${extensionForMimeType(review.mimeType)}`)}>Descargar</Button>
          <Button disabled={saving} onClick={() => void finishReview(true)}>{saving ? 'Guardando…' : session.current.afterSave ? 'Guardar e insertar' : 'Guardar grabación'}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>}
  </>;
}
