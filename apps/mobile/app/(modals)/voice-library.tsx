import { Redirect } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { VoiceRecorderHost, VoiceScreen } from '@/features/voice';
import { useSession } from '@/shell';
import { SheetScreen } from '@/ui';

export default function VoiceLibrarySheet() {
  const { status } = useSession();
  if (status === 'booting') return null;
  if (status !== 'signed-in') return <Redirect href="/sign-in" />;
  return (
    <>
      <SheetScreen title="Notas de voz" doneLabel="Listo">
        <VoiceScreen inSheet />
      </SheetScreen>
      <View collapsable={false} pointerEvents="box-none" style={StyleSheet.absoluteFill}>
        <VoiceRecorderHost bottomOffset={12} />
      </View>
    </>
  );
}
