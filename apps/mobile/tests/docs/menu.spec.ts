// Menú «⋮» de un documento: mismo orden, copia y condiciones que DocActionMenu de la web.
import { docMenuEntries, flattenMenu } from '@/features/docs/menu';
import type { DocSummary } from '@/features/docs/types';

const base = {
  id: 'd1', space: 'channel', role: 'channel', linkAccess: null, ownerId: null, title: 'Plan', description: '', markdown: '',
  importStatus: 'ready', archived: false, archivedAt: null, updatedAt: '2026-01-01T00:00:00Z', createdAt: '2026-01-01T00:00:00Z',
} as unknown as DocSummary;
const make = (extra: Partial<DocSummary>) => ({ ...base, ...extra }) as DocSummary;

describe('docMenuEntries', () => {
  it('documento del canal en la biblioteca', () => {
    expect(flattenMenu(docMenuEntries(base))).toEqual([
      'open', 'edit', 'duplicate', 'copy', 'publish', 'share-link', 'pdf', 'docx', 'markdown', 'text-preview', 'archive',
    ]);
  });

  it('sin Worker real no ofrece PDF ni Word', () => {
    const actions = flattenMenu(docMenuEntries(base, { isProduction: false }));
    expect(actions).not.toContain('pdf');
    expect(actions).not.toContain('docx');
    expect(actions).toContain('markdown');
  });

  it('archivado: restaurar y eliminar definitivamente (destructivo)', () => {
    const entries = docMenuEntries(make({ archived: true, archivedAt: '2026-01-02T00:00:00Z' }));
    const actions = flattenMenu(entries);
    expect(actions).toEqual(expect.arrayContaining(['restore', 'permanent-delete']));
    expect(actions).not.toContain('share-link');
    expect(actions).not.toContain('archive');
    const del = entries.find(entry => entry.type === 'item' && entry.action === 'permanent-delete');
    expect(del).toMatchObject({ label: 'Eliminar definitivamente', destructive: true });
  });

  it('personal propio: «Compartir…» y «Llevar a este canal», sin «Compartir en el canal»', () => {
    const entries = docMenuEntries(make({ space: 'personal', role: 'owner', ownerId: '100', linkAccess: 'none' }));
    const actions = flattenMenu(entries);
    expect(actions).toContain('move-to-channel');
    expect(actions).not.toContain('publish');
    expect(entries.find(entry => entry.type === 'item' && entry.action === 'share-link')).toMatchObject({ label: 'Compartir…' });
  });

  it('compartido conmigo en solo lectura: guardar copia, sin editar ni administrar', () => {
    const entries = docMenuEntries(make({ space: 'personal', role: 'viewer', ownerId: '101', linkAccess: 'read' }));
    const actions = flattenMenu(entries);
    expect(actions).not.toContain('edit');
    expect(actions).not.toContain('archive');
    expect(actions).not.toContain('move-to-channel');
    expect(entries.find(entry => entry.type === 'item' && entry.action === 'duplicate')).toMatchObject({ label: 'Guardar una copia personal' });
  });

  it('importación pendiente o fallida: solo abrir y administrar', () => {
    expect(flattenMenu(docMenuEntries(make({ importStatus: 'failed' })))).toEqual(['open', 'archive']);
  });

  it('en el lector no repite Abrir, Editar ni Compartir en el canal', () => {
    const actions = flattenMenu(docMenuEntries(base, { context: 'reader' }));
    expect(actions).not.toContain('open');
    expect(actions).not.toContain('edit');
    expect(actions).not.toContain('publish');
  });
});
