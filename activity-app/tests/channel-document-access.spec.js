import {test, expect} from '@playwright/test';
import {insertDocument} from '../../test/helpers/sqlite-d1.js';
import {channelUrl, createChannelTest} from './support/channel-access.js';

async function editBody(page, text) {
  await page.getByRole('button', {name: 'Editar', exact: true}).click();
  await page.locator('.editable-body').fill(text);
  await page.getByRole('button', {name: 'Listo', exact: true}).click();
  await expect(page.locator('.doc-body')).toContainText(text);
}

test('el documento pendiente del miembro se oculta al revocar el canal y se sincroniza al restituirlo', async ({browser}) => {
  const {db, owner, member, setMemberRevoked, close} = await createChannelTest(browser);
  try {
    const draft = {id: 'ensayo-miembro', title: 'Minuta del miembro'};
    const other = {id: 'ensayo-titular', title: 'Notas de la otra cuenta'};
    const memberChange = 'Aporte pendiente de la segunda cuenta.';
    const ownerChange = 'Edición confirmada mientras el permiso estaba retirado.';
    insertDocument(db, draft);
    insertDocument(db, other);
    const savedBody = id => db.row('SELECT original_markdown FROM documents WHERE id = ?', id).original_markdown;
    const direct = channelUrl + '&document=' + draft.id;
    await member.goto(channelUrl + '#docs');
    await member.locator('.doc-row-main').filter({hasText: draft.title}).click();
    await expect(member.getByRole('heading', {name: draft.title})).toBeVisible();

    let disconnected = true;
    let blockedWrites = 0;
    await member.route('**/api/docs/' + draft.id, route => {
      if (disconnected && route.request().method() === 'PATCH') {
        blockedWrites++;
        return route.abort('internetdisconnected');
      }
      return route.fallback();
    });
    await editBody(member, memberChange);
    await expect.poll(() => blockedWrites).toBeGreaterThan(0);
    expect(savedBody(draft.id)).not.toContain(memberChange);
    // La fila local aparece antes de la respuesta de la biblioteca. Revocar
    // durante esa petición oculta el buscador antes de probar el 403 de Minuta.
    const listReady = member.waitForResponse(response => {
      const url = new URL(response.url());
      return url.pathname === '/api/docs' && url.searchParams.get('space') === 'channel'
        && !url.searchParams.has('q');
    });
    await member.evaluate(() => { location.hash = 'docs'; });
    expect((await listReady).status()).toBe(200);
    await expect(member.locator('.doc-row-main').filter({hasText: draft.title})).toBeVisible();

    setMemberRevoked(true);
    const listDenied = member.waitForResponse(response => {
      const url = new URL(response.url());
      return url.pathname === '/api/docs' && url.searchParams.get('space') === 'channel'
        && url.searchParams.get('q') === 'Minuta';
    });
    await member.getByLabel('Buscar documentos', {exact: true}).fill('Minuta');
    expect((await listDenied).status()).toBe(403);
    await expect(member.getByText('Ya no tienes acceso a este canal de Discord.')).toBeVisible();
    await expect(member.getByText(draft.title, {exact: true})).toHaveCount(0);
    await expect(member.getByText(memberChange, {exact: true})).toHaveCount(0);
    const writeDenied = member.waitForResponse(response =>
      new URL(response.url()).pathname === '/api/docs/' + draft.id && response.request().method() === 'PATCH');
    disconnected = false;
    await member.evaluate(() => window.dispatchEvent(new Event('online')));
    expect((await writeDenied).status()).toBe(403);

    const denied = member.waitForResponse(response => new URL(response.url()).pathname === '/api/web/channel-session');
    await member.goto(direct);
    expect((await denied).status()).toBe(403);
    await expect(member.getByRole('heading', {name: 'Mis servidores'})).toBeVisible();
    await expect(member.getByText(draft.title, {exact: true})).toHaveCount(0);
    await expect(member.getByText(memberChange, {exact: true})).toHaveCount(0);

    await owner.goto(channelUrl + '&document=' + other.id);
    await editBody(owner, ownerChange);
    await expect.poll(() => savedBody(other.id)).toContain(ownerChange);
    expect(savedBody(draft.id)).not.toContain(memberChange);

    setMemberRevoked(false);
    await member.goto(direct);
    await expect(member.getByRole('heading', {name: draft.title})).toBeVisible();
    await expect(member.locator('.doc-body')).toContainText(memberChange);
    await expect.poll(() => savedBody(draft.id)).toContain(memberChange);
    await owner.goto(direct);
    await expect(owner.locator('.doc-body')).toContainText(memberChange);
    await owner.reload();
    await expect(owner.locator('.doc-body')).toContainText(memberChange);
  } finally {
    await close();
  }
});

test('un lector abierto retira el documento al caducar la comprobación periódica del canal', async ({browser}) => {
  const {db, member, setMemberRevoked, close} = await createChannelTest(browser);
  try {
    const id = 'permiso-en-lector';
    const title = 'Documento en lectura';
    const body = 'Contenido visible antes de la revocación.';
    insertDocument(db, {id, title, markdown: '# ' + title + '\n\n' + body});
    await member.clock.install();
    await member.goto(channelUrl + '&document=' + id);
    await expect(member.getByRole('heading', {name: title, exact: true})).toBeVisible();
    await expect(member.locator('.doc-body')).toContainText(body);

    setMemberRevoked(true);
    const rechecked = member.waitForResponse(response =>
      new URL(response.url()).pathname === '/api/discord/channel-context' && response.request().method() === 'HEAD'
        && response.status() === 403);
    await member.clock.fastForward(60_001);
    expect((await rechecked).status()).toBe(403);
    await expect(member.getByText('Ya no tienes acceso a este canal de Discord.')).toBeVisible();
    await expect(member.getByText(title, {exact: true})).toHaveCount(0);
    await expect(member.getByText(body, {exact: true})).toHaveCount(0);
  } finally {
    await close();
  }
});
