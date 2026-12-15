import {useEffect, useRef, useState} from 'react';
import {Mic as Microphone, Volume} from '@keyline-icons/react';
import {Button} from '@/components/ui/button';
import {Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle} from '@/components/ui/dialog';
import {audioSourceOptions, prepareAudioCapture} from './audio-sources.js';

import {SoundMeter} from '../voice/SoundMeter.jsx';
import {readSoundSettings} from '../voice/sound-settings.js';

const MODES = [
  {id: 'voice', label: 'Micrófono', sources: ['microphone'], Icon: Microphone},
  {id: 'system', sources: ['system'], Icon: Volume},
  {id: 'both', label: 'Ambos', sources: ['microphone', 'system'], Icon: Volume},
];

export function AudioSourcesDialog({open, userId, title = 'Grabar audio', description, onClose, onStart, onLibrary, finalFocus}) {
  const {desktop, systemLabel, supportsSystem} = audioSourceOptions();
  const [mode, setMode] = useState('voice');
  const [capture, setCapture] = useState(null);
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState(null);
  const active = useRef(null);
  const attempt = useRef(0);
  const actions = useRef(null);
  const options = supportsSystem ? MODES : MODES.slice(0, 1);

  useEffect(() => {
    if (!open) return;
    setMode('voice');
    setCapture(null);
    setPending(false);
    setProblem(null);
    return () => {
      attempt.current += 1;
      active.current?.close();
      active.current = null;
    };
  }, [open]);
  useEffect(() => {
    if (!capture) return undefined;
    actions.current?.focus();
    const onEnded = () => {
      capture.close();
      active.current = null;
      setCapture(null);
      setProblem({message: 'Una fuente se desconectó. Vuelve a preparar el audio.'});
    };
    for (const {track} of capture.inputs) track.addEventListener('ended', onEnded);
    return () => {
      for (const {track} of capture.inputs) track.removeEventListener('ended', onEnded);
    };
  }, [capture]);

  function select(id) {
    active.current?.close();
    active.current = null;
    setCapture(null);
    setProblem(null);
    setMode(id);
  }

  async function prepare() {
    setPending(true);
    setProblem(null);
    const id = ++attempt.current;
    try {
      const opened = await prepareAudioCapture(MODES.find(item => item.id === mode).sources, readSoundSettings(userId));
      if (id !== attempt.current) {
        opened.close();
        return;
      }
      active.current = opened;
      setCapture(opened);
    } catch (error) {
      if (id === attempt.current) {
        setProblem({message: error.message, source: error.source || (mode === 'voice' ? 'microphone' : 'system')});
      }
    } finally {
      if (id === attempt.current) setPending(false);
    }
  }

  function start() {
    if (!active.current) return;
    const opened = active.current;
    active.current = null;
    onStart(opened);
  }

  return (
    <Dialog open={open} onOpenChange={next => { if (!next) onClose(); }}>
      <DialogContent finalFocus={finalFocus}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description || 'Elige qué quieres grabar. El audio queda en este dispositivo.'}</DialogDescription>
        </DialogHeader>
        <fieldset disabled={pending} className="flex min-w-0 flex-col">
          <legend className="mb-2 font-medium">Fuente de audio</legend>
          {options.map(({id, label, Icon}) => (
            <label key={id} className="flex min-h-12 cursor-pointer items-center gap-3 rounded-lg px-3 py-2 text-muted-foreground transition-colors has-checked:bg-muted has-checked:text-foreground hover:bg-muted/60">
              <input type="radio" name="bardo-recording-source" value={id} checked={mode === id}
                onChange={() => select(id)} className="order-last ml-auto size-4 shrink-0 accent-primary" />
              <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
              <span>{label || systemLabel}{id === 'both' && <span className="ml-2 text-xs text-muted-foreground">Micrófono y {systemLabel.toLowerCase()}</span>}</span>
            </label>
          ))}
        </fieldset>
        {mode !== 'voice' && !capture && <p className="text-sm text-muted-foreground">
          {desktop ? 'Se grabará lo que suene en el equipo, incluidas las notificaciones. Bardo guardará solo audio.'
            : 'Elige qué pestaña compartir y activa su audio. Bardo guardará solo audio.'}
        </p>}
        {capture && <section aria-label="Entradas preparadas" data-open="true" className="t-panel-slide flex flex-col gap-3 rounded-xl bg-muted/40 p-3">
          {capture.inputs.map(input => <SoundMeter key={input.id} input={input} />)}
          <p className="text-xs text-muted-foreground">Habla o reproduce un sonido para comprobar los niveles.</p>
        </section>}
        {problem && <div className="flex flex-col items-start gap-2">
          <p role="alert" className="text-sm text-destructive">{problem.message}</p>
          {problem.source && desktop?.recording?.openSettings && (
            <Button variant="outline" size="sm" onClick={() => { void desktop.recording.openSettings(problem.source).catch(() => {}); }}>
              {problem.source === 'microphone' ? 'Abrir ajustes del micrófono' : 'Abrir ajustes de audio'}
            </Button>
          )}
        </div>}
        <DialogFooter>
          {onLibrary
            ? <Button variant="ghost" className="sm:mr-auto" onClick={onLibrary}>Mis grabaciones</Button>
            : <Button variant="outline" onClick={onClose}>Cancelar</Button>}
          {capture
            ? <Button ref={actions} onClick={start}>Empezar a grabar</Button>
            : <Button disabled={pending} onClick={() => void prepare()}>{pending ? 'Preparando audio…' : 'Preparar audio'}</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
