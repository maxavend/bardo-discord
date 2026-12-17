// Enlaces de Bardo (`bardo:open:` / document=) y dirección para compartir.
jest.mock('expo-router', () => ({ router: { navigate: jest.fn(), replace: jest.fn(), push: jest.fn() } }));

import { router } from 'expo-router';

import { openLaunchTarget, parseLaunchTarget } from '@/shell/links';
import { SHARE_TARGETS, launchNoticeCopy, launchRequestFromParams, shortTitle } from '@/shell/model';

describe('parseLaunchTarget', () => {
  it.each([
    [null, { type: 'home' }],
    ['home', { type: 'home' }],
    ['docs', { type: 'library' }],
    ['planner', { type: 'planner', id: null }],
    ['planner-session:abc', { type: 'planner', id: 'abc' }],
    ['kanban-card:42', { type: 'kanban', id: '42' }],
    ['new-doc:Acta', { type: 'new-doc', title: 'Acta' }],
    ['edit:doc-1', { type: 'doc', id: 'doc-1', edit: true }],
    ['bardo:open:doc-9', { type: 'doc', id: 'doc-9', edit: false }],
  ])('%s', (raw, expected) => {
    expect(parseLaunchTarget(raw as string | null)).toEqual(expected);
  });

  it('navega a la pestaña con sus parámetros', () => {
    openLaunchTarget(parseLaunchTarget('kanban-card:42'));
    expect(router.navigate).toHaveBeenLastCalledWith({ pathname: '/tasks', params: { card: '42' } });
    openLaunchTarget(parseLaunchTarget('edit:doc-1'));
    expect(router.navigate).toHaveBeenLastCalledWith({ pathname: '/docs/[docId]/edit', params: { docId: 'doc-1' } });
  });
});

describe('launchRequestFromParams', () => {
  it('acepta ids de Discord y descarta lo demás', () => {
    expect(launchRequestFromParams({ guild: '200', channel: '300', document: 'planner-session:x' }))
      .toEqual({ guildId: '200', channelId: '300', target: 'planner-session:x' });
    expect(launchRequestFromParams({ guild: 'abc', channel: '300' })).toBeNull();
    expect(launchRequestFromParams({ guild: '200' })).toBeNull();
    expect(launchRequestFromParams({ guild: ['200'], channel: ['300'] })?.target).toBeNull();
  });
});

describe('compartir', () => {
  it('usa los mismos destinos que share-link.js', () => {
    expect(SHARE_TARGETS.doc('d1')).toBe('d1');
    expect(SHARE_TARGETS.meeting('m1')).toBe('planner-session:m1');
    expect(SHARE_TARGETS.task('t1')).toBe('kanban-card:t1');
  });

  it('acorta títulos largos y nombra los vacíos', () => {
    expect(shortTitle('  ')).toBe('Sin título');
    expect(shortTitle('a'.repeat(100))).toHaveLength(80);
  });
});

describe('avisos de enlaces', () => {
  it('textos de la web', () => {
    expect(launchNoticeCopy({ kind: 'denied', target: 'meeting' }).title).toBe('No tienes acceso a esta reunión');
    expect(launchNoticeCopy({ kind: 'archived', id: 'd', title: null }).description).toBe('«Sin título» está en Archivados.');
    expect(launchNoticeCopy({ kind: 'missing', id: 'd' }).title).toBe('Este documento ya no existe');
  });
});
