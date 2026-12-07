import test from 'node:test';
import assert from 'node:assert/strict';
import { handleDocsApi } from '../src/docs-api.js';
import { savePlannerSession } from '../src/db.js';
import * as kdb from '../src/kanban-db.js';
import {
  CHANNEL,
  GUILD,
  USER,
  authHeaders,
  createDiscordFetch,
  createEnv,
  createTestDb,
  insertDocument,
  insertSession,
} from './helpers/sqlite-d1.js';

async function setup({permissions} = {}) {
  const db = createTestDb();
  await insertSession(db);
  insertDocument(db, { id: 'doc-1', title: 'Doc Uno', createdBy: 'user-1' });
  const env = createEnv(db, permissions ? { DISCORD_FETCH: createDiscordFetch({ permissions }) } : {});
  return { db, env };
}

async function call(env, path, { method = 'GET', body, headers = {} } = {}) {
  const request = new Request(`http://localhost${path}`, {
    method,
    headers: { ...authHeaders(), ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const response = await handleDocsApi(request, new URL(request.url), env);
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* binary or plain */ }
  return { status: response.status, json, text, headers: response.headers };
}

test('handleDocsApi rechaza requests sin sesión autenticada', async () => {
  const { env } = await setup();
  const req = new Request('http://localhost/api/docs');
  const res = await handleDocsApi(req, new URL(req.url), env);
  assert.equal(res.status, 401);
});

test('GET /api/docs lista documentos del canal con metadatos de autoría', async () => {
  const { db, env } = await setup();
  db.run("UPDATE documents SET created_by_name = 'Ana', updated_by_name = 'Beto' WHERE id = 'doc-1'");
  const { status, json } = await call(env, '/api/docs');
  assert.equal(status, 200);
  assert.equal(json.guildId, GUILD);
  assert.equal(json.user.id, USER);
  const doc = json.documents.find(d => d.id === 'doc-1');
  assert.ok(doc);
  assert.equal(doc.createdByName, 'Ana');
  assert.equal(doc.updatedByName, 'Beto');
  assert.equal(doc.archived, false);
  assert.equal(doc.importStatus, 'ready');
  assert.ok(doc.updatedAt);
});

test('GET /api/docs aplica el ACL de canal en SQL antes del LIMIT', async () => {
  const { db, env } = await setup();
  // 160 newer documents shared only in another channel must not crowd out ours.
  for (let index = 0; index < 160; index += 1) {
    insertDocument(db, {
      id: `other-${index}`,
      createdAt: `2026-09-01T00:00:${String(index % 60).padStart(2, '0')}.000Z`,
      channelIds: ['channel-999'],
    });
  }
  const { json } = await call(env, '/api/docs');
  assert.deepEqual(json.documents.map(d => d.id), ['doc-1']);
  assert.ok(!db.queries.some(sql => /GROUP BY[\s\S]*source_blob/i.test(sql)), 'no debe agrupar por source_blob');
  assert.ok(!db.queries.some(sql => /COUNT\(\*\) AS count FROM document_guild_access/i.test(sql)));
});

test('GET /api/docs?summary=1 omite el cuerpo de los documentos', async () => {
  const { env } = await setup();
  const { json } = await call(env, '/api/docs?summary=1');
  assert.equal(json.documents[0].id, 'doc-1');
  assert.equal(json.documents[0].markdown, '');
});

test('GET /api/docs resuelve contextDocumentId desde header x-bardo-custom-id', async () => {
  const { env } = await setup();
  const { json } = await call(env, '/api/docs', { headers: { 'x-bardo-custom-id': 'bardo:open:doc-1' } });
  assert.equal(json.contextDocumentId, 'doc-1');
});

test('handleDocsApi reenvía un documento únicamente al canal de la sesión', async () => {
  const { env } = await setup();
  let postedPath = '';
  const baseFetch = env.DISCORD_FETCH;
  env.DISCORD_FETCH = async (input, init) => {
    const url = new URL(input);
    if (url.pathname === `/api/v10/channels/${CHANNEL}/messages`) {
      postedPath = url.pathname;
      return Response.json({ id: 'message-1' });
    }
    return baseFetch(input, init);
  };
  const { status, json } = await call(env, '/api/docs/doc-1/message', { method: 'POST' });
  assert.equal(status, 200);
  assert.deepEqual(json, { ok: true, messageId: 'message-1' });
  assert.equal(postedPath, `/api/v10/channels/${CHANNEL}/messages`);
});

test('quien solo puede ver el canal no puede compartir como el bot', async () => {
  const { env } = await setup({ permissions: '1024' });
  const { status, json } = await call(env, '/api/docs/doc-1/message', { method: 'POST' });
  assert.equal(status, 403);
  assert.equal(json.error, 'send_forbidden');
});

test('la agenda de una reunión del canal se comparte con el botón Abrir reunión', async () => {
  const { db, env } = await setup();
  await savePlannerSession(db, { id: 'meet-1', guildId: GUILD, channelId: CHANNEL, title: 'Weekly', blocks: [], createdBy: 'user-123', updatedBy: 'user-123' });
  const posted = [];
  const baseFetch = env.DISCORD_FETCH;
  env.DISCORD_FETCH = async (input, init) => {
    if (new URL(input).pathname === `/api/v10/channels/${CHANNEL}/messages`) {
      posted.push(JSON.stringify(JSON.parse(init.body)));
      return Response.json({ id: 'message-1' });
    }
    return baseFetch(input, init);
  };
  assert.equal((await call(env, '/api/docs/doc-1/message', { method: 'POST', body: { plannerSessionId: 'meet-1' } })).status, 200);
  assert.match(posted[0], /bardo:open:planner-session:meet-1/);
  assert.match(posted[0], /Abrir agenda/);
  // Una reunión que no está en este canal no agrega el botón.
  assert.equal((await call(env, '/api/docs/doc-1/message', { method: 'POST', body: { plannerSessionId: 'otra' } })).status, 200);
  assert.doesNotMatch(posted[1], /planner-session/);
});

test('POST /api/docs crea el documento y sus ACL en una sola operación', async () => {
  const { db, env } = await setup();
  const { status, json } = await call(env, '/api/docs', {
    method: 'POST',
    body: { title: 'Nuevo', description: 'Desc', markdown: '# Nuevo\n\nContenido nuevo' },
  });
  assert.equal(status, 201);
  const created = json.document;
  assert.equal(created.title, 'Nuevo');
  assert.equal(created.description, 'Desc');
  assert.equal(created.createdByName, 'TestUser');
  assert.ok(db.row('SELECT 1 AS ok FROM document_guild_access WHERE document_id = ? AND guild_id = ?', created.id, GUILD));
  assert.ok(db.row('SELECT 1 AS ok FROM document_channel_access WHERE document_id = ? AND channel_id = ?', created.id, CHANNEL));
});

test('POST /api/docs con id existente responde 409 exists sin crear copias', async () => {
  const { db, env } = await setup();
  const before = db.row('SELECT COUNT(*) AS n FROM documents').n;
  const { status, json } = await call(env, '/api/docs', {
    method: 'POST',
    body: { id: 'doc-1', title: 'Otro', markdown: '# Otro\n\nTexto' },
  });
  assert.equal(status, 409);
  assert.equal(json.error, 'exists');
  assert.equal(json.document.id, 'doc-1');
  assert.equal(json.document.title, 'Doc Uno');
  assert.equal(db.row('SELECT COUNT(*) AS n FROM documents').n, before);
});

test('POST /api/docs con id de otro servidor responde 409 sin revelar el documento', async () => {
  const { db, env } = await setup();
  insertDocument(db, { id: 'foreign', title: 'Secreto', guildId: 'guild-otro', channelIds: ['chan-otro'] });
  const { status, json } = await call(env, '/api/docs', {
    method: 'POST',
    body: { id: 'foreign', title: 'Pisar', markdown: '# Pisar\n\nX' },
  });
  assert.equal(status, 409);
  assert.equal(json.error, 'exists');
  assert.equal(json.document, undefined);
  assert.equal(db.row("SELECT title FROM documents WHERE id = 'foreign'").title, 'Secreto');
});

test('PATCH con baseUpdatedAt vigente guarda y devuelve el nuevo updatedAt', async () => {
  const { env } = await setup();
  const { status, json } = await call(env, '/api/docs/doc-1', {
    method: 'PATCH',
    body: { title: 'Doc Uno v2', markdown: '# Doc Uno v2\n\nNuevo cuerpo', baseUpdatedAt: '2026-08-20T10:00:00.000Z' },
  });
  assert.equal(status, 200);
  assert.equal(json.document.title, 'Doc Uno v2');
  assert.ok(json.document.updatedAt > '2026-08-20T10:00:00.000Z');
  assert.equal(json.document.updatedByName, 'TestUser');
});

test('PATCH con baseUpdatedAt obsoleto responde 409 conflict y no pisa el contenido', async () => {
  const { db, env } = await setup();
  const first = await call(env, '/api/docs/doc-1', {
    method: 'PATCH',
    body: { markdown: '# Doc Uno\n\nEdición de Ana', baseUpdatedAt: '2026-08-20T10:00:00.000Z' },
  });
  assert.equal(first.status, 200);

  const stale = await call(env, '/api/docs/doc-1', {
    method: 'PATCH',
    body: { markdown: '# Doc Uno\n\nEdición vieja de Beto', baseUpdatedAt: '2026-08-20T10:00:00.000Z' },
  });
  assert.equal(stale.status, 409);
  assert.equal(stale.json.error, 'conflict');
  assert.equal(stale.json.document.markdown, '# Doc Uno\n\nEdición de Ana');
  assert.equal(db.row("SELECT original_markdown FROM documents WHERE id = 'doc-1'").original_markdown, '# Doc Uno\n\nEdición de Ana');
});

test('dos PATCH consecutivos generan updatedAt distintos', async () => {
  const { env } = await setup();
  const a = await call(env, '/api/docs/doc-1', { method: 'PATCH', body: { markdown: '# A\n\n1' } });
  const b = await call(env, '/api/docs/doc-1', { method: 'PATCH', body: { markdown: '# A\n\n2', baseUpdatedAt: a.json.document.updatedAt } });
  assert.equal(b.status, 200);
  assert.notEqual(a.json.document.updatedAt, b.json.document.updatedAt);
});

test('PATCH no desarchiva un documento archivado', async () => {
  const { db, env } = await setup();
  db.run("UPDATE documents SET archived_at = '2026-08-21T00:00:00.000Z' WHERE id = 'doc-1'");
  const { status } = await call(env, '/api/docs/doc-1', { method: 'PATCH', body: { markdown: '# Doc\n\nCambio' } });
  assert.equal(status, 200);
  assert.equal(db.row("SELECT archived_at FROM documents WHERE id = 'doc-1'").archived_at, '2026-08-21T00:00:00.000Z');
});

test('PATCH sobre un documento con importación pendiente responde 409 import_pending', async () => {
  const { db, env } = await setup();
  insertDocument(db, { id: 'pdf-1', importStatus: 'pending', sourceBlob: new Uint8Array([37, 80, 68, 70]), sourceType: 'pdf' });
  const { status, json } = await call(env, '/api/docs/pdf-1', { method: 'PATCH', body: { markdown: '# Placeholder\n\nEditado' } });
  assert.equal(status, 409);
  assert.equal(json.error, 'import_pending');
  assert.equal(db.row("SELECT import_status FROM documents WHERE id = 'pdf-1'").import_status, 'pending');
});

test('normalize solo aplica mientras la importación está pendiente', async () => {
  const { db, env } = await setup();
  insertDocument(db, { id: 'pdf-1', importStatus: 'pending', sourceBlob: new Uint8Array([37, 80, 68, 70]), sourceType: 'pdf' });

  const first = await call(env, '/api/docs/pdf-1/normalize', { method: 'POST', body: { markdown: '# PDF\n\nTexto real del PDF' } });
  assert.equal(first.status, 200);
  assert.equal(first.json.document.importStatus, 'ready');
  // The original file is kept while the row fits D1's size limit.
  assert.equal(first.json.document.hasSource, true);

  // The user edits after the import…
  const edit = await call(env, '/api/docs/pdf-1', {
    method: 'PATCH',
    body: { markdown: '# PDF\n\nTexto real editado', baseUpdatedAt: first.json.document.updatedAt },
  });
  assert.equal(edit.status, 200);

  // …and a late normalization from another client must not overwrite it.
  const late = await call(env, '/api/docs/pdf-1/normalize', { method: 'POST', body: { markdown: '# PDF\n\nTexto real del PDF' } });
  assert.equal(late.status, 409);
  assert.equal(late.json.error, 'already_normalized');
  assert.equal(db.row("SELECT original_markdown FROM documents WHERE id = 'pdf-1'").original_markdown, '# PDF\n\nTexto real editado');
});

test('PATCH con contexto obsoleto tras normalizar responde conflict (no pisa el PDF importado)', async () => {
  const { env, db } = await setup();
  insertDocument(db, { id: 'pdf-1', importStatus: 'pending', sourceBlob: new Uint8Array([1]), sourceType: 'pdf' });
  const listed = await call(env, '/api/docs');
  const placeholder = listed.json.documents.find(d => d.id === 'pdf-1');
  await call(env, '/api/docs/pdf-1/normalize', { method: 'POST', body: { markdown: '# PDF\n\nContenido real' } });
  const stale = await call(env, '/api/docs/pdf-1', {
    method: 'PATCH',
    body: { markdown: '# PDF\n\nPlaceholder editado', baseUpdatedAt: placeholder.updatedAt },
  });
  assert.equal(stale.status, 409);
  assert.equal(db.row("SELECT original_markdown FROM documents WHERE id = 'pdf-1'").original_markdown, '# PDF\n\nContenido real');
});

test('DELETE permanente exige que el documento esté archivado', async () => {
  const { db, env } = await setup();
  db.run("UPDATE documents SET created_by = ? WHERE id = 'doc-1'", USER);
  const { status, json } = await call(env, '/api/docs/doc-1/permanent', { method: 'DELETE' });
  assert.equal(status, 409);
  assert.equal(json.error, 'not_archived');
  assert.ok(db.row("SELECT 1 AS ok FROM documents WHERE id = 'doc-1'"));
});

test('DELETE permanente lo rechaza a quien no es autor ni modera el canal', async () => {
  const { db, env } = await setup();
  db.run("UPDATE documents SET archived_at = '2026-08-21T00:00:00.000Z' WHERE id = 'doc-1'");
  const { status, json } = await call(env, '/api/docs/doc-1/permanent', { method: 'DELETE' });
  assert.equal(status, 403);
  assert.equal(json.error, 'forbidden');
  assert.ok(db.row("SELECT 1 AS ok FROM documents WHERE id = 'doc-1'"));
});

test('DELETE permanente del autor borra documento, ACL, intents y contextos en un batch', async () => {
  const { db, env } = await setup();
  db.run("UPDATE documents SET archived_at = '2026-08-21T00:00:00.000Z', created_by = ? WHERE id = 'doc-1'", USER);
  db.run("INSERT INTO docs_launch_intents (user_id, guild_id, document_id, created_at) VALUES ('u9', ?, 'doc-1', 'x')", GUILD);
  db.run("INSERT INTO activity_contexts (instance_id, document_id, created_at) VALUES ('i-1', 'doc-1', 'x')");

  const { status, json } = await call(env, '/api/docs/doc-1/permanent', { method: 'DELETE' });
  assert.equal(status, 200);
  assert.equal(json.deleted, true);
  for (const [table, column] of [
    ['documents', 'id'], ['document_guild_access', 'document_id'], ['document_channel_access', 'document_id'],
    ['docs_launch_intents', 'document_id'], ['activity_contexts', 'document_id'],
  ]) {
    assert.equal(db.row(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = 'doc-1'`).n, 0, table);
  }
});

test('DELETE permanente lo permite a quien tiene Manage Messages', async () => {
  const MANAGE_MESSAGES_AND_VIEW = String((1n << 13n) | (1n << 10n));
  const { db, env } = await setup({ permissions: MANAGE_MESSAGES_AND_VIEW });
  db.run("UPDATE documents SET archived_at = '2026-08-21T00:00:00.000Z' WHERE id = 'doc-1'");
  const { status } = await call(env, '/api/docs/doc-1/permanent', { method: 'DELETE' });
  assert.equal(status, 200);
});

test('un 429 de Discord responde 503 discord_unavailable en vez de 403', async () => {
  const { env } = await setup();
  env.DISCORD_FETCH = createDiscordFetch({ fail: 429 });
  const { status, json, headers } = await call(env, '/api/docs/doc-1', { method: 'PATCH', body: { markdown: '# X\n\nY' } });
  assert.equal(status, 503);
  assert.equal(json.error, 'discord_unavailable');
  assert.equal(json.retryAfterMs, 1500);
  assert.ok(headers.get('retry-after'));
});

test('handleDocsApi rechaza acceso a documento no compartido con el canal', async () => {
  const { env } = await setup();
  const { status, json } = await call(env, '/api/docs/doc-privado-ajeno');
  assert.equal(status, 403);
  assert.equal(json.error, 'forbidden');
});

test('archivar (DELETE) y restaurar conservan el documento', async () => {
  const { db, env } = await setup();
  assert.equal((await call(env, '/api/docs/doc-1', { method: 'DELETE' })).status, 200);
  assert.ok(db.row("SELECT archived_at FROM documents WHERE id = 'doc-1'").archived_at);
  const archived = await call(env, '/api/docs?archived=1');
  assert.deepEqual(archived.json.documents.map(d => d.id), ['doc-1']);
  assert.equal(archived.json.documents[0].archived, true);
  assert.equal((await call(env, '/api/docs/doc-1/restore', { method: 'POST' })).status, 200);
  assert.equal(db.row("SELECT archived_at FROM documents WHERE id = 'doc-1'").archived_at, null);
});

test('un documento con updated_at vacío ("") se puede editar con el updatedAt que devuelve GET (sin 409 falso)', async () => {
  const { db, env } = await setup();
  db.run("UPDATE documents SET updated_at = '' WHERE id = 'doc-1'");
  const current = await call(env, '/api/docs/doc-1');
  const base = current.json.updatedAt;
  assert.ok(base);
  const patch = await call(env, '/api/docs/doc-1', {
    method: 'PATCH',
    body: { title: 'Editado', markdown: '# Editado\n\nhola', baseUpdatedAt: base },
  });
  assert.equal(patch.status, 200);
  const again = await call(env, '/api/docs/doc-1', {
    method: 'PATCH',
    body: { title: 'Editado 2', markdown: '# Editado 2\n\nhola', baseUpdatedAt: patch.json.document.updatedAt },
  });
  assert.equal(again.status, 200);
});

test('archivar y restaurar devuelven el documento con su updatedAt nuevo, válido como baseUpdatedAt', async () => {
  const { env } = await setup();
  const archived = await call(env, '/api/docs/doc-1', { method: 'DELETE' });
  assert.equal(archived.json.document.id, 'doc-1');
  const restored = await call(env, '/api/docs/doc-1/restore', { method: 'POST' });
  assert.ok(restored.json.document.updatedAt);
  const patch = await call(env, '/api/docs/doc-1', {
    method: 'PATCH',
    body: { title: 'Tras restaurar', markdown: '# Tras restaurar\n\nhola', baseUpdatedAt: restored.json.document.updatedAt },
  });
  assert.equal(patch.status, 200);
});

// Enlaces compartidos (diálogo de Discord con custom_id bardo:open:…): quien
// no puede verlo recibe launchDenied con el tipo, nunca el canal.
async function launchPayload(env, customId) {
  const { json } = await call(env, '/api/docs', { headers: { 'x-bardo-custom-id': customId } });
  return json;
}

test('GET /api/docs: un enlace a un documento de otro canal del servidor devuelve launchDenied sin el canal', async () => {
  const { db, env } = await setup();
  insertDocument(db, { id: 'doc-otro-canal', title: 'Plan secreto', channelIds: ['channel-999'] });
  const json = await launchPayload(env, 'bardo:open:doc-otro-canal');
  assert.equal(json.launchDenied, 'doc');
  assert.equal(json.launchTarget, 'home');
  assert.equal(json.contextDocumentId, null);
  assert.ok(!json.documents.some(doc => doc.id === 'doc-otro-canal'));
  assert.ok(!JSON.stringify(json).includes('channel-999'), 'la respuesta no revela el canal');
  assert.equal((await launchPayload(env, 'bardo:open:edit:doc-otro-canal')).launchDenied, 'doc');
});

test('GET /api/docs: enlaces propios, de otro servidor o a algo que no existe no se marcan como denegados', async () => {
  const { db, env } = await setup();
  insertDocument(db, { id: 'doc-otro-servidor', guildId: 'guild-999', channelIds: ['channel-x'] });
  assert.equal((await launchPayload(env, 'bardo:open:doc-1')).launchDenied, null);
  assert.equal((await launchPayload(env, 'bardo:open:doc-1')).contextDocumentId, 'doc-1');
  assert.equal((await launchPayload(env, 'bardo:open:doc-otro-servidor')).launchDenied, null);
  assert.equal((await launchPayload(env, 'bardo:open:no-existe')).launchDenied, null);
  assert.equal((await launchPayload(env, 'bardo:open:planner-session:no-existe')).launchDenied, null);
  assert.equal((await launchPayload(env, 'bardo:open:kanban-card:no-existe')).launchDenied, null);
});

test('GET /api/docs: un enlace a una reunión de otro canal del servidor devuelve launchDenied', async () => {
  const { db, env } = await setup();
  await savePlannerSession(db, { id: 'meet-otro', guildId: GUILD, channelId: 'channel-999', title: 'Privada', blocks: [], createdBy: 'user-1', updatedBy: 'user-1' });
  await savePlannerSession(db, { id: 'meet-aqui', guildId: GUILD, channelId: CHANNEL, title: 'Weekly', blocks: [], createdBy: 'user-1', updatedBy: 'user-1' });
  assert.equal((await launchPayload(env, 'bardo:open:planner-session:meet-otro')).launchDenied, 'meeting');
  assert.equal((await launchPayload(env, 'bardo:open:planner-session:meet-aqui')).launchDenied, null);
});

test('GET /api/docs: un enlace a una tarea de otro canal del servidor devuelve launchDenied; archivada no', async () => {
  const { db, env } = await setup();
  for (const [channelId, cardId] of [['channel-999', 'card-otro'], [CHANNEL, 'card-aqui']]) {
    const board = await kdb.ensureKanbanBoard(db, GUILD, channelId, 'user-1');
    const { columns } = await kdb.loadKanbanStructure(db, board.id);
    await kdb.insertKanbanCard(db, board, { id: cardId, columnId: columns[0].id, rank: 'V', title: 'Tarea', tagIds: [], subtasks: [], docIds: [] }, 'user-1');
  }
  assert.equal((await launchPayload(env, 'bardo:open:kanban-card:card-otro')).launchDenied, 'task');
  assert.equal((await launchPayload(env, 'bardo:open:kanban-card:card-aqui')).launchDenied, null);
  db.run("UPDATE kanban_cards SET archived_at = '2026-10-01T00:00:00.000Z' WHERE id = 'card-otro'");
  assert.equal((await launchPayload(env, 'bardo:open:kanban-card:card-otro')).launchDenied, null);
});

test('historial de documentos: fecha e id desempatan, las altas concurrentes no desplazan la página siguiente', async () => {
  const {db, env} = await setup();
  for (let i = 0; i < 154; i += 1) insertDocument(db, {
    id: `history-${String(i).padStart(3, '0')}`, title: i === 0 ? 'Fondo histórico' : 'Acta',
    markdown: i === 0 ? 'Reunión de pingüinos [QA] * ?' : 'Otra acta', createdAt: '2026-10-01T00:00:00Z',
  });
  const path = '/api/docs?space=channel&summary=1&limit=150';
  const first = await call(env, path + '&counts=1');
  assert.equal(first.json.documents.length, 150);
  assert.equal(first.json.documents[0].id, 'history-153');
  assert.equal(first.json.counts.active, 155);
  for (const id of ['later-a', 'later-b']) insertDocument(db, {id, createdAt: '2026-12-05T00:00:00Z'});
  const second = await call(env, path + '&cursor=' + first.json.nextCursor);
  assert.deepEqual(second.json.documents.map(doc => doc.id), ['history-003', 'history-002', 'history-001', 'history-000', 'doc-1']);
  assert.equal(second.json.nextCursor, null);
  assert.equal((await call(env, path + '&q=Acta&cursor=' + first.json.nextCursor)).status, 400);
  assert.equal((await call(env, path + '&cursor=anything')).status, 400);
  const searched = await call(env, path + '&q=' + encodeURIComponent('PINGUINOS reunion [QA] * ?'));
  assert.deepEqual(searched.json.documents.map(doc => doc.id), ['history-000']);
  assert.equal(searched.json.documents[0].markdown, '');
  assert.match((await call(env, '/api/docs/history-000')).json.markdown, /pingüinos/);
  await call(env, '/api/docs/history-000', {method: 'DELETE'});
  assert.equal((await call(env, path + '&q=pinguinos')).json.documents.length, 0);
  assert.deepEqual((await call(env, path + '&archived=1&q=pinguinos')).json.documents.map(doc => doc.id), ['history-000']);
  assert.equal((await call(env, '/api/docs/history-000')).json.archived, true);
});

test('cada página y lectura individual comprueban el permiso actual de Discord', async () => {
  const {db, env} = await setup();
  insertDocument(db, {id: 'doc-2'});
  const allowed = createDiscordFetch({permissions: '1024'});
  const denied = createDiscordFetch({permissions: '0'});
  let visible = true;
  env.DISCORD_FETCH = (...args) => (visible ? allowed : denied)(...args);
  const path = '/api/docs?space=channel&summary=1&limit=1';
  const page = await call(env, path);
  assert.ok(page.json.nextCursor);
  assert.equal((await call(env, '/api/docs/doc-1')).status, 200);
  visible = false;
  assert.equal((await call(env, path + '&cursor=' + page.json.nextCursor)).status, 403);
  assert.equal((await call(env, '/api/docs/doc-1')).status, 403);
});
