import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import {saveWebSession} from '../src/web-db.js';
import {insertDocument, sha256Hex} from './helpers/sqlite-d1.js';
import {createBrowser, createWebEnv} from './helpers/web-fixtures.js';

const ownerId = '311111111111111111';
const editorId = '211111111111111111';
const viewerId = '411111111111111111';
const spaceId = '67d16c9e-5c2a-4ff6-b4d5-8b2513ce0e02';
const sessions = '/api/planner/sessions';
const board = '/api/kanban/board';
const cards = '/api/kanban/cards';
const settings = '/api/settings';
const context = '/api/discord/channel-context';

async function setup(t) {
  const {db, env, calls} = createWebEnv();
  t.after(() => assert.deepEqual(calls, [], 'No se debe consultar ni publicar en Discord'));
  db.run("INSERT INTO private_spaces (id, owner_id, name, created_at) VALUES (?, ?, 'Equipo', '2026-01-01')", spaceId, ownerId);
  db.run("INSERT INTO private_space_members VALUES (?, ?, 'Julio', 'editor', '2026-01-01')", spaceId, editorId);
  db.run("INSERT INTO private_space_members VALUES (?, ?, 'Rosa', 'viewer', '2026-01-01')", spaceId, viewerId);

  async function open(userId, id = spaceId) {
    const browser = createBrowser(worker, env);
    const cookie = crypto.randomUUID();
    browser.jar.set('__Host-bardo_web', cookie);
    const username = {[ownerId]: 'Emma', [editorId]: 'Julio', [viewerId]: 'Rosa'}[userId];
    await saveWebSession(db, await sha256Hex(cookie), {userId, username,
      createdAt: '2026-01-01', expiresAt: '2099-01-01'});
    const opened = await browser.fetch(`/api/web/private-spaces/${id}/session`, {method: 'POST'});
    assert.equal(opened.status, 200);
    const {bardo_token} = await opened.json();
    return async (path, method = 'GET', body, status = 200) => {
      const response = await browser.fetch(path, {method, headers: {Authorization: `Bearer ${bardo_token}`,
        'Content-Type': 'application/json'}, body: body && JSON.stringify(body)});
      const data = method === 'HEAD' ? null : await response.json();
      assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(data)}`);
      return data;
    };
  }
  return {db, open, owner: await open(ownerId), editor: await open(editorId), viewer: await open(viewerId)};
}

test('contexto, directorio y ajustes de espacios privados sin consultar Discord', async t => {
  const {db, owner, editor, viewer} = await setup(t);
  await viewer(context, 'HEAD');
  const info = await editor(context);
  assert.equal(info.workspaceName, 'Equipo');
  assert.deepEqual(info.members.map(person => person.globalName), ['Emma', 'Julio', 'Rosa']);
  assert.equal(info.permissions.canEdit, true);
  assert.equal(info.permissions.canManage, false);
  assert.equal((await viewer(context)).permissions.canEdit, false);
  const search = await viewer('/api/discord/members?query=emm');
  assert.deepEqual(search.members.map(person => person.id), [ownerId]);
  const snapshot = await owner(settings);
  assert.deepEqual(snapshot.permissions, {canEditSpace: true, canEditServer: false});
  assert.equal(snapshot.bot.available, false);
  assert.equal(snapshot.effective.taskDmNotices, false);
  await editor(settings + '/space', 'PATCH', {name: 'Cambio'}, 403);
  await owner(settings + '/server', 'PATCH', {timeZone: 'UTC'}, 403);
  await owner(settings + '/personal', 'PATCH', {taskDmNotices: true}, 403);
  assert.equal((await viewer(settings + '/personal', 'PATCH', {theme: 'light'})).personal.theme, 'light');
  assert.equal((await editor(settings + '/detected-time-zone', 'POST', {timeZone: 'UTC'})).saved, false);
  const next = await owner(settings + '/space', 'PATCH', {name: 'Organización', timeZone: 'UTC'});
  assert.equal(next.space.name, 'Organización');
  assert.equal(db.row('SELECT name FROM private_spaces').name, next.space.name);
  assert.equal((await viewer(context)).timeZone, 'UTC');
});

test('agenda, calendario y reunión en vivo respetan espacio, autor, archivo y cambios de rol', async t => {
  const {db, open, owner, editor, viewer} = await setup(t);
  const personal = await open(ownerId, 'personal');
  const {session} = await editor(sessions, 'POST', {title: 'Cierre', date: '2027-01-14', startTime: '14:00', timeZone: 'UTC'}, 201);
  const path = sessions + '/' + session.id;
  assert.equal((await viewer(sessions + '?from=2027-01-01&until=2027-02-01')).sessions[0].title, 'Cierre');
  await personal(path, 'GET', null, 404);
  await owner(path + '/live', 'POST', {status: 'running'});
  assert.equal((await viewer(path + '/live')).liveState.status, 'running');
  const recap = {source: {type: 'planner', sessionId: session.id},
    cards: [{title: 'Publicar', sourceRef: `planner:${session.id}:uno`, assigneeId: ownerId}]};
  assert.equal((await editor(cards + '/bulk', 'POST', recap, 201)).created[0].assignee.name, 'Emma');
  assert.equal((await owner(cards + '/bulk', 'POST', recap)).existing.length, 1);
  await viewer(cards + '/bulk', 'POST', recap, 403);
  await viewer(path + '/live', 'POST', {status: 'paused'}, 403);
  await viewer(path, 'DELETE', null, 403);
  await viewer(sessions, 'POST', {title: 'Cambio'}, 403);
  await editor(path + '/agreements/dm', 'POST', {}, 403);
  db.run("UPDATE private_spaces SET archived_at = '2027-01-15'");
  await owner(path, 'PATCH', {title: 'Cambio'}, 403);
  await owner(settings + '/space', 'PATCH', {name: 'Cambio'}, 403);
  await owner(cards, 'POST', {title: 'Cambio'}, 403);
  assert.equal((await owner(path)).title, 'Cierre');
  db.run('UPDATE private_spaces SET archived_at = NULL');
  db.run("UPDATE private_space_members SET role = 'viewer' WHERE user_id = ?", editorId);
  await editor(path, 'PATCH', {title: 'Cambio'}, 403);
  await owner(path, 'DELETE');
  await owner(path + '/permanent', 'DELETE');
  db.run('DELETE FROM private_space_members WHERE user_id = ?', viewerId);
  await viewer(context, 'GET', null, 403);
});

test('tablero, tareas y responsables usan solo miembros y documentos visibles del espacio', async t => {
  const {db, open, owner, editor, viewer} = await setup(t);
  const personal = await open(ownerId, 'personal');
  const doc = 'doc-privado';
  insertDocument(db, {id: doc, guildId: null, channelIds: []});
  db.run('INSERT INTO private_space_documents VALUES (?, ?)', doc, spaceId);
  db.run("INSERT INTO private_document_permissions VALUES (?, ?, ?, 'none')", spaceId, doc, editorId);
  assert.equal((await viewer(board)).board.columns.length, 3);
  assert.deepEqual((await viewer(cards)).cards, []);
  assert.equal(db.row('SELECT COUNT(*) AS n FROM kanban_boards').n, 0);
  const {capabilities} = await owner(board + '?capabilities=1');
  assert.equal(capabilities.canPostMessages, false);
  assert.equal(capabilities.threadsSupported, false);
  const {card} = await owner(cards, 'POST', {title: 'Acta', docIds: [doc], assigneeId: viewerId, assigneeName: 'Otro'}, 201);
  const path = cards + '/' + card.id;
  assert.deepEqual(card.assignee, {id: viewerId, name: 'Rosa'});
  await editor(path, 'PATCH', {assigneeId: '4444444444444'}, 422);
  await editor(path, 'PATCH', {docIds: [doc]}, 422);
  assert.deepEqual((await editor(board)).cards[0].docIds, []);
  assert.deepEqual((await editor(path, 'PATCH', {baseVersion: 0}, 409)).card.docIds, []);
  assert.deepEqual((await editor(path, 'PATCH', {docIds: [], assigneeId: ownerId})).card.docIds, []);
  assert.deepEqual((await viewer(path)).card.docIds, [doc]);
  await editor(path + '/archive', 'POST', {});
  assert.deepEqual((await editor(cards + '?archived=1')).cards[0].docIds, []);
  await editor(path + '/restore', 'POST', {});
  await viewer(path + '/archive', 'POST', {}, 403);
  await viewer('/api/kanban/columns', 'POST', {name: 'Otra'}, 403);
  await editor(path + '/thread', 'POST', {}, 403);
  await editor(path + '/notify', 'POST', {}, 403);
  await personal(path, 'GET', null, 404);
  await personal(cards, 'POST', {title: 'Acta', docIds: [doc]}, 422);
  await personal(cards, 'POST', {title: 'Personal', assigneeId: editorId}, 422);
  await personal(cards, 'POST', {title: 'Personal', assigneeId: ownerId}, 201);
  assert.deepEqual((await personal(context)).members.map(person => person.id), [ownerId]);
  const otherPersonal = await open(editorId, 'personal');
  assert.deepEqual((await otherPersonal(board)).cards, []);
  db.run('DELETE FROM private_space_members WHERE user_id = ?', editorId);
  await editor(path, 'GET', null, 403);
});
