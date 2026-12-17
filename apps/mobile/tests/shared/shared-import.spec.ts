// El código puro de la web se importa tal cual desde @bardo/shared/* (alias de
// Metro y de Jest hacia activity-app/src). Si estas pruebas fallan, revisa
// metro.config.js, babel.config.js (import.meta.env) y jest.config.js.
import { canEditDoc, docSpaceNote, docsInSpace, isPersonalDoc } from '@bardo/shared/doc-space.js';
import { focusMeeting, groupTasksByUrgency, meetingList, recentDocuments } from '@bardo/shared/home-model.js';
import { parseRoute } from '@bardo/shared/app-route.js';

describe('@bardo/shared', () => {
  it('home-model agrupa tareas por urgencia como en la web', () => {
    const cards = [
      { id: 'a', number: 1, dueDate: '2026-12-01' },
      { id: 'b', number: 2, dueDate: '2026-12-11' },
      { id: 'c', number: 3, dueDate: '2026-12-15' },
      { id: 'd', number: 4, dueDate: null },
    ];
    const result = groupTasksByUrgency(cards, '2026-12-11');
    expect(result.groups.map((group: any) => group.id)).toEqual(['overdue', 'today', 'week', 'undated']);
    expect(result).toMatchObject({ total: 4, overdue: 1, dueToday: 1 });
  });

  it('home-model elige la reunión en foco y ordena las próximas', () => {
    const now = Date.parse('2026-12-11T15:00:00Z');
    const soon = { id: 's1', title: 'Pronto', scheduledAt: '2026-12-11T15:30:00Z', date: '2026-12-11', startTime: '12:30', timeZone: 'America/Santiago', eventStatus: 'scheduled' };
    const later = { id: 's2', title: 'Después', scheduledAt: '2026-12-14T15:00:00Z', date: '2026-12-14', startTime: '12:00', timeZone: 'America/Santiago', eventStatus: 'scheduled' };
    expect(focusMeeting([later, soon], now)?.id).toBe('s1');
    expect(meetingList([later, soon], now).upcoming.map((m: any) => m.id)).toEqual(['s1', 's2']);
  });

  it('home-model ordena documentos recientes', () => {
    const docs = [{ id: 'old', updatedAt: '2026-01-01' }, { id: 'new', updatedAt: '2026-12-01' }];
    expect(recentDocuments(docs, 1).map((d: any) => d.id)).toEqual(['new']);
  });

  it('doc-space resuelve permisos y notas en español', () => {
    const personal = { id: 'p', space: 'personal', role: 'viewer' };
    expect(isPersonalDoc(personal)).toBe(true);
    expect(canEditDoc(personal)).toBe(false);
    expect(docSpaceNote(personal)).toBe('Compartido contigo · Solo lectura');
    expect(docsInSpace([personal, { id: 'c', space: 'channel' }], 'channel').map((d: any) => d.id)).toEqual(['c']);
  });

  it('app-route interpreta rutas de la web sin depender de location', () => {
    expect(parseRoute('#kanban')).toEqual({ type: 'kanban', cardId: null, key: 'kanban' });
    expect(parseRoute('#doc-abc')).toMatchObject({ type: 'doc', id: 'abc' });
  });
});
