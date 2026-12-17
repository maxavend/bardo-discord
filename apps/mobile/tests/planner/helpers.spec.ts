// Lógica propia de Reuniones en iPhone: historial, personas y textos.
import { appendEvents, filterByTitle, historyPath, historyReadError, normalizeSearchText } from '@/features/planner/history';
import { createGuest, memberSearchPath, parseMentions, roleHint, splitPeople, splitPresenters, toggleSelection } from '@/features/planner/people';

describe('historial de reuniones', () => {
  it('arma la ruta sin URLSearchParams', () => {
    expect(historyPath()).toBe('/api/planner/sessions');
    expect(historyPath({ archived: true, query: 'café semanal', cursor: 'abc=' })).toBe('/api/planner/sessions?archived=1&q=caf%C3%A9%20semanal&cursor=abc%3D');
  });

  it('busca por todas las palabras, sin tildes ni mayúsculas', () => {
    const events = [{ eventId: '1', title: 'Revisión de Diseño' }, { eventId: '2', title: 'Retro del sprint' }];
    expect(normalizeSearchText('  Revisión   DE ')).toBe('revision de');
    expect(filterByTitle(events, 'diseno revision').map(event => event.eventId)).toEqual(['1']);
    expect(filterByTitle(events, '').length).toBe(2);
  });

  it('agrega páginas sin duplicar', () => {
    expect(appendEvents([{ eventId: 'a' }], [{ eventId: 'a' }, { eventId: 'b' }]).map(event => event.eventId)).toEqual(['a', 'b']);
  });

  it('usa los mensajes de la web para cada error', () => {
    expect(historyReadError({ status: 401 })).toBe('Tu sesión venció. Vuelve a entrar a Bardo.');
    expect(historyReadError({ status: 403 })).toBe('Ya no tienes acceso a las reuniones de este canal.');
    expect(historyReadError({ status: 404 })).toBe('Esta reunión ya no existe en este canal.');
    expect(historyReadError(new Error('x'))).toMatch(/No se pudieron cargar/);
  });
});

describe('personas', () => {
  it('separa facilitadores y responsables como la web', () => {
    expect(splitPeople('Ana, Pedro')).toEqual(['Ana', 'Pedro']);
    expect(splitPresenters('Ana y Pedro + Luis, Sofía')).toEqual(['Ana', 'Pedro', 'Luis', 'Sofía']);
    expect(parseMentions('@Ana @Equipo Diseño')).toEqual(['@Ana', '@Equipo Diseño']);
  });

  it('alterna claves de selección', () => {
    expect(toggleSelection(new Set(['@Ana']), 'Pedro')).toEqual(['@Ana', '@Pedro']);
    expect(toggleSelection(new Set(['@Ana', '@Pedro']), '@ana')).toEqual(['@Pedro']);
  });

  it('crea invitados y describe roles', () => {
    expect(createGuest('  Invitada  ')).toMatchObject({ globalName: 'Invitada', tag: '@Invitada' });
    expect(createGuest('')).toBeNull();
    expect(roleHint({ memberCount: 1 } as never)).toBe('1 persona');
    expect(roleHint({ memberCount: 3 } as never)).toBe('3 personas');
    expect(memberSearchPath('Ana María')).toBe('/api/discord/members?query=Ana%20Mar%C3%ADa');
  });
});
