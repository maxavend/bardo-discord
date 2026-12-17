import {test, expect} from '@playwright/test';

// Pantallas previas al canal en la web. La API se simula: el flujo real de
// sesión y permisos se prueba contra el Worker en test/web-auth.test.js.

const USER = {id: '100', username: 'Maxi', global_name: 'Maxi', avatar: null};

const manyChannels = Array.from({length: 10}, (_, index) => ({
  id: String(300 + index),
  name: index === 4 ? 'un-canal-con-un-nombre-muy-largo-que-no-debe-romper-la-pantalla-en-telefonos' : `canal-${index}`,
  type: index === 9 ? 2 : 0,
  category: index % 2 ? 'Equipos' : null,
}));
const STUDIO = {id: '200', name: 'Estudio Bardo', icon: null, channels: manyChannels};
const LONG_SERVER = 'Comunidad de diseño y desarrollo con un nombre muy largo para comprobar la experiencia en teléfonos';

async function withAccount(page, guilds = [STUDIO]) {
  await asWebApp(page);
  await page.route('**/api/web/session', route => json(route, 200, {user: USER}));
  await page.route(url => url.pathname === '/api/web/channels', route => json(route, 200, {guilds, truncated: false}));
  await page.route('**/api/web/channel-content?*', route => {
    const guild = guilds.find(item => item.id === new URL(route.request().url()).searchParams.get('guild_id'));
    return guild ? json(route, 200, contentFor(guild)) : json(route, 403, {});
  });
}

function contentFor(guild, values = {}) {
  return {guildId: guild.id, channels: guild.channels.map(channel => ({
    id: channel.id, documents: 0, meetings: 0, tasks: 0, updatedAt: null, ...values[channel.id],
  }))};
}

function json(route, status, body) {
  return route.fulfill({status, contentType: 'application/json', body: JSON.stringify(body)});
}

/** El Worker marca el HTML solo en el dominio web; aquí se simula esa marca. */
async function asWebApp(page) {
  await page.route(url => url.pathname === '/', async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace('<head>', '<head><meta name="bardo-web" content="1">');
    await route.fulfill({response, body});
  });
}

async function expectNoHorizontalOverflow(page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test('la cabecera de escritorio reserva los controles del sistema y deja usar el perfil', async ({page}) => {
  await withChannel(page);
  await page.addInitScript(({user, guild}) => {
    localStorage.setItem('bardo.desktop.welcome.v1:' + user.id, '1');
    const platform = new URLSearchParams(location.search).get('platform') || 'darwin';
    window.bardoDesktop = {
      version: 1,
      titleBar: {version: 1, platform, ready: async () => {
        document.documentElement.dataset.bardoTitlebar = platform;
        return true;
      }},
      session: async () => ({signedIn: true, user}),
      api: async path => ({status: 200, body: path === 'channel-session'
        ? {bardo_token: 'test-web-token', guild_id: guild.id, channel_id: '300', user}
        : {guilds: [guild]}}),
      setTheme: async () => {},
      onCommand: () => () => {},
    };
  }, {user: USER, guild: STUDIO});
  for (const platform of ['darwin', 'win32']) {
    await page.goto('/?pick=1&platform=' + platform);
    const header = page.locator('.web-home-header');
    const profile = header.getByRole('button', {name: /Tu perfil y ajustes/});
    await expect(header).toHaveCSS('-webkit-app-region', 'drag');
    await expect(profile).toHaveCSS('-webkit-app-region', 'no-drag');
    const bounds = await profile.boundingBox();
    if (page.viewportSize().width > 600) {
      if (platform === 'darwin') expect((await header.getByRole('link', {name: /Bardo/}).boundingBox()).x).toBeGreaterThanOrEqual(84);
      else expect(bounds.x + bounds.width).toBeLessThanOrEqual(page.viewportSize().width - 144);
    } else {
      expect(bounds.y).toBeGreaterThanOrEqual(46);
    }
    await profile.click();
    await expect(page.getByRole('menu')).toBeVisible();
    await expect(header).toHaveCSS('-webkit-app-region', 'no-drag');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('menu')).toHaveCount(0);
    await page.evaluate(() => document.documentElement.toggleAttribute('data-bardo-fullscreen', true));
    await expect(header).not.toHaveCSS('-webkit-app-region', 'drag');
    await expectNoHorizontalOverflow(page);
  }
  await page.goto('/?guild=200&channel=300&platform=win32#docs');
  const header = page.locator('.doc-topbar');
  await expect(header).toHaveCSS('-webkit-app-region', 'drag');
  await expect(page.locator('.docs-page-header').getByRole('button', {name: 'Nuevo documento', exact: true})).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('sin sesión pide entrar con Discord y explica el error del login', async ({page}) => {
  await asWebApp(page);
  const workspaceRequests = [];
  page.on('request', request => {
    if (/\/assets\/(?:App|BardoEditor|PlannerModule|KanbanModule)\./.test(request.url())) workspaceRequests.push(request.url());
  });
  await page.route('**/api/web/session', route => json(route, 200, {user: null}));
  await page.goto('/?auth_error=cancelled');

  await expect(page.getByRole('heading', {name: 'Entra a Bardo'})).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('Cancelaste');
  await expect(page).toHaveURL(/\/$/);
  const signIn = page.getByRole('button', {name: 'Continuar con Discord'});
  await expect(signIn).toHaveAttribute('href', /^\/auth\/discord\?return_to=/);
  await expectNoHorizontalOverflow(page);
  expect(workspaceRequests).toEqual([]);
});

test('carga el directorio ligero y pide canales solo al elegir un servidor', async ({page}) => {
  await withAccount(page);
  const requested = [];
  await page.route(url => url.pathname === '/api/web/channels', route => {
    const params = new URL(route.request().url()).searchParams;
    requested.push(params.get('guild_id') || 'directory');
    return json(route, 200, {guilds: params.has('guild_id')
      ? [STUDIO] : [{...STUDIO, channels: null}], truncated: false});
  });
  await page.goto('/');
  const server = page.getByRole('link', {name: /Estudio Bardo/});
  await expect(server).toContainText('Ver canales');
  expect(requested).toEqual(['directory']);
  await server.click();
  await expect(page.getByRole('button', {name: /canal-0/})).toBeVisible();
  expect(requested).toEqual(['directory', '200']);
  await page.getByRole('link', {name: 'Mis servidores', exact: true}).click();
  await expect(server).toBeVisible();
  expect(requested).toEqual(['directory', '200', 'directory']);
});

test('la raíz mantiene el home aunque haya un canal reciente y permite retomarlo', async ({page}) => {
  await withAccount(page, [{...STUDIO, channels: manyChannels.slice(0, 2)}]);
  await page.addInitScript(() => localStorage.setItem('bardo.web.channels.v1', JSON.stringify({
    userId: '100',
    channels: [{guildId: '200', channelId: '300'}, {guildId: '200', channelId: '999'}],
  })));
  const opened = [];
  await page.route('**/api/web/channel-session', route => {
    opened.push(route.request().postDataJSON());
    return json(route, 403, {error: 'channel_forbidden', message: 'No tienes acceso a este canal de Discord.'});
  });
  await page.goto('/');

  await expect(page.getByRole('heading', {name: 'Mis servidores', exact: true})).toBeVisible();
  await expect(page.locator('.web-home-header')).not.toHaveCSS('-webkit-app-region', 'drag');
  await expect(page.getByRole('heading', {name: 'Continuar en un canal'})).toBeVisible();
  await expect(page.getByRole('button', {name: /canal-0/})).toBeVisible();
  await expect(page.getByRole('button', {name: /canal-1/})).toHaveCount(0);
  await expect(page.getByRole('searchbox', {name: 'Buscar servidor', exact: true})).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  expect(opened).toEqual([]);
  await expectNoHorizontalOverflow(page);

  await page.getByRole('button', {name: /canal-0/}).click();
  await expect(page).toHaveURL(/guild=200&channel=300/);
  await expect.poll(() => opened).toEqual([{guildId: '200', channelId: '300'}]);
});

test('con cinco recientes muestra primero los servidores y permite elegir sin desplazarse', async ({page}) => {
  await withAccount(page);
  await page.addInitScript(() => localStorage.setItem('bardo.web.channels.v1', JSON.stringify({
    userId: '100',
    channels: Array.from({length: 5}, (_, index) => ({guildId: '200', channelId: String(300 + index)})),
  })));
  await page.goto('/');

  const directory = page.getByRole('region', {name: 'Servidores disponibles', exact: true});
  const recents = page.getByRole('region', {name: 'Continuar en un canal', exact: true});
  await expect(recents.getByRole('button')).toHaveCount(5);
  const studio = directory.getByRole('link', {name: /Estudio Bardo/});
  await expect(studio).toBeInViewport({ratio: 1});
  expect(await directory.evaluate((element, recentHeadingId) => Boolean(
    element.compareDocumentPosition(document.getElementById(recentHeadingId)) & Node.DOCUMENT_POSITION_FOLLOWING
  ), await recents.getAttribute('aria-labelledby'))).toBe(true);
  const serverBox = await studio.boundingBox();
  const recentsBox = await recents.boundingBox();
  expect(serverBox.y + serverBox.height).toBeLessThanOrEqual(recentsBox.y);
  const installBox = await page.getByRole('button', {name: /Agregar Bardo a Discord/}).boundingBox();
  expect(installBox.y).toBeGreaterThan(serverBox.y + serverBox.height);
  await expectNoHorizontalOverflow(page);
  await studio.click();
  await expect(page.getByRole('heading', {name: 'Estudio Bardo', exact: true})).toBeVisible();
});

test('permite elegir entre servidores, volver al home y buscar nombres largos', async ({page}) => {
  await withAccount(page, [STUDIO, {id: '201', name: LONG_SERVER, icon: null, channels: []}]);
  await page.goto('/');

  const studio = page.getByRole('link', {name: /Estudio Bardo/});
  await expect(studio).toHaveAttribute('href', '/?server=200');
  await expect(page.getByRole('link', {name: new RegExp(LONG_SERVER)})).toHaveAttribute('href', '/?server=201');
  await expect(page.getByRole('button', {name: /canal-0/})).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  await studio.click();

  await expect(page).toHaveURL(/server=200/);
  await expect(page.getByRole('heading', {name: 'Estudio Bardo', exact: true})).toBeVisible();
  await expect(page.getByRole('heading', {name: 'Estudio Bardo', exact: true})).toBeFocused();
  await expect(page.getByRole('button', {name: /canal-0/})).toBeVisible();
  await page.goBack();
  await expect(studio).toBeFocused();
  await page.goForward();
  await expect(page.getByRole('heading', {name: 'Estudio Bardo', exact: true})).toBeFocused();
  const back = page.getByRole('link', {name: 'Mis servidores', exact: true});
  await expect(back).toHaveAttribute('href', '/');
  await back.click();

  await expect(page.getByRole('heading', {name: 'Mis servidores', exact: true})).toBeVisible();
  const search = page.getByRole('searchbox', {name: 'Buscar servidor', exact: true});
  await search.fill('DESARROLLO');
  await expect(page.getByRole('link', {name: new RegExp(LONG_SERVER)})).toBeVisible();
  await expect(studio).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  await search.fill('un servidor que no existe');
  await expect(page.getByRole('link', {name: new RegExp(LONG_SERVER)})).toHaveCount(0);
  await expect(page.getByRole('status')).toContainText(/coincide/);
  await search.fill('');
  await expect(studio).toBeVisible();
});

test('dentro del servidor busca canales y los abre con teclado', async ({page}) => {
  await withAccount(page);
  await page.route('**/api/web/channel-session', route => json(route, 403, {error: 'channel_forbidden', message: 'No tienes acceso a este canal de Discord.'}));
  await page.goto('/?server=200');

  await expect(page.getByRole('heading', {name: 'Estudio Bardo', exact: true})).toBeVisible();
  await expect(page.getByText(manyChannels[4].name)).toBeVisible();
  await expectNoHorizontalOverflow(page);

  const search = page.getByRole('searchbox', {name: 'Buscar canal', exact: true});
  await search.fill('sin resultados');
  await expect(page.getByRole('status')).toContainText('Ningún canal coincide');
  await search.fill('canal-2');
  const row = page.getByRole('button', {name: /canal-2/});
  await expect(row).toBeVisible();
  await expect(page.getByText('canal-3')).toHaveCount(0);

  await row.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/guild=200&channel=302/);
});

test('al recorrer 28 canales conserva el regreso y la búsqueda visibles sin solaparse', async ({page}) => {
  const channels = Array.from({length: 28}, (_, index) => ({
    id: String(400 + index), name: `canal-${index}`, type: 0, category: 'Proyecto',
  }));
  await withAccount(page, [{...STUDIO, channels}]);
  await page.goto('/?server=200');
  const listedChannels = page.getByRole('region', {name: /^Canales sin contenido/});
  await listedChannels.getByRole('button', {name: 'canal-27', exact: true}).scrollIntoViewIfNeeded();

  const back = page.getByRole('link', {name: 'Mis servidores', exact: true});
  const search = page.getByRole('searchbox', {name: 'Buscar canal', exact: true});
  const refresh = page.getByRole('button', {name: 'Actualizar', exact: true});
  for (const control of [back, search, refresh]) {
    await expect(control).toBeInViewport({ratio: 1});
    expect(await control.evaluate(element => {
      const bounds = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2));
    })).toBe(true);
  }
  const backBox = await back.boundingBox();
  const searchBox = await search.boundingBox();
  const refreshBox = await refresh.boundingBox();
  expect(searchBox.y).toBeGreaterThanOrEqual(backBox.y + backBox.height);
  expect(searchBox.x + searchBox.width).toBeLessThanOrEqual(refreshBox.x);
  expect(refreshBox.width).toBeGreaterThanOrEqual(44);
  expect(refreshBox.height).toBeGreaterThanOrEqual(44);
  await expectNoHorizontalOverflow(page);
  await back.click();
  await expect(page.getByRole('heading', {name: 'Mis servidores', exact: true})).toBeVisible();
});

async function withChannel(page) {
  await withAccount(page);
  await page.route('**/api/web/channel-session', route => json(route, 200, {
    bardo_token: 'test-web-token', guild_id: '200', channel_id: '300', user: USER,
  }));
  await page.route(url => url.pathname === '/api/docs', route => json(route, 200, {documents: [], contextDocumentId: null, nextCursor: null, counts: {active: 0, archived: 0}}));
  await page.route('**/api/discord/channel-context', route => json(route, 200, {
    guildId: '200', channelId: '300', guildName: 'Estudio Bardo', channelName: 'canal-0',
    members: [], roles: [], timeZone: 'America/Santiago', timeZoneSource: 'server',
  }));
  await page.route('**/api/planner/sessions', route => json(route, 200, {sessions: []}));
  await page.route('**/api/kanban/board?*', route => json(route, 200, {
    board: {id: 'board-300', rev: 1, guildId: '200', channelId: '300', columns: [{id: 'todo', name: 'Por hacer', isDone: false}], tags: [], projects: []},
    cards: [], full: true, capabilities: {},
  }));
  await page.route('**/api/settings/personal', route => json(route, 200, {personal: {theme: 'dark'}}));
}

async function mockRecordingSources(page) {
  await page.addInitScript(() => {
    window.audioRequests = 0;
    const tone = async frequency => {
      const context = new AudioContext();
      const source = context.createOscillator();
      source.frequency.value = frequency;
      const destination = context.createMediaStreamDestination();
      source.connect(destination);
      source.start();
      await context.resume();
      return destination.stream;
    };
    navigator.mediaDevices.getUserMedia = () => {
      window.audioRequests++;
      return tone(440);
    };
    navigator.mediaDevices.getDisplayMedia = async () => {
      const canvas = document.createElement('canvas');
      const video = canvas.captureStream().getVideoTracks()[0];
      const audio = (await tone(880)).getAudioTracks()[0];
      return new MediaStream([video, audio]);
    };
  });
}

test('graba una nota de voz, la guarda y la recupera al volver a Bardo', async ({page}) => {
  await withChannel(page);
  await mockRecordingSources(page);
  await page.goto('/?guild=200&channel=300#docs');
  await expect(page.locator('.doc-topbar').getByRole('button', {name: 'Grabar audio', exact: true})).toHaveCount(0);
  await page.getByRole('navigation', {name: 'Módulos de Bardo'}).getByRole('link', {name: 'Inicio'}).click();
  await expect(page.locator('.doc-topbar').getByRole('button', {name: 'Grabar audio', exact: true})).toHaveCount(0);
  await page.getByRole('navigation', {name: 'Módulos de Bardo'}).getByRole('link', {name: 'Notas de voz'}).click();
  const library = page.getByRole('region', {name: 'Biblioteca de notas de voz'});
  const header = library.locator('header.voice-header');
  const trigger = header.getByRole('button', {name: 'Grabar nota', exact: true});
  const actionHeight = await page.evaluate(() => matchMedia('(pointer: coarse), (max-width: 39.99rem)').matches ? '44px' : '40px');
  await expect(header.getByRole('heading', {name: 'Notas de voz', level: 1})).toBeVisible();
  await expect(trigger).toHaveCSS('height', actionHeight);
  await expect(header.getByRole('button', {name: 'Importar audio'})).toHaveCSS('height', actionHeight);
  await trigger.click();
  const dialog = page.getByRole('dialog', {name: 'Grabar audio'});
  await expect(dialog.getByRole('radio', {name: 'Micrófono', exact: true})).toBeChecked();
  expect(await page.evaluate(() => window.audioRequests)).toBe(0);
  await page.keyboard.press('Escape');
  await expect(trigger).toBeFocused();
  await trigger.click();
  await dialog.getByRole('button', {name: 'Preparar audio'}).click();
  await expect(dialog.getByRole('region', {name: 'Entradas preparadas'})).toBeVisible();
  await dialog.getByRole('button', {name: 'Empezar a grabar'}).click();
  const recording = page.getByRole('region', {name: 'Grabación en curso'});
  await expect(recording).toContainText('Grabando');
  if (page.viewportSize().width < 768) {
    await expect.poll(async () => {
      const dock = await recording.boundingBox();
      const bar = await page.locator('.module-hub-bar').boundingBox();
      return bar.y - (dock.y + dock.height);
    }).toBeGreaterThanOrEqual(11);
  }
  await recording.getByRole('button', {name: 'Pausar grabación'}).click();
  await expect(recording).toContainText('En pausa');
  await recording.getByRole('button', {name: 'Reanudar grabación'}).click();
  await expect(recording).toContainText(/00:0[2-9]/);
  await recording.getByRole('button', {name: 'Detener grabación'}).click();
  const review = page.getByRole('dialog', {name: 'Revisar grabación'});
  await review.getByRole('textbox', {name: 'Nombre'}).fill('Idea para la reunión');
  await review.getByRole('button', {name: 'Guardar grabación'}).click();
  const note = library.getByRole('button', {name: /Idea para la reunión/});
  await expect(note).toBeVisible();
  await expect(note.locator('.list-item-end time')).toBeVisible();
  await page.goto('/?pick=1');
  await page.getByRole('link', {name: 'Notas de voz'}).click();
  await expect(note).toBeVisible();
  await note.click();
  await expect(library.getByRole('button', {name: 'Reproducir audio'})).toBeEnabled();
  const back = library.getByRole('button', {name: 'Volver a las notas'});
  if (await back.isVisible()) {
    await back.click();
    await expect(note).toBeFocused();
  }
});

test('recupera el micrófono y el audio de una pestaña después de recargar durante la grabación', async ({page}) => {
  await withAccount(page);
  await mockRecordingSources(page);
  await page.goto('/?pick=1');
  await page.getByRole('link', {name: 'Notas de voz'}).click();
  const trigger = page.getByRole('button', {name: 'Grabar nota', exact: true});
  await trigger.click();
  const dialog = page.getByRole('dialog', {name: 'Grabar audio'});
  await dialog.getByRole('radio', {name: /^Ambos/}).check();
  await dialog.getByRole('button', {name: 'Preparar audio'}).click();
  const inputs = dialog.getByRole('region', {name: 'Entradas preparadas'});
  await expect(inputs.getByText('Micrófono', {exact: true})).toBeVisible();
  await expect(inputs.getByText('Audio de una pestaña', {exact: true})).toBeVisible();
  await dialog.getByRole('button', {name: 'Empezar a grabar'}).click();
  await expect(page.getByRole('region', {name: 'Grabación en curso'})).toContainText('00:02');
  await page.reload();
  const library = page.getByRole('region', {name: 'Biblioteca de notas de voz'});
  await library.getByRole('button', {name: /Grabación \(recuperada\)/}).click();
  await expect(library.getByText(/Micrófono \+ Audio de una pestaña/)).toBeVisible();
  const tones = await library.locator('audio').evaluate(async audio => {
    const context = new AudioContext();
    try {
      const contents = await fetch(audio.src).then(response => response.arrayBuffer());
      const decoded = await context.decodeAudioData(contents);
      const samples = decoded.getChannelData(0);
      // Las fuentes usan relojes independientes. Sumar las fases durante un
      // segundo puede cancelar un tono presente antes y después de un desfase.
      // Medir 20 ventanas de 50 ms (22 ciclos de 440 Hz y 44 de 880 Hz).
      const width = Math.round(decoded.sampleRate / 20);
      return [440, 880].map(frequency => Array.from({length: 20}, (_, windowIndex) => {
        const start = windowIndex * width;
        if (start + width > samples.length) return 0;
        let real = 0;
        let imaginary = 0;
        for (let index = 0; index < width; index++) {
          const phase = index * 2 * Math.PI * frequency / decoded.sampleRate;
          real += samples[start + index] * Math.cos(phase);
          imaginary += samples[start + index] * Math.sin(phase);
        }
        return Math.hypot(real, imaginary) / width;
      }));
    } finally {
      await context.close();
    }
  });
  for (const levels of tones) {
    expect(levels.reduce((sum, value) => sum + value, 0) / levels.length).toBeGreaterThan(0.1);
    expect(levels.filter(level => level > 0.1).length).toBeGreaterThanOrEqual(18);
  }
});

test('avisa cuando el navegador comparte una pestaña sin audio', async ({page}) => {
  await withAccount(page);
  await page.addInitScript(() => {
    navigator.mediaDevices.getDisplayMedia = async () => document.createElement('canvas').captureStream();
  });
  await page.goto('/?pick=1');
  await page.getByRole('link', {name: 'Notas de voz'}).click();
  await page.getByRole('button', {name: 'Grabar nota', exact: true}).click();
  const dialog = page.getByRole('dialog', {name: 'Grabar audio'});
  await dialog.getByRole('radio', {name: 'Audio de una pestaña', exact: true}).check();
  await dialog.getByRole('button', {name: 'Preparar audio'}).click();
  await expect(dialog.getByRole('alert')).toContainText('La pestaña no compartió audio');
  await expect(dialog.getByRole('button', {name: 'Empezar a grabar'})).toHaveCount(0);
});

test('guarda en el resumen el audio grabado desde una reunión', async ({page}) => {
  await page.addInitScript(user => { window.__BARDO_WEB__ = true; window.__BARDO_USER__ = user; }, USER);
  await mockRecordingSources(page);
  await page.goto('/#planner');
  await page.getByRole('button', {name: 'Nueva reunión'}).last().click();
  await page.getByRole('button', {name: 'Listo', exact: true}).click();
  await page.getByRole('button', {name: 'Iniciar reunión'}).first().click();
  await page.getByRole('button', {name: 'Grabar', exact: true}).click();
  const dialog = page.getByRole('dialog', {name: 'Grabar la reunión'});
  await dialog.getByRole('button', {name: 'Preparar audio'}).click();
  await dialog.getByRole('button', {name: 'Empezar a grabar'}).click();
  const dock = page.getByRole('region', {name: 'Controles de la reunión en curso'});
  await expect(dock).toContainText(/Grabando\s*00:0[1-9]/);
  await dock.getByRole('button', {name: 'Detener y guardar grabación'}).click();
  const review = page.getByRole('dialog', {name: 'Grabación terminada'});
  await expect(review.locator('audio')).toBeVisible();
  await review.getByRole('textbox', {name: 'Nombre de la grabación'}).fill('Audio de esta reunión');
  await review.getByRole('button', {name: 'Guardar grabación'}).click();
  await expect(page.getByText('Grabación guardada en la reunión', {exact: true})).toBeVisible();
  await page.goto('/#planner-recap');
  await expect(page.getByText('Audio de esta reunión', {exact: true})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Reproducir audio'})).toBeEnabled();
  await page.getByRole('button', {name: 'Opciones de la grabación'}).click();
  await page.getByRole('menuitem', {name: 'Guardar en Notas de voz'}).click();
  await expect(page.getByText('Disponible en Notas de voz.', {exact: true})).toBeVisible();
  await page.goto('/#voice');
  await page.getByRole('button', {name: /Audio de esta reunión/}).click();
  await expect(page.getByRole('button', {name: 'Editar audio'})).toBeEnabled();
});

test('abre el espacio del canal, conserva el tema elegido y vuelve a Mis servidores', async ({page}) => {
  await withChannel(page);
  const themes = [];
  await page.route('**/api/settings/personal', route => {
    if (route.request().method() === 'PATCH') themes.push(route.request().postDataJSON().theme);
    return json(route, 200, {personal: {theme: themes.at(-1) || 'dark'}});
  });
  await page.goto('/');

  await page.getByRole('button', {name: 'Tu perfil y ajustes, Maxi'}).click();
  const lightTheme = page.getByRole('menuitemradio', {name: 'Claro', exact: true});
  // En móvil las opciones se muestran directamente, sin un submenú lateral.
  if (!await lightTheme.isVisible()) await page.getByRole('menuitem', {name: /^Tema/}).click();
  await lightTheme.click();
  await page.keyboard.press('Escape');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.getByRole('link', {name: /Estudio Bardo/}).click();
  await page.getByRole('button', {name: 'canal-0', exact: true}).click();

  await expect(page.locator('#home-title')).toBeVisible();
  await expect(page).toHaveURL(/guild=200&channel=300/);
  await expect.poll(() => themes).toEqual(['light']);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expectNoHorizontalOverflow(page);
  if (page.viewportSize().width < 768) {
    const back = page.getByRole('link', {name: 'Mis servidores', exact: true});
    await expect(back).toBeInViewport({ratio: 1});
    await back.click();
  } else {
    await page.getByRole('button', {name: 'Tu perfil y ajustes, Maxi'}).click();
    await page.getByRole('menuitem', {name: 'Mis servidores', exact: true}).click();
  }
  await expect(page.getByRole('heading', {name: 'Mis servidores', exact: true})).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', {name: 'Continuar en un canal'})).toBeVisible();
});

test('un servidor sin canales explica el estado y conserva la salida al home', async ({page}) => {
  await withAccount(page, [{id: '201', name: LONG_SERVER, icon: null, channels: []}]);
  await page.goto('/?server=201');

  await expect(page.getByRole('heading', {name: LONG_SERVER, exact: true})).toBeVisible();
  await expect(page.getByRole('heading', {name: 'No hay canales disponibles'})).toBeVisible();
  await expect(page.getByRole('link', {name: 'Mis servidores', exact: true})).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('sin servidores explica por qué y permite reintentar', async ({page}) => {
  await asWebApp(page);
  await page.route('**/api/web/session', route => json(route, 200, {user: USER}));
  let calls = 0;
  await page.route(url => url.pathname === '/api/web/channels', route => {
    calls += 1;
    return calls === 1
      ? json(route, 503, {error: 'discord_unavailable', message: 'Discord está ocupado.'})
      : json(route, 200, {guilds: [], truncated: false});
  });
  await page.goto('/');

  await expect(page.getByRole('alert')).toContainText('Discord está ocupado.');
  await page.getByRole('button', {name: 'Intentar de nuevo'}).click();
  await expect(page.getByRole('heading', {name: 'No encontramos servidores con Bardo'})).toBeVisible();
  await expect(page.getByRole('button', {name: /Agregar Bardo a Discord/})).toHaveAttribute('href', /discord\.com\/oauth2\/authorize/);
  await expectNoHorizontalOverflow(page);
});

test('un canal sin permiso vuelve al home con el motivo', async ({page}) => {
  await withAccount(page, [{...STUDIO, channels: manyChannels.slice(0, 2)}]);
  await page.route('**/api/web/channel-session', route => json(route, 403, {error: 'channel_forbidden', message: 'No tienes acceso a este canal de Discord.'}));
  await page.goto('/?guild=200&channel=999');

  await expect(page.getByRole('alert')).toContainText('No tienes acceso');
  await expect(page.getByRole('heading', {name: 'Mis servidores', exact: true})).toBeVisible();
  await expect(page.getByRole('link', {name: /Estudio Bardo/})).toBeVisible();
});

test('una respuesta parcial mantiene los servidores disponibles y permite volver a consultar', async ({page}) => {
  await asWebApp(page);
  await page.route('**/api/web/session', route => json(route, 200, {user: USER}));
  let calls = 0;
  await page.route(url => url.pathname === '/api/web/channels', route => {
    calls += 1;
    return json(route, 200, {guilds: [STUDIO], truncated: false, partial: calls === 1});
  });
  await page.goto('/');

  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('link', {name: /Estudio Bardo/})).toBeVisible();
  await page.getByRole('alert').getByRole('button', {name: 'Intentar de nuevo'}).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('link', {name: /Estudio Bardo/})).toBeVisible();
  expect(calls).toBe(2);
});

test('informa la carga de servidores antes de mostrar los resultados', async ({page}) => {
  await asWebApp(page);
  await page.route('**/api/web/session', route => json(route, 200, {user: USER}));
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  await page.route(url => url.pathname === '/api/web/channels', async route => {
    await pending;
    return json(route, 200, {guilds: [STUDIO], truncated: false});
  });
  await page.goto('/');

  await expect(page.getByRole('status')).toContainText('Buscando tus servidores');
  release();
  await expect(page.getByRole('link', {name: /Estudio Bardo/})).toBeVisible();
});

test('un fallo al actualizar conserva los servidores que ya estaban disponibles', async ({page}) => {
  await asWebApp(page);
  await page.route('**/api/web/session', route => json(route, 200, {user: USER}));
  let calls = 0;
  await page.route(url => url.pathname === '/api/web/channels', route => {
    calls += 1;
    return calls === 2
      ? json(route, 503, {message: 'Discord está ocupado.'})
      : json(route, 200, {guilds: [STUDIO], truncated: false});
  });
  await page.goto('/');

  await expect(page.getByRole('link', {name: /Estudio Bardo/})).toBeVisible();
  await page.getByRole('button', {name: 'Actualizar', exact: true}).click();
  await expect(page.getByRole('alert')).toContainText('Discord está ocupado.');
  await expect(page.getByRole('link', {name: /Estudio Bardo/})).toBeVisible();
  await page.getByRole('button', {name: 'Intentar de nuevo'}).click();
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(page.getByRole('link', {name: /Estudio Bardo/})).toBeVisible();
});

test('si caduca la sesión al consultar servidores permite volver a entrar', async ({page}) => {
  await asWebApp(page);
  let sessions = 0;
  await page.route('**/api/web/session', route => {
    sessions += 1;
    return json(route, 200, {user: sessions === 1 ? USER : null});
  });
  await page.route(url => url.pathname === '/api/web/channels', route => json(route, 401, {error: 'unauthorized'}));
  await page.goto('/');

  await expect(page.getByRole('heading', {name: 'Entra a Bardo'})).toBeVisible();
  await expect(page.getByRole('button', {name: 'Continuar con Discord'})).toBeVisible();
  await expect(page.getByRole('link', {name: /Estudio Bardo/})).toHaveCount(0);
});

test('un fallo de sesión al iniciar permite recuperarse sin perder el destino de servidor', async ({page}) => {
  await asWebApp(page);
  let calls = 0;
  await page.route('**/api/web/session', route => {
    calls += 1;
    return calls === 1 ? json(route, 503, {}) : json(route, 200, {user: USER});
  });
  await page.route(url => url.pathname === '/api/web/channels', route => json(route, 200, {guilds: [STUDIO], truncated: false}));
  await page.goto('/?server=200');

  await expect(page.getByRole('heading', {name: 'No pudimos abrir Bardo'})).toBeVisible();
  await page.getByRole('button', {name: 'Intentar de nuevo'}).click();
  await expect(page.getByRole('heading', {name: 'Estudio Bardo', exact: true})).toBeVisible();
  await expect(page).toHaveURL(/server=200/);
});

test('si caduca la sesión al abrir un canal ofrece login conservando el destino', async ({page}) => {
  await withAccount(page);
  await page.route('**/api/web/channel-session', route => json(route, 401, {error: 'unauthorized'}));
  await page.goto('/?guild=200&channel=300');

  await expect(page.getByRole('heading', {name: 'Entra a Bardo'})).toBeVisible();
  const href = await page.getByRole('button', {name: 'Continuar con Discord'}).getAttribute('href');
  expect(new URL(href, 'https://bardo.example').searchParams.get('return_to')).toBe('/?guild=200&channel=300');
});

test('una caída temporal conserva el enlace al documento para el reintento', async ({page}) => {
  await withAccount(page);
  const target = '/?guild=200&channel=300&document=doc-prueba';
  let calls = 0;
  await page.route('**/api/web/channel-session', route => ++calls === 1
    ? json(route, 503, {message: 'Discord está ocupado.'})
    : json(route, 401, {error: 'unauthorized'}));
  await page.goto(target);
  await expect(page.getByRole('alert')).toContainText('Discord está ocupado.');
  await expect(page.getByRole('link', {name: 'Elegir otro canal'})).toHaveAttribute('href', '/');
  await page.getByRole('button', {name: 'Intentar de nuevo'}).click();
  const signIn = page.getByRole('button', {name: 'Continuar con Discord'});
  await expect(signIn).toBeVisible();
  const href = await signIn.getAttribute('href');
  expect(new URL(href, 'https://bardo.test').searchParams.get('return_to')).toBe(target);
  expect(calls).toBe(2);
});

test('Ajustes recupera los datos en el mismo diálogo y respeta las preferencias de la cuenta', async ({page}) => {
  await withChannel(page);
  const snapshot = {
    personal: {taskDmNotices: false}, space: {name: 'Equipo Producto'}, server: {},
    effective: {timeZone: 'UTC', sources: {timeZone: 'server'}}, defaults: {timeZone: 'UTC'},
    permissions: {canEditSpace: true, canEditServer: false},
  };
  let calls = 0;
  await page.route('**/api/settings', route => ++calls === 1
    ? json(route, 503, {message: 'Discord está ocupado.'})
    : json(route, 200, snapshot));
  await page.goto('/?guild=200&channel=300');
  await page.getByRole('button', {name: 'Tu perfil y ajustes, Maxi'}).click();
  await page.getByRole('menuitem', {name: /Tus preferencias/}).click();
  const dialog = page.getByRole('dialog', {name: 'Ajustes'});
  await expect(dialog.getByRole('alert')).toContainText('Discord está ocupado.');
  await expect(dialog.getByRole('switch')).toHaveCount(0);
  await dialog.getByRole('button', {name: 'Intentar de nuevo'}).click();
  const notice = dialog.getByRole('switch', {name: /Mensaje directo/});
  await expect(notice).toBeVisible();
  await expect(notice).not.toBeChecked();
  await dialog.getByRole('tab', {name: 'Espacio'}).click();
  await expect(dialog.getByLabel('Nombre del espacio')).toHaveValue('Equipo Producto');
  await dialog.getByRole('tab', {name: 'Servidor'}).click();
  await expect(dialog.getByRole('switch').first()).toBeDisabled();
  await expectNoHorizontalOverflow(page);
});

test('una sesión vencida en Conexiones de IA permite volver a entrar', async ({page}) => {
  await withAccount(page);
  await page.route('**/api/web/connections', route => json(route, 401, {error: 'sign_in_required'}));
  await page.goto('/?server=200');
  await page.getByRole('button', {name: 'Tu perfil y ajustes, Maxi'}).click();
  await page.getByRole('menuitem', {name: 'Conexiones de IA'}).click();
  const dialog = page.getByRole('dialog', {name: 'Conexiones de IA'});
  await expect(dialog.getByRole('alert')).toContainText('Tu sesión venció');
  const href = await dialog.getByRole('button', {name: 'Entrar con Discord'}).getAttribute('href');
  expect(new URL(href, 'https://bardo.test').searchParams.get('return_to')).toBe('/?server=200');
});

test('Conexiones de IA conserva la fila hasta confirmar la revocación de ese acceso', async ({page}) => {
  await withAccount(page);
  await page.route('**/api/web/connections', route => json(route, 200, {connections: [
    {id: 'grant-a', clientName: 'Asistente', scopes: ['bardo:read']},
  ]}));
  let calls = 0;
  await page.route('**/api/web/connections/grant-a', route => {
    calls += 1;
    if (calls === 1) return json(route, 403, {error: 'cross_origin'});
    if (calls === 2) return json(route, 404, {error: 'web_disabled', message: 'El acceso web no está activo.'});
    return json(route, 404, {error: 'not_found', message: 'Esta conexión ya no existe.'});
  });
  await page.goto('/');
  await page.getByRole('button', {name: 'Tu perfil y ajustes, Maxi'}).click();
  await page.getByRole('menuitem', {name: 'Conexiones de IA'}).click();
  const dialog = page.getByRole('dialog', {name: 'Conexiones de IA'});
  const revoke = dialog.getByRole('button', {name: 'Revocar Asistente'});
  await revoke.click();
  await expect(dialog.getByRole('status')).toContainText('no pudo verificar');
  await revoke.click();
  await expect(dialog.getByRole('status')).toContainText('no está activo');
  await revoke.click();
  await expect(dialog.getByRole('status')).toContainText('Se revocó esta conexión');
  await expect(revoke).toHaveCount(0);
  await expect(dialog).toContainText('ninguna herramienta');
});

test('un fallo al cerrar sesión informa que sigue abierta y permite reintentar', async ({page}) => {
  await asWebApp(page);
  let signedOut = false;
  let calls = 0;
  await page.route('**/api/web/session', route => json(route, 200, {user: signedOut ? null : USER}));
  await page.route(url => url.pathname === '/api/web/channels', route => json(route, 200, {guilds: [STUDIO], truncated: false}));
  await page.route('**/api/web/logout', route => {
    calls += 1;
    if (calls === 1) return json(route, 503, {});
    signedOut = true;
    return json(route, 200, {ok: true});
  });
  await page.goto('/');

  await page.getByRole('button', {name: 'Tu perfil y ajustes, Maxi'}).click();
  await page.getByRole('menuitem', {name: 'Cerrar sesión', exact: true}).click();
  const failure = page.getByRole('alertdialog');
  await expect(failure).toContainText('Tu sesión sigue abierta.');
  await failure.getByRole('button', {name: 'Intentar de nuevo'}).click();
  await expect(page.getByRole('heading', {name: 'Entra a Bardo'})).toBeVisible();
  expect(calls).toBe(2);
});

test('con la web apagada no consulta nada, sigue el modo local y permite zoom', async ({page}) => {
  const asked = [];
  const errors = [];
  page.on('request', request => {
    if (new URL(request.url()).pathname.startsWith('/api/web/')) asked.push(request.url());
  });
  page.on('console', message => {
    if (message.type() === 'error' && !/favicon/i.test(message.text())) errors.push(message.text());
  });
  await page.goto('/');

  await expect(page.locator('.app-root')).toBeVisible();
  await expect(page.getByRole('heading', {name: 'Entra a Bardo'})).toHaveCount(0);
  expect(asked).toEqual([]);
  expect(errors).toEqual([]);
  const viewport = await page.locator('meta[name="viewport"]').getAttribute('content');
  expect(viewport).not.toContain('user-scalable=no');
});

test('consulta contenido solo al elegir servidor y prioriza los canales actualizados con contenido', async ({page}) => {
  await withAccount(page);
  const asked = [];
  await page.route('**/api/web/channel-content?*', route => {
    asked.push(new URL(route.request().url()).searchParams.get('guild_id'));
    return json(route, 200, contentFor(STUDIO, {
      '300': {documents: 1, tasks: 2, updatedAt: Date.UTC(2026, 10, 15)},
      '304': {documents: 1200, meetings: 3, tasks: 28, updatedAt: Date.UTC(2026, 10, 16)},
    }));
  });
  await page.goto('/');
  await expect(page.getByRole('link', {name: /Estudio Bardo/})).toBeVisible();
  expect(asked).toEqual([]);
  await page.getByRole('link', {name: /Estudio Bardo/}).click();

  const content = page.getByRole('region', {name: /^Con contenido/});
  const empty = page.getByRole('region', {name: /^Canales sin contenido/});
  await expect(content.getByRole('button')).toHaveCount(2);
  await expect(content.getByRole('button').nth(0)).toHaveAccessibleName(manyChannels[4].name);
  await expect(content.getByRole('button').nth(1)).toHaveAccessibleName('canal-0');
  await expect(content.getByRole('button').nth(1)).toHaveAccessibleDescription(/1 documento.*2 tareas/);
  await expect(content).toContainText('1 documento');
  await expect(content).toContainText('2 tareas');
  await expect(empty.getByRole('button')).toHaveCount(8);
  const firstEmpty = await empty.boundingBox();
  const contentBounds = await content.boundingBox();
  expect(firstEmpty.y).toBeGreaterThanOrEqual(contentBounds.y + contentBounds.height);
  expect(asked).toEqual(['200']);
  await expectNoHorizontalOverflow(page);
});

test('busca en canales vacíos y categorías y permite abrir un canal sin contenido', async ({page}) => {
  await withAccount(page);
  await page.route('**/api/web/channel-content?*', route => json(route, 200, contentFor(STUDIO, {
    '300': {documents: 1, updatedAt: Date.UTC(2026, 10, 16)},
  })));
  await page.route('**/api/web/channel-session', route => json(route, 403, {error: 'channel_forbidden', message: 'No tienes acceso a este canal de Discord.'}));
  await page.goto('/?server=200');
  await expect(page.getByRole('region', {name: /^Con contenido/})).toBeVisible();

  const search = page.getByRole('searchbox', {name: 'Buscar canal', exact: true});
  await search.fill('Equipos');
  const empty = page.getByRole('region', {name: /^Canales sin contenido/});
  await expect(empty.getByRole('button')).toHaveCount(5);
  await expect(page.getByRole('button', {name: 'canal-0', exact: true})).toHaveCount(0);
  await search.fill('canal-3');
  const channel = empty.getByRole('button', {name: 'canal-3', exact: true});
  await expect(channel).toBeVisible();
  await expectNoHorizontalOverflow(page);
  await channel.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/guild=200&channel=303/);
});

test('el resumen puede cargar o fallar sin bloquear canales y permite reintentar', async ({page}) => {
  await withAccount(page);
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  let calls = 0;
  await page.route('**/api/web/channel-content?*', async route => {
    calls += 1;
    if (calls === 1) {
      await pending;
      return json(route, 503, {message: 'No pudimos consultar el contenido.'});
    }
    return json(route, 200, contentFor(STUDIO, {'302': {meetings: 1, updatedAt: Date.UTC(2026, 10, 16)}}));
  });
  await page.goto('/?server=200');
  const channel = page.getByRole('button', {name: 'canal-2', exact: true});
  await expect(channel).toBeEnabled();
  await expect(page.getByRole('status')).toContainText(/contenido/i);
  await expect(page.getByRole('region', {name: /^Canales sin contenido/})).toHaveCount(0);
  release();
  await expect(page.getByRole('alert')).toContainText('No pudimos consultar el contenido');
  await expect(channel).toBeEnabled();
  await expect(page.getByRole('region', {name: /^Canales sin contenido/})).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
  await page.getByRole('button', {name: 'Reintentar resumen', exact: true}).click();
  const content = page.getByRole('region', {name: /^Con contenido/});
  await expect(content.getByRole('button', {name: 'canal-2', exact: true})).toBeVisible();
  await expect(content).toContainText('1 reunión');
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(calls).toBe(2);
});

test('si falla actualizar el resumen conserva los datos anteriores y avisa que no están actualizados', async ({page}) => {
  await withAccount(page);
  let calls = 0;
  await page.route('**/api/web/channel-content?*', route => {
    calls += 1;
    return calls === 1
      ? json(route, 200, contentFor(STUDIO, {'300': {documents: 2, updatedAt: Date.UTC(2026, 10, 15)}}))
      : json(route, 503, {message: 'No pudimos consultar el contenido.'});
  });
  await page.goto('/?server=200');
  const content = page.getByRole('region', {name: /^Con contenido/});
  await expect(content).toContainText('2 documentos');
  await page.getByRole('button', {name: 'Actualizar', exact: true}).click();
  await expect.poll(() => calls).toBe(2);
  await expect(page.getByRole('alert')).toContainText(/último|anterior|actualizar/i);
  await expect(content).toContainText('2 documentos');
  await expect(content.getByRole('button', {name: 'canal-0', exact: true})).toBeEnabled();
  await expectNoHorizontalOverflow(page);
});

test('al llegar el resumen mantiene el foco del canal mientras lo reordena', async ({page}) => {
  await withAccount(page);
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  await page.route('**/api/web/channel-content?*', async route => {
    await pending;
    return json(route, 200, contentFor(STUDIO, {'308': {tasks: 2, updatedAt: Date.UTC(2026, 10, 16)}}));
  });
  await page.goto('/?server=200');
  const channel = page.getByRole('button', {name: 'canal-8', exact: true});
  await channel.focus();
  await expect(channel).toBeFocused();
  release();
  const moved = page.getByRole('region', {name: /^Con contenido/}).getByRole('button', {name: 'canal-8', exact: true});
  await expect(moved).toBeFocused();
  await expect(moved).toBeInViewport({ratio: 1});
});

test('un canal sin resumen no se confunde con un canal vacío', async ({page}) => {
  await withAccount(page, [{...STUDIO, channels: manyChannels.slice(0, 3)}]);
  await page.route('**/api/web/channel-content?*', route => json(route, 200, {
    guildId: '200', channels: [
      {id: '300', documents: 1, meetings: 0, tasks: 0, updatedAt: Date.UTC(2026, 10, 16)},
      {id: '301', documents: 0, meetings: 0, tasks: 0, updatedAt: null},
    ],
  }));
  await page.goto('/?server=200');
  await expect(page.getByRole('region', {name: /^Con contenido/})).toBeVisible();
  await expect(page.getByRole('region', {name: /^Canales sin contenido/}).getByRole('button')).toHaveCount(1);
  const unknown = page.getByRole('button', {name: 'canal-2', exact: true});
  await expect(unknown).toBeEnabled();
  await expect(page.getByRole('region', {name: /^Canales sin contenido/}).getByRole('button', {name: 'canal-2', exact: true})).toHaveCount(0);
  await expect(page.getByRole('region', {name: /^Con contenido/}).getByRole('button', {name: 'canal-2', exact: true})).toHaveCount(0);
  await expect(page.getByRole('region', {name: 'Contenido sin consultar', exact: true}).getByRole('button', {name: 'canal-2', exact: true})).toBeVisible();
  await expectNoHorizontalOverflow(page);
});

test('si vence la sesión al consultar contenido vuelve a pedir Discord y conserva el servidor', async ({page}) => {
  await withAccount(page);
  await page.route('**/api/web/channel-content?*', route => json(route, 401, {error: 'sign_in_required'}));
  await page.goto('/?server=200');
  await expect(page.getByRole('heading', {name: 'Entra a Bardo', exact: true})).toBeVisible();
  const href = await page.getByRole('button', {name: 'Continuar con Discord'}).getAttribute('href');
  expect(new URL(href, 'https://bardo.example').searchParams.get('return_to')).toBe('/?server=200');
  await expect(page.getByRole('button', {name: 'canal-0', exact: true})).toHaveCount(0);
});

test('al cambiar de servidor una respuesta anterior no mezcla el contenido ni bloquea la salida', async ({page}) => {
  const other = {id: '201', name: 'Otra comunidad', icon: null, channels: [
    {id: '600', name: 'otro-canal', type: 0, category: 'Equipo'},
  ]};
  await withAccount(page, [STUDIO, other]);
  let release;
  let requestedFirst = false;
  let abortedFirst = false;
  page.on('requestfailed', request => {
    const url = new URL(request.url());
    if (url.pathname === '/api/web/channel-content' && url.searchParams.get('guild_id') === STUDIO.id) abortedFirst = true;
  });
  const pending = new Promise(resolve => { release = resolve; });
  await page.route('**/api/web/channel-content?*', async route => {
    if (new URL(route.request().url()).searchParams.get('guild_id') === STUDIO.id) {
      requestedFirst = true;
      await pending;
      return json(route, 200, contentFor(STUDIO, {'300': {documents: 99, updatedAt: Date.UTC(2026, 10, 16)}}));
    }
    return json(route, 200, contentFor(other, {'600': {tasks: 1, updatedAt: Date.UTC(2026, 10, 15)}}));
  });
  await page.goto('/?server=200');
  await expect.poll(() => requestedFirst).toBe(true);
  await page.getByRole('link', {name: 'Mis servidores', exact: true}).click();
  await expect(page.getByRole('heading', {name: 'Mis servidores', exact: true})).toBeVisible();
  await expect.poll(() => abortedFirst).toBe(true);
  await page.getByRole('link', {name: /Otra comunidad/}).click();
  const content = page.getByRole('region', {name: /^Con contenido/});
  await expect(content).toContainText('1 tarea');
  release();
  await expect(page.getByRole('heading', {name: 'Otra comunidad', exact: true})).toBeVisible();
  await expect(content.getByRole('button')).toHaveCount(1);
  await expect(content.getByRole('button')).toHaveAccessibleName('otro-canal');
  await expect(page.getByText('99 documentos')).toHaveCount(0);
  await expectNoHorizontalOverflow(page);
});

test('si la lista llega incompleta permite recuperarla dentro del selector', async ({page}) => {
  await withAccount(page);
  const incomplete = {id: '201', name: 'Estudio sin canales en la respuesta'};
  let calls = 0;
  await page.route(url => url.pathname === '/api/web/channels', route => json(route, 200, {
    guilds: ++calls === 1 ? [incomplete] : [STUDIO, incomplete],
  }));
  await page.goto('/');

  await expect(page.getByRole('alert')).toContainText('incompleta');
  await page.getByRole('button', {name: 'Intentar de nuevo'}).click();
  await expect(page.getByRole('link', {name: /Estudio Bardo/})).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('servidores');
});

test('Inicio recupera Tareas desde su sección tras un corte sin recargar el espacio', async ({page}) => {
  await withChannel(page);
  let attempts = 0;
  await page.route('**/api/kanban/board?capabilities=1', route => {
    attempts += 1;
    return attempts === 1 ? json(route, 503, {}) : route.fallback();
  });
  await page.goto('/?guild=200&channel=300#home');
  const tasks = page.getByRole('region', {name: 'Tus tareas'});
  await expect(tasks.getByRole('status')).toContainText('No pudimos cargar las tareas');
  await expect(tasks.getByText('Cargando tareas…')).toHaveCount(0);
  await tasks.getByRole('button', {name: 'Reintentar'}).click();
  await expect(tasks.getByText(/Todavía no hay tareas/)).toBeVisible();
  await expect(page).toHaveTitle('Inicio · Bardo');
  expect(attempts).toBe(2);
});

test('al volver a Inicio aparecen las asignaciones nuevas y se retiran si cambia el acceso', async ({page}) => {
  await withChannel(page);
  const meeting = agendaFixture('canal-privado', 'Plan del canal privado');
  await page.route('**/api/planner/sessions', route => json(route, 200, {sessions: [meeting]}));
  let access = true;
  await page.route('**/api/kanban/board?since=*', route => access ? json(route, 200, {
    board: {id: 'board-300', rev: 2, columns: [{id: 'todo', name: 'Por hacer', isDone: false}], tags: [], projects: []},
    full: false, cards: [{id: 'encargo', number: 1, title: 'Revisar el acta', columnId: 'todo', assignee: {id: USER.id}, rev: 2}],
  }) : json(route, 403, {error: 'forbidden'}));
  await page.goto('/?guild=200&channel=300#home');
  await expect(page.getByText(/Todavía no hay tareas/)).toBeVisible();
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const card = page.getByRole('link', {name: /Revisar el acta/});
  await expect(card).toBeVisible();
  await expect(page.getByRole('link', {name: /Plan del canal privado/})).toBeVisible();
  access = false;
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.getByText('Ya no tienes acceso a este canal de Discord.')).toBeVisible();
  await expect(card).toHaveCount(0);
  await expect(page.getByRole('link', {name: /Plan del canal privado/})).toHaveCount(0);
});

test('si falta un archivo de una versión anterior recarga una sola vez y luego avisa', async ({page}) => {
  await withAccount(page);
  let navigations = 0;
  let checks = 0;
  page.on('request', request => {
    if (new URL(request.url()).pathname !== '/') return;
    if (request.isNavigationRequest()) navigations++;
    if (request.resourceType() === 'fetch') checks++;
  });
  let first = true;
  await page.route(/\/assets\/WebGate[.-][^/]+\.js$/, async route => {
    if (first) {
      first = false;
      // El HTML de la pestaña abierta apunta al build anterior; el servidor
      // ya entrega el entrypoint vigente al comprobarlo y al recargar.
      await page.locator('script[type="module"][src*="/assets/index"]').evaluate(script => {
        script.setAttribute('src', '/assets/index.previous-build.js');
      });
    }
    await route.fulfill({status: 404, body: ''});
  });
  await page.goto('/', {waitUntil: 'commit'});

  await expect.poll(() => navigations).toBe(2);
  await expect(page.getByText(/No pudimos descargar una parte de Bardo/)).toBeVisible();
  await expect(page.getByRole('button', {name: 'Volver a cargar'})).toBeVisible();
  expect(checks).toBe(1);
  expect(navigations).toBe(2);
});

test('Reuniones conserva el cursor al reintentar, enfoca la página añadida y resuelve un enlace fuera del historial cargado', async ({page}) => {
  await withChannel(page);
  const meeting = (id, title) => ({
    id, title, guildId: '200', channelId: '300', status: 'scheduled', date: '2026-02-10', startTime: '10:00',
    targetDuration: 30, hostName: 'Ana', blocks: [], updatedAt: '2026-02-01T10:00:00.000Z',
  });
  const latest = meeting('ultima', 'Reunión reciente');
  const older = meeting('anterior', 'Reunión anterior');
  const archived = {...meeting('archivo-26', 'Reunión archivada 26'), status: 'archived'};
  let attempts = 0;
  let denied = false;
  let verifiedRow = false;
  await page.route(url => url.pathname === '/api/planner/sessions', route => {
    const cursor = new URL(route.request().url()).searchParams.get('cursor');
    if (cursor === 'segunda') {
      attempts += 1;
      return attempts === 1 ? json(route, 503, {}) : json(route, 200, {sessions: [older], nextCursor: null});
    }
    return json(route, 200, {sessions: [latest], nextCursor: 'segunda'});
  });
  await page.route(url => url.pathname.startsWith('/api/planner/sessions/'), route => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith('/live')) return json(route, 200, {liveState: null});
    if (url.pathname.endsWith('/archivo-26')) {
      return denied ? json(route, 403, {}) : json(route, 200, archived);
    }
    if (url.pathname.endsWith('/anterior')) {
      if (url.searchParams.get('fresh') === '1') verifiedRow = true;
      return json(route, 200, older);
    }
    return json(route, 200, latest);
  });
  await page.goto('/?guild=200&channel=300#planner');
  const list = page.getByRole('region', {name: 'Historial de reuniones'});
  await list.getByRole('button', {name: 'Cargar más reuniones'}).click();
  await expect(list.getByRole('status')).toContainText('No se pudieron cargar');
  await expect(list.getByRole('button', {name: 'Abrir la reunión Reunión reciente'})).toBeVisible();
  await list.getByRole('button', {name: 'Reintentar'}).click();
  await expect(list.getByRole('button', {name: 'Abrir la reunión Reunión anterior'})).toBeFocused();
  expect(attempts).toBe(2);
  await expectNoHorizontalOverflow(page);
  await list.getByRole('button', {name: 'Abrir la reunión Reunión anterior'}).click();
  await expect(page.getByRole('heading', {name: older.title})).toBeVisible();
  expect(verifiedRow).toBe(true);
  await page.goto('/?guild=200&channel=300&document=planner-session:archivo-26');
  await expect(page.getByRole('heading', {name: archived.title})).toBeVisible();
  denied = true;
  await page.reload();
  await expect(page.getByText('Ya no tienes acceso a este canal de Discord.')).toBeVisible();
  await expect(page.getByRole('heading', {name: archived.title})).toHaveCount(0);
  await expect(page.getByRole('link', {name: 'Elegir otro canal'})).toBeVisible();
});

function agendaFixture(id, title) {
  return {id, title, guildId: '200', channelId: '300', status: 'scheduled', date: '2026-03-16', startTime: '11:00',
    targetDuration: 30, blocks: [], hostName: 'Ana', updatedAt: '2026-03-10T11:00:00Z'};
}

for (const [tab, status] of [['recap', 403], ['agenda', 401]]) {
  test(`Reuniones retira el canal tras un ${status} con ${tab} abierto y al volver con Atrás`, async ({page}) => {
    await withChannel(page);
    const meeting = agendaFixture('confidencial', 'Agenda reservada del canal');
    let access = 200;
    await page.route(url => url.pathname.startsWith('/api/planner/sessions'), route => {
      const path = new URL(route.request().url()).pathname;
      if (access !== 200) return json(route, access, {});
      if (path.endsWith('/sessions')) return json(route, 200, {sessions: [meeting], nextCursor: null});
      return json(route, 200, path.endsWith('/live') ? {liveState: null} : meeting);
    });
    await page.goto('/?guild=200&channel=300#home');
    await expect(page.getByRole('link', {name: /Agenda reservada del canal/})).toBeVisible();
    await page.evaluate(() => { location.hash = 'planner-agenda'; });
    await expect(page.getByRole('heading', {name: meeting.title})).toBeVisible();
    if (tab === 'recap') {
      await page.evaluate(() => { location.hash = 'planner-recap'; });
      await expect(page.getByRole('button', {name: 'Volver a Reuniones'})).toBeVisible();
    }
    access = status;
    await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
    const failure = page.getByText(status === 401 ? 'Tu sesión venció. Vuelve a entrar a Bardo.' : 'Ya no tienes acceso a este canal de Discord.');
    await expect(failure).toBeVisible();
    await expect(page.getByText(meeting.title, {exact: true})).toHaveCount(0);
    await page.goBack();
    await expect(failure).toBeVisible();
    await expect(page.getByText(meeting.title, {exact: true})).toHaveCount(0);
    await expect(page.getByRole('button', {name: status === 401 ? 'Volver a entrar' : 'Reintentar'})).toBeVisible();
    await page.goto('/?guild=200&channel=300#planner-agenda');
    await expect(failure).toBeVisible();
    await expect(page.getByText(meeting.title, {exact: true})).toHaveCount(0);
    access = 200;
    await page.getByRole('button', {name: status === 401 ? 'Volver a entrar' : 'Reintentar'}).click();
    await expect(page.getByRole('heading', {name: meeting.title})).toBeVisible();
  });
}

test('Reuniones recupera la agenda tras un 503 de arranque sin adelantar el contenido local', async ({page}) => {
  await withChannel(page);
  const meeting = agendaFixture('reintento', 'Agenda para reintentar');
  let unavailable = false;
  await page.route(url => url.pathname.startsWith('/api/planner/sessions'), route => {
    const path = new URL(route.request().url()).pathname;
    if (unavailable) return json(route, 503, {});
    if (path.endsWith('/sessions')) return json(route, 200, {sessions: [meeting], nextCursor: null});
    return json(route, 200, path.endsWith('/live') ? {liveState: null} : meeting);
  });
  await page.goto('/?guild=200&channel=300#planner-agenda');
  await expect(page.getByRole('heading', {name: meeting.title})).toBeVisible();
  unavailable = true;
  await page.reload();
  await expect(page.getByText(/No se pudieron cargar las reuniones/)).toBeVisible();
  await expect(page.getByText(meeting.title, {exact: true})).toHaveCount(0);
  unavailable = false;
  await page.getByRole('button', {name: 'Reintentar'}).click();
  await expect(page.getByRole('heading', {name: meeting.title})).toBeVisible();
});

test('Reuniones conserva la edición pendiente de A al abrir B y volver a A desde búsqueda', async ({page}) => {
  await withChannel(page);
  const a = agendaFixture('reunion-a', 'Agenda A original');
  const b = agendaFixture('reunion-b', 'Agenda B');
  const edits = [];
  let verifiedA = 0;
  await page.route(url => url.pathname.startsWith('/api/planner/sessions'), route => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'PATCH') {
      edits.push(request.postDataJSON());
      return json(route, 503, {});
    }
    if (url.pathname.endsWith('/sessions')) return json(route, 200, {sessions: url.searchParams.has('q') ? [a] : [a,b], nextCursor: null});
    if (url.pathname.endsWith('/live')) return json(route, 200, {liveState: null});
    if (url.pathname.endsWith('/reunion-a') && url.searchParams.has('fresh')) verifiedA++;
    return json(route, 200, url.pathname.endsWith('/reunion-b') ? b : a);
  });
  await page.goto('/?guild=200&channel=300#planner-agenda');
  await page.getByRole('button', {name: 'Editar reunión', exact: true}).click();
  await page.getByRole('textbox', {name: 'Nombre de la reunión'}).fill('Título local pendiente');
  await page.evaluate(() => { location.hash = 'planner-session:reunion-b'; });
  await expect(page.getByRole('heading', {name: b.title})).toBeVisible();
  await page.getByRole('button', {name: 'Volver a Reuniones'}).click();
  const list = page.getByRole('region', {name: 'Historial de reuniones'});
  await list.getByRole('searchbox').fill('original');
  const initialCount = verifiedA;
  await list.getByRole('button', {name: 'Abrir la reunión Agenda A original'}).click();
  await expect(page.getByRole('heading', {name: 'Título local pendiente'})).toBeVisible();
  expect(verifiedA).toBeGreaterThan(initialCount);
  await page.getByRole('button', {name: 'Editar reunión', exact: true}).click();
  await page.getByRole('textbox', {name: 'Objetivo de la reunión'}).fill('Segunda edición');
  await expect.poll(() => edits.some(edit => edit.id === a.id && edit.title === 'Título local pendiente' && edit.description === 'Segunda edición')).toBe(true);
});


test('la biblioteca migra notas anteriores y conserva su audio al cambiar el nombre', async ({page}) => {
  await withAccount(page);
  await page.goto('/?pick=1');
  await expect(page.getByRole('heading', {name: 'Mis servidores'})).toBeVisible();
  await page.evaluate(async () => {
    const meta = {id: 'rec-anterior', name: 'Nota de la versión anterior', durationMs: 1000,
      createdAt: 1600000000000, sourcesLabel: 'Micrófono', mimeType: 'audio/wav'};
    const blob = new Blob(['audio de prueba'], {type: meta.mimeType});
    await new Promise((resolve, reject) => {
      const request = indexedDB.open('bardo-planner-recordings-v1@personal:100', 2);
      request.onupgradeneeded = () => {
        for (const name of ['audio', 'chunks', 'inprogress']) {
          request.result.createObjectStore(name, {keyPath: name === 'chunks' ? 'key' : 'id'});
        }
      };
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('audio', 'readwrite');
        tx.objectStore('audio').put({id: meta.id, blob, metadata: meta});
        tx.oncomplete = () => {db.close(); resolve();};
        tx.onerror = () => reject(tx.error);
      };
    });
  });
  await page.getByRole('link', {name: 'Notas de voz'}).click();
  await page.getByRole('button', {name: /Nota de la versión anterior/}).click();
  await page.getByRole('button', {name: 'Opciones de la nota'}).click();
  await page.getByRole('menuitem', {name: 'Cambiar nombre'}).click();
  const dialog = page.getByRole('dialog', {name: 'Cambiar nombre'});
  await dialog.getByRole('textbox').fill('Nota migrada');
  await dialog.getByRole('button', {name: /Guardar/}).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole('heading', {name: 'Nota migrada'})).toBeVisible();
  await page.reload();
  await page.getByRole('button', {name: /Nota migrada/}).click();
  const audio = page.getByRole('article', {name: 'Detalle de la nota'}).locator('audio');
  expect(await audio.evaluate(async item => (await (await fetch(item.src)).blob()).text())).toBe('audio de prueba');
});

test('abre Personal y crea un espacio privado aunque la cuenta no tenga servidores', async ({page}) => {
  await withAccount(page, []);
  const routes = [];
  const personal = {id: 'personal', name: 'Personal', role: 'owner'};
  const project = {id: 'estudio', name: 'Estudio privado', role: 'owner'};
  await page.route(url => url.pathname.startsWith('/api/web/private-spaces'), route => {
    const path = new URL(route.request().url()).pathname.replace('/api/web/private-spaces', '');
    routes.push(path);
    if (path.endsWith('/documents')) return json(route, 200, {documents: []});
    if (path === '/personal') return json(route, 200, {space: personal});
    if (path === '/estudio') return json(route, 200, {space: project, members: [], invites: []});
    if (path === '/estudio/invites') return json(route, 201, {token: 'a'.repeat(64)});
    if (path === '' && route.request().method() === 'POST') {
      expect(route.request().postDataJSON()).toEqual({name: project.name});
      return json(route, 201, {space: project});
    }
    return json(route, 200, {spaces: [personal]});
  });
  await page.goto('/');
  await page.getByRole('link', {name: 'Espacios privados'}).click();
  await page.getByRole('link', {name: /Personal/}).click();
  await expect(page.getByRole('heading', {name: 'Personal'})).toBeVisible();
  await expect(page.getByRole('link', {name: 'Nuevo documento'})).toBeVisible();
  await page.getByRole('link', {name: 'Espacios privados'}).click();
  await page.getByRole('button', {name: 'Nuevo espacio'}).click();
  await page.getByLabel('Nombre del espacio').fill(project.name);
  await page.getByRole('button', {name: 'Crear espacio', exact: true}).click();
  await expect(page.getByRole('heading', {name: 'Estudio privado'})).toBeVisible();
  await page.getByRole('combobox', {name: 'Permiso de la invitación'}).selectOption('editor');
  await page.getByRole('button', {name: 'Crear invitación'}).click();
  await expect(page.getByRole('textbox', {name: 'Enlace de invitación'})).toHaveValue(/#invite=a{64}$/);
  expect(routes).toContain('/personal/documents');
  await expectNoHorizontalOverflow(page);
});

test('actualiza los permisos privados al volver y deja de mostrar un documento revocado', async ({page}) => {
  await withAccount(page, []);
  let role = 'editor';
  await page.route(url => url.pathname.startsWith('/api/web/private-spaces'), route => {
    if (!role) return json(route, 404, {message: 'Este espacio ya no está disponible.'});
    if (route.request().url().endsWith('/documents/d1')) {
      return json(route, 200, {document: {id: 'd1', title: 'Informe', markdown: 'Contenido privado'}});
    }
    return json(route, 200, {space: {id: 'estudio', name: 'Estudio', role}});
  });
  await page.goto('/?private=estudio&doc=d1');
  await expect(page.getByLabel('Contenido en Markdown')).toHaveValue('Contenido privado');
  role = 'viewer';
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('button', {name: 'Guardar documento'})).toHaveCount(0);
  await expect(page.getByText('Contenido privado')).toBeVisible();
  role = null;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByText('Este espacio ya no está disponible.')).toBeVisible();
  await expect(page.getByText('Contenido privado')).toHaveCount(0);
});

test('la recuperación de audio espera a la pestaña anterior y conserva los fragmentos en orden', async ({page}) => {
  await withAccount(page);
  await page.goto('/?pick=1');
  await expect(page.getByRole('heading', {name: 'Mis servidores'})).toBeVisible();
  const lock = 'bardo:audio:personal:100';
  const previous = await page.context().newPage();
  await previous.goto('/favicon.svg');
  await previous.evaluate(name => new Promise(resolve => {
    void navigator.locks.request(name, () => new Promise(release => {
      window.releaseCapture = release;
      resolve();
    }));
  }), lock);
  try {
    await page.evaluate(() => new Promise((resolve, reject) => {
      const open = indexedDB.open('bardo-planner-recordings-v1@personal:100', 3);
      open.onupgradeneeded = () => {
        for (const name of ['audio', 'personal-notes', 'inprogress', 'chunks']) {
          open.result.createObjectStore(name, {keyPath: name === 'chunks' ? 'key' : 'id'});
        }
      };
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction(['inprogress', 'chunks'], 'readwrite');
        const id = 'rec-pendiente';
        tx.objectStore('inprogress').put({id, sessionId: 'personal-audio', startedAt: Date.now(),
          mimeType: 'audio/webm', blockTitle: 'Entrevista', timesliceMs: 500, sourcesLabel: 'Micrófono'});
        tx.oncomplete = () => {db.close(); resolve();};
        tx.onabort = () => {db.close(); reject(tx.error);};
        // Preparar la representación portátil que Bardo usa también cuando
        // WebKit privado no permite persistir Blob directamente en IndexedDB.
        for (const seq of [1, 0]) tx.objectStore('chunks').put({
          key: id + ':' + String(seq).padStart(8, '0'), recordingId: id, seq,
          audioBytes: new TextEncoder().encode(String(seq)).buffer, audioType: 'audio/webm',
        });
      };
    }));
    await page.getByRole('link', {name: 'Notas de voz'}).click();
    const note = page.getByRole('button', {name: /Entrevista \(recuperada\)/});
    await expect(page.getByRole('region', {name: 'Biblioteca de notas de voz'})).toBeVisible();
    const waiting = () => page.evaluate(async name =>
      (await navigator.locks.query()).pending.filter(item => item.name === name).length, lock);
    await expect.poll(waiting).toBe(1);
    await expect(note).toHaveCount(0);
    await page.getByRole('link', {name: 'Mis servidores'}).click();
    await expect.poll(waiting).toBe(0);
    await page.getByRole('link', {name: 'Notas de voz'}).click();
    await expect.poll(waiting).toBe(1);
    await previous.evaluate(() => window.releaseCapture());
    await note.click();
    const audio = page.getByRole('article', {name: 'Detalle de la nota'}).locator('audio');
    expect(await audio.evaluate(async el => (await fetch(el.src)).text())).toBe('01');
    await page.reload();
    await expect(note).toHaveCount(1);
  } finally {
    await previous.close();
  }
});

test('permisos privados conserva aportes al perder acceso y recupera la edición al volver', async ({page}) => {
  await withAccount(page, []);
  let allowed = true;
  await page.route(url => url.pathname.startsWith('/api/web/private-spaces'), route => {
    if (route.request().url().endsWith('/documents/d1')) {
      if (!allowed) return json(route, 404, {message: 'Sin acceso al documento'});
      return json(route, 200, {document: {id: 'd1', title: 'Plan', markdown: 'Original privado', updatedAt: 'v1', role: 'editor'}});
    }
    return json(route, 200, {space: {id: 'equipo', name: 'Estudio', role: 'viewer'}});
  });
  await page.goto('/?private=equipo&doc=d1');
  const field = page.getByLabel('Contenido en Markdown');
  await field.fill('Original privado · mi contribución');
  await page.reload();
  await expect(field).toHaveValue('Original privado · mi contribución');
  allowed = false;
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByText('Sin acceso al documento')).toBeVisible();
  await expect(field).toHaveCount(0);
  await expect(page.getByLabel('Texto añadido en este dispositivo')).toHaveValue(' · mi contribución');
  await expectNoHorizontalOverflow(page);
  allowed = true;
  await page.getByRole('button', {name: 'Reintentar'}).click();
  await expect(field).toHaveValue('Original privado · mi contribución');
  await page.route('**/private-spaces/equipo/documents/d1', route => route.fulfill({status: 401, body: ''}));
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.getByRole('link', {name: 'Volver a entrar'})).toBeVisible();
  await expect(field).toHaveCount(0);
  await expect(page.getByLabel('Texto añadido en este dispositivo')).toHaveCount(0);
});

test('permisos privados evita aplicar un borrador a una versión ajena', async ({page}) => {
  await withAccount(page, []);
  let version = 'v1';
  await page.route(url => url.pathname.startsWith('/api/web/private-spaces'), route => {
    const document = {id: 'd1', title: 'Plan', markdown: version, updatedAt: version, role: 'editor'};
    if (route.request().url().endsWith('/documents/d1')) return json(route, 200, {document});
    return json(route, 200, {space: {id: 'equipo', name: 'Estudio', role: 'editor'}});
  });
  await page.goto('/?private=equipo&doc=d1');
  const field = page.getByLabel('Contenido en Markdown');
  await field.fill('v1 aporte local');
  version = 'v2';
  await page.reload();
  await expect(field).toHaveCount(0);
  await expect(page.getByLabel('Texto añadido en este dispositivo')).toHaveValue(' aporte local');
  await page.getByRole('button', {name: 'Descartar borrador'}).click();
  await page.getByRole('alertdialog').getByRole('button', {name: 'Descartar borrador'}).click();
  await expect(field).toHaveValue('v2');
});

test('permisos privados permite archivar, restaurar, limitar un documento y transferir', async ({page}) => {
  await withAccount(page, []);
  const space = {id: 'equipo', name: 'Estudio', role: 'owner', archivedAt: null};
  const members = [{name: 'Ana', userId: '22', role: 'editor'}];
  let permissions = [];
  await page.route(url => url.pathname.startsWith('/api/web/private-spaces'), route => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === 'PATCH') {
      const {action, permission, userId} = request.postDataJSON();
      if (permission) permissions = [permission];
      else if (action === 'transfer' && userId === '22') space.role = 'editor';
      else space.archivedAt = action === 'archive' ? '2026-12-14' : null;
      return json(route, 200, {ok: true});
    }
    const document = {id: 'd1', title: 'Plan', markdown: 'Plan actual', updatedAt: '2026-12-14', role: space.role};
    if (path.endsWith('/documents/d1')) return json(route, 200, {document, permissions});
    if (path.endsWith('/documents')) return json(route, 200, {documents: [document]});
    return json(route, 200, {space, members, invites: []});
  });
  await page.goto('/?private=equipo');
  const confirm = async name => {
    await page.getByRole('button', {name, exact: true}).click();
    await page.getByRole('alertdialog').getByRole('button', {name, exact: true}).click();
  };
  await confirm('Archivar espacio');
  await expect(page.getByRole('link', {name: 'Nuevo documento'})).toHaveCount(0);
  await page.getByRole('button', {name: 'Restaurar espacio'}).click();
  await expect(page.getByRole('link', {name: 'Nuevo documento'})).toBeVisible();
  await page.getByRole('link', {name: /Plan/}).click();
  const select = page.getByLabel('Acceso al documento de Ana');
  await select.selectOption('none');
  await expect(select).toHaveValue('none');
  await expectNoHorizontalOverflow(page);
  await page.getByRole('link', {name: 'Estudio', exact: true}).click();
  await expectNoHorizontalOverflow(page);
  await confirm('Transferir propiedad');
  await expect(page.getByRole('button', {name: 'Salir del espacio'})).toBeVisible();
  await expect(page.getByText('Personas y permisos')).toHaveCount(0);
  await expect(page.getByRole('link', {name: /Plan/})).toContainText('Puede editar');
  await expectNoHorizontalOverflow(page);
});

test('permisos privados previsualiza el espacio sin consumir la invitación', async ({page}) => {
  await withAccount(page, []);
  const token = 'a'.repeat(64);
  const bodies = [];
  await page.route('**/api/web/private-spaces/invite', route => {
    bodies.push(route.request().postDataJSON());
    return json(route, 200, {invitation: {name: 'Equipo invitado', role: 'viewer', expiresAt: '2026-12-20'}});
  });
  await page.goto('/?private=1#invite=' + token);
  await expect(page.getByText('Equipo invitado')).toBeVisible();
  await expect(page.getByRole('button', {name: 'Aceptar invitación'})).toBeVisible();
  expect(bodies.every(body => body.previewToken === token && !body.token)).toBeTruthy();
});
