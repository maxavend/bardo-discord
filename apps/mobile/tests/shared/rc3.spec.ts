import { privatePath, inviteToken } from '@/features/private/model';
import { visibleIds, boardIndex } from '@/features/kanban/model';

test('las invitaciones solo se extraen de enlaces del servidor de Bardo', () => {
  const token = 'a'.repeat(64);
  const origin = 'https://bardo.test';
  const path = '/?private=1#invite=' + token;
  expect(inviteToken(origin + path, origin)).toBe(token);
  expect(inviteToken('https://otro.test' + path, origin)).toBeNull();
  expect(inviteToken(origin + '/?private=1&invite=' + token, origin)).toBeNull();
  expect(privatePath('bardo://open?private=1#invite=' + token)).toBe('/private?invite=' + token);
  expect(privatePath('bardo://private?space=design&doc=brief')).toBe('/private?space=design&doc=brief');
  expect(privatePath('bardo://private?space=../foo')).toBe('/private');
  expect(privatePath('bardo://oauth/callback?code=1')).toBeNull();
});

test('el tablero conserva las tareas recientes sin perder las posiciones ocultas', () => {
  const ids = Array.from({ length: 35 }, (_, i) => String(i));
  const shown = visibleIds(ids, 12, ['1', '34']);
  expect(shown).toEqual([...ids.slice(0, 12), '34']);
  expect(visibleIds(ids, 24, ['34'])).toHaveLength(25);
  expect(boardIndex(ids, shown, 12)).toBe(34);
  expect(boardIndex(ids, shown, 13)).toBe(35);
  expect(boardIndex(ids, visibleIds(ids), 12)).toBe(12);
  expect(visibleIds(ids, 36)).toBe(ids);
});
