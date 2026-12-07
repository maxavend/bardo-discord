const DISCORD_API_BASE = 'https://discord.com/api/v10';

export const DISCORD_PERMISSION = {
  ADMINISTRATOR: 1n << 3n,
  MANAGE_CHANNELS: 1n << 4n,
  MANAGE_GUILD: 1n << 5n,
  VIEW_CHANNEL: 1n << 10n,
  SEND_MESSAGES: 1n << 11n,
  READ_MESSAGE_HISTORY: 1n << 16n,
  MANAGE_MESSAGES: 1n << 13n,
  MANAGE_EVENTS: 1n << 33n,
  MANAGE_THREADS: 1n << 34n,
  CREATE_PUBLIC_THREADS: 1n << 35n,
  SEND_MESSAGES_IN_THREADS: 1n << 38n,
};

function asPermissionBits(value) {
  try {
    return BigInt(value ?? 0);
  } catch {
    return 0n;
  }
}

function applyOverwrite(permissions, overwrite) {
  if (!overwrite) return permissions;
  const deny = asPermissionBits(overwrite.deny);
  const allow = asPermissionBits(overwrite.allow);
  return (permissions & ~deny) | allow;
}

function combineRoleOverwrites(overwrites, roleIds) {
  let allow = 0n;
  let deny = 0n;
  const roles = new Set(roleIds || []);

  for (const overwrite of overwrites || []) {
    if (String(overwrite?.type) !== '0' || !roles.has(String(overwrite?.id))) continue;
    allow |= asPermissionBits(overwrite.allow);
    deny |= asPermissionBits(overwrite.deny);
  }

  return {allow, deny};
}

function applyCombinedRoleOverwrites(permissions, combined) {
  return (permissions & ~combined.deny) | combined.allow;
}

/**
 * Channel permissions of any member (or of a bare role, with `roleIds: [id]`),
 * from data already loaded: guild roles and the channel's own overwrites.
 * Same order as Discord: base roles → @everyone → roles → member overwrite.
 */
function memberChannelPermissions({guildId, ownerId = null, roleMap, overwrites = [], userId = null, roleIds = []}) {
  if (userId && String(ownerId) === String(userId)) return ~0n;
  let permissions = asPermissionBits(roleMap.get(String(guildId))?.permissions);
  for (const roleId of roleIds) permissions |= asPermissionBits(roleMap.get(String(roleId))?.permissions);
  if ((permissions & DISCORD_PERMISSION.ADMINISTRATOR) === DISCORD_PERMISSION.ADMINISTRATOR) return ~0n;
  permissions = applyOverwrite(permissions, overwrites.find(
    overwrite => String(overwrite?.type) === '0' && String(overwrite?.id) === String(guildId)));
  permissions = applyCombinedRoleOverwrites(permissions, combineRoleOverwrites(overwrites, roleIds));
  if (userId) {
    permissions = applyOverwrite(permissions, overwrites.find(
      overwrite => String(overwrite?.type) === '1' && String(overwrite?.id) === String(userId)));
  }
  return permissions;
}

const allowsView = permissions => (permissions & DISCORD_PERMISSION.VIEW_CHANNEL) === DISCORD_PERMISSION.VIEW_CHANNEL;

// The member directory is shared by everyone in a guild for a few minutes, so
// reopening Bardo (or looping the endpoint) cannot burn the bot's rate limit.
const MEMBER_LIST_TTL_MS = 5 * 60 * 1000;
const memberListCaches = new WeakMap();

function sharedMemberList(fetchImpl, guildId, load) {
  let cache = memberListCaches.get(fetchImpl);
  if (!cache) {
    cache = new Map();
    memberListCaches.set(fetchImpl, cache);
  }
  const hit = cache.get(guildId);
  if (hit && hit.expiresAt > Date.now()) return hit.promise;
  const promise = load();
  cache.set(guildId, {promise, expiresAt: Date.now() + MEMBER_LIST_TTL_MS});
  promise.catch(() => cache.delete(guildId));
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  return promise;
}

// List Guild Members pages (1000 each). Enough for team servers; larger ones
// keep the on-demand search for whoever is past the cap.
const MEMBER_LIST_PAGE = 1000;
const MEMBER_LIST_MAX_PAGES = 3;

const PERMISSION_CACHE_TTL_MS = 60_000;
const DEFAULT_RETRY_AFTER_MS = 2_000;

/**
 * Discord could not answer (rate limit, 5xx or network failure). This is NOT a
 * permission denial: callers must surface it as a retryable 503 instead of a
 * 403, otherwise a transient Discord hiccup looks like "no access" and the
 * client drops the write.
 */
export class DiscordUnavailableError extends Error {
  constructor(message, {status = null, retryAfterMs = DEFAULT_RETRY_AFTER_MS, cause} = {}) {
    super(message);
    this.name = 'DiscordUnavailableError';
    this.code = 'discord_unavailable';
    this.status = status;
    this.retryAfterMs = Math.max(0, Math.round(Number(retryAfterMs) || DEFAULT_RETRY_AFTER_MS));
    if (cause) this.cause = cause;
  }
}

export function isDiscordUnavailableError(error) {
  return error instanceof DiscordUnavailableError || error?.code === 'discord_unavailable';
}

export function discordUnavailableResponse(error) {
  const retryAfterMs = error?.retryAfterMs || DEFAULT_RETRY_AFTER_MS;
  return new Response(JSON.stringify({
    error: 'discord_unavailable',
    message: 'Discord no respondió al revisar tus permisos. Volviendo a intentar…',
    retryAfterMs,
  }), {
    status: 503,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Retry-After': String(Math.max(1, Math.ceil(retryAfterMs / 1000))),
    },
  });
}

export async function retryAfterFromResponse(response) {
  const header = Number(response.headers?.get?.('retry-after'));
  let bodySeconds = NaN;
  try {
    const payload = await response.clone().json();
    bodySeconds = Number(payload?.retry_after);
  } catch {
    // Discord sometimes answers 5xx with HTML; fall back to the header/default.
  }
  const seconds = Number.isFinite(bodySeconds) && bodySeconds > 0
    ? bodySeconds
    : (Number.isFinite(header) && header > 0 ? header : NaN);
  return Number.isFinite(seconds) ? seconds * 1000 : DEFAULT_RETRY_AFTER_MS;
}

async function readDiscord(path, botToken, fetchImpl = fetch) {
  let response;
  try {
    response = await fetchImpl(`${DISCORD_API_BASE}${path}`, {
      headers: {Authorization: `Bot ${botToken}`},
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
  if (!response.ok) {
    const error = new Error(`Discord API ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return response.json();
}

// Per-isolate cache of computed channel permissions. Keyed by the fetch
// implementation so tests (which inject DISCORD_FETCH) never share entries.
const permissionCaches = new WeakMap();

function permissionCacheFor(fetchImpl) {
  let cache = permissionCaches.get(fetchImpl);
  if (!cache) {
    cache = new Map();
    permissionCaches.set(fetchImpl, cache);
  }
  return cache;
}

export function clearDiscordPermissionCache(fetchImpl = fetch) {
  permissionCaches.delete(fetchImpl);
}

export function createDiscordPermissionChecker(env, guildId, userId) {
  const botToken = env?.DISCORD_TOKEN?.trim();
  const fetchImpl = env?.DISCORD_FETCH || fetch;
  const cache = new Map();

  const cached = (key, loader) => {
    if (!cache.has(key)) cache.set(key, loader());
    return cache.get(key);
  };

  const loadGuild = () => cached('guild', () => readDiscord(`/guilds/${encodeURIComponent(guildId)}`, botToken, fetchImpl));
  const loadMember = () => cached('member', () => readDiscord(
    `/guilds/${encodeURIComponent(guildId)}/members/${encodeURIComponent(userId)}`,
    botToken,
    fetchImpl,
  ));
  const loadRoles = () => cached('roles', () => readDiscord(`/guilds/${encodeURIComponent(guildId)}/roles`, botToken, fetchImpl));
  const loadChannel = channelId => cached(`channel:${channelId}`, () => readDiscord(
    `/channels/${encodeURIComponent(channelId)}`,
    botToken,
    fetchImpl,
  ));

  // Threads take their parent's overwrites; category children keep their own.
  const channelOverwrites = async channel => {
    if (!channel) return [];
    if (![10, 11, 12].includes(channel.type)) return channel.permission_overwrites || [];
    if (!channel.parent_id) return [];
    const parent = await loadChannel(channel.parent_id);
    return parent && String(parent.guild_id) === String(guildId) ? parent.permission_overwrites || [] : [];
  };

  const listGuildMembers = () => cached('member-list', () => sharedMemberList(fetchImpl, guildId, async () => {
    const members = [];
    let after = '0';
    for (let page = 0; page < MEMBER_LIST_MAX_PAGES; page += 1) {
      const batch = await readDiscord(
        `/guilds/${encodeURIComponent(guildId)}/members?limit=${MEMBER_LIST_PAGE}&after=${after}`,
        botToken, fetchImpl,
      );
      if (!Array.isArray(batch)) throw new Error('Unexpected member list');
      members.push(...batch);
      if (batch.length < MEMBER_LIST_PAGE) return {members, complete: true};
      after = String(batch[batch.length - 1]?.user?.id || after);
    }
    return {members, complete: false};
  }));

  const permissionCache = permissionCacheFor(fetchImpl);
  const cacheTtlMs = Number.isFinite(Number(env?.DISCORD_PERMISSION_CACHE_TTL_MS))
    ? Number(env.DISCORD_PERMISSION_CACHE_TTL_MS)
    : PERMISSION_CACHE_TTL_MS;

  const computeChannelPermissions = async channelId => {
    if (!botToken || !guildId || !userId || !channelId) return 0n;

    const cacheKey = `${botToken}:${guildId}:${userId}:${channelId}`;
    const hit = permissionCache.get(cacheKey);
    if (cacheTtlMs > 0 && hit && hit.expiresAt > Date.now()) return hit.permissions;

    // Replace the previous grant as soon as a fresh check starts. Other API
    // requests can share this lookup, and a slower, older lookup cannot put
    // its result back after Discord confirms a revocation.
    const entry = {
      permissions: computeChannelPermissionsUncached(channelId),
      expiresAt: Date.now() + (cacheTtlMs > 0 ? cacheTtlMs : PERMISSION_CACHE_TTL_MS),
    };
    permissionCache.set(cacheKey, entry);
    if (permissionCache.size > 5_000) permissionCache.delete(permissionCache.keys().next().value);
    try {
      return await entry.permissions;
    } catch (error) {
      if (permissionCache.get(cacheKey) === entry) permissionCache.delete(cacheKey);
      throw error;
    } finally {
      if (cacheTtlMs <= 0 && permissionCache.get(cacheKey) === entry) permissionCache.delete(cacheKey);
    }
  };

  const computeChannelPermissionsUncached = async channelId => {
    const [guild, member, roles] = await Promise.all([loadGuild(), loadMember(), loadRoles()]);
    const channel = await loadChannel(channelId);
    if (!channel || String(channel.guild_id) !== String(guildId)) return 0n;

    const isOwner = String(guild?.owner_id) === String(userId);
    if (isOwner) return ~0n; // Owner has all permissions

    const roleMap = new Map((roles || []).map(role => [String(role.id), role]));
    let permissions = asPermissionBits(roleMap.get(String(guildId))?.permissions);
    for (const roleId of member?.roles || []) {
      permissions |= asPermissionBits(roleMap.get(String(roleId))?.permissions);
    }

    if ((permissions & DISCORD_PERMISSION.ADMINISTRATOR) === DISCORD_PERMISSION.ADMINISTRATOR) {
      return ~0n;
    }

    let permissionOverwrites = channel.permission_overwrites || [];
    // Only threads inherit overwrites. Category children have their own
    // overwrites, including an empty set when deliberately unsynced.
    if ([10, 11, 12].includes(channel.type)) {
      if (!channel.parent_id) return 0n;
      const parent = await loadChannel(channel.parent_id);
      if (!parent || String(parent.guild_id) !== String(guildId)) return 0n;
      permissionOverwrites = parent.permission_overwrites || [];
    }

    const everyoneOverwrite = permissionOverwrites.find(
      overwrite => String(overwrite?.type) === '0' && String(overwrite?.id) === String(guildId),
    );
    permissions = applyOverwrite(permissions, everyoneOverwrite);

    const roleOverwrites = combineRoleOverwrites(permissionOverwrites, member?.roles);
    permissions = applyCombinedRoleOverwrites(permissions, roleOverwrites);

    const memberOverwrite = permissionOverwrites.find(
      overwrite => String(overwrite?.type) === '1' && String(overwrite?.id) === String(userId),
    );
    permissions = applyOverwrite(permissions, memberOverwrite);

    // Timed-out members can still read, but nothing else (Discord's own rule).
    const timeoutUntil = Date.parse(member?.communication_disabled_until || '');
    if (Number.isFinite(timeoutUntil) && timeoutUntil > Date.now()) {
      permissions &= DISCORD_PERMISSION.VIEW_CHANNEL | DISCORD_PERMISSION.READ_MESSAGE_HISTORY;
    }

    if (channel.type === 12 && !(permissions & DISCORD_PERMISSION.MANAGE_THREADS)) {
      // The bot seeing a private thread does not imply this user joined it.
      const membership = await readDiscord(
        `/channels/${encodeURIComponent(channelId)}/thread-members/${encodeURIComponent(userId)}`,
        botToken, fetchImpl,
      );
      if (String(membership?.user_id) !== String(userId)) return 0n;
    }
    return permissions;
  };

  // Definitive answers (403/404 from Discord, foreign channel…) fail closed.
  // Transient failures (429/5xx/network) are rethrown as DiscordUnavailableError
  // so the API can answer 503 and the client retries instead of losing writes.
  const permissionsOrZero = async channelId => {
    try {
      return await computeChannelPermissions(channelId);
    } catch (error) {
      if (isDiscordUnavailableError(error)) throw error;
      return 0n;
    }
  };

  const canViewChannel = async channelId => {
    const permissions = await permissionsOrZero(channelId);
    return (permissions & DISCORD_PERMISSION.VIEW_CHANNEL) === DISCORD_PERMISSION.VIEW_CHANNEL;
  };

  // True only when Discord itself says the bot cannot read (or find) the
  // channel. Then nobody's access can be verified there, whatever their role,
  // and the fix is on the server side: allow the bot's role in that channel.
  const isChannelHiddenFromBot = async channelId => {
    try {
      await loadChannel(channelId);
      return false;
    } catch (error) {
      if (isDiscordUnavailableError(error)) throw error;
      return error?.status === 403 || error?.status === 404;
    }
  };

  const canManageChannel = async channelId => {
    const permissions = await permissionsOrZero(channelId);
    return (permissions & DISCORD_PERMISSION.ADMINISTRATOR) !== 0n
      || (permissions & DISCORD_PERMISSION.MANAGE_CHANNELS) !== 0n
      || (permissions & DISCORD_PERMISSION.MANAGE_EVENTS) !== 0n;
  };

  // Anything that makes the bot speak for someone requires that they could
  // write there themselves (read-only channels, timeouts).
  const canSendMessages = async channelId => {
    const permissions = await permissionsOrZero(channelId);
    const channel = await loadChannel(channelId).catch(error => {
      if (isDiscordUnavailableError(error)) throw error;
      return null;
    });
    const bit = [10, 11, 12].includes(channel?.type)
      ? DISCORD_PERMISSION.SEND_MESSAGES_IN_THREADS
      : DISCORD_PERMISSION.SEND_MESSAGES;
    // VIEW_CHANNEL is an implicit prerequisite in Discord. A retained SEND
    // bit must never let the bot speak in a channel the caller cannot open.
    const required = DISCORD_PERMISSION.VIEW_CHANNEL | bit;
    return (permissions & required) === required;
  };

  // Moderation of shared documents (permanent deletion) mirrors Discord's own
  // message moderation: Manage Messages or Manage Channels (Admin implies both).
  const canModerateDocuments = async channelId => {
    const permissions = await permissionsOrZero(channelId);
    return (permissions & DISCORD_PERMISSION.ADMINISTRATOR) !== 0n
      || (permissions & DISCORD_PERMISSION.MANAGE_CHANNELS) !== 0n
      || (permissions & DISCORD_PERMISSION.MANAGE_MESSAGES) !== 0n;
  };

  const getChannelContext = async channelId => {
    if (!botToken || !guildId || !channelId) {
      return { roles: [], members: [], permissions: { canView: false, canManage: false, isHost: false } };
    }

    // Best effort, except when Discord itself is unavailable (429/5xx): that
    // must surface as a retryable 503 instead of an empty context.
    const softFail = fallback => error => {
      if (isDiscordUnavailableError(error)) throw error;
      return fallback;
    };

    try {
      const [guild, roles, channel, permissions] = await Promise.all([
        loadGuild().catch(softFail(null)),
        loadRoles().catch(softFail([])),
        loadChannel(channelId).catch(softFail(null)),
        computeChannelPermissions(channelId).catch(softFail(0n)),
      ]);

      const canView = (permissions & DISCORD_PERMISSION.VIEW_CHANNEL) === DISCORD_PERMISSION.VIEW_CHANNEL;
      if (!canView) return { roles: [], members: [], permissions: { canView: false, canManage: false, isHost: false } };
      const isOwner = String(guild?.owner_id) === String(userId);
      const canManage = isOwner
        || (permissions & DISCORD_PERMISSION.ADMINISTRATOR) !== 0n
        || (permissions & DISCORD_PERMISSION.MANAGE_CHANNELS) !== 0n
        || (permissions & DISCORD_PERMISSION.MANAGE_EVENTS) !== 0n;

      const roleMap = new Map((roles || []).map(role => [String(role.id), role]));
      const overwrites = await channelOverwrites(channel).catch(softFail([]));
      const viewsChannel = (extra) => allowsView(memberChannelPermissions({
        guildId, ownerId: guild?.owner_id, roleMap, overwrites, ...extra,
      }));

      // Only roles that can open this channel: offering the rest would invite
      // people who cannot see the meeting.
      const formattedRoles = (roles || [])
        .filter(r => r.id !== guildId && !r.managed && viewsChannel({roleIds: [String(r.id)]}))
        .map(r => ({
          id: r.id,
          type: 'role',
          name: r.name,
          tag: `@${r.name}`,
          color: r.color ? `#${r.color.toString(16).padStart(6, '0')}` : '#5865F2',
          position: r.position || 0,
        }))
        .sort((a, b) => b.position - a.position);

      // Everyone who can see this channel, so pickers start full. Without the
      // members intent (or past the cap) the directory falls back to the
      // authenticated member plus the guild-wide search.
      const member = await loadMember();
      const listed = await listGuildMembers().catch(() => null);
      const channelMembers = (listed?.members || [])
        .filter(item => item?.user?.id && !item.user.bot
          && viewsChannel({userId: String(item.user.id), roleIds: (item.roles || []).map(String)}))
        .map(item => formatDiscordMember(item, guildId));
      const members = member?.user && !channelMembers.some(item => String(item.id) === String(member.user.id))
        ? [formatDiscordMember(member, guildId), ...channelMembers]
        : channelMembers;
      const memberCounts = new Map();
      for (const item of channelMembers) {
        for (const roleId of item.roles || []) memberCounts.set(String(roleId), (memberCounts.get(String(roleId)) || 0) + 1);
      }

      return {
        guildId,
        channelId,
        channelName: channel?.name || null,
        guildName: guild?.name || null,
        guildIcon: guild?.icon || null,
        memberDirectory: listed
          ? { mode: 'list', complete: listed.complete }
          : { mode: 'search', complete: false },
        roles: listed ? formattedRoles.map(role => ({...role, memberCount: memberCounts.get(String(role.id)) || 0})) : formattedRoles,
        members,
        permissions: {
          canView,
          canManage,
          isHost: canManage,
          isOwner,
        },
      };
    } catch (error) {
      if (isDiscordUnavailableError(error)) throw error;
      return { roles: [], members: [], permissions: { canView: false, canManage: false, isHost: false } };
    }
  };

  return {
    canViewChannel,
    isChannelHiddenFromBot,
    canManageChannel,
    canModerateDocuments,
    canSendMessages,
    computeChannelPermissions,
    getChannelContext,
  };
}

export async function canUserViewChannel(env, guildId, userId, channelId) {
  return createDiscordPermissionChecker(env, guildId, userId).canViewChannel(channelId);
}

export async function getUserChannelContext(env, guildId, userId, channelId) {
  return createDiscordPermissionChecker(env, guildId, userId).getChannelContext(channelId);
}

export {asPermissionBits, applyOverwrite, combineRoleOverwrites, applyCombinedRoleOverwrites};

export function formatDiscordMember(member, guildId) {
  const user = member.user || {};
  const name = member.nick || user.global_name || user.username || 'Miembro';
  return {
    id: user.id, type: 'user', username: user.username, globalName: name,
    tag: `@${name}`, roles: member.roles || [],
    avatar: member.avatar
      ? `https://cdn.discordapp.com/guilds/${guildId}/users/${user.id}/avatars/${member.avatar}.png?size=64`
      : user.avatar ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=64` : null,
  };
}

// Same query in the same guild within a minute: one Discord call for everyone.
const MEMBER_SEARCH_TTL_MS = 60 * 1000;
const memberSearchCaches = new WeakMap();

export async function searchGuildMembers(env, guildId, query) {
  const fetchImpl = env.DISCORD_FETCH || fetch;
  let cache = memberSearchCaches.get(fetchImpl);
  if (!cache) {
    cache = new Map();
    memberSearchCaches.set(fetchImpl, cache);
  }
  const key = `${guildId}:${String(query).toLowerCase()}`;
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.promise;
  const promise = searchGuildMembersUncached(env, guildId, query);
  cache.set(key, {promise, expiresAt: Date.now() + MEMBER_SEARCH_TTL_MS});
  promise.catch(() => cache.delete(key));
  if (cache.size > 2_000) cache.delete(cache.keys().next().value);
  return promise;
}

async function searchGuildMembersUncached(env, guildId, query) {
  try {
    const params = new URLSearchParams({query, limit: '100'});
    const members = await readDiscord(`/guilds/${encodeURIComponent(guildId)}/members/search?${params}`,
      env.DISCORD_TOKEN?.trim(), env.DISCORD_FETCH || fetch);
    return { members: members.filter(member => member?.user?.id).map(member => formatDiscordMember(member, guildId)),
      truncated: members.length === 100, available: true };
  } catch (error) {
    if (isDiscordUnavailableError(error)) throw error;
    return { members: [], available: false, truncated: false,
      message: 'Discord no permite consultar el directorio. Puedes elegir participantes conectados o agregar un invitado.' };
  }
}
