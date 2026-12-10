// Servidores y canales que una persona puede abrir fuera de Discord. Se consulta
// con el bot, así que solo aparecen servidores donde Bardo está instalado.
//
// Los permisos salen de createDiscordPermissionChecker, el mismo cálculo de
// siempre: aquí solo se le entregan precargados el servidor, los roles, el
// miembro y los canales para no pedir a Discord cada canal por separado.
import {
  DiscordUnavailableError,
  createDiscordPermissionChecker,
  isDiscordUnavailableError,
  retryAfterFromResponse,
} from './discord-permissions.js';

const DISCORD_API_BASE = 'https://discord.com/api/v10';

// Texto, voz, anuncios, escenario y foros: la Activity también se abre en ellos.
const CHANNEL_TYPES = new Set([0, 2, 5, 13, 15]);
const CATEGORY_TYPE = 4;

// Cada servidor cuesta una consulta para saber si la persona es miembro y tres
// más si lo es; el límite del bot es compartido por todas las personas.
const BOT_GUILDS_PAGE = 200;
const BOT_GUILDS_MAX_PAGES = 5;
const MAX_GUILDS_CHECKED = 50;
const MAX_GUILDS_LISTED = 25;
const CONCURRENCY = 8;

// Abrir el selector varias veces seguidas no vuelve a recorrer Discord.
const RESULT_TTL_MS = 60_000;
const resultCaches = new WeakMap();
const botGuildCaches = new WeakMap();

async function discordGet(env, path, {notFound} = {}) {
  const fetchImpl = env.DISCORD_FETCH || fetch;
  let response;
  try {
    response = await fetchImpl(`${DISCORD_API_BASE}${path}`, {
      headers: {Authorization: `Bot ${String(env.DISCORD_TOKEN).trim()}`},
    });
  } catch (cause) {
    throw new DiscordUnavailableError('Discord API network failure', {cause});
  }
  if (response.status === 429 || response.status >= 500) {
    throw new DiscordUnavailableError(`Discord API ${response.status}`, {
      status: response.status,
      retryAfterMs: await retryAfterFromResponse(response),
    });
  }
  if (response.status === 404 && notFound !== undefined) return notFound;
  if (!response.ok) {
    const error = new Error(`Discord API ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

async function fetchBotGuilds(env) {
  const guilds = [];
  let after = '0';
  for (let page = 0; page < BOT_GUILDS_MAX_PAGES; page += 1) {
    const batch = await discordGet(env, `/users/@me/guilds?limit=${BOT_GUILDS_PAGE}&after=${after}`);
    if (!Array.isArray(batch)) throw new Error('Unexpected guild list');
    guilds.push(...batch.filter(guild => guild?.id));
    if (batch.length < BOT_GUILDS_PAGE) return {guilds, complete: true};
    after = String(batch[batch.length - 1]?.id || after);
  }
  return {guilds, complete: false};
}

// La lista de instalaciones es común a todas las cuentas; nunca contiene
// permisos de usuario. Cacheamos solo respuestas completas y resueltas.
async function listBotGuilds(env) {
  if (Number(env.DISCORD_PERMISSION_CACHE_TTL_MS) === 0) return fetchBotGuilds(env);
  const fetchImpl = env.DISCORD_FETCH || fetch;
  const token = String(env.DISCORD_TOKEN).trim();
  let cache = botGuildCaches.get(fetchImpl);
  if (!cache) { cache = new Map(); botGuildCaches.set(fetchImpl, cache); }
  const hit = cache.get(token);
  if (hit && hit.expiresAt > Date.now()) return hit.result;
  const result = await fetchBotGuilds(env);
  if (result.complete) cache.set(token, {result, expiresAt: Date.now() + RESULT_TTL_MS});
  return result;
}

/** fetch que responde con datos ya cargados y deja pasar todo lo demás a Discord. */
function preloadedFetch(baseFetch, responses) {
  return async (input, init) => {
    const method = String(init?.method || 'GET').toUpperCase();
    const key = String(input);
    if (method === 'GET' && responses.has(key)) return Response.json(responses.get(key));
    return baseFetch(input, init);
  };
}

function sortChannels(visible, all) {
  const categoryPosition = new Map(all
    .filter(channel => Number(channel?.type) === CATEGORY_TYPE)
    .map(channel => [String(channel.id), Number(channel.position) || 0]));
  const categoryName = new Map(all
    .filter(channel => Number(channel?.type) === CATEGORY_TYPE)
    .map(channel => [String(channel.id), channel.name || null]));
  const sortKey = channel => [
    channel.parent_id ? categoryPosition.get(String(channel.parent_id)) ?? 0 : -1,
    Number(channel.position) || 0,
  ];
  return [...visible]
    .sort((a, b) => {
      const [categoryA, positionA] = sortKey(a);
      const [categoryB, positionB] = sortKey(b);
      return categoryA - categoryB || positionA - positionB || String(a.name || '').localeCompare(String(b.name || ''), 'es');
    })
    .map(channel => ({
      id: String(channel.id),
      name: channel.name || 'canal',
      type: Number(channel.type),
      category: channel.parent_id ? categoryName.get(String(channel.parent_id)) || null : null,
    }));
}

/** Canales visibles de un servidor, o null si la persona no es miembro. */
async function visibleGuild(env, guild, userId, {directoryOnly = false} = {}) {
  const guildId = String(guild.id);
  const encodedGuild = encodeURIComponent(guildId);
  const memberPath = `/guilds/${encodedGuild}/members/${encodeURIComponent(userId)}`;
  const member = await discordGet(env, memberPath, {notFound: null});
  if (!member) return null;
  if (String(member.user?.id) !== String(userId) || !Array.isArray(member.roles)) {
    throw new DiscordUnavailableError('Unexpected Discord member data');
  }

  // El home necesita solo verificar membresía. Los permisos y canales se
  // consultan al elegir el servidor (o para un servidor reciente).
  if (directoryOnly) return {id: guildId, name: guild.name || 'Servidor', icon: guild.icon ?? null, channels: null};

  const [guildData, roles, channels] = await Promise.all([
    discordGet(env, `/guilds/${encodedGuild}`),
    discordGet(env, `/guilds/${encodedGuild}/roles`),
    discordGet(env, `/guilds/${encodedGuild}/channels`),
  ]);
  if (String(guildData?.id) !== guildId || !Array.isArray(roles) || !Array.isArray(channels)) {
    throw new DiscordUnavailableError('Unexpected Discord guild data');
  }
  const all = channels;
  const candidates = all.filter(channel => channel?.id && CHANNEL_TYPES.has(Number(channel.type)));

  const responses = new Map([
    [`${DISCORD_API_BASE}/guilds/${encodedGuild}`, guildData],
    [`${DISCORD_API_BASE}${memberPath}`, member],
    [`${DISCORD_API_BASE}/guilds/${encodedGuild}/roles`, roles],
  ]);
  for (const channel of all) {
    if (channel?.id) responses.set(`${DISCORD_API_BASE}/channels/${encodeURIComponent(channel.id)}`, {guild_id: guildId, ...channel});
  }
  const checker = createDiscordPermissionChecker(
    {...env, DISCORD_FETCH: preloadedFetch(env.DISCORD_FETCH || fetch, responses)},
    guildId,
    userId,
  );

  const visible = [];
  for (const channel of candidates) {
    if (await checker.canViewChannel(String(channel.id))) visible.push(channel);
  }

  return {
    id: guildId,
    name: guildData?.name || guild.name || 'Servidor',
    icon: guildData?.icon ?? guild.icon ?? null,
    channels: sortChannels(visible, all),
  };
}

/** Consulta solo el servidor solicitado y verifica los permisos actuales.
 * El resumen de contenido no reutiliza un directorio con permisos antiguos ni
 * depende del límite de servidores del selector. 403/404 no revelan metadatos.
 */
export async function userGuildForContent(env, guildId, userId) {
  try {
    return await visibleGuild({...env, DISCORD_PERMISSION_CACHE_TTL_MS: 0}, {id: guildId}, userId);
  } catch (error) {
    if (error?.status === 403 || error?.status === 404) return null;
    throw error;
  }
}

async function loadUserChannels(env, userId, {directoryOnly = false, recentGuilds = []} = {}) {
  const {guilds: botGuilds, complete} = await listBotGuilds(env);
  let truncated = !complete || botGuilds.length > MAX_GUILDS_CHECKED;
  const pending = botGuilds.slice(0, MAX_GUILDS_CHECKED);
  const guilds = [];
  let unavailable = null;

  // Pool de trabajo: una respuesta lenta ya no detiene todo un lote.
  // El límite de concurrencia protege el rate limit compartido de Discord.
  let cursor = 0;
  const results = new Array(pending.length);
  const recent = new Set(recentGuilds);
  await Promise.all(Array.from({length: Math.min(CONCURRENCY, pending.length)}, async () => {
    while (cursor < pending.length && guilds.length < MAX_GUILDS_LISTED) {
      const index = cursor++;
      const guild = pending[index];
      try {
        const value = await visibleGuild(env, guild, userId, {directoryOnly: directoryOnly && !recent.has(String(guild.id))});
        if (value) { results[index] = value; guilds.push(value); }
      } catch (error) {
        if (isDiscordUnavailableError(error)) unavailable = error;
        else console.warn('Bardo web: servidor omitido', error?.message || error);
      }
    }
  }));
  truncated ||= cursor < pending.length || guilds.length > MAX_GUILDS_LISTED;

  if (unavailable && !guilds.length) throw unavailable;

  return {
    guilds: results.filter(Boolean).slice(0, MAX_GUILDS_LISTED).sort((a, b) => a.name.localeCompare(b.name, 'es')),
    truncated,
    partial: Boolean(unavailable),
  };
}

/** {guilds: [{id, name, icon, channels: [{id, name, type, category}]}], truncated, partial} */
export function listUserChannels(env, userId, options = {}) {
  const user = String(userId);
  const key = JSON.stringify([String(env.DISCORD_TOKEN).trim(), user, Boolean(options.directoryOnly), options.recentGuilds || []]);
  const configured = Number(env?.DISCORD_PERMISSION_CACHE_TTL_MS);
  const ttl = Number.isFinite(configured) ? configured : RESULT_TTL_MS;
  if (ttl <= 0) return loadUserChannels(env, user, options);

  const fetchImpl = env.DISCORD_FETCH || fetch;
  let cache = resultCaches.get(fetchImpl);
  if (!cache) {
    cache = new Map();
    resultCaches.set(fetchImpl, cache);
  }
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.promise;
  const promise = loadUserChannels(env, user, options);
  cache.set(key, {promise, expiresAt: Date.now() + ttl});
  const removeIncomplete = () => {
    if (cache.get(key)?.promise === promise) cache.delete(key);
  };
  promise.then(result => {
    if (result.partial) removeIncomplete();
  }, removeIncomplete);
  if (cache.size > 1_000) cache.delete(cache.keys().next().value);
  return promise;
}
