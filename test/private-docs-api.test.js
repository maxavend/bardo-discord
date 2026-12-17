import test from 'node:test';
import assert from 'node:assert/strict';
import worker, {persistDocumentLaunchContext} from '../src/worker.js';
import {adoptLegacyDocumentsForGuild, updateDocumentContent} from '../src/db.js';
import {privateScope} from '../src/private-access.js';
import {authHeaders, CHANNEL, createEnv, createTestDb, GUILD, insertDocument, insertSession} from './helpers/sqlite-d1.js';

const owner = '311111111111111111';
const member = 'member';
const spaceId = 'project';

async function setup() {
  const db = createTestDb();
  const calls = [];
  const env = createEnv(db, {
    DISCORD_CLIENT_SECRET: 'test-secret',
    DISCORD_FETCH: async url => { calls.push(url); throw new Error('No se debe consultar Discord'); },
  });
  db.run("INSERT INTO private_spaces(id, owner_id, name, created_at) VALUES (?, ?, 'Proyecto', '2026-12-01')", spaceId, owner);
  db.run("INSERT INTO private_space_members(space_id, user_id, name, role, joined_at) VALUES (?, ?, 'Alex', 'viewer', '2026-12-01')", spaceId, member);
  for (const userId of [owner, member]) {
    for (const id of ['personal', spaceId]) {
      const scope = privateScope(id, userId);
      await insertSession(db, {token: userId + id, userId, guildId: scope, channelId: scope});
    }
  }
  const as = (userId, id = spaceId) => async (path = '', method = 'GET', body, target) => {
    const headers = authHeaders(userId + id, {'Content-Type': 'application/json'});
    if (target) headers['x-bardo-custom-id'] = 'bardo:open:' + target;
    const response = await worker.fetch(new Request('https://bardo.test/api/docs' + path, {
      method, headers, body: JSON.stringify(body),
    }), env);
    return {status: response.status, ...await response.json()};
  };
  return {db, env, calls, admin: as(owner), viewer: as(member), personal: as(owner, 'personal'), other: as(member, 'personal')};
}

test('el espacio usa el editor completo, historial, búsqueda, archivo y restauración sin permisos de Discord', async () => {
  const {db, calls, admin, personal, viewer} = await setup();
  const {document} = await admin('', 'POST', {title: 'Reunión', description: 'Acta del lunes', markdown: 'Texto'});
  assert.equal(document.role, 'owner');
  assert.equal(document.space, 'channel');
  const path = '/' + document.id;
  assert.equal((await personal(path)).status, 403);
  assert.equal((await viewer(path)).role, 'viewer');
  assert.equal((await viewer('', 'POST', {markdown: 'Mi nota'})).status, 403);
  assert.equal((await viewer(path, 'PATCH', {markdown: 'Cambio'})).status, 403);
  assert.equal((await admin(path + '/message', 'POST')).status, 403);
  assert.equal((await admin(path + '/sharing', 'PATCH', {linkAccess: 'read'})).status, 409);
  const history = await viewer('?space=channel&q=reunion&counts=1&summary=1');
  assert.deepEqual(history.counts, {active: 1, archived: 0});
  assert.equal(history.documents[0].role, 'viewer');
  assert.equal(history.documents[0].description, 'Acta del lunes');
  assert.equal(history.documents[0].markdown, '');
  assert.equal((await admin(path, 'DELETE')).document.archived, true);
  assert.equal((await viewer('?space=channel&archived=1')).documents[0].role, 'viewer');
  assert.equal((await viewer(path + '/restore', 'POST')).status, 403);
  assert.equal((await admin(path + '/restore', 'POST')).document.archived, false);
  await adoptLegacyDocumentsForGuild(db, GUILD, member);
  await persistDocumentLaunchContext(db, {guild_id: GUILD, channel_id: CHANNEL}, document.id, member);
  assert.equal(db.row('SELECT * FROM document_guild_access'), null);
  assert.equal(db.row('SELECT * FROM document_channel_access'), null);
  await admin(path, 'DELETE');
  assert.equal((await admin(path + '/permanent', 'DELETE')).status, 200);
  assert.equal(db.row('SELECT * FROM private_space_documents'), null);
  assert.deepEqual(calls, []);
});

test('los permisos por documento alcanzan edición, enlaces, exportación y revocación inmediata', async () => {
  const {db, env, calls, admin, viewer} = await setup();
  const {document} = await admin('', 'POST', {title: 'Privado', markdown: 'Texto'});
  const path = '/' + document.id;
  db.run("INSERT INTO private_document_permissions(space_id, document_id, user_id, role) VALUES (?, ?, ?, 'editor')", spaceId, document.id, member);
  const edit = await viewer(path, 'PATCH', {markdown: 'Nuevo', baseUpdatedAt: document.updatedAt});
  assert.equal(edit.document.role, 'editor');
  assert.equal((await admin(path, 'PATCH', {markdown: 'Otro', baseUpdatedAt: document.updatedAt})).status, 409);
  assert.equal((await viewer(path, 'DELETE')).status, 403);
  assert.equal((await viewer('', 'GET', undefined, document.id)).contextDocumentId, document.id);
  const {url} = await viewer(path + '/export-link', 'POST', {format: 'md'});
  assert.equal((await worker.fetch(new Request(url), env)).status, 200);
  db.run("UPDATE private_document_permissions SET role = 'none'");
  assert.equal((await worker.fetch(new Request(url), env)).status, 403);
  assert.equal((await viewer(path)).status, 403);
  assert.equal((await viewer('', 'GET', undefined, document.id)).launchDenied, 'doc');
  assert.deepEqual((await viewer('?space=channel&counts=1')).counts, {active: 0, archived: 0});
  assert.equal(await updateDocumentContent(db, document.id, {originalMarkdown: 'Sin permiso'}, {
    scope: {spaceId, userId: member}, baseUpdatedAt: edit.document.updatedAt,
  }), false);
  assert.equal((await admin(path)).markdown, 'Nuevo');
  assert.equal(db.row('SELECT * FROM personal_document_visitors'), null);
  db.run("UPDATE private_spaces SET archived_at = '2026-12-02'");
  assert.equal((await admin(path)).role, 'viewer');
  assert.equal((await admin(path, 'PATCH', {markdown: 'Otro'})).status, 403);
  assert.equal((await admin('', 'POST', {markdown: 'Otro'})).status, 403);
  assert.deepEqual(calls, []);
});

test('Personal comparte una sola nota por enlace y al llevarla al espacio se retira el permiso anterior', async () => {
  const {db, calls, admin, viewer, personal, other} = await setup();
  const {document} = await personal('', 'POST', {title: 'Diario', markdown: 'Notas'});
  const path = '/' + document.id;
  assert.equal(document.space, 'personal');
  assert.equal((await personal('?space=channel')).documents.length, 0);
  assert.equal((await personal('?space=personal')).documents.length, 1);
  assert.equal((await other(path)).status, 403);
  await personal(path + '/sharing', 'PATCH', {linkAccess: 'edit'});
  const linked = await other('', 'GET', undefined, document.id);
  assert.equal(linked.contextDocumentId, document.id);
  assert.equal(linked.documents[0].role, 'editor');
  assert.equal((await other(path, 'PATCH', {markdown: 'Compartido'})).status, 200);
  assert.equal((await other(path + '/move', 'POST')).status, 403);
  assert.equal((await personal(path + '/move', 'POST')).status, 403);
  assert.equal((await admin(path + '/move', 'POST')).document.space, 'channel');
  assert.equal((await other(path)).status, 403);
  assert.equal((await viewer(path)).role, 'viewer');
  assert.equal(db.row('SELECT * FROM personal_document_visitors'), null);
  assert.equal(db.row('SELECT * FROM personal_documents'), null);
  assert.equal(db.row('SELECT * FROM document_channel_access'), null);
  assert.deepEqual(calls, []);
});

test('una importación privada requiere permiso de edición y conserva el espacio', async () => {
  const {db, admin, viewer} = await setup();
  insertDocument(db, {id: 'pdf', guildId: null, channelIds: [], importStatus: 'pending', sourceType: 'pdf', sourceBlob: new Uint8Array([1, 2, 3])});
  db.run("INSERT INTO private_space_documents(document_id, space_id) VALUES ('pdf', ?)", spaceId);
  assert.equal((await viewer('/pdf/normalize', 'POST', {markdown: 'Texto'})).status, 403);
  const result = await admin('/pdf/normalize', 'POST', {markdown: 'Texto'});
  assert.equal(result.document.importStatus, 'ready');
  assert.equal(result.document.role, 'owner');
  assert.equal((await viewer('/pdf')).markdown, 'Texto');
});
