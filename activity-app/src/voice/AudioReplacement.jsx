import {useEffect, useRef, useState} from 'react';
import {Mic, Square, Upload} from '@keyline-icons/react';
import {Button} from '@/components/ui/button';
import {Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle} from '@/components/ui/dialog';
import {canRecordAudio, prepareAudioCapture} from '../planner/audio-sources.js';
import {audioFileAccept} from './import-audio.js';

export function AudioReplacement({open, onClose, onReplace}) {
  const [phase, setPhase] = useState('idle');
  const [problem, setProblem] = useState('');
  const session = useRef(null);
  const input = useRef(null);

  useEffect(() => {
    if (!open) return;
    setPhase('idle');
    setProblem('');
    return () => {
      const active = session.current;
      session.current = null;
      if (active?.recorder?.state === 'recording') active.recorder.stop();
      active?.capture?.close();
    };
  }, [open]);

  async function apply(blob) {
    setPhase('applying');
    setProblem('');
    try {
      if (!blob?.size) throw new Error('No se recibió audio.');
      await onReplace(blob);
    } catch (error) {
      setProblem(error.message || 'No pudimos usar este audio.');
      setPhase('idle');
    }
  }

  async function record() {
    if (session.current) return;
    const active = {};
    session.current = active;
    setPhase('opening');
    setProblem('');
    try {
      active.capture = await prepareAudioCapture(['microphone']);
      if (session.current !== active) {
        active.capture.close();
        return;
      }
      const recorder = new MediaRecorder(active.capture.stream);
      active.recorder = recorder;
      const chunks = [];
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder.onerror = () => {
        if (session.current !== active) return;
        session.current = null;
        active.capture.close();
        setProblem('Se interrumpió la grabación. Puedes volver a intentarlo.');
        setPhase('idle');
      };
      recorder.onstop = () => {
        active.capture.close();
        if (session.current !== active) return;
        session.current = null;
        void apply(new Blob(chunks, {type: recorder.mimeType}));
      };
      recorder.start(500);
      setPhase('recording');
    } catch (error) {
      active.capture?.close();
      if (session.current !== active) return;
      session.current = null;
      setProblem(error.message || 'No pudimos iniciar la grabación.');
      setPhase('idle');
    }
  }

  return <Dialog open={open} onOpenChange={next => { if (!next) onClose(); }}>
    <DialogContent showCloseButton={false}>
      <DialogHeader>
        <DialogTitle>Reemplazar selección</DialogTitle>
        <DialogDescription>Graba otra toma o elige un archivo de audio.</DialogDescription>
      </DialogHeader>
      {phase === 'idle' && <div className="flex flex-wrap gap-2">
        {canRecordAudio() && <Button onClick={() => void record()}><Mic data-icon="inline-start" />Grabar reemplazo</Button>}
        <Button variant="secondary" onClick={() => input.current?.click()}><Upload data-icon="inline-start" />Elegir archivo</Button>
        <input ref={input} type="file" hidden aria-label="Archivo de reemplazo" accept={audioFileAccept}
          onChange={event => { if (event.target.files[0]) void apply(event.target.files[0]); }} />
      </div>}
      {phase === 'opening' && <p role="status">Abriendo el micrófono…</p>}
      {phase === 'recording' && <Button variant="secondary" onClick={() => {
        setPhase('applying');
        session.current?.recorder.stop();
      }}><Square data-icon="inline-start" />Detener y reemplazar</Button>}
      {phase === 'applying' && <p role="status">Preparando audio…</p>}
      {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
      <DialogFooter><Button variant="ghost" onClick={onClose}>Cancelar</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}
