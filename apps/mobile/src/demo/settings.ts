// Demo de Ajustes. EQUIPO: shell (Ajustes es parte del shell).
// Formas de src/settings-api.js + settings-db.js: GET /api/settings (snapshot),
// GET/PATCH /api/settings/personal, PATCH /api/settings/space|server,
// POST /api/settings/detected-time-zone. Ajustes por canal (espacio) y por
// servidor, como el Worker.
import { DEMO_TIME_ZONE } from './seed';
import { demoChannelFor, demoWorkspaceName, setDemoWorkspaceName } from './app';
import { fail, ok, route, type DemoRequest } from './router';

type Theme = 'light' | 'dark' | 'system';
type Inherit<T> = T | null;

interface SpaceSettings { timeZone: Inherit<string>; taskChannelNotices: Inherit<boolean>; taskDmNotices: Inherit<boolean> }
interface ServerSettings extends SpaceSettings { timeZoneDetected: boolean }

const DEFAULTS = { timeZone: 'America/Santiago', taskChannelNotices: true, taskDmNotices: true };
const WORKSPACE_NAME_MAX = 60;

const personal: { taskDmNotices: boolean; theme: Theme | null } = { taskDmNotices: true, theme: null };
const spaces = new Map<string, SpaceSettings>();
const servers = new Map<string, ServerSettings>();

/** Personas que pueden gestionar el servidor en la demo: ninguna (muestra el aviso). */
const CAN_EDIT_SERVER = false;

function space(channelId: string): SpaceSettings {
  let value = spaces.get(channelId);
  if (!value) spaces.set(channelId, (value = { timeZone: null, taskChannelNotices: null, taskDmNotices: null }));
  return value;
}

function server(guildId: string): ServerSettings {
  let value = servers.get(guildId);
  if (!value) servers.set(guildId, (value = { timeZone: DEMO_TIME_ZONE, timeZoneDetected: true, taskChannelNotices: null, taskDmNotices: null }));
  return value;
}

function resolve(serverValues: ServerSettings, spaceValues: SpaceSettings) {
  const pick = <K extends keyof SpaceSettings>(key: K) => (spaceValues[key] !== null && spaceValues[key] !== undefined
    ? { value: spaceValues[key], source: 'space' }
    : serverValues[key] !== null && serverValues[key] !== undefined
      ? { value: serverValues[key], source: 'server' }
      : { value: DEFAULTS[key], source: 'default' });
  const timeZone = pick('timeZone');
  const channel = pick('taskChannelNotices');
  const dm = pick('taskDmNotices');
  return {
    timeZone: timeZone.value,
    taskChannelNotices: channel.value,
    taskDmNotices: dm.value,
    sources: { timeZone: timeZone.source, taskChannelNotices: channel.source, taskDmNotices: dm.source },
  };
}

function snapshot(entry: { guildId: string; channelId: string }) {
  const serverValues = server(entry.guildId);
  const spaceValues = space(entry.channelId);
  return {
    personal: { ...personal },
    space: { ...spaceValues, name: demoWorkspaceName(entry.channelId) },
    server: { ...serverValues },
    defaults: DEFAULTS,
    effective: resolve(serverValues, spaceValues),
    permissions: { canEditSpace: true, canEditServer: CAN_EDIT_SERVER },
    bot: {
      available: true,
      checks: [
        { id: 'messages', label: 'Publicar avisos en este canal', ok: true, detail: null },
        { id: 'threads', label: 'Crear hilos para hablar de una tarea', ok: false, detail: 'Faltan permisos para Bardo: Crear hilos públicos.' },
        { id: 'dm', label: 'Enviar mensajes directos', ok: null, detail: 'Si alguien tiene los mensajes directos cerrados, solo verá la mención.' },
      ],
    },
  };
}

const unauthorized = () => fail(401, 'unauthorized', 'Tu sesión venció. Vuelve a entrar a Bardo.');

function isValidTimeZone(value: unknown) {
  if (typeof value !== 'string' || !value || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

/** Igual que cleanFields de settings-api.js. */
function cleanFields(payload: Record<string, unknown>, { allowName = false, allowInherit = true } = {}) {
  const fields: Record<string, unknown> = {};
  if ('timeZone' in payload) {
    if (payload.timeZone === null && allowInherit) fields.timeZone = null;
    else if (!isValidTimeZone(payload.timeZone)) return { error: fail(422, 'invalid_time_zone', 'Esa zona horaria no existe. Elige una de la lista.') };
    else fields.timeZone = payload.timeZone;
  }
  for (const key of ['taskChannelNotices', 'taskDmNotices']) {
    if (!(key in payload)) continue;
    const value = payload[key];
    if (value === null && allowInherit) fields[key] = null;
    else if (typeof value !== 'boolean') return { error: fail(422, 'invalid_value', 'Ese valor no es válido.') };
    else fields[key] = value;
  }
  if (allowName && 'name' in payload) {
    const name = String(payload.name ?? '').replace(/\s+/g, ' ').trim();
    if (name.length > WORKSPACE_NAME_MAX) return { error: fail(422, 'name_too_long', `El nombre puede tener hasta ${WORKSPACE_NAME_MAX} caracteres.`) };
    fields.name = name;
  }
  return { fields };
}

function body(request: DemoRequest): Record<string, unknown> {
  return request.body && typeof request.body === 'object' && !Array.isArray(request.body) ? request.body : {};
}

route('GET', '/api/settings', request => {
  const entry = demoChannelFor(request);
  if (!entry) return unauthorized();
  return ok(snapshot(entry));
});

route('GET', '/api/settings/personal', request => {
  if (!demoChannelFor(request)) return unauthorized();
  return ok({ personal: { ...personal } });
});

route('PATCH', '/api/settings/personal', request => {
  const entry = demoChannelFor(request);
  if (!entry) return unauthorized();
  const payload = body(request);
  const fields: Partial<typeof personal> = {};
  if ('taskDmNotices' in payload) {
    if (typeof payload.taskDmNotices !== 'boolean') return fail(422, 'invalid_value', 'Ese valor no es válido.');
    fields.taskDmNotices = payload.taskDmNotices;
  }
  if ('theme' in payload) {
    if (!['light', 'dark', 'system'].includes(payload.theme as string)) return fail(422, 'invalid_theme', 'Ese tema no existe.');
    fields.theme = payload.theme as Theme;
  }
  if (!Object.keys(fields).length) return fail(422, 'invalid_value', 'Ese valor no es válido.');
  Object.assign(personal, fields);
  if (!('taskDmNotices' in fields)) return ok({ personal: { ...personal } });
  return ok(snapshot(entry));
});

route('PATCH', '/api/settings/space', request => {
  const entry = demoChannelFor(request);
  if (!entry) return unauthorized();
  const parsed = cleanFields(body(request), { allowName: true });
  if (parsed.error) return parsed.error;
  const { name, ...fields } = parsed.fields;
  if (name !== undefined) setDemoWorkspaceName(entry.channelId, (name as string) || null);
  Object.assign(space(entry.channelId), fields);
  return ok(snapshot(entry));
});

route('PATCH', '/api/settings/server', request => {
  const entry = demoChannelFor(request);
  if (!entry) return unauthorized();
  if (!CAN_EDIT_SERVER) return fail(403, 'server_settings_forbidden', 'Solo quien administra el servidor en Discord puede cambiar estos ajustes.');
  const parsed = cleanFields(body(request));
  if (parsed.error) return parsed.error;
  Object.assign(server(entry.guildId), parsed.fields, 'timeZone' in parsed.fields ? { timeZoneDetected: false } : {});
  return ok(snapshot(entry));
});

route('POST', '/api/settings/detected-time-zone', request => {
  const entry = demoChannelFor(request);
  if (!entry) return unauthorized();
  const timeZone = body(request).timeZone;
  if (!isValidTimeZone(timeZone)) return fail(422, 'invalid_time_zone', 'Zona horaria no válida.');
  const current = server(entry.guildId);
  if (current.timeZone) return ok({ saved: false });
  Object.assign(current, { timeZone, timeZoneDetected: true });
  return ok({ saved: true });
});

/** Solo para pruebas: vuelve a los valores iniciales. */
export function resetDemoSettings() {
  Object.assign(personal, { taskDmNotices: true, theme: null });
  spaces.clear();
  servers.clear();
}
