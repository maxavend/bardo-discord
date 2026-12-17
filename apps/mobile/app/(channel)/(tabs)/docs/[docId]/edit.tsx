// Editor: /docs/<id>/edit y /docs/new/edit?space=channel|personal. EQUIPO: editor.
import { useLocalSearchParams } from 'expo-router';

import { EditorScreen } from '@/features/editor';

export default function DocumentEditorRoute() {
  const { docId, space, title } = useLocalSearchParams<{ docId: string; space?: string; title?: string }>();
  const id = String(docId || '');
  return <EditorScreen key={id} docId={id} space={space === 'personal' ? 'personal' : 'channel'} initialTitle={typeof title === 'string' ? title : ''} />;
}
