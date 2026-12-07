import test from 'node:test';
import assert from 'node:assert/strict';
import {civilMeetingTime, discordMeetingTimestamp, meetingTimeLabel, resolveMeetingTime} from '../src/meeting-time.js';
import {handlePlannerApi} from '../src/planner-api.js';
import {channelSettingsStatement, saveGuildSettings} from '../src/settings-db.js';
import {CHANNEL, GUILD, authHeaders, createEnv, createTestDb, insertSession} from './helpers/sqlite-d1.js';
import {createCleanPlannerSession, generateDiscordAnnouncement, toPlannerEvent} from '../activity-app/src/planner/planner-store.js';
import {minutesUntilMeeting} from '../activity-app/src/planner/session-assistant-engine.js';
import {durationUntil, getPlannedSchedule} from '../activity-app/src/planner/time-engine.js';
import {focusMeeting, meetingStart, meetingWhen} from '../activity-app/src/home-model.js';

const santiago = 'America/Santiago';
const madrid = 'Europe/Madrid';

test('Santiago y Madrid ven el mismo instante en verano e invierno y al cruzar la medianoche', () => {
  for (const [date, utc, local] of [
    ['2026-01-10', '2026-01-11T01:30:00.000Z', '02:30'],
    ['2026-07-10', '2026-07-11T02:30:00.000Z', '04:30'],
  ]) {
    const clock = {date, startTime: '22:30', ...resolveMeetingTime(date, '22:30', santiago)};
    assert.equal(clock.scheduledAt, utc);
    assert.deepEqual(civilMeetingTime(utc, madrid), {date: utc.slice(0, 10), startTime: local});
    assert.match(meetingTimeLabel(clock, {viewerZone: madrid}), new RegExp(`22:30 Santiago · ${local} Madrid \\(11`));
    assert.equal(meetingTimeLabel(clock, {viewerZone: santiago}), '22:30 Santiago');
    assert.match(meetingTimeLabel(clock, {viewerZone: madrid, spaceZone: 'America/Lima'}), /Espacio: .*Lima.*Madrid/);
    const now = Date.parse(utc) - 12 * 60_000;
    assert.equal(focusMeeting([clock], now), clock);
    assert.equal(minutesUntilMeeting(clock, now), 12);
    assert.match(meetingWhen(clock, now), /En 12 min · 22:30 Santiago/);
    assert.ok(generateDiscordAnnouncement(clock).includes(discordMeetingTimestamp(clock)));
  }
});

test('los saltos y las horas repetidas en ambos países no se normalizan silenciosamente', () => {
  for (const [zone, gapDate, gapClock, foldDate, foldClock, first, second] of [
    [santiago, '2026-09-06', '00:30', '2026-04-04', '23:30', '2026-04-05T02:30:00.000Z', '2026-04-05T03:30:00.000Z'],
    [madrid, '2026-03-29', '02:30', '2026-10-25', '02:30', '2026-10-25T00:30:00.000Z', '2026-10-25T01:30:00.000Z'],
  ]) {
    assert.match(resolveMeetingTime(gapDate, gapClock, zone).error, /no existen/);
    assert.deepEqual(resolveMeetingTime(foldDate, foldClock, zone).instants, [first, second]);
    assert.equal(resolveMeetingTime(foldDate, foldClock, zone, second.replace('.000', '')).scheduledAt, second);
    const meeting = {timeZone: zone, scheduledAt: first, startTime: foldClock, date: foldDate, targetDuration: 60};
    assert.equal(getPlannedSchedule(meeting).plannedEnd, foldClock, 'una hora real termina en la segunda ocurrencia');
    assert.equal(durationUntil(foldClock, foldClock, meeting), 60);
    const slot = createCleanPlannerSession({now: new Date(Date.parse(second) - 5 * 60_000), timeZone: zone});
    assert.equal(slot.scheduledAt, second, 'la siguiente media hora nunca retrocede a la primera ocurrencia');
  }
  assert.ok(resolveMeetingTime('2026-02-30', '10:00', santiago).error);
  assert.ok(resolveMeetingTime('2026-01-10', '24:00', madrid).error);
  assert.ok(resolveMeetingTime('2026-01-10', '10:00', '+04:00').error);
});

test('el término nocturno se valida en la fecha en que ocurre el cambio de hora de Santiago', () => {
  function duration(date, endTime) {
    const startTime = '23:30';
    const meeting = {date, startTime, ...resolveMeetingTime(date, startTime, santiago)};
    return durationUntil(startTime, endTime, meeting);
  }
  assert.equal(duration('2026-09-06', '00:30'), 60, 'el lunes 7 sí tiene 00:30');
  assert.equal(duration('2026-09-05', '00:30'), null, 'el domingo 6 salta de 23:59 a 01:00');
  assert.equal(duration('2026-09-05', '01:30'), 60, 'la duración mide minutos reales a través del salto');
});

test('API y D1 congelan la zona por reunión y conservan las antiguas hasta su confirmación', async () => {
  const db = createTestDb();
  await insertSession(db);
  const env = createEnv(db);
  async function api(method, body, id = '') {
    const request = new Request('https://example.com/api/planner/sessions' + (id ? '/' + id : ''), {
      method, headers: authHeaders(), body: body && JSON.stringify(body),
    });
    const result = await handlePlannerApi(request, new URL(request.url), env);
    return {status: result.status, data: await result.json()};
  }
  await saveGuildSettings(db, GUILD, {timeZone: madrid}, 'user');
  await channelSettingsStatement(db, GUILD, CHANNEL, {timeZone: santiago}, 'user').run();
  const created = await api('POST', {date: '2026-07-10', startTime: '22:30'});
  const meeting = created.data.session;
  assert.equal(created.status, 201);
  assert.equal(meeting.timeZone, santiago);
  assert.equal(meeting.scheduledAt, '2026-07-11T02:30:00.000Z');
  await channelSettingsStatement(db, GUILD, CHANNEL, {timeZone: null}, 'user').run();
  const renamed = await api('PATCH', {title: 'Mismo inicio'}, meeting.id);
  assert.equal(renamed.data.session.scheduledAt, meeting.scheduledAt);
  assert.equal(renamed.data.session.timeZone, santiago);
  const rescheduled = await api('PATCH', {date: '2026-01-10'}, meeting.id);
  assert.equal(rescheduled.data.session.scheduledAt, '2026-01-11T01:30:00.000Z');
  for (const body of [
    {date: '2026-09-06', startTime: '00:15'},
    {timeZone: 'No/Existe'},
    {scheduledAt: '2026-01-10T10:00:00Z'},
  ]) assert.equal((await api('PATCH', body, meeting.id)).status, 422);
  assert.equal((await api('GET', null, meeting.id)).data.scheduledAt, rescheduled.data.session.scheduledAt);

  // Exactly the nullable columns left by migration 0022 on an existing row.
  await db.prepare('UPDATE planner_sessions SET time_zone=NULL, scheduled_at=NULL WHERE id=?').bind(meeting.id).run();
  const before = (await api('PATCH', {title: 'Solo texto', date: '2026-01-10', startTime: '22:30'}, meeting.id)).data.session;
  assert.equal(before.timeZone, null);
  assert.equal(meetingStart(toPlannerEvent(before)), null);
  assert.match(meetingWhen(before), /22:30 · zona sin confirmar/);
  assert.ok(Number.isNaN(minutesUntilMeeting(before)));
  assert.equal(discordMeetingTimestamp(before), '');
  const confirmed = await api('PATCH', {timeZone: madrid}, meeting.id);
  assert.equal(confirmed.data.session.scheduledAt, '2026-01-10T21:30:00.000Z');
  const later = await api('PATCH', {date: '2026-10-25', startTime: '02:30', scheduledAt: '2026-10-25T01:30:00Z'}, meeting.id);
  assert.equal(later.data.session.scheduledAt, '2026-10-25T01:30:00.000Z');
});
