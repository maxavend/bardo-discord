import {test, expect} from '@playwright/test';
import {fetchWebAppHtml} from '../../src/web-auth.js';

async function openConnections(page, readConnections = () => []) {
  await page.route(url => url.pathname === '/', async route => {
    const response = await route.fetch();
    const html = await fetchWebAppHtml(new Request(route.request().url()), {
      ASSETS: {fetch: async () => new Response(await response.text(), {headers: {'Content-Type': 'text/html'}})},
    });
    await route.fulfill({response, body: await html.text()});
  });
  await page.route('**/api/web/session', route => route.fulfill({json: {
    user: {id: 'qa-setup', username: 'Luz', global_name: 'Luz', avatar: null},
  }}));
  await page.route('**/api/web/channels', route => route.fulfill({json: {guilds: [], truncated: false}}));
  await page.route('**/api/web/connections', route => route.fulfill({json: {connections: readConnections()}}));
  await page.goto('/');
  await page.getByRole('button', {name: 'Tu perfil y ajustes, Luz'}).click();
  await page.getByRole('menuitem', {name: 'Conexiones de IA'}).click();
  return page.getByRole('dialog', {name: 'Conexiones de IA'});
}

async function trackClipboard(page, {blocked = false} = {}) {
  const writes = [];
  await page.exposeFunction('recordClipboardWrite', text => { writes.push(text); });
  await page.addInitScript(blocked => {
    Object.defineProperty(navigator, 'clipboard', {configurable: true, value: {
      writeText: async text => {
        if (blocked) throw new DOMException('Clipboard disabled', 'NotAllowedError');
        await window.recordClipboardWrite(text);
      },
    }});
    if (blocked) document.execCommand = () => false;
  }, blocked);
  return writes;
}

test('copia el prompt del agente elegido y los valores de configuración manual de esta instalación', async ({page}) => {
  const writes = await trackClipboard(page);
  const dialog = await openConnections(page);
  const endpoint = new URL('/mcp', page.url()).href;
  const copyPrompt = dialog.getByRole('button', {name: /copiar prompt/i});
  async function copy(button) {
    const next = writes.length + 1;
    await button.click();
    await expect.poll(() => writes.length).toBe(next);
    return writes.at(-1);
  }

  const manual = dialog.getByText('Configuración manual', {exact: true});
  await manual.click();
  expect(await copy(dialog.getByRole('button', {name: /copiar comandos/i}))).toBe(`codex mcp add bardo --url ${endpoint}`);
  await expect(dialog.getByText('codex mcp login bardo', {exact: true})).toBeVisible();
  await manual.click();

  for (const [client, command] of [['Codex', 'codex mcp add'], ['Claude Code', 'claude mcp add']]) {
    const choice = dialog.getByRole('radio', {name: client, exact: true});
    await choice.check();
    await expect(choice).toBeChecked();
    const prompt = await copy(copyPrompt);
    expect(prompt).toContain(endpoint);
    expect(prompt).toContain(command);
    expect(prompt).toContain('connection_status');
  }

  await manual.click();
  const commands = await copy(dialog.getByRole('button', {name: /copiar comandos/i}));
  expect(commands).toContain('claude mcp add');
  expect(commands).toContain(endpoint);
  expect(await copy(dialog.getByRole('button', {name: /copiar url/i}))).toBe(endpoint);

  const generic = dialog.getByRole('radio', {name: 'Otro cliente', exact: true});
  await dialog.getByRole('radio', {name: 'Claude Code', exact: true}).press('ArrowRight');
  await expect(generic).toBeChecked();
  const genericPrompt = await copy(copyPrompt);
  expect(genericPrompt).toContain(endpoint);
  expect(genericPrompt).toContain('connection_status');
  expect(genericPrompt).not.toMatch(/(?:claude|codex) mcp add/);
});

test('si el navegador bloquea la copia, deja el prompt completo disponible para copiarlo a mano', async ({page}) => {
  const writes = await trackClipboard(page, {blocked: true});
  const dialog = await openConnections(page);
  await expect(dialog.getByRole('radio', {name: 'Codex', exact: true})).toBeChecked();
  await dialog.getByRole('button', {name: /copiar prompt/i}).click();
  const fallback = dialog.getByRole('textbox', {name: 'Prompt para mi agente'});
  await expect(fallback).toBeVisible();
  await expect(fallback).toBeFocused();
  const prompt = await fallback.inputValue();
  expect(prompt).toContain(new URL('/mcp', page.url()).href);
  expect(prompt).toContain('codex mcp add');
  expect(prompt).toContain('connection_status');
  expect(await fallback.evaluate(field => field.value.slice(field.selectionStart, field.selectionEnd))).toBe(prompt);
  expect(writes).toHaveLength(0);
});

test('actualizar las conexiones muestra el permiso de escritorio concedido desde otra ventana', async ({page}) => {
  const connections = [];
  const dialog = await openConnections(page, () => connections);
  await expect(dialog).toContainText('ninguna herramienta');
  connections.push({id: 'qa-desktop', clientName: 'Aplicación de ensayo', scopes: ['bardo:app']});
  await dialog.getByRole('button', {name: 'Actualizar conexiones'}).click();
  const row = dialog.getByRole('listitem').filter({hasText: 'Aplicación de ensayo'});
  await expect(row).toContainText(/escritorio/i);
  await expect(row).not.toContainText('bardo:app');
  await expect(row.getByRole('button', {name: 'Revocar Aplicación de ensayo'})).toBeVisible();
});
