// Demo de Documentos. EQUIPO: docs (+ editor para el contenido).
// Mismas rutas y formas que src/docs-api.js (raíz del repo):
// - GET /api/docs: paginada (space, summary, archived, q, cursor, counts; 25 por página) o sin paginar.
// - POST /api/docs.
// - GET/PATCH/PUT/DELETE /api/docs/:id.
// - POST /:id/restore, DELETE /:id/permanent, POST /:id/message, PATCH /:id/sharing, POST /:id/move.
// - POST /:id/export-link, GET /:id/source, POST /:id/normalize.
// GET /api/docs/:id devuelve el documento directo, como el Worker (serializeAccess).
// Los datos viven en memoria por canal.
import { otherTaskChannel } from './kanban';
import { otherMeetingChannel } from './planner';
import { topics, DEMO_USER, HOUR, DAY } from './seed';
import { demoChannelFor, unauthorized } from './app';
import { fail, ok, route, type DemoRequest } from './router';

export interface DemoDocument {
  id: string;
  space: 'channel' | 'personal';
  role: string | null;
  linkAccess: 'none' | 'read' | 'edit' | null;
  ownerId: string | null;
  title: string;
  description: string;
  markdown: string;
  sourceName: string | null;
  sourceType: string;
  sourceMime: string | null;
  importStatus: string;
  hasSource: boolean;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  archived: boolean;
  createdBy: string | null;
  createdByName: string | null;
  updatedByName: string | null;
}

const OTHER_OWNER = '101';

function describe(markdown: string) {
  return markdown.split('\n').find(line => line.trim() && !line.startsWith('#'))?.replace(/^[-*>\s[\]x]+/, '').slice(0, 140) || '';
}

function doc(id: string, title: string, markdown: string, ageMs: number, extra: Partial<DemoDocument> = {}): DemoDocument {
  const updatedAt = new Date(Date.now() - ageMs).toISOString();
  return {
    id,
    space: 'channel',
    role: 'channel',
    linkAccess: null,
    ownerId: null,
    title,
    description: '',
    markdown,
    sourceName: null,
    sourceType: 'markdown',
    sourceMime: null,
    importStatus: 'ready',
    hasSource: false,
    createdAt: new Date(Date.now() - ageMs - 3 * DAY).toISOString(),
    updatedAt,
    archivedAt: null,
    archived: false,
    createdBy: DEMO_USER.id,
    createdByName: 'Maxi',
    updatedByName: 'Camila Rojas',
    ...extra,
  };
}

const personalOwn = { space: 'personal' as const, role: 'owner', ownerId: DEMO_USER.id, updatedByName: 'Maxi' };

const RICH_MARKDOWN = [
  '# Manual de bienvenida',
  '',
  'Todo lo que necesitas para tu **primera semana** en el equipo. Si algo no está aquí, pregunta en #general.',
  '',
  '## Primeros pasos',
  '',
  '1. Pide acceso a Discord y a Figma.',
  '2. Lee la [guía de estilo](https://bardo.app) antes de escribir textos.',
  '3. Agenda un café con cada persona del equipo.',
  '',
  '## Pendientes',
  '',
  '- [x] Configurar el correo',
  '- [ ] Revisar el tablero de tareas',
  '',
  '> Lo importante es preguntar a tiempo, no saberlo todo.',
  '',
  '| Día | Actividad |',
  '| --- | --- |',
  '| Lunes | Presentaciones |',
  '| Martes | Herramientas |',
  '',
  '```',
  'npm run dev',
  '```',
].join('\n');

/** Semilla inicial. Los archivados viven en Personal para que el contador de canal parta en 0. */
function seed(): DemoDocument[] {
  return [
    doc('doc-plan-q1', 'Plan del primer trimestre', '# Plan del primer trimestre\n\nObjetivos, responsables y fechas clave para enero, febrero y marzo.\n\n- [x] Cerrar presupuesto\n- [ ] Contratar diseño\n- [ ] Lanzar la beta pública', 2 * HOUR, { description: 'Preparación de la beta pública de Bardo.' }),
    doc('doc-guia-estilo', 'Guía de estilo para textos', '# Guía de estilo para textos\n\nCómo escribimos en Bardo: frases cortas, verbos claros y nada de jerga.', 5 * HOUR),
    doc('doc-acta-lunes', 'Acta de la reunión del lunes', '# Acta de la reunión del lunes\n\nAsistieron Cami, Diego y Vale. Acordamos revisar el onboarding antes del viernes.', 1 * DAY),
    doc('doc-manual', 'Manual de bienvenida', RICH_MARKDOWN, 2 * DAY, { updatedByName: 'Diego Fuentes' }),
    doc('doc-investigacion', 'Investigación: cómo usan Discord los equipos', '# Investigación: cómo usan Discord los equipos\n\nEntrevistamos a 12 equipos. Hallazgos principales y citas textuales.', 3 * DAY),
    doc('doc-propuesta-word', 'Propuesta comercial', '# Propuesta comercial\n\nAlcance, plazos y presupuesto para el cliente.', 4 * DAY, {
      sourceName: 'Propuesta comercial.docx',
      sourceType: 'docx',
      sourceMime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      hasSource: true,
    }),
    doc('doc-checklist', 'Checklist de lanzamiento', '# Checklist de lanzamiento\n\n- [ ] Revisar textos\n- [ ] Probar en iPhone\n- [ ] Anunciar en #general', 6 * DAY),
    doc('doc-presentacion', 'Resultados de las entrevistas', '# Resultados\n\nOcho de los doce equipos pidieron un resumen al terminar la reunión. Cami probará el primer diseño con tres equipos.', 8 * DAY),
    doc('doc-titulo-largo', 'Criterios de accesibilidad para la beta de iPhone', '# Accesibilidad\n\n- [ ] Probar VoiceOver\n- [ ] Revisar el contraste en ambos temas', 12 * DAY),
    doc('doc-retro-anterior', 'Acuerdos del sprint anterior', 'Se completó la primera versión del tablero.', 18 * DAY, { archived: true, archivedAt: new Date(Date.now() - 14 * DAY).toISOString() }),
    ...Object.entries(topics).map(([id, [title, a, b]]) =>
      doc('plan-' + id, title, '# ' + title + '\n\n## Próximos pasos\n\n- [ ] ' + a + '\n- [ ] ' + b, HOUR)),
    doc('doc-personal-ideas', 'Ideas sueltas', '# Ideas sueltas\n\nCosas que quiero proponer al equipo.', 30 * 60 * 1000, { ...personalOwn, linkAccess: 'none' }),
    doc('doc-personal-notas', 'Notas para mi 1:1', '# Notas para mi 1:1\n\nTemas para conversar con Cami.', 2 * DAY, { ...personalOwn, linkAccess: 'read' }),
    doc('doc-personal-viejo', 'Lista de lecturas 2025', '# Lista de lecturas 2025\n\nLibros que terminé y los que quedaron a medias.', 40 * DAY, {
      ...personalOwn,
      linkAccess: 'none',
      archived: true,
      archivedAt: new Date(Date.now() - 20 * DAY).toISOString(),
    }),
    doc('doc-compartido-lectura', 'Presupuesto de Vale', '# Presupuesto de Vale\n\nBorrador del presupuesto que Vale compartió contigo para revisar.', 1 * DAY, {
      space: 'personal',
      role: 'viewer',
      linkAccess: 'read',
      ownerId: OTHER_OWNER,
      createdBy: OTHER_OWNER,
      createdByName: 'Vale Soto',
      updatedByName: 'Vale Soto',
    }),
    doc('doc-compartido-edicion', 'Guion del video', '# Guion del video\n\nEscenas y textos del video de lanzamiento. Puedes editarlo.', 3 * DAY, {
      space: 'personal',
      role: 'editor',
      linkAccess: 'edit',
      ownerId: OTHER_OWNER,
      createdBy: OTHER_OWNER,
      createdByName: 'Vale Soto',
      updatedByName: 'Vale Soto',
    }),
  ];
}

// Los ejemplos se filtran por canal. Los documentos nuevos pertenecen al canal que los creó.
type Scope = { guildId: string; channelId: string };
const owners = new WeakMap<DemoDocument, Scope>();
function visibleIn(item: DemoDocument, channel: Scope) {
  if (item.space === 'personal') return item.ownerId === DEMO_USER.id || (!item.archived && item.linkAccess !== 'none');
  const owner = owners.get(item);
  if (owner) return channel.guildId === owner.guildId && channel.channelId === owner.channelId;
  return item.id.startsWith('plan-') ? item.id === 'plan-' + channel.channelId : channel.channelId === '300';
}

function deniedKind(header: string | undefined, channel: Scope) {
  if (!header?.startsWith('bardo:open:')) return null;
  const target = header.slice('bardo:open:'.length);
  if (target.startsWith('planner-session:')) return otherMeetingChannel(channel.guildId, channel.channelId, target.slice(16)) ? 'meeting' : null;
  if (target.startsWith('kanban-card:')) return otherTaskChannel(channel.guildId, channel.channelId, target.slice(12)) ? 'task' : null;
  const doc = demoDocuments.find(item => item.id === target.replace(/^edit:/, ''));
  return doc && !visibleIn(doc, channel) && (doc.space === 'personal' || owners.get(doc)?.guildId === channel.guildId) ? 'doc' : null;
}

export function channelDocuments(channel: Scope) {
  return demoDocuments.filter(item => item.space === 'channel' && !item.archived && visibleIn(item, channel));
}

export const demoDocuments: DemoDocument[] = seed();

export function newPersonalDocument(item: Pick<DemoDocument, 'id' | 'title' | 'markdown' | 'updatedAt'>) {
  demoDocuments.unshift(doc(item.id, item.title, item.markdown, 0, { ...personalOwn, ...item, linkAccess: 'none' }));
}

/** Vuelve a la semilla (pruebas). */
export function resetDemoDocuments() {
  demoDocuments.splice(0, demoDocuments.length, ...seed());
}

const now = () => new Date().toISOString();
/** Como nextUpdatedAt del Worker: siempre avanza, aunque dos escrituras caigan en el mismo milisegundo. */
const nextUpdatedAt = (previous: string) => {
  const next = Date.now();
  const last = Date.parse(previous) || 0;
  return new Date(next > last ? next : last + 1).toISOString();
};

const fold = (value: string) => {
  const lower = String(value || '').toLocaleLowerCase('es');
  try {
    return lower.normalize('NFD').replace(/[̀-ͯ]/g, '');
  } catch {
    return lower;
  }
};

const historyTime = (item: DemoDocument, archived: boolean) => (archived ? item.archivedAt : item.updatedAt) || item.updatedAt;
const descending = (a: string, b: string) => (a < b ? 1 : a > b ? -1 : 0);
const isPersonal = (item: DemoDocument) => item.space === 'personal';
const isOwner = (item: DemoDocument) => !isPersonal(item) || item.ownerId === DEMO_USER.id;
const canWrite = (item: DemoDocument) => !isPersonal(item) || item.role === 'owner' || item.role === 'editor';

const summaryOf = (item: DemoDocument): DemoDocument => ({ ...item, markdown: '' });
const notFound = () => fail(404, 'not_found', 'Este documento ya no existe.');
const forbidden = () => fail(403, 'forbidden', 'No tienes permiso para hacer esto en este documento.');

const encodeCursor = (time: string, id: string) => encodeURIComponent(`${time}|${id}`);
function decodeCursor(cursor: string): [string, string] | null {
  const [time, id] = decodeURIComponent(cursor).split('|');
  return time && id ? [time, id] : null;
}

function inScope(item: DemoDocument, space: string, archived: boolean, terms: string[]) {
  if (Boolean(item.archived) !== archived) return false;
  if (space !== 'all' && item.space !== space) return false;
  if (!terms.length) return true;
  const haystack = fold(`${item.title} ${item.description} ${item.markdown}`);
  return terms.every(term => haystack.includes(term));
}

const countScope = (space: string, channel: Scope) => ({
  active: demoDocuments.filter(item => visibleIn(item, channel) && inScope(item, space, false, [])).length,
  archived: demoDocuments.filter(item => visibleIn(item, channel) && inScope(item, space, true, [])).length,
});

route('GET', '/api/docs', request => {
  const channel = demoChannelFor(request);
  if (!channel) return unauthorized();
  const params = request.query;
  const archived = params.archived === '1' || params.status === 'archived';
  const paged = ['space', 'limit', 'q', 'cursor'].some(key => key in params);
  const space = params.space ?? 'all';
  const query = (params.q || '').trim();
  const limit = paged ? Number(params.limit ?? 25) : 150;
  if (!['channel', 'personal', 'all'].includes(space) || !Number.isInteger(limit) || limit < 1 || limit > 150 || query.length > 200) {
    return fail(400, 'invalid_page', 'Revisa los filtros del historial de documentos.');
  }
  let after: [string, string] | null = null;
  if (params.cursor) {
    after = decodeCursor(params.cursor);
    if (!after) return fail(400, 'invalid_cursor', 'Vuelve a abrir el historial para actualizar la lista.');
  }
  const terms = fold(query).split(/\s+/).filter(Boolean);
  const sorted = demoDocuments
    .filter(item => visibleIn(item, channel) && inScope(item, space, archived, terms))
    .sort((a, b) => descending(historyTime(a, archived), historyTime(b, archived)) || descending(a.id, b.id));
  const rest = after
    ? sorted.filter(item => {
      const time = historyTime(item, archived);
      return time < after![0] || (time === after![0] && item.id < after![1]);
    })
    : sorted;
  const summary = params.summary === '1';
  const shape = (item: DemoDocument) => (summary ? summaryOf(item) : item);

  if (paged) {
    const page = rest.slice(0, limit);
    const last = page[page.length - 1];
    const counts = space !== 'all' && !after && params.counts === '1' ? countScope(space, channel) : null;
    return ok({
      documents: page.map(shape),
      nextCursor: rest.length > limit && last ? encodeCursor(historyTime(last, archived), last.id) : null,
      ...(counts ? { counts } : {}),
    });
  }

  // Sin paginar (Inicio): activos de canal y personales; contadores del canal.
  return ok({
    documents: rest.slice(0, limit).map(shape),
    canViewChannel: true,
    contextDocumentId: null,
    launchTarget: null,
    launchDenied: deniedKind(request.headers['x-bardo-custom-id'], channel),
    nextCursor: null,
    counts: countScope('channel', channel),
    user: DEMO_USER,
  });
});

route('POST', '/api/docs', request => {
  if (!demoChannelFor(request)) return unauthorized();
  const payload = request.body || {};
  const title = String(payload.title || '').trim().slice(0, 200) || 'Sin título';
  const markdown = String(payload.markdown ?? '').trim();
  if (!markdown) return fail(400, 'content_required', 'El contenido del documento es obligatorio.');
  if (markdown.length > 1_800_000) return fail(413, 'too_large', 'El documento es demasiado grande para guardarlo en Bardo.');
  const requestedId = typeof payload.id === 'string' && payload.id.trim() ? payload.id.trim() : null;
  if (requestedId) {
    const existing = demoDocuments.find(item => item.id === requestedId);
    if (existing && !visibleIn(existing, demoChannelFor(request)!)) return forbidden();
    if (existing) return fail(409, 'exists', 'Ya existe un documento con ese identificador.', { document: existing });
  }
  const personal = payload.space === 'personal';
  const stamp = now();
  const created = doc(requestedId || `doc-${Date.now().toString(36)}`, title, markdown, 0, {
    description: String(payload.description || '').trim() || describe(markdown),
    createdAt: stamp,
    updatedAt: stamp,
    updatedByName: 'Maxi',
    ...(personal ? { ...personalOwn, linkAccess: 'none' as const } : {}),
  });
  if (!personal) owners.set(created, demoChannelFor(request)!);
  demoDocuments.unshift(created);
  return ok({ document: created }, 201);
});

/** Documento con permisos, como requireDocumentAccess: 404 si no existe o no tienes acceso. */
function access(request: DemoRequest) {
  if (!demoChannelFor(request)) return { error: unauthorized() };
  const found = demoDocuments.find(item => item.id === request.params.id);
  if (!found || !visibleIn(found, demoChannelFor(request)!)) return { error: notFound() };
  return { document: found };
}

route('GET', '/api/docs/:id', request => {
  const result = access(request);
  return result.error ?? ok(result.document);
});

function update(request: DemoRequest) {
  const result = access(request);
  if (result.error) return result.error;
  const existing = result.document!;
  if (!canWrite(existing)) return forbidden();
  if (existing.importStatus === 'pending') {
    return fail(409, 'import_pending', 'Bardo todavía está importando este archivo. Espera unos segundos e inténtalo de nuevo.', { document: existing });
  }
  const payload = request.body || {};
  const base = typeof payload.baseUpdatedAt === 'string' ? payload.baseUpdatedAt.trim() : '';
  if (base && base !== existing.updatedAt) {
    return fail(409, 'conflict', 'Otra persona guardó cambios en este documento al mismo tiempo.', { document: existing });
  }
  if (typeof payload.markdown === 'string' && payload.markdown.length > 1_800_000) {
    return fail(413, 'too_large', 'El documento es demasiado grande para guardarlo en Bardo.');
  }
  if (typeof payload.markdown === 'string' && !payload.markdown.trim()) {
    return fail(400, 'content_required', 'El contenido del documento es obligatorio.');
  }
  if (typeof payload.title === 'string') existing.title = payload.title.trim().slice(0, 200) || 'Sin título';
  if (typeof payload.markdown === 'string') existing.markdown = payload.markdown.trim();
  if (typeof payload.description === 'string') existing.description = payload.description.trim();
  else if (typeof payload.markdown === 'string') existing.description = describe(payload.markdown);
  existing.updatedAt = nextUpdatedAt(existing.updatedAt);
  existing.updatedByName = 'Maxi';
  return ok({ document: existing });
}
route('PATCH', '/api/docs/:id', update);
route('PUT', '/api/docs/:id', update);

route('DELETE', '/api/docs/:id', request => {
  const result = access(request);
  if (result.error) return result.error;
  const existing = result.document!;
  if (!isOwner(existing)) return forbidden();
  existing.archived = true;
  existing.archivedAt = now();
  existing.updatedAt = nextUpdatedAt(existing.updatedAt);
  existing.updatedByName = 'Maxi';
  return ok({ ok: true, archived: true, id: existing.id, document: existing });
});

route('POST', '/api/docs/:id/restore', request => {
  const result = access(request);
  if (result.error) return result.error;
  const existing = result.document!;
  if (!isOwner(existing)) return forbidden();
  existing.archived = false;
  existing.archivedAt = null;
  existing.updatedAt = nextUpdatedAt(existing.updatedAt);
  return ok({ ok: true, restored: true, id: existing.id, document: existing });
});

route('DELETE', '/api/docs/:id/permanent', request => {
  const result = access(request);
  if (result.error) return result.error;
  const existing = result.document!;
  if (!isOwner(existing)) return forbidden();
  if (!existing.archivedAt) return fail(409, 'not_archived', 'Archiva el documento antes de eliminarlo definitivamente.');
  demoDocuments.splice(demoDocuments.indexOf(existing), 1);
  return ok({ ok: true, deleted: true, id: existing.id });
});

route('POST', '/api/docs/:id/message', request => {
  const result = access(request);
  if (result.error) return result.error;
  if (isPersonal(result.document!)) return fail(409, 'personal_document', 'Este documento es personal. Llévalo a este canal o comparte su enlace.');
  return ok({ ok: true, messageId: `demo-msg-${Date.now().toString(36)}` });
});

route('PATCH', '/api/docs/:id/sharing', request => {
  const result = access(request);
  if (result.error) return result.error;
  const existing = result.document!;
  if (!isPersonal(existing)) return fail(409, 'not_personal', 'Solo los documentos personales tienen enlace propio.');
  if (existing.ownerId !== DEMO_USER.id) return forbidden();
  const linkAccess = request.body?.linkAccess;
  if (!['none', 'read', 'edit'].includes(linkAccess)) return fail(400, 'invalid_link_access', 'Elige quién puede abrir el enlace.');
  existing.linkAccess = linkAccess;
  return ok({ document: existing });
});

route('POST', '/api/docs/:id/move', request => {
  const result = access(request);
  if (result.error) return result.error;
  const existing = result.document!;
  if (!isPersonal(existing)) return fail(409, 'not_personal', 'Este documento ya está en un canal.');
  if (existing.ownerId !== DEMO_USER.id) return forbidden();
  owners.set(existing, demoChannelFor(request)!);
  Object.assign(existing, { space: 'channel', role: 'channel', linkAccess: null, ownerId: null, updatedAt: nextUpdatedAt(existing.updatedAt) });
  return ok({ document: existing });
});

// Las descargas firmadas necesitan el Worker con R2: en la demo responde como un Worker sin configurar.
route('POST', '/api/docs/:id/export-link', request => {
  const result = access(request);
  if (result.error) return result.error;
  return fail(503, 'export_unavailable', 'Las descargas no están configuradas en Bardo. Avisa a quien administra el bot.');
});

route('GET', '/api/docs/:id/source', request => {
  const result = access(request);
  if (result.error) return result.error;
  return fail(404, 'source_not_found', 'Este documento no tiene un archivo original.');
});

route('POST', '/api/docs/:id/normalize', request => {
  const result = access(request);
  if (result.error) return result.error;
  const existing = result.document!;
  if (existing.importStatus !== 'pending') return fail(409, 'already_normalized', 'Este documento ya fue importado.', { document: existing });
  const markdown = typeof request.body?.markdown === 'string' ? request.body.markdown : '';
  Object.assign(existing, {
    markdown,
    description: describe(markdown),
    importStatus: markdown.trim() ? 'ready' : 'failed',
    updatedAt: nextUpdatedAt(existing.updatedAt),
  });
  return ok({ document: existing });
});
