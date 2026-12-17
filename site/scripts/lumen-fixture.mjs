// The signed-in Web shell and channel use the same fictional team as the demos.
import {buildPreviewSeed} from '../../portfolio/mock/preview-data.mjs';
import {NOW_ISO, TIME_ZONE} from '../../portfolio/mock/data.mjs';
import {resolveMeetingTime} from '../../src/meeting-time.js';
import demo from '../src/lib/demo-data.json' with {type: 'json'};

// buildPreviewSeed appends meetings to a shared list. Build it once, then
// isolate every capture so repetitions don't stack in the same time slot.
const base = buildPreviewSeed(Date.parse(NOW_ISO));

export function channelSeed(theme) {
  const seed = structuredClone(base);
  seed.storage['bardo.workspace.name.v1'] = demo.workspace;
  seed.storage['bardo-theme-preference'] = theme;
  const rows = seed.globals.__bardoChannelSessions;
  const short = {'Seguimiento del piloto móvil':'Seguimiento', 'Crítica de diseño · Pagos recurrentes':'Crítica de diseño', 'Observaciones del test moderado':'Test moderado'};
  for (const row of rows) row.title = short[row.title] || row.title;
  for (const [day, startTime, title, member] of [
    [19,'12:00','Revisión de textos','josefina'], [19,'14:00','Piloto móvil','sofia'],
    [20,'09:00','Métricas del piloto','ignacia'], [21,'13:30','Pruebas de registro','camila'],
    [22,'12:30','Escaneo de cédula','sofia'], [23,'14:00','Retro del equipo','camila'],
  ]) {
    const date = '2026-10-' + day;
    rows.push({id: 'lumen-' + date + '-' + startTime, date, startTime, title, status: 'scheduled',
      timeZone: TIME_ZONE, scheduledAt: resolveMeetingTime(date, startTime, TIME_ZONE).scheduledAt,
      targetDuration: 60, hostName: demo.members[member].name, updatedAt: NOW_ISO, blocks: []});
  }
  return seed;
}

export async function privateSpace(page, id) {
  // Same meta flag as the deployed Worker. All session and space data stays local.
  await page.route(url => url.pathname === '/', async route => {
    const response = await route.fetch();
    const body = (await response.text()).replace('<head>', '<head><meta name="bardo-web" content="1">');
    await route.fulfill({response, body});
  });
  const personal = id === 'personal';
  const titles = personal
    ? [
      'Preguntas para mi próxima entrevista', 'Ideas para el piloto móvil', 'Notas de la semana',
      'Pendientes de diseño', 'Borrador de la invitación', 'Referencias de navegación',
      'Dudas para la reunión del lunes', 'Pruebas en Android', 'Lecturas pendientes', 'Objetivos de octubre',
    ]
    : ['Guion de entrevistas', 'Hallazgos del piloto móvil'];
  const data = {
    session: {user: {id: 'u-sofia', global_name: demo.members.sofia.name, username:'sofia.herrera'}},
    ['private-spaces/' + id]: {
      space: {id, name: personal ? 'Personal' : 'Investigación', role: 'owner'},
      members: [{userId: 'u-camila', name: demo.members.camila.name, role: 'editor'},
        {userId: 'u-josefina', name: demo.members.josefina.name, role: 'viewer'}], invites: [],
    },
    ['private-spaces/' + id + '/documents']: {
      documents: titles.map((title, index) => ({id:'doc-' + index, title, updatedAt:new Date(Date.parse(NOW_ISO)-index*86400000).toISOString()})),
    },
  };
  await page.route('**/api/**', route => {
    const key = new URL(route.request().url()).pathname.replace('/api/web/', '');
    return route.fulfill({json: data[key] || {}});
  });
}
