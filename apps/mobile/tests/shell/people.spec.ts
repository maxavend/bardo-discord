// Directorio de personas: mezcla contexto, participantes en vivo, la persona e invitados.
import { getAllDiscordEntities, findMemberByName, guestParticipant, hasExactMatch, memberColor, parseMentionsToArray, roleHint, splitPeople } from '@/shell/people/directory';
import { directoryMessage } from '@/shell/people/use-discord-directory';
import { keyMatches, toggleMention } from '@/shell/model';

const context = {
  guildId: '200',
  channelId: '300',
  members: [
    { id: '101', username: 'camila', globalName: 'Cami', tag: '@Cami', avatar: null, roles: ['901'] },
    { id: '102', username: 'diego', globalName: null, avatar: 'https://x/a.png', roles: [] },
  ],
  roles: [{ id: '901', name: 'Diseño', color: '#5865F2', memberCount: 2 }],
};

describe('getAllDiscordEntities', () => {
  it('normaliza personas y roles, agrega a la persona, participantes y guardados', () => {
    const { members, roles } = getAllDiscordEntities({
      context,
      user: { id: '100', username: 'maxi', global_name: 'Maxi', avatar: null } as never,
      live: [{ id: '101', globalName: 'Camila R' }, { id: '555', username: 'invitada' }],
      custom: [{ id: 'custom-1', type: 'user', username: 'ana', globalName: 'Ana', tag: '@Ana' }],
    });
    expect(roles[0]).toMatchObject({ tag: '@Diseño', memberCount: 2 });
    expect(members.map(m => m.id)).toEqual(['100', '555', '101', '102', 'custom-1']);
    expect(members.find(m => m.id === '101')).toMatchObject({ inCall: true, globalName: 'Camila R' });
    expect(members.find(m => m.id === '102')).toMatchObject({ globalName: 'diego', tag: '@diego' });
    expect(members[0]).toMatchObject({ isMe: true });
  });

  it('busca por nombre, @tag o usuario', () => {
    const { members } = getAllDiscordEntities({ context, user: null, live: [], custom: [] });
    expect(findMemberByName('@cami', members)?.id).toBe('101');
    expect(findMemberByName('DIEGO', members)?.id).toBe('102');
    expect(findMemberByName('', members)).toBeNull();
  });
});

describe('utilidades', () => {
  it('menciones, personas y colores', () => {
    expect(parseMentionsToArray('@Ana @Equipo de diseño')).toEqual(['@Ana', '@Equipo de diseño']);
    expect(splitPeople('Ana, @Pedro, ')).toEqual(['Ana', 'Pedro']);
    expect(memberColor('Ana')).toBe(memberColor('Ana'));
    expect(roleHint({ id: '1', type: 'role', name: 'X', tag: '@X', color: '', memberCount: 1 })).toBe('1 persona');
  });

  it('invitados con el formato de la web', () => {
    expect(guestParticipant('  @Lucía Pérez ')).toMatchObject({ type: 'user', globalName: 'Lucía Pérez', username: 'lucía.pérez', tag: '@Lucía Pérez' });
    expect(guestParticipant('   ')).toBeNull();
  });

  it('coincidencia exacta y selección sin duplicados', () => {
    const { members, roles } = getAllDiscordEntities({ context, user: null, live: [], custom: [] });
    expect(hasExactMatch('cami', members, roles)).toBe(true);
    expect(hasExactMatch('Lucía', members, roles)).toBe(false);
    expect(toggleMention(['Ana'], '@ana')).toEqual([]);
    expect(toggleMention(['@Ana'], 'Pedro')).toEqual(['@Ana', '@Pedro']);
    expect(keyMatches('Cami', members[0])).toBe(true);
  });

  it('mensajes de búsqueda remota de la web', () => {
    expect(directoryMessage('a', null, { remote: true })).toBe('Escribe al menos 2 letras.');
    expect(directoryMessage('ana', null, { remote: true })).toBe('Buscando en Discord…');
    expect(directoryMessage('ana', { search: 'ana', scope: '', members: [], truncated: true }, { remote: true })).toBe('Hay más coincidencias. Escribe un nombre más completo.');
    expect(directoryMessage('ana', null, { remote: false })).toBe('');
  });
});
