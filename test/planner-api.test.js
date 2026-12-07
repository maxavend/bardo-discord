import test from 'node:test';
import assert from 'node:assert/strict';
import { handlePlannerApi } from '../src/planner-api.js';
import {
  CHANNEL,
  GUILD,
  authHeaders,
  createDiscordFetch,
  createEnv,
  createTestDb,
  insertSession,
} from './helpers/sqlite-d1.js';

function discordFetchWithMembers() {
  const base = createDiscordFetch({ permissions: '1024' });
  return async (input, init) => {
    const url = new URL(input);
    if (url.pathname === `/api/v10/guilds/${GUILD}/roles`) {
      return Response.json([
        { id: GUILD, name: '@everyone', permissions: '1024', position: 0 },
        { id: 'role-1', name: 'Diseño', color: 5793266, permissions: '16', position: 1, managed: false },
        { id: 'role-2', name: 'Devs', color: 5763719, permissions: '0', position: 2, managed: false },
      ]);
    }
    if (url.pathname === `/api/v10/guilds/${GUILD}/members/user-123`) {
      return Response.json({ user: { id: 'user-123', username: 'maxi', global_name: 'Maxi' }, roles: ['role-1'] });
    }
    if (url.pathname === `/api/v10/guilds/${GUILD}/members/search`) {
      return Response.json([
        { user: { id: 'user-123', username: 'maxi', global_name: 'Maxi' }, roles: ['role-1'] },
        { user: { id: 'user-456', username: 'pau', global_name: 'Paula' }, roles: ['role-1'] },
      ]);
    }
    return base(input, init);
  };
}

async function setup() {
  const db = createTestDb();
  await insertSession(db);
  // Same user, another channel of the same guild, and another guild.
  await insertSession(db, { token: 'token-b', channelId: 'channel-b' });
  await insertSession(db, { token: 'token-x', guildId: 'guild-x', channelId: 'channel-x' });
  const env = createEnv(db, {
    DISCORD_FETCH: createDiscordFetch({ channels: { [CHANNEL]: GUILD, 'channel-b': GUILD, 'channel-x': 'guild-x' } }),
  });
  return { db, env };
}

async function call(env, path, { method = 'GET', body, token, raw } = {}) {
  const request = new Request(`https://example.com${path}`, {
    method,
    headers: { ...authHeaders(token), ...(body !== undefined || raw ? { 'Content-Type': 'application/json' } : {}) },
    body: raw ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  const response = await handlePlannerApi(request, new URL(request.url), env);
  const text = await response.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: response.status, json };
}

async function createMeeting(env, body = {}, token) {
  const result = await call(env, '/api/planner/sessions', {
    method: 'POST',
    token,
    body: { title: 'Planificación Sprint 14', date: '2026-09-10', startTime: '11:00', targetDuration: 45, blocks: [{ id: 'b-1', title: 'Objetivos' }], ...body },
  });
  return result;
}

test('handlePlannerApi rechaza requests sin token de autorización', async () => {
  const { env } = await setup();
  const req = new Request('https://example.com/api/planner/sessions');
  const res = await handlePlannerApi(req, new URL(req.url), env);
  assert.equal(res.status, 401);
});

test('channel-context devuelve roles y miembros reales de Discord', async () => {
  const db = createTestDb();
  await insertSession(db);
  const env = createEnv(db, { DISCORD_FETCH: discordFetchWithMembers() });
  const { status, json } = await call(env, '/api/discord/channel-context');
  assert.equal(status, 200);
  assert.equal(json.guildId, GUILD);
  assert.equal(json.channelId, CHANNEL);
  assert.equal(json.roles.length, 2);
  assert.equal(json.roles[0].name, 'Devs');
  assert.equal(json.members.length, 1);
  assert.deepEqual(json.memberDirectory, { mode: 'list', complete: true });
  assert.equal(json.members[0].globalName, 'Maxi');
});

test('channel-context lista solo a quienes ven el canal y solo los roles con acceso', async () => {
  const db = createTestDb();
  await insertSession(db);
  const base = discordFetchWithMembers();
  const env = createEnv(db, {
    DISCORD_FETCH: async (input, init) => {
      const url = new URL(input);
      if (url.pathname === `/api/v10/channels/${CHANNEL}`) {
        // Privado: @everyone sin acceso; Diseño sí; Ana excluida por overwrite propio.
        return Response.json({ id: CHANNEL, name: 'ux-general', guild_id: GUILD, permission_overwrites: [
          { id: GUILD, type: 0, allow: '0', deny: '1024' },
          { id: 'role-1', type: 0, allow: '1024', deny: '0' },
          { id: 'user-ana', type: 1, allow: '0', deny: '1024' },
        ] });
      }
      if (url.pathname === `/api/v10/guilds/${GUILD}/members`) {
        return Response.json([
          { user: { id: 'user-123', username: 'maxi', global_name: 'Maxi', avatar: 'abc' }, roles: ['role-1'] },
          { user: { id: 'user-456', username: 'pau', global_name: 'Paula' }, roles: ['role-1'] },
          { user: { id: 'user-ana', username: 'ana', global_name: 'Ana' }, roles: ['role-1'] },
          { user: { id: 'user-789', username: 'dev', global_name: 'Dev' }, roles: ['role-2'] },
          { user: { id: 'bot-1', username: 'bot', bot: true }, roles: ['role-1'] },
        ]);
      }
      return base(input, init);
    },
  });
  const { status, json } = await call(env, '/api/discord/channel-context');
  assert.equal(status, 200);
  assert.deepEqual(json.members.map(member => member.globalName), ['Maxi', 'Paula']);
  assert.equal(json.members[0].avatar, 'https://cdn.discordapp.com/avatars/user-123/abc.png?size=64');
  assert.deepEqual(json.roles.map(role => [role.name, role.memberCount]), [['Diseño', 2]]);
});

test('channel-context vuelve a la búsqueda si Discord no deja listar miembros', async () => {
  const db = createTestDb();
  await insertSession(db);
  const base = discordFetchWithMembers();
  const env = createEnv(db, {
    DISCORD_FETCH: async (input, init) => (new URL(input).pathname === `/api/v10/guilds/${GUILD}/members`
      ? Response.json({ message: 'Missing Access', code: 50001 }, { status: 403 })
      : base(input, init)),
  });
  const { status, json } = await call(env, '/api/discord/channel-context');
  assert.equal(status, 200);
  assert.deepEqual(json.memberDirectory, { mode: 'search', complete: false });
  assert.deepEqual(json.members.map(member => member.globalName), ['Maxi']);
});

test('MD de acuerdos: texto desde la reunión guardada, una vez por persona y solo a quienes ven el canal', async () => {
  const { env } = await setup();
  const created = await createMeeting(env, { blocks: [{ id: 'b-1', title: 'Objetivos', subpoints: [], decisions: [
    { id: 'd-1', content: 'Enviar la propuesta' },
    { id: 'd-2', content: 'Revisar costos' },
  ] }] });
  const sent = [];
  const base = env.DISCORD_FETCH;
  let canWrite = true;
  env.DISCORD_FETCH = async (input, init = {}) => {
    const url = new URL(input);
    if (url.pathname === `/api/v10/guilds/${GUILD}/roles`) return Response.json([{ id: GUILD, permissions: canWrite ? String(1024 + 2048) : '1024' }]);
    if (url.pathname === `/api/v10/guilds/${GUILD}/members/12345678`) return new Response('{}', { status: 404 });
    if (url.pathname === '/api/v10/users/@me/channels') return Response.json({ id: `dm-${JSON.parse(init.body).recipient_id}` });
    if (url.pathname.startsWith('/api/v10/channels/dm-')) {
      sent.push({ channel: url.pathname.split('/')[4], body: JSON.stringify(JSON.parse(init.body)) });
      return Response.json({ id: 'message-1' });
    }
    return base(input, init);
  };
  const path = `/api/planner/sessions/${created.json.id}/agreements/dm`;
  const send = items => call(env, path, { method: 'POST', body: { items } });
  const { status, json } = await send([
    { agreementId: 'd-1', assigneeId: '98765432', content: 'texto inventado https://evil.example' },
    { agreementId: 'd-2', assigneeId: '98765432' },
    { agreementId: 'd-1', assigneeId: '12345678' },
    { agreementId: 'no-existe', assigneeId: '98765432' },
  ]);
  assert.equal(status, 200);
  assert.deepEqual(json.results, [
    { assigneeId: '98765432', agreementId: 'no-existe', ok: false, code: 'not_saved', count: 1 },
    { assigneeId: '98765432', ok: true, code: null, count: 2 },
    { assigneeId: '12345678', ok: false, code: 'no_access', count: 1 },
  ]);
  assert.deepEqual(json.itemResults, [
    {assigneeId: '98765432', agreementId: 'no-existe', ok: false, code: 'not_saved'},
    {assigneeId: '98765432', agreementId: 'd-1', ok: true, code: null},
    {assigneeId: '98765432', agreementId: 'd-2', ok: true, code: null},
    {assigneeId: '12345678', agreementId: 'd-1', ok: false, code: 'no_access'},
  ]);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].channel, 'dm-98765432');
  assert.match(sent[0].body, /Enviar la propuesta/);
  assert.doesNotMatch(sent[0].body, /evil\.example/, 'el texto nunca viene del cliente');

  // Repetir no vuelve a enviar.
  const again = await send([{ agreementId: 'd-1', assigneeId: '98765432' }]);
  assert.deepEqual(again.json.results, [{ assigneeId: '98765432', ok: false, code: 'already_sent', count: 1 }]);
  assert.deepEqual(again.json.itemResults, [{assigneeId: '98765432', agreementId: 'd-1', ok: false, code: 'already_sent'}]);
  assert.equal(sent.length, 1);

  // Sin permiso para escribir en el canal no se envía nada.
  canWrite = false;
  const { clearDiscordPermissionCache } = await import('../src/discord-permissions.js');
  clearDiscordPermissionCache(env.DISCORD_FETCH);
  assert.equal((await send([{ agreementId: 'd-2', assigneeId: '55555555' }])).status, 403);
  assert.equal((await send([])).status, 400);
});

test('los límites de lote se validan antes de enviar y el cupo horario se reserva por acuerdo', async () => {
  const {db, env} = await setup();
  const decisions = ['previo', 'en-curso', 'nuevo-a', 'nuevo-b'].map(id => ({id, content: id}));
  const created = await createMeeting(env, {blocks: [{id: 'bloque', decisions}]});
  const meetingId = created.json.id;
  const assigneeId = '98765432';
  const base = env.DISCORD_FETCH;
  const sent = [];
  env.DISCORD_FETCH = async (input, init) => {
    const {pathname} = new URL(input);
    if (pathname === `/api/v10/guilds/${GUILD}/roles`) return Response.json([{id: GUILD, permissions: '3072'}]);
    if (pathname === '/api/v10/users/@me/channels') return Response.json({id: 'dm-1'});
    if (pathname === '/api/v10/channels/dm-1/messages') {
      sent.push(init.body);
      return Response.json({id: 'message-1'});
    }
    return base(input, init);
  };
  const send = items => call(env, `/api/planner/sessions/${meetingId}/agreements/dm`, {method: 'POST', body: {items}});
  assert.equal((await send(Array.from({length: 26}, (_, i) => ({agreementId: String(i), assigneeId})))).status, 422);
  assert.equal((await send(Array.from({length: 11}, (_, i) => ({agreementId: 'nuevo-a', assigneeId: String(123456 + i)})))).status, 422);
  assert.equal(sent.length, 0);
  const reserve = db.sqlite.prepare('INSERT INTO planner_agreement_dms VALUES (?, ?, ?, ?, ?, ?)');
  for (let i = 0; i < 29; i += 1) {
    const id = i === 0 ? 'previo' : i === 1 ? 'en-curso' : `historial-${i}`;
    reserve.run(meetingId, id, assigneeId, 'user-123', i === 1 ? 'pending' : 'sent', new Date().toISOString());
  }
  const [first, second] = await Promise.all([
    send(['previo', 'en-curso', 'nuevo-a'].map(agreementId => ({agreementId, assigneeId}))),
    send([{agreementId: 'nuevo-b', assigneeId}]),
  ]);
  const outcomes = [...first.json.itemResults, ...second.json.itemResults];
  assert.equal(outcomes.find(item => item.agreementId === 'previo').code, 'already_sent');
  assert.equal(outcomes.find(item => item.agreementId === 'en-curso').code, 'delivery_pending');
  const successful = outcomes.filter(item => item.ok);
  assert.equal(successful.length, 1);
  assert.equal(outcomes.filter(item => item.code === 'rate_limited').length, 1);
  assert.equal(sent.length, 1);
  assert.ok(sent[0].includes(successful[0].agreementId));
  assert.equal(db.sqlite.prepare('SELECT COUNT(*) AS n FROM planner_agreement_dms').get().n, 30);

  db.sqlite.exec('DROP TABLE user_settings');
  const unavailable = await send([{agreementId: 'nuevo-a', assigneeId}]);
  assert.equal(unavailable.json.itemResults[0].code, 'verification_unavailable');
  assert.equal(sent.length, 1);
});

test('el MD presenta cada acuerdo confirmado incluso cuando hay 25 textos largos', async () => {
  const {buildAgreementDmPayload} = await import('../src/components.js');
  const items = Array.from({length: 25}, (_, i) => ({
    content: `Acuerdo ${String(i + 1).padStart(2, '0')} ${'detalle '.repeat(80)}`,
    origin: 'Bloque con un nombre largo'.repeat(5),
  }));
  const payload = buildAgreementDmPayload({items, meetingTitle: 'Acta', guildId: GUILD, channelId: CHANNEL});
  const body = payload.components[0].components[1].content;
  assert.ok(body.length <= 3000);
  for (const item of items) assert.ok(body.includes(item.content.slice(0, 10)));
});

test('POST crea una reunión y GET la lista; status NULL cuenta como activa', async () => {
  const { db, env } = await setup();
  const created = await createMeeting(env);
  assert.equal(created.status, 201);
  assert.equal(created.json.session.title, 'Planificación Sprint 14');
  assert.equal(created.json.blocks.length, 1);

  db.run(
    `INSERT INTO planner_sessions (id, guild_id, channel_id, title, date, start_time, target_duration, blocks_json,
       status, created_at, created_by, updated_at, updated_by)
     VALUES ('legacy-null', ?, ?, 'Legacy', '2026-01-01', '10:00', 60, '[]', NULL, 'x', 'u', 'x', 'u')`,
    GUILD, CHANNEL,
  );
  const list = await call(env, '/api/planner/sessions');
  assert.deepEqual(list.json.sessions.map(s => s.id).sort(), [created.json.id, 'legacy-null'].sort());
  assert.equal(list.json.sessions.find(s => s.id === 'legacy-null').status, 'scheduled');
});

test('POST con id de otro canal responde 409 exists y no sobrescribe la reunión ajena', async () => {
  const { db, env } = await setup();
  const original = await createMeeting(env, { id: 'sess-shared', title: 'Reunión canal A' });
  assert.equal(original.status, 201);

  for (const token of ['token-b', 'token-x']) {
    const hijack = await call(env, '/api/planner/sessions', {
      method: 'POST',
      token,
      body: { id: 'sess-shared', title: 'Pisada', blocks: [] },
    });
    assert.equal(hijack.status, 409);
    assert.equal(hijack.json.error, 'exists');
  }
  const row = db.row("SELECT title, blocks_json FROM planner_sessions WHERE id = 'sess-shared'");
  assert.equal(row.title, 'Reunión canal A');
  assert.equal(JSON.parse(row.blocks_json).length, 1);
});

test('POST con el mismo id en el mismo canal hace upsert', async () => {
  const { env } = await setup();
  await createMeeting(env, { id: 'sess-1' });
  const again = await createMeeting(env, { id: 'sess-1', title: 'Renombrada' });
  assert.equal(again.status, 200);
  assert.equal(again.json.session.title, 'Renombrada');
});

test('POST/PATCH rechazan cuerpos de más de 512 KB con 413', async () => {
  const { env } = await setup();
  const big = 'x'.repeat(600 * 1024);
  const post = await createMeeting(env, { blocks: [{ id: 'b', title: big }] });
  assert.equal(post.status, 413);
  assert.equal(post.json.error, 'too_large');

  await createMeeting(env, { id: 'sess-1' });
  const patch = await call(env, '/api/planner/sessions/sess-1', { method: 'PATCH', body: { description: 'ok', blocks: [{ title: big }] } });
  assert.equal(patch.status, 413);
});

test('PATCH acepta host como alias de hostName y devuelve {session} con nuevo updatedAt', async () => {
  const { env } = await setup();
  const created = await createMeeting(env, { id: 'sess-1' });
  const { status, json } = await call(env, '/api/planner/sessions/sess-1', {
    method: 'PATCH',
    body: { host: 'Camila', baseUpdatedAt: created.json.updatedAt },
  });
  assert.equal(status, 200);
  assert.equal(json.session.hostName, 'Camila');
  assert.notEqual(json.session.updatedAt, created.json.updatedAt);
});

test('PATCH con baseUpdatedAt obsoleto responde 409 conflict con la versión actual', async () => {
  const { env } = await setup();
  const created = await createMeeting(env, { id: 'sess-1' });
  const base = created.json.updatedAt;
  const first = await call(env, '/api/planner/sessions/sess-1', { method: 'PATCH', body: { title: 'Versión A', baseUpdatedAt: base } });
  assert.equal(first.status, 200);
  const stale = await call(env, '/api/planner/sessions/sess-1', { method: 'PATCH', body: { title: 'Versión B', baseUpdatedAt: base } });
  assert.equal(stale.status, 409);
  assert.equal(stale.json.error, 'conflict');
  assert.equal(stale.json.session.title, 'Versión A');
});

test('PATCH no puede archivar ni desarchivar', async () => {
  const { db, env } = await setup();
  await createMeeting(env, { id: 'sess-1' });
  await call(env, '/api/planner/sessions/sess-1', { method: 'PATCH', body: { status: 'archived' } });
  assert.equal(db.row("SELECT status FROM planner_sessions WHERE id = 'sess-1'").status, 'scheduled');

  await call(env, '/api/planner/sessions/sess-1', { method: 'DELETE' });
  await call(env, '/api/planner/sessions/sess-1', { method: 'PATCH', body: { status: 'scheduled', title: 'Editada' } });
  const row = db.row("SELECT status, title FROM planner_sessions WHERE id = 'sess-1'");
  assert.equal(row.status, 'archived');
  assert.equal(row.title, 'Editada');
});

test('PATCH de una reunión de otro canal responde 404', async () => {
  const { env } = await setup();
  await createMeeting(env, { id: 'sess-1' });
  const { status } = await call(env, '/api/planner/sessions/sess-1', { method: 'PATCH', token: 'token-b', body: { title: 'X' } });
  assert.equal(status, 404);
});

test('live: guarda el estado completo del cliente y lo devuelve tal cual', async () => {
  const { db, env } = await setup();
  await createMeeting(env, { id: 'sess-1' });
  const liveState = {
    status: 'running',
    liveActiveBlockId: 'b-1',
    liveActivePointId: 'p-1',
    pointStatuses: { 'p-1': 'active' },
    completedBlockIds: [],
    activeBlockStartedAt: 1_700_000_000_000,
    accumulatedPausedMs: 5000,
    recordings: [{ id: 'rec-1', pointId: 'p-1', durationMs: 1000 }],
    decisions: [{ id: 'd-1', content: 'Aprobado el sprint' }],
    updatedAt: '2026-09-10T11:05:00.000Z',
  };
  const post = await call(env, '/api/planner/sessions/sess-1/live', { method: 'POST', body: liveState });
  assert.equal(post.status, 200);

  const get = await call(env, '/api/planner/sessions/sess-1/live');
  assert.equal(get.status, 200);
  assert.deepEqual(get.json.liveState, { ...liveState, sessionId: 'sess-1', plannerSessionId: 'sess-1' });

  // Legacy columns are still filled where derivable.
  const row = db.row("SELECT status, active_block_id, total_paused_ms FROM planner_live_sessions WHERE session_id = 'sess-1'");
  assert.equal(row.active_block_id, 'b-1');
  assert.equal(row.total_paused_ms, 5000);
  // running → meeting shows as live.
  assert.equal(db.row("SELECT status FROM planner_sessions WHERE id = 'sess-1'").status, 'live');
});

test('live: conserva el sessionId propio del cliente (id de la corrida de grabación)', async () => {
  const { env } = await setup();
  await createMeeting(env, { id: 'sess-1' });
  await call(env, '/api/planner/sessions/sess-1/live', {
    method: 'POST',
    body: { status: 'running', sessionId: 'session-1700000000000', plannerSessionId: 'otro', updatedAt: '2026-09-10T11:05:00.000Z' },
  });
  const get = await call(env, '/api/planner/sessions/sess-1/live');
  assert.equal(get.json.liveState.sessionId, 'session-1700000000000');
  assert.equal(get.json.liveState.plannerSessionId, 'sess-1');
});

test('live: el estado de la reunión sigue al runner (completed / idle)', async () => {
  const { db, env } = await setup();
  await createMeeting(env, { id: 'sess-1' });
  const status = () => db.row("SELECT status FROM planner_sessions WHERE id = 'sess-1'").status;

  await call(env, '/api/planner/sessions/sess-1/live', { method: 'POST', body: { status: 'paused' } });
  assert.equal(status(), 'live');
  await call(env, '/api/planner/sessions/sess-1/live', { method: 'POST', body: { status: 'idle' } });
  assert.equal(status(), 'scheduled');
  await call(env, '/api/planner/sessions/sess-1/live', { method: 'POST', body: { status: 'completed' } });
  assert.equal(status(), 'completed');
});

test('live: lectura heredada se mapea al formato del cliente', async () => {
  const { db, env } = await setup();
  await createMeeting(env, { id: 'sess-1' });
  db.run(
    `INSERT INTO planner_live_sessions (session_id, guild_id, channel_id, status, active_block_id, active_point_id,
       block_started_at, total_paused_ms, decisions_json, recordings_meta_json, updated_at, updated_by)
     VALUES ('sess-1', ?, ?, 'paused', 'b-1', 'p-2', 123, 40, '[{"id":"d"}]', '[]', '2026-01-01T00:00:00.000Z', 'u')`,
    GUILD, CHANNEL,
  );
  const { json } = await call(env, '/api/planner/sessions/sess-1/live');
  assert.equal(json.liveState.status, 'paused');
  assert.equal(json.liveState.liveActiveBlockId, 'b-1');
  assert.equal(json.liveState.liveActivePointId, 'p-2');
  assert.equal(json.liveState.activeBlockStartedAt, 123);
  assert.equal(json.liveState.accumulatedPausedMs, 40);
  assert.equal(json.liveState.updatedAt, '2026-01-01T00:00:00.000Z');
  assert.deepEqual(json.liveState.decisions, [{ id: 'd' }]);
});

test('live: está acotado a guild+canal y responde 404 (no 500) si la reunión no existe', async () => {
  const { db, env } = await setup();
  await createMeeting(env, { id: 'sess-1' });
  await call(env, '/api/planner/sessions/sess-1/live', { method: 'POST', body: { status: 'running', decisions: [{ id: 'secreto' }] } });

  for (const token of ['token-b', 'token-x']) {
    assert.equal((await call(env, '/api/planner/sessions/sess-1/live', { token })).status, 404);
    const write = await call(env, '/api/planner/sessions/sess-1/live', { method: 'POST', token, body: { status: 'idle', decisions: [] } });
    assert.equal(write.status, 404);
  }
  assert.match(db.row("SELECT state_json FROM planner_live_sessions WHERE session_id = 'sess-1'").state_json, /secreto/);

  const missing = await call(env, '/api/planner/sessions/no-existe/live', { method: 'POST', body: { status: 'running' } });
  assert.equal(missing.status, 404);
  assert.equal(missing.json.error, 'not_found');
});

test('live: rechaza estados de más de 512 KB', async () => {
  const { env } = await setup();
  await createMeeting(env, { id: 'sess-1' });
  const { status, json } = await call(env, '/api/planner/sessions/sess-1/live', {
    method: 'POST',
    body: { status: 'running', decisions: [{ content: 'x'.repeat(600 * 1024) }] },
  });
  assert.equal(status, 413);
  assert.equal(json.error, 'too_large');
});

test('DELETE /permanent de otro canal no borra la reunión ni su estado en vivo', async () => {
  const { db, env } = await setup();
  await createMeeting(env, { id: 'sess-1' });
  await call(env, '/api/planner/sessions/sess-1/live', { method: 'POST', body: { status: 'running', decisions: [{ id: 'd-1' }] } });

  for (const token of ['token-b', 'token-x']) {
    const res = await call(env, '/api/planner/sessions/sess-1/permanent', { method: 'DELETE', token });
    assert.equal(res.status, 404);
  }
  assert.ok(db.row("SELECT 1 AS ok FROM planner_sessions WHERE id = 'sess-1'"));
  assert.ok(db.row("SELECT 1 AS ok FROM planner_live_sessions WHERE session_id = 'sess-1'"));

  // Sin archivar no se borra; tampoco lo borra otra persona sin moderar.
  assert.equal((await call(env, '/api/planner/sessions/sess-1/permanent', { method: 'DELETE' })).status, 409);
  await call(env, '/api/planner/sessions/sess-1', { method: 'DELETE' });
  await insertSession(db, { token: 'token-other', userId: 'user-999' });
  assert.equal((await call(env, '/api/planner/sessions/sess-1/permanent', { method: 'DELETE', token: 'token-other' })).status, 403);
  assert.ok(db.row("SELECT 1 AS ok FROM planner_sessions WHERE id = 'sess-1'"));

  const own = await call(env, '/api/planner/sessions/sess-1/permanent', { method: 'DELETE' });
  assert.equal(own.status, 200);
  assert.equal(db.row("SELECT COUNT(*) AS n FROM planner_live_sessions WHERE session_id = 'sess-1'").n, 0);
});

test('DELETE archiva y restore recupera la reunión', async () => {
  const { db, env } = await setup();
  const created = await createMeeting(env);
  const del = await call(env, `/api/planner/sessions/${created.json.id}`, { method: 'DELETE' });
  assert.deepEqual(del.json, { ok: true, archived: true, id: created.json.id });
  const archived = await call(env, '/api/planner/sessions?archived=1');
  assert.equal(archived.json.sessions.length, 1);
  await call(env, `/api/planner/sessions/${created.json.id}/restore`, { method: 'POST' });
  assert.equal(db.row('SELECT status FROM planner_sessions WHERE id = ?', created.json.id).status, 'scheduled');
});

test('archivar y restaurar no cambian updatedAt: el PATCH siguiente con la base original no es un conflicto falso', async () => {
  const { env } = await setup();
  const created = await createMeeting(env, { id: 'sess-1' });
  const base = created.json.updatedAt;
  await call(env, '/api/planner/sessions/sess-1', { method: 'DELETE' });
  await call(env, '/api/planner/sessions/sess-1/restore', { method: 'POST' });
  const patch = await call(env, '/api/planner/sessions/sess-1', { method: 'PATCH', body: { title: 'Editada tras restaurar', baseUpdatedAt: base } });
  assert.equal(patch.status, 200);
  assert.equal(patch.json.session.title, 'Editada tras restaurar');
});

test('un 5xx de Discord responde 503 discord_unavailable', async () => {
  const { env } = await setup();
  env.DISCORD_FETCH = createDiscordFetch({ fail: 502 });
  const { status, json } = await call(env, '/api/planner/sessions');
  assert.equal(status, 503);
  assert.equal(json.error, 'discord_unavailable');
});

test('channel-context responde 503 (no un contexto vacío) si Discord no está disponible', async () => {
  const { env } = await setup();
  env.DISCORD_FETCH = createDiscordFetch({ fail: 429 });
  const { status, json } = await call(env, '/api/discord/channel-context');
  assert.equal(status, 503);
  assert.equal(json.error, 'discord_unavailable');
});

test('un id con codificación inválida responde 400 en vez de lanzar', async () => {
  const { env } = await setup();
  const { status } = await call(env, '/api/planner/sessions/%E0%A4%A');
  assert.equal(status, 400);
});


test('member search queries Discord across the guild, not a first-100 local snapshot', async () => {
  const {env} = await setup();
  const base = env.DISCORD_FETCH;
  let queried = false;
  env.DISCORD_FETCH = async input => {
    const url = new URL(input);
    if (url.pathname === `/api/v10/guilds/${GUILD}/members/search`) {
      queried = true;
      assert.equal(url.searchParams.get('query'), 'Zoe');
      assert.equal(url.searchParams.get('limit'), '100');
      return Response.json([{user: {id: 'member-1001', username: 'zoe'}, roles: []}]);
    }
    assert.ok(!url.pathname.includes('guild-attacker'));
    return base(input);
  };
  const {status, json} = await call(env, '/api/discord/members?query=Zoe&guildId=guild-attacker');
  assert.equal(status, 200);
  assert.equal(queried, true);
  assert.equal(json.members[0].id, 'member-1001');
  assert.equal(json.available, true);
});

test('member search validates query, denies channel access, and surfaces rate limits', async () => {
  const {env} = await setup();
  assert.equal((await call(env, '/api/discord/members?query=a')).status, 400);
  assert.equal((await call(env, '/api/discord/members?query=Alex', {token: 'unknown'})).status, 401);
  env.DISCORD_FETCH = createDiscordFetch({permissions: '0'});
  assert.equal((await call(env, '/api/discord/members?query=Alex')).status, 403);
  const base = createDiscordFetch();
  env.DISCORD_FETCH = input => new URL(input).pathname.endsWith('/members/search')
    ? Response.json({retry_after: 3.5}, {status: 429}) : base(input);
  const limited = await call(env, '/api/discord/members?query=Alex');
  assert.equal(limited.status, 503);
  assert.equal(limited.json.retryAfterMs, 3500);
  env.DISCORD_FETCH = input => new URL(input).pathname.endsWith('/members/search')
    ? Response.json({}, {status: 403}) : base(input);
  const restricted = await call(env, '/api/discord/members?query=Alex');
  assert.equal(restricted.status, 200);
  assert.equal(restricted.json.available, false);
  assert.match(restricted.json.message, /invitado/);
});


test('la búsqueda de miembros se comparte un minuto y tiene un límite por persona', async () => {
  const { env } = await setup();
  let searches = 0;
  const base = env.DISCORD_FETCH;
  env.DISCORD_FETCH = async (input, init) => {
    if (new URL(input).pathname.endsWith('/members/search')) {
      searches += 1;
      return Response.json([{ user: { id: '1001', username: 'zoe' } }]);
    }
    return base(input, init);
  };
  for (let index = 0; index < 3; index += 1) assert.equal((await call(env, '/api/discord/members?query=Zoe')).status, 200);
  assert.equal(searches, 1);
  let limited = null;
  for (let index = 0; index < 50 && !limited; index += 1) {
    const result = await call(env, `/api/discord/members?query=persona-${index}`);
    if (result.status === 429) limited = result;
  }
  assert.ok(limited, 'tarde o temprano responde 429');
  assert.equal(limited.json.error, 'rate_limited');
});

test('historial activo y archivado pasa de 25 con fechas empatadas, altas concurrentes y búsqueda literal', async () => {
  const {db, env} = await setup();
  const insert = db.sqlite.prepare(`INSERT INTO planner_sessions
    (id, guild_id, channel_id, title, date, start_time, target_duration, blocks_json, status, created_at, created_by, updated_at, updated_by)
    VALUES (?, ?, ?, ?, '2026-11-10', '10:00', 30, '[]', ?, ?, 'u', ?, 'u')`);
  const instant = '2026-11-10T10:00:00.000Z';
  const endpoint = '/api/planner/sessions';
  for (const status of ['scheduled', 'archived']) {
    const ids = Array.from({length: 31}, (_, index) => `${status}-${String(index).padStart(2, '0')}`);
    for (const id of ids) insert.run(id, GUILD, CHANNEL, id === ids[0] ? 'Acta 100%_histórica' : id, status, instant, instant);
    insert.run(status + '-priv', GUILD, 'channel-b', 'Acta 100%_histórica', status, instant, instant);
    const archive = status === 'archived' ? 'archived=1&' : '';
    const first = await call(env, endpoint + '?' + archive);
    assert.equal(first.status, 200);
    assert.equal(first.json.sessions.length, 25);
    assert.ok(first.json.nextCursor);
    insert.run(status + '-nueva-A', GUILD, CHANNEL, 'Alta A', status, instant, instant);
    insert.run(status + '-nueva-B', GUILD, CHANNEL, 'Alta B', status, instant, instant);
    const pageUrl = endpoint + '?' + archive + new URLSearchParams({cursor: first.json.nextCursor});
    const second = await call(env, pageUrl);
    assert.equal(second.json.nextCursor, null);
    assert.deepEqual([...first.json.sessions, ...second.json.sessions].map(s => s.id), [...ids].reverse());
    const search = await call(env, endpoint + '?' + archive + new URLSearchParams({q: 'HISTORICA 100%_'}));
    assert.deepEqual(search.json.sessions.map(s => s.id), [ids[0]]);
    const direct = await call(env, endpoint + '/' + ids[0] + '?fresh=1');
    assert.equal(direct.json.id, ids[0]);
    assert.equal((await call(env, pageUrl + '&q=otra')).status, 400);
    assert.equal((await call(env, pageUrl, {token: 'token-b'})).status, 400);
  }
  assert.equal((await call(env, endpoint + '?cursor=')).status, 400);
  assert.equal((await call(env, endpoint + '?limit=26')).status, 400);
});
