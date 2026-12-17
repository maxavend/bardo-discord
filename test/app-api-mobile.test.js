// Bardo para iPhone: cliente OAuth de primera parte con esquema propio
// (bardo://oauth/callback) y versión mínima de la app móvil.
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/worker.js';
import {pkceChallenge, randomToken} from '../src/web-auth.js';
import {cleanupWebAndMcp} from '../src/web-db.js';
import {WEB_ORIGIN, createBrowser, createWebEnv} from './helpers/web-fixtures.js';

const CLIENT_ID = 'bardo_mobile';
const REDIRECT_URI = 'bardo://oauth/callback';
const APP_SCOPES = 'bardo:read bardo:write bardo:share bardo:app';

let nextAddress = 0;
function appFetch(env) {
  nextAddress += 1;
  const address = `198.51.100.${nextAddress}`;
  return (path, init = {}) => worker.fetch(new Request(new URL(path, WEB_ORIGIN), {
    ...init,
    headers: {'cf-connecting-ip': address, ...(init.headers || {})},
  }), env);
}

const form = values => ({
  method: 'POST',
  headers: {'Content-Type': 'application/x-www-form-urlencoded'},
  body: new URLSearchParams(values).toString(),
});
const bearer = token => ({headers: {Authorization: `Bearer ${token}`}});

function authorizePath({redirectUri = REDIRECT_URI, challenge, state = 'estado-movil'}) {
  return `/oauth/authorize?${new URLSearchParams({
    client_id: CLIENT_ID,
    response_type: 'code',
    redirect_uri: redirectUri,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    scope: APP_SCOPES,
    state,
  })}`;
}

test('la app de iPhone inicia sesión y vuelve por bardo://oauth/callback', async () => {
  const context = createWebEnv();
  const browser = createBrowser(worker, context.env);
  const verifier = randomToken(48);
  const path = authorizePath({challenge: await pkceChallenge(verifier)});
  let page = await browser.fetch(path);
  if (page.status === 302) {
    await browser.login(path);
    page = await browser.fetch(path);
  }
  assert.equal(page.status, 200);
  const html = await page.text();
  assert.match(html, /Continuar en Bardo para iPhone/);
  assert.match(html, /Si no abriste la app en este teléfono/);
  assert.ok(!html.includes('este equipo'), 'la confirmación habla del teléfono, no del equipo');
  assert.ok(!html.includes('type="checkbox"'), 'una app de Bardo no pide permisos sueltos');

  const consent = html.match(/name="consent" value="([^"]+)"/)[1];
  const answer = await browser.fetch('/oauth/authorize', form({consent, decision: 'allow'}));
  assert.equal(answer.status, 303);
  const location = new URL(answer.headers.get('location'));
  assert.equal(`${location.protocol}//${location.host}${location.pathname}`, REDIRECT_URI);
  assert.equal(location.searchParams.get('state'), 'estado-movil');
  assert.equal(location.searchParams.get('iss'), WEB_ORIGIN);

  const fetchApp = appFetch(context.env);
  const tokenResponse = await fetchApp('/oauth/token', form({
    grant_type: 'authorization_code',
    code: location.searchParams.get('code'),
    client_id: CLIENT_ID,
    redirect_uri: REDIRECT_URI,
    code_verifier: verifier,
  }));
  assert.equal(tokenResponse.status, 200);
  const tokens = await tokenResponse.json();
  assert.equal(tokens.scope, APP_SCOPES);
  const me = await fetchApp('/api/app/me', bearer(tokens.access_token));
  assert.equal(me.status, 200);
  assert.ok((await me.json()).user?.id);

  // Espacios de cuenta sin cookie y sin abrir un canal.
  const spaces = '/api/app/private-spaces';
  assert.equal((await fetchApp(spaces)).status, 401);
  const auth = bearer(tokens.access_token);
  const directory = await fetchApp(spaces, auth);
  assert.equal(directory.status, 200);
  assert.equal((await directory.json()).spaces[0].id, 'personal');
  const send = (path, method, value) => fetchApp(path, {
    ...auth, method, body: JSON.stringify(value),
    headers: {...auth.headers, 'content-type': 'application/json'},
  });
  const created = await send(spaces, 'POST', {name: 'Equipo de diseño'});
  assert.equal(created.status, 201);
  const documents = spaces + '/' + (await created.json()).space.id + '/documents';
  const saved = await send(documents, 'POST', {title: 'Minuta', markdown: 'Acuerdos'});
  assert.equal(saved.status, 201);
  const doc = (await saved.json()).document;
  const resource = documents + '/' + doc.id;
  const edit = {...doc, baseUpdatedAt: doc.updatedAt, markdown: 'Versión nueva'};
  assert.equal((await send(resource, 'PATCH', edit)).status, 200);
  assert.equal((await send(resource, 'PATCH', edit)).status, 409);
  assert.equal((await (await fetchApp(resource, auth)).json()).document.markdown, edit.markdown);

  // Conexiones de IA con el mismo token (sin cookie ni comprobación de origen).
  const listed = await fetchApp('/api/app/connections', bearer(tokens.access_token));
  assert.equal(listed.status, 200);
  const {connections} = await listed.json();
  assert.ok(Array.isArray(connections));
  const missing = await fetchApp('/api/app/connections/no-existe', {method: 'DELETE', ...bearer(tokens.access_token)});
  assert.equal(missing.status, 404);
  const own = connections.find(connection => connection.firstParty);
  if (own) {
    const revoked = await fetchApp(`/api/app/connections/${own.id}`, {method: 'DELETE', ...bearer(tokens.access_token)});
    assert.equal(revoked.status, 200);
    assert.deepEqual(await revoked.json(), {ok: true});
    const after = await fetchApp('/api/app/me', bearer(tokens.access_token));
    assert.equal(after.status, 401, 'revocar la propia conexión cierra la sesión de la app');
  }
});

test('la app de iPhone no acepta otra dirección de vuelta', async () => {
  const context = createWebEnv();
  const browser = createBrowser(worker, context.env);
  const path = authorizePath({redirectUri: 'bardo://oauth/otra', challenge: await pkceChallenge(randomToken(48))});
  await browser.login(path);
  const page = await browser.fetch(path);
  assert.equal(page.status, 400);
});

test('la versión pública incluye la versión mínima y la última de la app móvil', async () => {
  const defaults = await (await appFetch(createWebEnv().env)('/api/app/version')).json();
  assert.equal(defaults.minMobileVersion, '0.1.0');
  assert.equal(defaults.latestMobileVersion, null);
  assert.equal(defaults.minDesktopVersion, '0.1.0', 'los campos de escritorio no cambian');

  const context = createWebEnv({}, {MOBILE_MIN_VERSION: '0.3.0', MOBILE_LATEST_VERSION: '0.4.1'});
  const version = await (await appFetch(context.env)('/api/app/version')).json();
  assert.equal(version.minMobileVersion, '0.3.0');
  assert.equal(version.latestMobileVersion, '0.4.1');
  await cleanupWebAndMcp(context.db, new Date(Date.now() + 365 * 24 * 60 * 60 * 1000));
  assert.ok(context.db.row("SELECT client_id FROM mcp_clients WHERE client_id = 'bardo_mobile'"), 'la limpieza diaria conserva el cliente móvil');
});
