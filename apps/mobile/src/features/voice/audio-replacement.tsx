// AudioReplacement.jsx: reemplazar la selección con otra toma del micrófono o
// con un archivo. Sin botón de cerrar; «Cancelar» abajo. EQUIPO: voice.
import { Mic, Square, Upload } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';

import { Button, Dialog, DialogDescription, DialogFooter, DialogHeader, DialogTitle, Icon, Text } from '@/ui';
import { canRecordAudio } from './audio-engine';
import { pickAudioFile } from './files';
import { startTestRecording } from './recorder';
import { getVoiceSession } from './voice-session';
import { readPreferences } from './sound-preferences';

type Phase = 'idle' | 'opening' | 'recording' | 'applying';
type Take = Awaited<ReturnType<typeof startTestRecording>>;

export function AudioReplacement({ onClose, onReplace }: { onClose(): void; onReplace(uri: string): Promise<void> }) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [problem, setProblem] = useState('');
  const session = useRef<{ take?: Take } | null>(null);

  useEffect(() => () => {
    const active = session.current;
    session.current = null;
    active?.take?.cancel();
  }, []);

  async function apply(uri: string | null) {
    setPhase('applying');
    setProblem('');
    try {
      if (!uri) throw new Error('No se recibió audio.');
      await onReplace(uri);
    } catch (error) {
      setProblem(error instanceof Error && error.message ? error.message : 'No pudimos usar este audio.');
      setPhase('idle');
    }
  }

  async function record() {
    if (session.current) return;
    const active: { take?: Take } = {};
    session.current = active;
    setPhase('opening');
    setProblem('');
    try {
      const take = await startTestRecording(readPreferences(getVoiceSession().userId));
      if (session.current !== active) {
        take.cancel();
        return;
      }
      active.take = take;
      setPhase('recording');
    } catch (error) {
      if (session.current !== active) return;
      session.current = null;
      setProblem(error instanceof Error && error.message ? error.message : 'No pudimos iniciar la grabación.');
      setPhase('idle');
    }
  }

  async function stop() {
    const active = session.current;
    if (!active?.take) return;
    setPhase('applying');
    const take = active.take;
    if (!take.isRecording()) {
      session.current = null;
      take.cancel();
      setProblem('Se interrumpió la grabación. Puedes volver a intentarlo.');
      setPhase('idle');
      return;
    }
    const uri = await take.stop();
    session.current = null;
    await apply(uri);
  }

  async function chooseFile() {
    const file = await pickAudioFile().catch(() => null);
    if (file) await apply(file.uri);
  }

  return (
    <Dialog open dismissible={false} accessibilityLabel="Reemplazar selección" onOpenChange={open => { if (!open) onClose(); }}>
      <DialogHeader>
        <DialogTitle>Reemplazar selección</DialogTitle>
        <DialogDescription>Graba otra toma o elige un archivo de audio.</DialogDescription>
      </DialogHeader>
      {phase === 'idle' ? (
        <View className="flex-row flex-wrap gap-2">
          {canRecordAudio() ? (
            <Button onPress={() => void record()}>
              <Icon as={Mic} />
              Grabar reemplazo
            </Button>
          ) : null}
          <Button variant="secondary" onPress={() => void chooseFile()}>
            <Icon as={Upload} />
            Elegir archivo
          </Button>
        </View>
      ) : null}
      {phase === 'opening' ? <Text accessibilityLiveRegion="polite">Abriendo el micrófono…</Text> : null}
      {phase === 'recording' ? (
        <Button variant="secondary" className="self-start" haptic onPress={() => void stop()}>
          <Icon as={Square} />
          Detener y reemplazar
        </Button>
      ) : null}
      {phase === 'applying' ? <Text accessibilityLiveRegion="polite">Preparando audio…</Text> : null}
      {problem ? <Text accessibilityRole="alert" tone="destructive">{problem}</Text> : null}
      <DialogFooter>
        <Button variant="ghost" onPress={onClose}>Cancelar</Button>
      </DialogFooter>
    </Dialog>
  );
}
