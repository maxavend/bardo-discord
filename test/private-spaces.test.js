import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import {updateSpaceDocument} from '../src/db.js';
import {insertDocument, USER} from './helpers/sqlite-d1.js';
import {createBrowser, createWebDiscordFetch, createWebEnv} from './helpers/web-fixtures.js';

const url = '/api/web/private-spaces';

function request(browser, route = '', method = 'GET', body, options = {}) {
  return browser.fetch(url + route, {
    method,
    headers: body ? {'content-type': 'application/json'} : {},
    body: body ? JSON.stringify(body) : undefined,
    ...options,
  });
}

async function signedIn(env, userId) {
  env.DISCORD_FETCH = createWebDiscordFetch({userId});
  const browser = createBrowser(worker, env);
  const {callback} = await browser.login('/?private=1');
  assert.equal(callback.headers.get('location'), '/?private=1');
  return browser;
}

test('un espacio privado abre y guarda contenido sin consultar ningún canal de Discord', async () => {
  const {db, env, calls} = createWebEnv();
  const visitor = createBrowser(worker, env);
  assert.equal((await request(visitor)).status, 401);

  const owner = await signedIn(env, USER);
  insertDocument(db, {id: 'personal-anterior'});
  db.run(`INSERT INTO personal_documents (document_id, owner_id, created_at, updated_at)
    VALUES (?, ?, '2026-12-01', '2026-12-01')`, 'personal-anterior', USER);
  env.DISCORD_FETCH = async () => { throw new Error('El espacio no debe consultar Discord'); };
  assert.equal((await request(owner, '', 'POST', {name: 'Privado'}, {origin: 'https://otro.test'})).status, 403);

  const {spaces} = await (await request(owner)).json();
  assert.deepEqual(spaces, [{id: 'personal', name: 'Personal', role: 'owner'}]);
  const {documents} = await (await request(owner, '/personal/documents')).json();
  assert.equal(documents[0].id, 'personal-anterior');
  const {space} = await (await request(owner, '', 'POST', {name: ' Investigación '})).json();
  assert.equal(space.name, 'Investigación');
  const {document} = await (await request(owner, `/${space.id}/documents`, 'POST', {title: 'Apuntes', markdown: '# Prueba'})).json();
  assert.equal((await request(owner, `/personal/documents/${document.id}`)).status, 404);
  const updated = await request(owner, `/${space.id}/documents/${document.id}`, 'PATCH', {
    title: 'Apuntes revisados', markdown: 'Versión 2', baseUpdatedAt: document.updatedAt,
  });
  assert.equal(updated.status, 200);
  assert.equal((await request(owner, `/${space.id}/documents/${document.id}`, 'PATCH', {
    title: 'Otro cambio', markdown: 'Copia anterior', baseUpdatedAt: document.updatedAt,
  })).status, 409);
  assert.ok(calls.every(call => !call.includes('/guilds')));
});

test('la invitación es de un uso y los permisos de miembros controlan la lectura y edición', async () => {
  const {env, db} = createWebEnv();
  const owner = await signedIn(env, USER);
  const viewerId = '222222222222222222';
  const viewer = await signedIn(env, viewerId);
  const stranger = await signedIn(env, '333333333333333333');
  const {space} = await (await request(owner, '', 'POST', {name: 'Solo por invitación'})).json();
  const base = `/${space.id}`;
  const {document} = await (await request(owner, `${base}/documents`, 'POST', {
    title: 'Privado', markdown: 'Notas del espacio',
  })).json();
  assert.equal((await request(stranger, `${base}/documents/${document.id}`)).status, 404);
  const {token} = await (await request(owner, `${base}/invites`, 'POST', {role: 'viewer'})).json();
  assert.notEqual(db.row('SELECT token_hash FROM private_space_invites').token_hash, token);
  const accepted = await request(viewer, '/invite', 'POST', {token});
  assert.equal(accepted.status, 200);
  assert.equal((await accepted.json()).spaceId, space.id);
  assert.equal((await request(stranger, '/invite', 'POST', {token})).status, 404);
  assert.equal((await request(viewer, `${base}/documents/${document.id}`)).status, 200);
  assert.equal((await request(viewer, `${base}/documents`, 'POST', {title: 'Nuevo', markdown: ''})).status, 403);
  assert.equal((await request(viewer, `${base}/invites`, 'POST', {role: 'editor'})).status, 403);
  assert.equal((await request(owner, `${base}/members/${viewerId}`, 'PATCH', {role: 'editor'})).status, 200);
  assert.equal((await request(viewer, `${base}/documents`, 'POST', {title: 'Nuevo', markdown: 'Texto'})).status, 201);
  assert.equal((await request(owner, `${base}/members/${viewerId}`, 'DELETE')).status, 200);
  assert.equal((await request(viewer, `${base}/documents`)).status, 404);

  const pending = await (await request(owner, `${base}/invites`, 'POST', {role: 'viewer'})).json();
  const {invites} = await (await request(owner, base)).json();
  assert.equal(invites.length, 1);
  assert.equal((await request(owner, `${base}/invites/${invites[0].id}`, 'DELETE')).status, 200);
  assert.equal((await request(stranger, '/invite', 'POST', {token: pending.token})).status, 404);
});

test('un cambio concurrente o la revocación del permiso conserva el último documento guardado', async () => {
  const {env, db} = createWebEnv();
  const owner = await signedIn(env, USER);
  const memberId = '222222222222222222';
  const editor = await signedIn(env, memberId);
  const {space} = await (await request(owner, '', 'POST', {name: 'Proyecto'})).json();
  const base = '/' + space.id;
  const {token} = await (await request(owner, base + '/invites', 'POST', {role: 'editor'})).json();
  await request(editor, '/invite', 'POST', {token});
  for (const path of ['/personal', base]) {
    const collection = path + '/documents';
    const {document} = await (await request(owner, collection, 'POST', {title: 'Acta', markdown: 'v1'})).json();
    const resource = collection + '/' + document.id;
    const writer = path === base ? editor : owner;
    const edit = {title: 'Actualizada', markdown: 'v2', baseUpdatedAt: document.updatedAt};
    assert.equal((await request(writer, resource, 'PATCH', edit)).status, 200);
    assert.equal((await request(owner, resource, 'PATCH', {...edit, markdown: 'anterior'})).status, 409);
    const current = (await (await request(owner, resource)).json()).document;
    assert.equal(current.markdown, 'v2');
    assert.equal((await (await request(writer, collection)).json()).documents[0].title, edit.title);
    if (path === base) {
      await request(owner, base + '/members/' + memberId, 'DELETE');
      assert.equal((await request(editor, resource, 'PATCH', {...edit, baseUpdatedAt: current.updatedAt})).status, 404);
      // Simular también una revocación entre la comprobación de rol y la sentencia.
      assert.equal(await updateSpaceDocument(db, space, memberId, document.id, {
        ...edit, pages: [], displayName: null, baseUpdatedAt: current.updatedAt, updatedAt: 'later',
      }), null);
    } else {
      assert.equal((await request(editor, resource)).status, 404);
    }
    assert.deepEqual((await (await request(owner, resource)).json()).document, current);
  }
});

async function sharedFixture() {
  const {env} = createWebEnv();
  const owner = await signedIn(env, USER);
  const userId = '222222222222222222';
  const member = await signedIn(env, userId);
  const {space} = await (await request(owner, '', 'POST', {name: 'Estudio'})).json();
  const base = '/' + space.id;
  const collection = base + '/documents';
  const {document} = await (await request(owner, collection, 'POST', {title: 'Privado', markdown: 'original'})).json();
  const invite = async () => (await (await request(owner, base + '/invites', 'POST', {role: 'viewer'})).json()).token;
  const token = await invite();
  const preview = await (await request(member, '/invite', 'POST', {previewToken: token})).json();
  assert.equal(preview.invitation.name, space.name);
  assert.equal(preview.invitation.role, 'viewer');
  assert.equal((await request(member, base)).status, 404);
  assert.equal((await request(member, '/invite', 'POST', {token})).status, 200);
  const path = collection + '/' + document.id;
  const set = (role, actor = owner) => request(actor, path, 'PATCH', {permission: {userId, role}});
  return {owner, member, userId, base, collection, path, document, set, invite, env};
}

test('los permisos del documento se aplican a listado, lectura y escritura y caducan al salir', async () => {
  const {owner, member, userId, base, collection, path, document, set, invite} = await sharedFixture();
  const edit = {title: 'Nuevo', markdown: 'cambio', baseUpdatedAt: document.updatedAt};
  assert.equal((await set('editor', member)).status, 403);
  assert.equal((await set('owner')).status, 400);
  assert.equal((await set('editor')).status, 200);
  assert.deepEqual((await (await request(owner, path)).json()).permissions, [{userId, role: 'editor'}]);
  assert.equal((await request(member, collection, 'POST', edit)).status, 403);
  assert.equal((await request(member, path, 'PATCH', edit)).status, 200);
  assert.equal((await request(owner, base + '/members/' + userId, 'PATCH', {role: 'editor'})).status, 200);
  assert.equal((await set('viewer')).status, 200);
  assert.equal((await request(member, path, 'PATCH', edit)).status, 403);
  assert.equal((await set('none')).status, 200);
  assert.deepEqual((await (await request(member, collection)).json()).documents, []);
  assert.equal((await request(member, path)).status, 404);
  assert.equal((await request(member, path, 'PATCH', edit)).status, 404);
  assert.equal((await set('inherit')).status, 200);
  assert.equal((await (await request(member, path)).json()).document.role, 'editor');
  await set('editor');
  assert.equal((await request(member, base, 'DELETE')).status, 200);
  assert.equal((await request(member, path)).status, 404);
  assert.equal((await set('editor')).status, 404);
  await request(member, '/invite', 'POST', {token: await invite()});
  assert.equal((await (await request(member, path)).json()).document.role, 'viewer');
});

test('archivar conserva lecturas y excepciones, congela cambios e invalida invitaciones', async () => {
  const {owner, member, base, path, document, set, invite, env} = await sharedFixture();
  const other = await signedIn(env, '333333333333333333');
  const token = await invite();
  await set('editor');
  const archive = {action: 'archive'};
  assert.equal((await request(member, base, 'PATCH', archive)).status, 403);
  assert.equal((await request(owner, '/personal', 'PATCH', archive)).status, 403);
  assert.equal((await request(owner, base, 'PATCH', archive)).status, 200);
  assert.ok((await (await request(member)).json()).spaces[1].archivedAt);
  for (const actor of [member, owner]) {
    assert.equal((await (await request(actor, path)).json()).document.role, 'viewer');
    assert.equal((await request(actor, path, 'PATCH', {...document, baseUpdatedAt: document.updatedAt})).status, 403);
    assert.equal((await request(actor, base + '/documents', 'POST', document)).status, 403);
  }
  assert.equal((await set('viewer')).status, 403);
  assert.equal((await request(owner, base, 'PATCH', {action: 'restore'})).status, 200);
  assert.equal((await request(other, '/invite', 'POST', {token})).status, 404);
  assert.equal((await (await request(member, path)).json()).document.role, 'editor');
});

test('la transferencia solo admite miembros y el anterior propietario conserva acceso de edición', async () => {
  const {owner, member, base, userId, path, set} = await sharedFixture();
  const transfer = {action: 'transfer', userId};
  assert.equal((await request(owner, base, 'DELETE')).status, 403);
  assert.equal((await request(member, base, 'PATCH', transfer)).status, 403);
  assert.equal((await request(owner, base, 'PATCH', {...transfer, userId: 'nadie'})).status, 404);
  await set('none');
  assert.equal((await request(owner, base, 'PATCH', transfer)).status, 200);
  assert.equal((await (await request(member, path)).json()).document.role, 'owner');
  assert.equal((await (await request(owner, path)).json()).document.role, 'editor');
  assert.equal((await request(owner, base, 'PATCH', {name: 'No'})).status, 403);
  assert.equal((await request(member, base, 'DELETE')).status, 403);
  assert.equal((await request(member, base, 'PATCH', {action: 'transfer', userId: USER})).status, 200);
  assert.equal((await (await request(member, path)).json()).document.role, 'editor');
});
