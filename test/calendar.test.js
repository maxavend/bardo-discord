import test from 'node:test';
import assert from 'node:assert/strict';
import {availableSlots, calendarMeeting, compactMonthTitle, meetingIcs, overlappingMeetings} from '../activity-app/src/planner/calendar-model.js';
import {handlePlannerApi} from '../src/planner-api.js';
import {authHeaders, createEnv, createTestDb, insertSession} from './helpers/sqlite-d1.js';

test('el encabezado compacto conserva el año y usa tres letras con punto', () => {
  assert.equal(compactMonthTitle('2026-08-31'), 'Ago. 2026');
  assert.equal(compactMonthTitle('2026-09-01'), 'Sep. 2026');
  assert.equal(compactMonthTitle('2026-12-31'), 'Dic. 2026');
  assert.equal(compactMonthTitle('2027-01-01'), 'Ene. 2027');
});

test('el calendario respeta el instante y la duración real, sin asignar zona a reuniones antiguas', () => {
  const item = calendarMeeting({id: 'one', scheduledAt: '2026-01-02T01:30:00Z', targetDuration: 30,
    blocks: [{durationMinutes: 100}], title: 'Revisión, diseño; ' + '🌎'.repeat(34) + '\nEND:VEVENT'}, 'America/Santiago');
  assert.equal(item.date, '2026-01-01');
  assert.equal(item.startTime, '22:30');
  assert.equal(item.end, '2026-01-02T03:10:00.000Z');
  assert.equal(calendarMeeting({scheduledAt: null}, 'UTC'), null);
  const file = meetingIcs(item);
  assert.match(file, /DTEND:20260102T031000Z/);
  assert.equal(file.split('\r\n').filter(line => line === 'END:VEVENT').length, 1);
  assert.ok(file.split('\r\n').every(line => Buffer.byteLength(line) <= 75));
});

test('horarios del canal excluyen cruces, no cuentan el propio evento ni los límites contiguos', () => {
  const item = calendarMeeting({id: 'one', scheduledAt: '2026-01-02T10:00:00Z', targetDuration: 60}, 'UTC');
  assert.equal(overlappingMeetings([item], item.id, item.start, 60).length, 0);
  const slots = availableSlots([item], null, '2026-01-02', 'UTC', 60, 0);
  assert.deepEqual(slots.slice(0, 2), ['09:00', '11:00']);
  assert.equal(slots.at(-1), '17:00');
});

test('el rango paginado incluye sesiones que cruzan medianoche y excluye las archivadas', async () => {
  const db = createTestDb();
  await insertSession(db);
  const env = createEnv(db);
  async function api(path, method = 'GET', body) {
    const req = new Request('https://example.com/api/planner/sessions' + path, {
      method, headers: authHeaders(), body: body && JSON.stringify(body),
    });
    const response = await handlePlannerApi(req, new URL(req.url), env);
    return {status: response.status, data: await response.json()};
  }
  const create = (id, date, startTime) => api('', 'POST', {id, date, startTime,
    timeZone: 'UTC', targetDuration: 10, blocks: [{durationMinutes: 60, title: 'Contenido privado'}]});
  await create('cross', '2026-01-01', '23:30');
  await create('inside', '2026-01-02', '12:00');
  await create('before', '2026-01-01', '23:00');
  await create('after', '2026-01-03', '00:00');
  const archive = await create('archive', '2026-01-02', '10:00');
  await api('/archive', 'DELETE');
  assert.equal((await api('/archive', 'PATCH', {reschedule: true, startTime: '11:00',
    baseUpdatedAt: archive.data.updatedAt})).status, 409);
  const range = '?from=2026-01-02&until=2026-01-03&limit=1';
  const {data} = await api(range);
  assert.equal(data.sessions[0].id, 'inside');
  assert.equal(data.sessions[0].blocks, undefined);
  assert.equal(data.sessions[0].blocksMinutes, 60);
  const cursor = '&cursor=' + data.nextCursor;
  const next = await api(range + cursor);
  assert.equal(next.data.sessions[0].id, 'cross');
  assert.equal(next.data.nextCursor, null);
  assert.equal((await api('?from=2026-01-01&until=2026-01-03' + cursor)).status, 400);
  assert.equal((await api('?from=2026-01-01&until=2026-04-01')).status, 400);
});
