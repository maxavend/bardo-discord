import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import {CHANNEL, GUILD, insertDocument} from './helpers/sqlite-d1.js';
import {PRIVATE_CHANNEL, createBrowser} from './helpers/web-fixtures.js';
import {MEMBER, OWNER, THREAD, createChannelWorkspace} from './helpers/channel-workspace.js';

function openChannel(browser, channelId) {
  return browser.fetch('/api/web/channel-session', {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({guildId: GUILD, channelId}),
  });
}

async function login(env, code, id) {
  const browser = createBrowser(worker, env);
  const {callback} = await browser.login('/', code);
  assert.equal(callback.headers.get('location'), '/');
  assert.equal((await (await browser.fetch('/api/web/session')).json()).user.id, id);
  const opened = await openChannel(browser, CHANNEL);
  assert.equal(opened.status, 200);
  const {bardo_token: token} = await opened.json();
  return {
    browser,
    read: path => browser.fetch(path, {headers: {Authorization: `Bearer ${token}`}}),
    checkChannel: () => browser.fetch('/api/discord/channel-context', {
      method: 'HEAD', headers: {Authorization: `Bearer ${token}`},
    }),
    rename: (path, title) => browser.fetch(path, {
      method: 'PATCH', headers: {Authorization: `Bearer ${token}`, 'Content-Type': 'application/json'},
      body: JSON.stringify({title}),
    }),
  };
}

test('dos sesiones web conservan permisos independientes en páginas, archivos y enlaces', async () => {
  const {db, env, setMemberRevoked} = createChannelWorkspace();
  const owner = await login(env, 'owner-code', OWNER);
  const member = await login(env, 'member-code', MEMBER);
  const initialCheck = await member.checkChannel();
  assert.equal(initialCheck.status, 200);
  assert.equal(await initialCheck.text(), '');
  assert.match(initialCheck.headers.get('cache-control'), /no-store/);
  for (const channel of [PRIVATE_CHANNEL, THREAD]) {
    assert.equal((await openChannel(owner.browser, channel)).status, 200);
    assert.equal((await openChannel(member.browser, channel)).status, 403);
  }
  const date = '2026-01-15';
  const time = `${date}T12:00:00.000Z`;
  const histories = [];
  for (const archived of [false, true]) {
    const suffix = archived ? 'archived' : 'active';
    for (const index of [1, 2]) {
      const id = `${suffix}-${index}`;
      insertDocument(db, {id, title: id, archivedAt: archived ? time : null});
      db.run(`INSERT INTO planner_sessions
        (id, guild_id, channel_id, title, date, start_time, target_duration, blocks_json, status, created_at, created_by, updated_at, updated_by)
        VALUES (?, ?, ?, ?, ?, '12:00', 30, '[]', ?, ?, ?, ?, ?)`,
      id, GUILD, CHANNEL, id, date, archived ? 'archived' : 'scheduled', time, OWNER, time, OWNER);
    }
    for (const [base, key] of [['/api/docs', 'documents'], ['/api/planner/sessions', 'sessions']]) {
      const params = new URLSearchParams({limit: '1', archived: String(Number(archived))});
      if (key === 'documents') params.set('space', 'channel');
      const path = `${base}?${params}`;
      const next = async account => {
        const response = await account.read(path);
        assert.equal(response.status, 200);
        const page = await response.json();
        assert.deepEqual(page[key].map(item => item.id), [`${suffix}-2`]);
        assert.ok(page.nextCursor);
        return `${path}&cursor=${encodeURIComponent(page.nextCursor)}`;
      };
      histories.push({ownerPage: await next(owner), memberPage: await next(member), key, expected: `${suffix}-1`});
    }
  }
  setMemberRevoked(true);
  assert.equal((await member.checkChannel()).status, 403);
  assert.equal((await owner.checkChannel()).status, 200);
  assert.equal((await openChannel(member.browser, CHANNEL)).status, 403);
  for (const {ownerPage, memberPage, key, expected} of histories) {
    assert.equal((await member.read(memberPage)).status, 403);
    const response = await owner.read(ownerPage);
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json())[key].map(item => item.id), [expected]);
  }
  const direct = ['/api/docs/archived-1', '/api/planner/sessions/archived-1?fresh=1'];
  for (const path of direct) {
    assert.equal((await member.read(path)).status, 403);
    assert.equal((await owner.read(path)).status, 200);
  }
  for (const path of ['/api/docs/active-1', '/api/planner/sessions/active-1']) {
    assert.equal((await member.rename(path, 'Cambio pendiente del miembro')).status, 403);
    assert.equal((await owner.rename(path, 'Confirmado por su autor')).status, 200);
  }
  setMemberRevoked(false);
  assert.equal((await member.checkChannel()).status, 200);
  assert.equal((await openChannel(member.browser, CHANNEL)).status, 200);
  for (const path of ['/api/docs/active-1', '/api/planner/sessions/active-1?fresh=1']) {
    const restored = await member.read(path);
    assert.equal(restored.status, 200);
    assert.equal((await restored.json()).title, 'Confirmado por su autor');
  }
  assert.equal((await owner.browser.fetch('/api/web/logout', {method: 'POST'})).status, 200);
  assert.equal((await owner.read(direct[0])).status, 401);
  assert.equal((await owner.checkChannel()).status, 401);
  assert.equal((await (await member.browser.fetch('/api/web/session')).json()).user.id, MEMBER);
});
