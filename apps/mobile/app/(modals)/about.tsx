import { View } from 'react-native';

import { APP_VERSION, ORIGIN, isDemoMode } from '@/core';
import { SheetScreen, Text, WorkspaceMark } from '@/ui';

export default function About() {
  return (
    <SheetScreen title="Acerca de Bardo" doneLabel="Listo">
      <View className="items-center gap-3 px-5 py-4">
        <WorkspaceMark size={48} />
        <Text variant="title">Bardo para iPhone</Text>
        <Text tone="muted">Versión {APP_VERSION}{isDemoMode() ? ' · modo demo' : ''}</Text>
        <Text variant="caption" tone="muted" className="text-center">Tus documentos, reuniones y tareas de cada canal de Discord. Conectado a {ORIGIN.replace(/^https?:\/\//, '')}.</Text>
      </View>
    </SheetScreen>
  );
}
