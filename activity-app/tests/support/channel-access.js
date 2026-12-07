import assert from 'node:assert/strict';
import {test} from '@playwright/test';
import worker from '../../../src/worker.js';
import {fetchWebAppHtml} from '../../../src/web-auth.js';
import {CHANNEL, GUILD} from '../../../test/helpers/sqlite-d1.js';
import {MEMBER, OWNER, createChannelWorkspace} from '../../../test/helpers/channel-workspace.js';
import {WEB_ORIGIN, createBrowser} from '../../../test/helpers/web-fixtures.js';

export const channelUrl = `/?guild=${GUILD}&channel=${CHANNEL}`;

export async function routeToWorker(page, browser) {
  await page.route(url => url.pathname === '/', async route => {
    const html = await route.fetch();
    const marked = await fetchWebAppHtml(new Request(WEB_ORIGIN), {
      ASSETS: {fetch: async () => new Response(await html.text(), {headers: {'content-type': 'text/html'}})},
    });
    await route.fulfill({response: html, body: await marked.text()});
  });
  await page.route('**/api/**', async route => {
    const request = route.request();
    const url = new URL(request.url());
    const response = await browser.fetch(url.pathname + url.search, {
      method: request.method(), headers: await request.allHeaders(), body: request.postData() ?? undefined,
    });
    await route.fulfill({status: response.status, headers: Object.fromEntries(response.headers), body: Buffer.from(await response.arrayBuffer())});
  });
}

export async function createChannelTest(browser) {
  const {db, env, setMemberRevoked} = createChannelWorkspace();
  const contexts = [];
  const close = () => Promise.all(contexts.map(context => context.close()));
  async function openAccount(code, expectedUser) {
    const session = createBrowser(worker, env);
    await session.login('/', code);
    const login = await session.fetch('/api/web/session');
    assert.equal((await login.json()).user.id, expectedUser);
    const {baseURL, viewport, isMobile, hasTouch, colorScheme} = test.info().project.use;
    const context = await browser.newContext({baseURL, viewport, isMobile, hasTouch, colorScheme});
    contexts.push(context);
    const page = await context.newPage();
    await routeToWorker(page, session);
    return page;
  }
  try {
    const owner = await openAccount('owner-code', OWNER);
    const member = await openAccount('member-code', MEMBER);
    return {db, owner, member, setMemberRevoked, close};
  } catch (error) {
    await close();
    throw error;
  }
}
