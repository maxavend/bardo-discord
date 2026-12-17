// Lógica pura del shell: zonas horarias, perfil, espacio, selector de canales y conexiones.
import { describeTimeZone, formatOffset, isValidTimeZone, listTimeZones, timeZoneRegion, todayIso } from '@/shell/time-zones';
import {
  byCategory,
  connectionDetails,
  readProfile,
  splitChannels,
  summaryCounts,
  updatedLabel,
  usableGuild,
  validChannelContent,
  workspaceInfo,
} from '@/shell/model';

describe('zonas horarias', () => {
  it('desfase y descripción como la web', () => {
    expect(formatOffset(0)).toBe('GMT');
    expect(formatOffset(-180)).toBe('GMT-3');
    expect(formatOffset(330)).toBe('GMT+5:30');
    expect(describeTimeZone('America/Argentina/Buenos_Aires', new Date('2026-06-01T12:00:00Z'))).toBe('Buenos Aires · GMT-3');
    expect(timeZoneRegion('Europe/Madrid')).toBe('Europa');
    expect(isValidTimeZone('Nope/Zone')).toBe(false);
    expect(listTimeZones()).toContain('America/Santiago');
    expect(todayIso('UTC', new Date('2026-12-14T23:30:00Z'))).toBe('2026-12-14');
  });
});

describe('perfil y espacio', () => {
  const context = {
    guildId: '200', channelId: '300', guildName: 'Estudio', channelName: 'general', guildIcon: 'abc', workspaceName: null,
    members: [{ id: '100', globalName: 'Maxi M', avatar: 'https://x/m.png', roles: ['902', '901'] }],
    roles: [{ id: '901', name: 'Diseño', color: '#111' }, { id: '902', name: 'Producto', color: null }],
  };

  it('readProfile toma el nombre del servidor y el rol más alto', () => {
    expect(readProfile({ id: '100', username: 'maxi', global_name: 'Maxi', avatar: null }, context)).toEqual({
      name: 'Maxi M', username: 'maxi', avatar: 'https://x/m.png', role: { name: 'Diseño', color: '#111' },
    });
    expect(readProfile(null, context)).toBeNull();
  });

  it('workspaceInfo: nombre propio, canal o Bardo', () => {
    expect(workspaceInfo(context)).toMatchObject({ displayName: '#general', where: 'Estudio', guildIcon: expect.stringContaining('/icons/200/abc.png') });
    expect(workspaceInfo({ ...context, workspaceName: 'Equipo' })).toMatchObject({ displayName: 'Equipo', where: '#general en Estudio' });
    expect(workspaceInfo(null).displayName).toBe('Bardo');
  });
});

describe('selector de canales', () => {
  const channels = [
    { id: 'a', name: 'general', type: 0, category: null },
    { id: 'b', name: 'diseño', type: 0, category: 'Equipo' },
    { id: 'c', name: 'voz', type: 2, category: 'Equipo' },
  ];

  it('valida servidores y resúmenes como la web', () => {
    expect(usableGuild({ id: '1', name: 'x', icon: null, channels: null })).toBe(true);
    expect(usableGuild({ id: '1', name: 'x', channels: [{ id: 2 }] })).toBe(false);
    expect(validChannelContent({ guildId: '1', channels: [{ id: 'a', documents: 1, meetings: 0, tasks: 0, updatedAt: 1700000000000 }] }, '1')).toBe(true);
    expect(validChannelContent({ guildId: '1', channels: [{ id: 'a', documents: 1, meetings: 0, tasks: 0, updatedAt: '2026-01-01' }] }, '1')).toBe(false);
  });

  it('divide en con contenido (reciente primero), sin contenido y sin consultar', () => {
    const data = new Map([
      ['a', { id: 'a', documents: 1, meetings: 0, tasks: 0, updatedAt: 10 }],
      ['b', { id: 'b', documents: 0, meetings: 2, tasks: 1, updatedAt: 20 }],
    ]);
    const split = splitChannels(channels, data);
    expect(split.populated.map(c => c.id)).toEqual(['b', 'a']);
    expect(split.unknown.map(c => c.id)).toEqual(['c']);
    expect(byCategory(channels).map(([name]) => name)).toEqual(['Canales', 'Equipo']);
    expect(summaryCounts(data.get('b')!)).toEqual(['2 reuniones', '1 tarea']);
    expect(updatedLabel(null)).toBeNull();
  });
});

describe('conexiones de IA', () => {
  it('distingue autorizaciones repetidas del mismo cliente', () => {
    const rows = connectionDetails([
      { id: 'grant-aaaaaaaa11111111', clientName: 'Codex', scopes: [], createdAt: null, lastUsedAt: null },
      { id: 'grant-bbbbbbbb22222222', clientName: 'Codex', scopes: [], createdAt: null, lastUsedAt: null },
      { id: 'grant-c', clientName: 'Claude Code', scopes: [], createdAt: null, lastUsedAt: null },
    ]);
    expect(rows.map(row => row.reference)).toEqual(['11111111', '22222222', null]);
    expect(rows[2].detail).toBe('');
  });
});
