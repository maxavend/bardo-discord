// Lector de un documento: /docs/<id>[?resume=1][&prompt=share]. Con
// ?mode=edit (enlaces del shell) abre el editor. EQUIPO: editor.
import { Redirect, useLocalSearchParams } from 'expo-router';

import { docsHref, NEW_DOC_ID } from '@/features/docs';
import { ReaderScreen } from '@/features/editor';

export default function DocumentReaderRoute() {
  const { docId, mode, resume, prompt } = useLocalSearchParams<{ docId: string; mode?: string; resume?: string; prompt?: string }>();
  const id = String(docId || '');
  if (id === NEW_DOC_ID || mode === 'edit') return <Redirect href={(id === NEW_DOC_ID ? docsHref.newDoc() : docsHref.editor(id)) as never} />;
  return <ReaderScreen key={id} docId={id} resume={resume === '1'} prompt={prompt === 'share' ? 'share' : null} />;
}
