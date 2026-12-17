// Textos de la biblioteca: tiempo relativo, subtítulos, nombre de archivo y Markdown.
import {
  bodyMarkdown,
  channelLabel,
  continueSubtitle,
  documentFileStem,
  documentMarkdown,
  formatChangeTime,
  remoteMarkdown,
  rowIconKind,
  rowSubtitle,
  sortDocs,
} from '@/features/docs/format';
import type { DocSummary } from '@/features/docs/types';

const NOW = Date.parse('2026-12-14T15:00:00Z');
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

function makeDoc(extra: Partial<DocSummary> = {}): DocSummary {
  return {
    id: 'd1',
    space: 'channel',
    role: 'channel',
    linkAccess: null,
    ownerId: null,
    title: 'Plan',
    description: '',
    markdown: '',
    sourceName: null,
    sourceType: 'markdown',
    sourceMime: null,
    importStatus: 'ready',
    hasSource: false,
    createdAt: ago(10 * DAY),
    updatedAt: ago(2 * HOUR),
    archivedAt: null,
    archived: false,
    createdBy: '100',
    createdByName: 'Maxi',
    updatedByName: 'Camila',
    ...extra,
  } as DocSummary;
}

describe('formatChangeTime', () => {
  it('usa la misma escala que la web', () => {
    expect(formatChangeTime({ updatedAt: ago(20_000) } as any, NOW)).toBe('ahora');
    expect(formatChangeTime({ updatedAt: ago(5 * MIN) } as any, NOW)).toBe('hace 5 min');
    expect(formatChangeTime({ updatedAt: ago(HOUR) } as any, NOW)).toBe('hace 1 hora');
    expect(formatChangeTime({ updatedAt: ago(3 * HOUR) } as any, NOW)).toBe('hace 3 horas');
    expect(formatChangeTime({ updatedAt: ago(DAY) } as any, NOW)).toBe('hace 1 día');
    expect(formatChangeTime({ updatedAt: ago(6 * DAY) } as any, NOW)).toBe('hace 6 días');
    expect(formatChangeTime({ updatedAt: ago(30 * DAY) } as any, NOW)).toMatch(/^a las \d{2}:\d{2} del \d{2}\/\d{2}\/\d{4}$/);
  });

  it('nunca muestra tiempos futuros', () => {
    expect(formatChangeTime({ updatedAt: new Date(NOW + HOUR).toISOString() } as any, NOW)).toBe('ahora');
  });
});

describe('subtítulos de fila', () => {
  it('estado · autor · tiempo', () => {
    expect(rowSubtitle(makeDoc(), NOW)).toBe('Creado en Bardo · Camila · hace 2 horas');
    expect(rowSubtitle(makeDoc({ sourceName: 'a.docx' }), NOW)).toBe('Desde Discord · Camila · hace 2 horas');
    expect(rowSubtitle(makeDoc({ archived: true, archivedAt: ago(HOUR) }), NOW)).toMatch(/^Archivado · /);
    expect(rowSubtitle(makeDoc({ importStatus: 'failed' }), NOW)).toMatch(/^No pudimos leer este archivo · /);
    expect(rowSubtitle(makeDoc({ importStatus: 'pending' }), NOW)).toMatch(/^Procesando archivo… · /);
  });

  it('nota del espacio personal', () => {
    const own = { space: 'personal', role: 'owner', ownerId: '100' } as const;
    expect(rowSubtitle(makeDoc({ ...own, linkAccess: 'none' }), NOW)).toMatch(/^Solo tú · /);
    expect(rowSubtitle(makeDoc({ ...own, linkAccess: 'read' }), NOW)).toMatch(/^Con enlace · /);
    expect(rowSubtitle(makeDoc({ space: 'personal', role: 'viewer', ownerId: '101', linkAccess: 'read' }), NOW)).toMatch(/^Compartido contigo · Solo lectura · /);
  });

  it('continuar lectura: origen · autor · tiempo', () => {
    expect(continueSubtitle(makeDoc({ origin: 'Subido a Bardo' }), NOW)).toBe('Subido a Bardo · Camila · hace 2 horas');
  });

  it('ícono según estado', () => {
    expect(rowIconKind(makeDoc())).toBe('file');
    expect(rowIconKind(makeDoc({ archived: true }))).toBe('archived');
    expect(rowIconKind(makeDoc({ importStatus: 'failed' }))).toBe('failed');
    expect(rowIconKind(makeDoc({ space: 'personal', role: 'editor', ownerId: '101' }))).toBe('shared');
  });
});

describe('Markdown y archivos', () => {
  it('quita el título repetido del cuerpo y lo vuelve a poner al enviar', () => {
    expect(bodyMarkdown('# Plan\n\nHola', 'plan')).toBe('Hola');
    expect(bodyMarkdown('# Otro\n\nHola', 'Plan')).toBe('# Otro\n\nHola');
    expect(remoteMarkdown('Plan', 'Hola')).toBe('# Plan\n\nHola');
    expect(remoteMarkdown('Plan', '')).toBe('# Plan');
  });

  it('documento .md con descripción', () => {
    expect(documentMarkdown(makeDoc({ description: 'Resumen', markdown: '# Plan\n\nCuerpo' }))).toBe('# Plan\n\nResumen\n\nCuerpo');
  });

  it('nombre de archivo seguro con acentos', () => {
    expect(documentFileStem({ title: 'Acta: reunión del lunes!' })).toBe('Acta-reunión-del-lunes');
    expect(documentFileStem({ title: '???' })).toBe('documento');
    expect(documentFileStem(null)).toBe('documento');
  });

  it('etiqueta del canal', () => {
    expect(channelLabel('general')).toBe('#general');
    expect(channelLabel(null)).toBe('este canal');
  });

  it('ordena por archivado o actualizado, descendente', () => {
    const a = makeDoc({ id: 'a', updatedAt: ago(3 * HOUR) });
    const b = makeDoc({ id: 'b', updatedAt: ago(HOUR) });
    expect(sortDocs([a, b]).map(doc => doc.id)).toEqual(['b', 'a']);
  });
});
