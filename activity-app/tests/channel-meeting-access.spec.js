import {expect, test} from '@playwright/test';
import {CHANNEL, GUILD, USER} from '../../test/helpers/sqlite-d1.js';
import {channelUrl, createChannelTest} from './support/channel-access.js';

function seedMeeting(db, id, title) {
  const stamp = '2026-01-15T12:00:00.000Z';
  db.run(`INSERT INTO planner_sessions
    (id, guild_id, channel_id, title, date, start_time, target_duration, blocks_json,
     created_at, created_by, updated_at, updated_by)
    VALUES (?, ?, ?, ?, '2026-01-15', '12:00', 30, '[]', ?, ?, ?, ?)`,
  id, GUILD, CHANNEL, title, stamp, USER, stamp, USER);
}

function meetingLink(id) {
  return channelUrl + '&document=planner-session:' + id;
}

async function editTitle(page, title) {
  await page.getByRole('button', {name: 'Editar reunión', exact: true}).click();
  await page.getByRole('textbox', {name: 'Nombre de la reunión'}).fill(title);
}

test('una reunión pendiente se oculta al perder acceso y se sincroniza al recuperarlo mientras la otra cuenta sigue editando', async ({browser}) => {
  const {db, owner, member, setMemberRevoked, close} = await createChannelTest(browser);
  const memberId = 'reunion-del-miembro';
  const ownerId = 'reunion-del-organizador';
  const original = 'Plan de enero';
  const pending = 'Plan revisado por la segunda cuenta';
  const confirmed = 'Seguimiento revisado por la primera cuenta';
  const storedTitle = id => db.row('SELECT title FROM planner_sessions WHERE id = ?', id).title;
  try {
    seedMeeting(db, memberId, original);
    seedMeeting(db, ownerId, 'Seguimiento de enero');
    let holdMemberWrites = true;
    const memberPath = '/api/planner/sessions/' + memberId;
    await member.route(url => url.pathname === memberPath, route => {
      if (holdMemberWrites && route.request().method() === 'PATCH') {
        return route.fulfill({status: 503, json: {error: 'unavailable'}});
      }
      return route.fallback();
    });
    await member.goto(meetingLink(memberId));
    await expect(member.getByRole('heading', {name: original, exact: true})).toBeVisible();
    const failedSave = member.waitForResponse(response =>
      new URL(response.url()).pathname === memberPath && response.request().method() === 'PATCH' && response.status() === 503);
    await editTitle(member, pending);
    await failedSave;
    expect(storedTitle(memberId)).toBe(original);

    setMemberRevoked(true);
    holdMemberWrites = false;
    await member.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    await expect(member.getByText('Ya no tienes acceso a este canal de Discord.')).toBeVisible();
    await expect(member.getByRole('textbox', {name: 'Nombre de la reunión'})).toHaveCount(0);
    await expect(member.getByText(original, {exact: true})).toHaveCount(0);
    await expect(member.getByText(pending, {exact: true})).toHaveCount(0);

    await owner.goto(meetingLink(ownerId));
    await editTitle(owner, confirmed);
    await expect.poll(() => storedTitle(ownerId)).toBe(confirmed);
    expect(storedTitle(memberId)).toBe(original);

    setMemberRevoked(false);
    await member.getByRole('button', {name: 'Reintentar', exact: true}).click();
    await expect(member.getByRole('heading', {name: pending, exact: true})).toBeVisible();
    await expect.poll(() => storedTitle(memberId)).toBe(pending);
    await owner.goto(meetingLink(memberId));
    await expect(owner.getByRole('heading', {name: pending, exact: true})).toBeVisible();
    expect(storedTitle(ownerId)).toBe(confirmed);
  } finally {
    await close();
  }
});
