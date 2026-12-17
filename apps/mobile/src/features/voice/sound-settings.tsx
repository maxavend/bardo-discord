// SoundSettings.jsx: micrófono de entrada, calidad, procesamiento de voz y
// prueba de 8 s con medidor, consejo y muestra. En iPhone solo hay micrófono
// (no hay audio de llamada que capturar). EQUIPO: voice.
import { Mic } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { Button, Field, FieldDescription, FieldLabel, Icon, Select, Switch, Text } from '@/ui';
import { fileSystem } from './storage';
import { TEST_SECONDS, testAdvice } from './model';
import { listInputs, startTestRecording, type SoundPreferences } from './recorder';
import { MiniPlayer } from './mini-player';
import { readPreferences, recordingQualities, savePreferences, voiceControls } from './sound-preferences';
import { SoundMeter } from './sound-meter';
import { panelSlide } from './voice-motion';

type Phase = 'idle' | 'opening' | 'recording' | 'finishing';
type Take = Awaited<ReturnType<typeof startTestRecording>>;

interface Sample {
  uri: string;
  label: string;
  advice: string;
}

interface Test {
  take?: Take;
  timer?: ReturnType<typeof setInterval>;
  deadline?: ReturnType<typeof setTimeout>;
  maxPeak: number;
  loudestDb: number;
  problem?: string;
  stopped?: boolean;
}

export function SoundSettings({ userId }: { userId: string | null }) {
  return <SoundPanel key={userId || 'anon'} userId={userId} />;
}

function SoundPanel({ userId }: { userId: string | null }) {
  const [preferences, setPreferences] = useState<SoundPreferences>(() => readPreferences(userId));
  const [devices, setDevices] = useState<{ uid: string; name: string }[]>([]);
  const [phase, setPhase] = useState<Phase>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [problem, setProblem] = useState('');
  const [sample, setSample] = useState<Sample | null>(null);
  const [storageHint, setStorageHint] = useState('');
  const [meter, setMeter] = useState<{ label: string; signal: Take['signal'] } | null>(null);
  const session = useRef<Test | null>(null);
  const sampleUri = useRef<string | null>(null);
  const busy = phase !== 'idle';

  useEffect(() => () => {
    const test = session.current;
    session.current = null;
    if (test) {
      clearInterval(test.timer);
      clearTimeout(test.deadline);
      test.take?.cancel();
    }
    if (sampleUri.current) fileSystem.removeUri(sampleUri.current);
  }, []);

  function change<K extends keyof SoundPreferences>(key: K, value: SoundPreferences[K]) {
    const next = { ...preferences, [key]: value };
    setPreferences(next);
    setStorageHint(savePreferences(userId, next) ? '' : 'Los ajustes se conservarán mientras tengas abierta la app.');
  }

  async function refreshDevices() {
    setDevices(await listInputs());
  }

  async function stopTest(test: Test | null) {
    if (!test || test.stopped || session.current !== test) return;
    test.stopped = true;
    clearInterval(test.timer);
    clearTimeout(test.deadline);
    setPhase('finishing');
    setMeter(null);
    const take = test.take;
    const recording = take?.isRecording() ?? false;
    const uri = take ? await take.stop() : null;
    if (session.current !== test) {
      if (uri) fileSystem.removeUri(uri);
      return;
    }
    session.current = null;
    setPhase('idle');
    if (!recording && !test.problem) test.problem = 'La grabación de prueba se interrumpió. Revisa la entrada y vuelve a intentarlo.';
    const size = uri ? fileSystem.sizeOf(uri) : 0;
    if (uri && size) {
      if (sampleUri.current) fileSystem.removeUri(sampleUri.current);
      sampleUri.current = uri;
      setSample({ uri, label: take?.label || 'Micrófono', advice: testAdvice(test) });
    }
    if (test.problem || !size) setProblem(test.problem || 'No se recibió audio. Vuelve a hacer la prueba.');
    void refreshDevices();
  }

  async function startTest() {
    if (session.current) return;
    const test: Test = { maxPeak: 0, loudestDb: -Infinity };
    session.current = test;
    setProblem('');
    setSample(null);
    setElapsed(0);
    setPhase('opening');
    try {
      const take = await startTestRecording(preferences);
      if (session.current !== test) {
        take.cancel();
        return;
      }
      test.take = take;
      const started = Date.now();
      test.timer = setInterval(() => {
        const { peak, db } = take.signal();
        test.maxPeak = Math.max(peak, test.maxPeak);
        test.loudestDb = Math.max(db, test.loudestDb);
        if (!take.isRecording() && Date.now() - started > 1000) {
          test.problem = 'La grabación de prueba se interrumpió. Revisa la entrada y vuelve a intentarlo.';
          void stopTest(test);
          return;
        }
        setElapsed(Math.min(TEST_SECONDS, Math.floor((Date.now() - started) / 1000)));
      }, 100);
      test.deadline = setTimeout(() => void stopTest(test), TEST_SECONDS * 1000);
      setMeter({ label: take.label, signal: take.signal });
      setPhase('recording');
    } catch (error) {
      if (session.current !== test) return;
      session.current = null;
      setPhase('idle');
      setProblem(error instanceof Error && error.message ? error.message : 'No pudimos iniciar la prueba de sonido.');
    }
  }

  const deviceListed = devices.some(device => device.uid === preferences.deviceId);
  const deviceOptions = [
    { value: 'default', label: 'Predeterminado del sistema' },
    ...(preferences.deviceId && !deviceListed ? [{ value: preferences.deviceId, label: 'Micrófono guardado' }] : []),
    ...devices.map((device, index) => ({ value: device.uid, label: device.name || `Micrófono ${index + 1}` })),
  ];

  return (
    <View accessibilityLabel="Ajustes de sonido" className="w-full min-w-0 gap-6">
      <View className="gap-4 border-b border-border pb-6">
        <Field disabled={busy}>
          <FieldLabel>Micrófono de entrada</FieldLabel>
          <Select
            accessibilityLabel="Micrófono de entrada"
            disabled={busy}
            value={preferences.deviceId || 'default'}
            onValueChange={value => change('deviceId', value === 'default' ? '' : value)}
            options={deviceOptions}
          />
          {!devices.length ? <FieldDescription>Prueba el micrófono para ver las entradas disponibles.</FieldDescription> : null}
        </Field>
        <Field disabled={busy}>
          <FieldLabel>Calidad de grabación</FieldLabel>
          <Select
            accessibilityLabel="Calidad de grabación"
            disabled={busy}
            value={preferences.audioBitsPerSecond}
            onValueChange={value => change('audioBitsPerSecond', value)}
            options={recordingQualities}
          />
        </Field>
      </View>

      <View accessibilityLabel="Procesamiento de voz" className="gap-4 border-b border-border pb-6">
        <Text accessibilityRole="header" weight="semibold" style={{ fontSize: 16 }}>Voz y llamadas</Text>
        <Text variant="small" tone="muted" style={{ marginTop: -8 }}>Estos ajustes se aplican a tus grabaciones en Bardo.</Text>
        {voiceControls.map(({ key, label }) => (
          <View key={key} className="flex-row items-center justify-between gap-4">
            <View className="min-w-0 flex-1">
              <Text variant="small" weight="medium">{label}</Text>
              <Text variant="caption" tone="muted">Este control no está disponible en este dispositivo.</Text>
            </View>
            {/* iOS aplica su propio procesamiento de voz al grabar; no se puede activar por separado. */}
            <Switch accessibilityLabel={label} checked={false} disabled onCheckedChange={() => {}} />
          </View>
        ))}
      </View>

      <View accessibilityLabel="Prueba de sonido" className="min-w-0 items-start gap-3 pb-3">
        <Text accessibilityRole="header" weight="semibold" style={{ fontSize: 16 }}>Prueba de sonido</Text>
        <Text variant="small" tone="muted">Habla durante ocho segundos y escucha la muestra.</Text>
        {meter ? (
          <Animated.View entering={panelSlide} className="w-full gap-3 rounded-lg bg-muted/40 p-3">
            <SoundMeter input={meter} />
          </Animated.View>
        ) : null}
        {phase === 'recording' ? (
          <Button variant="secondary" haptic onPress={() => void stopTest(session.current)}>
            {`Terminar prueba · ${TEST_SECONDS - elapsed} s`}
          </Button>
        ) : (
          <Button variant="outline" disabled={busy} onPress={() => void startTest()}>
            <Icon as={Mic} />
            {phase === 'opening' ? 'Abriendo audio…' : phase === 'finishing' ? 'Preparando muestra…' : 'Probar micrófono'}
          </Button>
        )}
        {problem ? <Text accessibilityRole="alert" variant="small" tone="destructive">{problem}</Text> : null}
        {sample && !busy ? (
          <Animated.View entering={panelSlide} className="w-full min-w-0 gap-2">
            <View accessibilityLabel="Resultado de la prueba">
              <Text variant="small">{sample.advice}</Text>
            </View>
            <MiniPlayer uri={sample.uri} accessibilityLabel="Escuchar muestra de micrófono" />
            <Text variant="caption" tone="muted">{[sample.label, 'Mono'].join(' · ')}</Text>
          </Animated.View>
        ) : null}
        {storageHint ? <Text accessibilityLiveRegion="polite" variant="caption" tone="muted">{storageHint}</Text> : null}
      </View>
    </View>
  );
}
