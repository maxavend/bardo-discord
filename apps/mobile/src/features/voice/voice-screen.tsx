// Pestaña Notas de voz (route `voice` de App.jsx con PersonalRecorder en modo
// workspace). Todo local al dispositivo; no hay API en el Worker. EQUIPO: voice.
import { useEffect } from 'react';
import { ScrollView, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { isDemoMode } from '@/core';
import { LoadingSkeleton, useSession } from '@/shell';
import { libraryContentEnter } from '@/theme/motion';
import { layout } from '@/theme/tokens';
import { seedDemoVoiceNotes } from './demo-seed';
import { RECORDING_STATUS } from './recorder';
import { voiceStorageFor } from './storage';
import { VoiceLibrary } from './voice-library';
import { bumpRevision, openSoundSettings, recordVoiceNote, recoverPersonal, useVoiceSession } from './voice-session';

export function VoiceScreen({ inSheet = false }: { inSheet?: boolean }) {
  const { user } = useSession();
  const userId = user?.id ?? null;
  const session = useVoiceSession();

  useEffect(() => {
    if (!userId) return;
    let live = true;
    (async () => {
      if (isDemoMode() && (await seedDemoVoiceNotes(voiceStorageFor(userId))) && live) bumpRevision();
      if (live) await recoverPersonal();
    })();
    return () => {
      live = false;
    };
  }, [userId]);

  const storage = userId && session.userId === userId ? voiceStorageFor(userId) : null;
  const active = session.status !== RECORDING_STATUS.IDLE;

  const content = (
    <Animated.View entering={libraryContentEnter}>
      {storage ? (
        <VoiceLibrary
          hideHeading={inSheet}
          storage={storage}
          revision={session.revision}
          onRecord={!active && !session.review ? () => recordVoiceNote() : undefined}
          onSoundSettings={openSoundSettings}
        />
      ) : (
        <LoadingSkeleton variant="voice" rows={3} />
      )}
    </Animated.View>
  );
  const extra = active || session.review ? 64 : 0;
  if (inSheet) return <View className="px-5" style={{ paddingBottom: 20 + extra }}>{content}</View>;

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      contentContainerStyle={{
        paddingHorizontal: 12,
        paddingTop: 12,
        paddingBottom: layout.hubContentInset + extra,
        maxWidth: layout.content,
        width: '100%',
        alignSelf: 'center',
        flexGrow: 1,
      }}
    >
      {content}
    </ScrollView>
  );
}
