// Direcciones del módulo Documentos dentro de la pestaña Docs. La biblioteca
// es del equipo docs; el lector y el editor viven en app/(channel)/(tabs)/docs/
// [docId]/ (equipo editor):
//   /docs                      biblioteca (Este canal)      ← #docs
//   /docs?space=personal       biblioteca (Personal)        ← #docs-personal
//   /docs/<id>                 lector                       ← #doc-<id>
//   /docs/<id>/edit            editor                       ← #edit-<id>
//   /docs/new/edit?space=…     documento nuevo              ← #new
// Parámetros del lector: `resume=1` (Continuar lectura: restaurar el offset de
// lastOpened) y `prompt=share` (recién creado: ofrecer compartir en el canal).
import { router, type Href } from 'expo-router';

import type { DocSpace } from './types';

export const NEW_DOC_ID = 'new';

export const docsHref = {
  library: (space: DocSpace = 'channel') => (space === 'personal' ? '/docs?space=personal' : '/docs'),
  reader: (id: string, { resume = false, prompt = null }: { resume?: boolean; prompt?: 'share' | null } = {}) => {
    const params = [resume && 'resume=1', prompt && `prompt=${prompt}`].filter(Boolean).join('&');
    return `/docs/${encodeURIComponent(id)}${params ? `?${params}` : ''}`;
  },
  editor: (id: string) => `/docs/${encodeURIComponent(id)}/edit`,
  newDoc: (space: DocSpace = 'channel', title = '') =>
    `/docs/${NEW_DOC_ID}/edit?space=${space}${title ? `&title=${encodeURIComponent(title)}` : ''}`,
};

export const go = (href: string) => router.push(href as Href);
