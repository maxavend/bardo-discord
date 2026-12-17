import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { View } from 'react-native';
import { isDemoMode } from '@/core';
import { LoadingSkeleton, useSession } from '@/shell';
import { Text } from '@/ui';
import { seedDemoVoiceNotes } from '../voice/demo-seed';
import { type VoiceNote, newest } from '../voice/model';
import { voiceStorageFor } from '../voice/storage';
import { VoiceNoteBlock } from '../voice/voice-note-block';

function Preview({ note }: { note: VoiceNote }) {
  const target = useRef<ComponentRef<typeof View>>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    if (!target.current || typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setVisible(true);
        observer.disconnect();
      }
    });
    observer.observe(target.current as never);
    return () => observer.disconnect();
  }, []);
  return <View collapsable={false} ref={target} style={{ minHeight: 96 }}>
    {visible ? <VoiceNoteBlock inline noteId={note.id} name={note.name} /> : <LoadingSkeleton variant="player" rows={1} />}
  </View>;
}

export function HomeVoice() {
  const { user } = useSession();
  return user?.id ? <AccountNotes key={user.id} userId={user.id} /> : null;
}

function AccountNotes({ userId }: { userId: string }) {
  const [notes, setNotes] = useState<VoiceNote[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const store = voiceStorageFor(userId);
    let generation = 0;
    const refresh = async () => {
      const current = ++generation;
      try {
        const recent = (await store.listPersonal()).sort(newest).slice(0, 2);
        if (current === generation) {
          setNotes(recent);
          setError(false);
        }
      } catch { if (current === generation) setError(true); }
    };
    const unsubscribe = store.subscribe(refresh);
    let active = true;
    const afterSeed = () => { if (active) void refresh(); };
    if (isDemoMode()) void seedDemoVoiceNotes(store).then(afterSeed, afterSeed);
    else void refresh();
    return () => { active = false; generation++; unsubscribe(); };
  }, [userId]);
  if (error) return <Text tone="muted">No se pudieron leer las notas de este dispositivo.</Text>;
  if (!notes) return <LoadingSkeleton variant="player" rows={2} />;
  if (!notes.length) return <Text tone="muted">Todavía no hay notas de voz en este dispositivo.</Text>;
  return <View className="gap-3">{notes.map((note, i) => (
    <View key={note.id + ':' + note.createdAt} className={i ? 'border-t border-border pt-3' : undefined}>
      <Preview note={note} />
    </View>
  ))}</View>;
}
