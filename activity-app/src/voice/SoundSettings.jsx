import {useCallback, useEffect, useId, useRef, useState} from 'react';
import {Mic as Microphone} from 'lucide-react';
import {Button} from '@/components/ui/button';
import {Field, FieldDescription, FieldGroup, FieldLabel} from '@/components/ui/field';
import {VoiceSelect} from './VoiceSelect.jsx';
import {Switch} from '@/components/ui/switch';
import {audioSourceOptions, prepareAudioCapture} from '../planner/audio-sources.js';
import {SoundMeter} from './SoundMeter.jsx';
import {readSoundSettings, RECORDING_QUALITIES, saveSoundSettings, VOICE_CONTROLS} from './sound-settings.js';

const TEST_SECONDS = 8;
const groupClass = 'flex min-w-0 flex-col gap-4 border-b border-border pb-6';

function testAdvice({maxPeak, loudestDb, id}) {
  if (id === 'system') {
    if (maxPeak >= 0.98) return 'El audio entrante alcanzó el límite. Baja el volumen de origen y repite la prueba.';
    if (loudestDb < -55) return 'Apenas se detectó sonido entrante. Comparte el audio y prueba mientras otra persona habla.';
    if (loudestDb < -36) return 'El audio entrante llegó bajo. Sube el volumen en la aplicación de la llamada.';
    return 'El audio entrante tiene un nivel adecuado.';
  }
  if (maxPeak >= 0.98) return 'La señal alcanzó el límite. Baja la ganancia o aléjate del micrófono y repite la prueba.';
  if (loudestDb < -55) return 'Apenas se detectó sonido. Comprueba que el micrófono esté activo y sea la entrada correcta.';
  if (loudestDb < -36) return 'La señal llegó baja. Acércate al micrófono y repite la prueba.';
  return 'La muestra tiene un nivel de voz adecuado. Escúchala para revisar el ruido o el eco.';
}

function SoundPanel({userId}) {
  const [preferences, setPreferences] = useState(() => readSoundSettings(userId));
  const [devices, setDevices] = useState([]);
  const [testMode, setTestMode] = useState('voice');
  const [phase, setPhase] = useState('idle');
  const [capture, setCapture] = useState(null);
  const [elapsed, setElapsed] = useState(0);
  const [sample, setSample] = useState(null);
  const [problem, setProblem] = useState('');
  const [storageHint, setStorageHint] = useState('');
  const session = useRef(null);
  const listing = useRef(0);
  const audio = useRef(null);
  const controlId = useId();
  const media = navigator.mediaDevices;
  const supported = media?.getSupportedConstraints?.() || {};
  const busy = phase !== 'idle';
  const {supportsSystem, desktop} = audioSourceOptions();
  const testingCall = supportsSystem && testMode === 'call';
  const deviceListed = devices.some(device => device.deviceId === preferences.deviceId);

  const refreshDevices = useCallback(async () => {
    const request = ++listing.current;
    try {
      const list = await media?.enumerateDevices?.();
      if (list && request === listing.current) {
        setDevices(list.filter(item => item.kind === 'audioinput' && item.deviceId && item.deviceId !== 'default'));
      }
    } catch {
      // Selecting the system default still works without device enumeration.
    }
  }, [media]);

  useEffect(() => {
    void refreshDevices();
    media?.addEventListener?.('devicechange', refreshDevices);
    return () => {
      listing.current++;
      media?.removeEventListener?.('devicechange', refreshDevices);
      const test = session.current;
      session.current = null;
      clearInterval(test?.timer);
      clearTimeout(test?.deadline);
      if (test?.recorder?.state === 'recording') test.recorder.stop();
      test?.capture?.close();
    };
  }, [media, refreshDevices]);

  useEffect(() => () => { if (sample) URL.revokeObjectURL(sample.url); }, [sample]);

  function change(key, value) {
    const next = {...preferences, [key]: value};
    setPreferences(next);
    const persisted = saveSoundSettings(userId, next);
    setStorageHint(persisted ? '' : 'Los ajustes se conservarán mientras tengas abierta esta ventana.');
  }

  function stopTest(test) {
    if (test !== session.current || test.recorder?.state !== 'recording') return;
    clearInterval(test.timer);
    clearTimeout(test.deadline);
    setPhase('finishing');
    test.recorder.stop();
  }

  async function startTest() {
    if (session.current) return;
    audio.current?.pause();
    setProblem('');
    setElapsed(0);
    setPhase('opening');
    const test = {};
    session.current = test;
    try {
      const opened = await prepareAudioCapture(testingCall ? ['system', 'microphone'] : ['microphone'], preferences);
      if (session.current !== test) { opened.close(); return; }
      test.capture = opened;
      const [input] = opened.inputs;
      const signals = opened.inputs.map(({id, label}) => ({id, label, maxPeak: 0, loudestDb: -Infinity}));
      const settings = input.track.getSettings();
      const chunks = [];
      const recorder = new MediaRecorder(opened.stream, {audioBitsPerSecond: preferences.audioBitsPerSecond});
      test.recorder = recorder;
      recorder.ondataavailable = event => { if (event.data?.size) chunks.push(event.data); };
      recorder.onerror = () => {
        test.problem = 'La grabación de prueba se interrumpió. Revisa la entrada y vuelve a intentarlo.';
        stopTest(test);
      };
      for (const source of opened.inputs) {
        source.track.addEventListener('ended', () => {
          test.problem = 'Una de las fuentes se desconectó durante la prueba.';
          stopTest(test);
        }, {once: true});
      }
      recorder.onstop = () => {
        if (session.current !== test) return;
        session.current = null;
        clearInterval(test.timer);
        clearTimeout(test.deadline);
        opened.close();
        setCapture(null);
        setPhase('idle');
        if (chunks.length) {
          const blob = new Blob(chunks, {type: recorder.mimeType || chunks[0].type});
          setSample({
            url: URL.createObjectURL(blob), results: signals, label: input.track.label,
            sampleRate: settings.sampleRate, channelCount: settings.channelCount,
            applied: VOICE_CONTROLS.filter(({key}) => settings[key] === true || typeof settings[key] === 'string')
              .map(({label}) => label),
          });
        }
        if (test.problem || !chunks.length) setProblem(test.problem || 'No se recibió audio. Vuelve a hacer la prueba.');
      };
      recorder.start();
      const started = performance.now();
      test.timer = setInterval(() => {
        opened.inputs.forEach((source, index) => {
          const {peak, db} = source.signal();
          signals[index].maxPeak = Math.max(peak, signals[index].maxPeak);
          signals[index].loudestDb = Math.max(db, signals[index].loudestDb);
        });
        setElapsed(Math.min(TEST_SECONDS, Math.floor((performance.now() - started) / 1000)));
      }, 100);
      test.deadline = setTimeout(() => stopTest(test), TEST_SECONDS * 1000);
      setCapture(opened);
      setPhase('recording');
      void refreshDevices();
    } catch (error) {
      test.capture?.close();
      if (session.current !== test) return;
      session.current = null;
      setCapture(null);
      setPhase('idle');
      setProblem(error.source ? error.message : (error.name === 'Error' ? error.message : 'No pudimos iniciar la prueba de sonido.'));
    }
  }

  return <section aria-label="Ajustes de sonido" className="mx-auto flex w-full max-w-2xl min-w-0 flex-col gap-6">
    <FieldGroup className={groupClass}>
      <Field data-disabled={busy}>
        <FieldLabel htmlFor={controlId + 'device'}>Micrófono de entrada</FieldLabel>
        <VoiceSelect id={controlId + 'device'} className="w-full min-w-0" disabled={busy}
          aria-describedby={!devices.length ? controlId + 'devices-help' : undefined}
          value={preferences.deviceId || 'default'} onValueChange={value => change('deviceId', value === 'default' ? '' : value)}
          items={[
            {value: 'default', label: 'Predeterminado del sistema'},
            ...(preferences.deviceId && !deviceListed ? [{value: preferences.deviceId, label: 'Micrófono guardado'}] : []),
            ...devices.map((device, index) => ({value: device.deviceId, label: device.label || 'Micrófono ' + (index + 1)})),
          ]} />
        {!devices.length && <FieldDescription id={controlId + 'devices-help'}>Prueba el micrófono para ver las entradas disponibles.</FieldDescription>}
      </Field>
      <Field data-disabled={busy}>
        <FieldLabel htmlFor={controlId + 'quality'}>Calidad de grabación</FieldLabel>
        <VoiceSelect id={controlId + 'quality'} className="w-full" disabled={busy} items={RECORDING_QUALITIES}
          value={preferences.audioBitsPerSecond} onValueChange={value => change('audioBitsPerSecond', value)} />
      </Field>
    </FieldGroup>
    <section aria-label="Procesamiento de voz" className={groupClass}>
      <h3 className="text-base font-semibold">Voz y llamadas</h3>
      <p className="-mt-2 text-sm text-muted-foreground">Estos ajustes se aplican a tus grabaciones en Bardo.</p>
      {VOICE_CONTROLS.map(({key, label, help}) => <div key={key} className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <label className="text-sm font-medium" htmlFor={controlId + key}>{label}</label>
          <p id={controlId + key + '-help'} className="text-xs text-muted-foreground">{supported[key] ? help : 'Este control no está disponible en tu navegador.'}</p>
        </div>
        <Switch id={controlId + key} aria-describedby={controlId + key + '-help'} checked={Boolean(supported[key] && preferences[key])}
          onCheckedChange={value => change(key, value)} disabled={busy || !supported[key]} />
      </div>)}
    </section>
    <section aria-label="Prueba de sonido" className="flex min-w-0 flex-col items-start gap-3 pb-3">
      <h3 className="text-base font-semibold">Prueba de sonido</h3>
      {supportsSystem && <Field data-disabled={busy}>
        <FieldLabel htmlFor={controlId + 'test'}>Fuentes para la prueba</FieldLabel>
        <VoiceSelect id={controlId + 'test'} className="w-full" value={testMode} onValueChange={setTestMode}
          disabled={busy} items={[{value: 'voice', label: 'Solo micrófono'}, {value: 'call', label: 'Micrófono y llamada'}]} />
      </Field>}
      <p className="text-sm text-muted-foreground">{testingCall
        ? (desktop ? 'Se escuchará el audio de tu equipo. ' : 'Comparte la pestaña de la llamada con su audio. ') +
          'Hablen por turnos durante la prueba para comprobar ambas señales. La muestra dura hasta ocho segundos.'
        : 'Habla durante ocho segundos y escucha la muestra.'}</p>
      {capture && <div data-open="true" className="t-panel-slide flex w-full flex-col gap-3 rounded-lg bg-muted/40 p-3">
        {capture.inputs.map(input => <SoundMeter key={input.id} input={input} />)}
      </div>}
      {phase === 'recording'
        ? <Button variant="secondary" onClick={() => stopTest(session.current)}>Terminar prueba · {TEST_SECONDS - elapsed} s</Button>
        : <Button variant="outline" disabled={busy || !media?.getUserMedia || typeof MediaRecorder === 'undefined'}
          onClick={() => void startTest()}><Microphone aria-hidden="true" />
          {phase === 'opening' ? 'Abriendo audio…' : phase === 'finishing' ? 'Preparando muestra…' : testingCall ? 'Probar audio de llamada' : 'Probar micrófono'}
        </Button>}
      {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
      {sample && !busy && <div data-open="true" className="t-panel-slide flex w-full min-w-0 flex-col gap-2">
        <ul aria-label="Resultado de la prueba" className="flex flex-col gap-2 text-sm">{sample.results.map(result =>
          <li key={result.id}>{sample.results.length > 1 && <strong>{result.label} · </strong>}{testAdvice(result)}</li>)}</ul>
        <audio ref={audio} controls preload="metadata" className="w-full" src={sample.url} aria-label={sample.results.length > 1 ? 'Escuchar muestra de llamada' : 'Escuchar muestra de micrófono'} />
        <p className="break-words text-xs text-muted-foreground">
          {[sample.label, sample.sampleRate && (sample.sampleRate / 1000) + ' kHz',
            sample.channelCount && (sample.channelCount === 1 ? 'Mono' : sample.channelCount + ' canales'), ...sample.applied].filter(Boolean).join(' · ')}
        </p>
      </div>}
      {storageHint && <p role="status" className="text-xs text-muted-foreground">{storageHint}</p>}
    </section>
  </section>;
}

export default function SoundSettings({userId}) {
  return <SoundPanel key={userId} userId={userId} />;
}
