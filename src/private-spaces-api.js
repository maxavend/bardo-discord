import {identifySpace, privateScope} from './private-access.js';
import {mintChannelSession} from './discord-auth.js';
import {principalUser} from './channel-access.js';
import {
  insertDocumentStatement, insertPersonalDocumentStatement, insertSpaceDocumentStatement,
  listSpaceDocuments, loadSpaceDocument, updateSpaceDocument, PERSONAL_LINK_ACCESS, setPersonalDocumentLinkAccess,
} from './db.js';
import {paginateMarkdown} from './pagination.js';
import {readRequestText} from './request-body.js';
import {webError, webJson} from './web-auth.js';

const ROLES = new Set(['editor', 'viewer']);
const MAX_BODY_BYTES = 500_000;
const PATH = /^private-spaces(?:\/(?:invite|[\w-]{1,80})(?:\/(?:members|invites|documents|session)(?:\/[\w-]{1,80})?)?)?$/;
const missing = () => webError(404, 'not_found', 'No encontramos este recurso.');
const forbidden = () => webError(403, 'forbidden', 'Tu permiso en este espacio no permite hacer ese cambio.');
const invalid = message => webError(400, 'invalid_input', message);
const badMethod = () => webError(405, 'method_not_allowed', 'Esta acción no está disponible.');
const nowIso = () => new Date().toISOString();
const writeAllowed = role => role === 'owner' || role === 'editor';

export const isPrivateSpacesPath = path => PATH.test(path);

async function readInput(request) {
  try {
    const input = JSON.parse(await readRequestText(request, MAX_BODY_BYTES));
    return input && typeof input === 'object' && !Array.isArray(input) ? input : {};
  } catch {
    return null;
  }
}

async function secretHash(secret) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(secret));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function openSpace(env, user, space) {
  const scope = privateScope(space.id, user.userId);
  const expiresAt = new Date(Math.min(Date.parse(user.expiresAt), Date.now() + 86400000)).toISOString();
  const {token} = await mintChannelSession(env, {
    userId: user.userId, username: user.username, avatar: user.avatar,
    guildId: scope, channelId: scope, expiresAt,
    webSessionHash: user.tokenHash || null, appGrantId: user.grantId || null,
  });
  return webJson({space, user: principalUser(user), bardo_token: token, expires_at: expiresAt,
    guild_id: scope, channel_id: scope});
}

async function listSpaces(db, userId) {
  const {results} = await db.prepare(`SELECT s.id, s.name, s.archived_at AS archivedAt, CASE WHEN s.owner_id = ? THEN 'owner' ELSE m.role END AS role
    FROM private_spaces s LEFT JOIN private_space_members m ON m.space_id = s.id AND m.user_id = ?
    WHERE s.owner_id = ? OR m.role IS NOT NULL ORDER BY s.created_at DESC`).bind(userId, userId, userId).all();
  return webJson({spaces: [{id: 'personal', name: 'Personal', role: 'owner'}, ...results]});
}

function nameFrom(input) {
  const name = typeof input?.name === 'string' ? input.name.trim() : '';
  return name && name.length <= 60 ? name : null;
}

async function createSpace(db, userId, input) {
  const name = nameFrom(input);
  if (!name) return invalid('Escribe un nombre de hasta 60 caracteres.');
  const id = crypto.randomUUID();
  await db.prepare('INSERT INTO private_spaces (id, owner_id, name, created_at) VALUES (?, ?, ?, ?)')
    .bind(id, userId, name, nowIso()).run();
  return webJson({space: {id, name, role: 'owner'}}, 201);
}

async function acceptInvite(db, user, input) {
  // Una versión anterior del servidor nunca debe aceptar una previsualización.
  const token = input.previewToken ?? input.token;
  if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) return missing();
  const hash = await secretHash(token);
  const now = nowIso();
  if (input.previewToken !== undefined) {
    const invitation = await db.prepare(`SELECT s.name, i.role, i.expires_at AS expiresAt
      FROM private_space_invites i JOIN private_spaces s ON s.id = i.space_id
      WHERE i.token_hash = ? AND i.expires_at > ? AND i.revoked_at IS NULL AND i.accepted_at IS NULL
      AND s.archived_at IS NULL AND s.owner_id <> ?
      AND NOT EXISTS (SELECT 1 FROM private_space_members m WHERE m.space_id = s.id AND m.user_id = ?)`)
      .bind(hash, now, user.userId, user.userId).first();
    return invitation ? webJson({invitation}) : webError(404, 'invite_unavailable', 'La invitación venció, ya fue usada o ya tienes acceso al espacio.');
  }
  const claimId = crypto.randomUUID();
  const userName = String(user.globalName || user.username || 'Miembro').slice(0, 100);
  const [claimed] = await db.batch([
    db.prepare(`UPDATE private_space_invites SET accepted_by = ?, accepted_at = ?, claim_id = ?
      WHERE token_hash = ? AND expires_at > ? AND revoked_at IS NULL AND accepted_at IS NULL
      AND EXISTS (SELECT 1 FROM private_spaces s WHERE s.id = space_id AND s.owner_id <> ? AND s.archived_at IS NULL)
      AND NOT EXISTS (SELECT 1 FROM private_space_members m WHERE m.space_id = private_space_invites.space_id AND m.user_id = ?)
      `).bind(user.userId, now, claimId, hash, now, user.userId, user.userId),
    db.prepare(`INSERT INTO private_space_members (space_id, user_id, name, role, joined_at)
      SELECT space_id, ?, ?, role, ? FROM private_space_invites
      WHERE token_hash = ? AND claim_id = ?
      ON CONFLICT(space_id, user_id) DO NOTHING`).bind(user.userId, userName, now, hash, claimId),
  ]);
  if (!claimed.meta?.changes) return webError(404, 'invite_unavailable', 'La invitación venció, ya fue usada o ya tienes acceso al espacio.');
  const spaceId = await db.prepare('SELECT space_id FROM private_space_invites WHERE token_hash = ? AND claim_id = ?').bind(hash, claimId).first('space_id');
  return webJson({spaceId});
}

async function documentPermission(db, space, ownerId, id, {userId, role}) {
  if (space.id === 'personal' || space.role !== 'owner' || space.archivedAt) return forbidden();
  if (!['inherit', 'none', 'viewer', 'editor'].includes(role) || typeof userId !== 'string') {
    return invalid('Elige una persona del espacio y un permiso válido.');
  }
  const statement = role === 'inherit'
    ? db.prepare(`DELETE FROM private_document_permissions WHERE space_id = ? AND document_id = ? AND user_id = ?
        AND EXISTS (SELECT 1 FROM private_spaces WHERE id = ? AND owner_id = ? AND archived_at IS NULL)`)
      .bind(space.id, id, userId, space.id, ownerId)
    : db.prepare(`INSERT INTO private_document_permissions (space_id, document_id, user_id, role)
        SELECT s.id, d.document_id, m.user_id, ? FROM private_spaces s
        JOIN private_space_documents d ON d.space_id = s.id
        JOIN private_space_members m ON m.space_id = s.id
        WHERE s.id = ? AND s.owner_id = ? AND s.archived_at IS NULL AND d.document_id = ? AND m.user_id = ?
        ON CONFLICT(document_id, user_id) DO UPDATE SET role = excluded.role`)
      .bind(role, space.id, ownerId, id, userId);
  const result = await statement.run();
  return result.meta.changes ? webJson({ok: true}) : missing();
}

async function documentsApi(db, method, space, user, id, input) {
  if (method === 'GET' && !id) {
    return webJson({documents: await listSpaceDocuments(db, space, user.userId)});
  }
  if (method === 'GET') {
    const document = await loadSpaceDocument(db, space, user.userId, id);
    if (!document) return missing();
    if (space.id !== 'personal' && document.role === 'owner') {
      const {results} = await db.prepare(`SELECT p.user_id AS userId, p.role FROM private_document_permissions p
        JOIN private_spaces s ON s.id = p.space_id WHERE s.id = ? AND s.owner_id = ? AND p.document_id = ?`)
        .bind(space.id, user.userId, id).all();
      return webJson({document, permissions: results});
    }
    return webJson({document});
  }
  if (!(method === 'POST' && !id) && !(method === 'PATCH' && id)) return badMethod();
  if (space.archivedAt) return forbidden();
  if (method === 'PATCH' && Object.hasOwn(input, 'linkAccess')) {
    if (space.id !== 'personal') return forbidden();
    if (!PERSONAL_LINK_ACCESS.includes(input.linkAccess)) return invalid('Elige un permiso de enlace válido.');
    const changed = await setPersonalDocumentLinkAccess(db, id, user.userId, input.linkAccess);
    return changed ? webJson({linkAccess: input.linkAccess}) : missing();
  }
  if (method === 'PATCH' && input.permission) return documentPermission(db, space, user.userId, id, input.permission);
  if (method === 'POST' && !writeAllowed(space.role)) return forbidden();
  if (method === 'PATCH') {
    const current = await loadSpaceDocument(db, space, user.userId, id, {onlyId: true});
    if (!current) return missing();
    if (!writeAllowed(current.role)) return forbidden();
  }
  const title = typeof input?.title === 'string' ? input.title.trim() : '';
  if (!title || title.length > 200 || typeof input?.markdown !== 'string') return invalid('Escribe un título de hasta 200 caracteres y el contenido.');
  const markdown = input.markdown;
  const pages = paginateMarkdown(markdown);
  const displayName = user.globalName || user.username || null;
  if (method === 'POST') {
    const newId = crypto.randomUUID();
    const createdAt = nowIso();
    try {
      await db.batch([
        insertDocumentStatement(db, newId, {title, originalMarkdown: markdown, pages, createdAt, createdBy: user.userId, createdByName: displayName}),
        space.id === 'personal' ? insertPersonalDocumentStatement(db, newId, user.userId, createdAt)
          : insertSpaceDocumentStatement(db, newId, space.id, user.userId),
      ]);
    } catch (error) {
      const current = await identifySpace(db, space.id, user.userId);
      if (!current || current.archivedAt || !writeAllowed(current.role)) return forbidden();
      throw error;
    }
    return webJson({document: {id: newId, title, markdown, updatedAt: createdAt}}, 201);
  }
  if (typeof input.baseUpdatedAt !== 'string' || !Number.isFinite(Date.parse(input.baseUpdatedAt))) {
    return invalid('Vuelve a abrir el documento antes de guardar.');
  }
  const updatedAt = new Date(Math.max(Date.now(), Date.parse(input.baseUpdatedAt) + 1)).toISOString();
  const saved = await updateSpaceDocument(db, space, user.userId, id, {
    title, markdown, pages, updatedAt, displayName, baseUpdatedAt: input.baseUpdatedAt,
  });
  if (saved) return webJson({document: {id, title, markdown, updatedAt}});
  const existing = await loadSpaceDocument(db, space, user.userId, id, {onlyId: true});
  if (existing && !writeAllowed(existing.role)) return forbidden();
  return existing ? webError(409, 'conflict', 'El documento cambió o está procesándose. Vuelve a abrirlo para ver la versión actual.') : missing();
}

async function transferOwnership(db, space, user, target) {
  if (typeof target !== 'string' || target === user.userId) return invalid('Elige a otra persona del espacio.');
  const name = String(user.globalName || user.username || 'Miembro').slice(0, 100);
  // El batch conserva al antiguo propietario como editor y el trigger retira
  // al nuevo de miembros (junto con sus excepciones por documento).
  const [, changed] = await db.batch([
    db.prepare(`INSERT INTO private_space_members (space_id, user_id, name, role, joined_at)
      SELECT s.id, s.owner_id, ?, 'editor', ? FROM private_spaces s
      JOIN private_space_members m ON m.space_id = s.id
      WHERE s.id = ? AND s.owner_id = ? AND s.archived_at IS NULL AND m.user_id = ?`)
      .bind(name, nowIso(), space.id, user.userId, target),
    db.prepare(`UPDATE private_spaces SET owner_id = ? WHERE id = ? AND owner_id = ? AND archived_at IS NULL
      AND EXISTS (SELECT 1 FROM private_space_members WHERE space_id = ? AND user_id = ?)`)
      .bind(target, space.id, user.userId, space.id, target),
  ]);
  return changed.meta.changes ? webJson({ok: true}) : missing();
}

async function manageAccess(db, method, space, user, resource, id, input) {
  const {userId} = user;
  if (!resource && method === 'DELETE') {
    if (space.id === 'personal') return forbidden();
    if (space.role === 'owner') return webError(403, 'owner', 'Transfiere la propiedad antes de salir del espacio.');
    const result = await db.prepare('DELETE FROM private_space_members WHERE space_id = ? AND user_id = ?')
      .bind(space.id, userId).run();
    return result.meta.changes ? webJson({ok: true}) : missing();
  }
  if (space.id === 'personal' || space.role !== 'owner') return forbidden();
  if (!resource && method === 'PATCH' && ['archive', 'restore'].includes(input.action)) {
    const archivedAt = input.action === 'archive' ? nowIso() : null;
    const changed = await db.prepare('UPDATE private_spaces SET archived_at = ? WHERE id = ? AND owner_id = ?')
      .bind(archivedAt, space.id, userId).run();
    return changed.meta.changes ? webJson({space: {...space, archivedAt}}) : forbidden();
  }
  if (space.archivedAt && method !== 'GET' && method !== 'DELETE') return forbidden();
  if (!resource && method === 'PATCH' && input.action === 'transfer') return transferOwnership(db, space, user, input.userId);
  if (resource === 'members' && id && ['PATCH', 'DELETE'].includes(method)) {
    if (method === 'PATCH' && !ROLES.has(input?.role)) return invalid('Selecciona un permiso válido.');
    const row = method === 'PATCH'
      ? await db.prepare('UPDATE private_space_members SET role = ? WHERE space_id = ? AND user_id = ? AND EXISTS (SELECT 1 FROM private_spaces WHERE id = ? AND owner_id = ? AND archived_at IS NULL) RETURNING user_id')
        .bind(input.role, space.id, id, space.id, userId).first()
      : await db.prepare('DELETE FROM private_space_members WHERE space_id = ? AND user_id = ? AND EXISTS (SELECT 1 FROM private_spaces WHERE id = ? AND owner_id = ?) RETURNING user_id')
        .bind(space.id, id, space.id, userId).first();
    return row ? webJson({ok: true}) : missing();
  }
  if (resource === 'invites' && method === 'DELETE' && id) {
    const row = await db.prepare(`UPDATE private_space_invites SET revoked_at = ?
      WHERE space_id = ? AND id = ? AND accepted_at IS NULL AND revoked_at IS NULL
      AND EXISTS (SELECT 1 FROM private_spaces WHERE id = ? AND owner_id = ?) RETURNING id`)
      .bind(nowIso(), space.id, id, space.id, userId).first();
    return row ? webJson({ok: true}) : missing();
  }
  if (resource === 'invites' && method === 'POST' && !id) {
    if (!ROLES.has(input?.role)) return invalid('Selecciona un permiso válido.');
    const token = crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
    const expiresAt = new Date(Date.now() + 7 * 86400000).toISOString();
    const inserted = await db.prepare(`INSERT INTO private_space_invites (id, space_id, token_hash, role, expires_at)
      SELECT ?, id, ?, ?, ? FROM private_spaces WHERE id = ? AND owner_id = ? AND archived_at IS NULL`)
      .bind(crypto.randomUUID(), await secretHash(token), input.role, expiresAt, space.id, userId).run();
    if (!inserted.meta.changes) return forbidden();
    return webJson({token, expiresAt}, 201);
  }
  if (method === 'GET' && !resource && !id) {
    const [members, invites] = await Promise.all([
      db.prepare('SELECT user_id AS userId, name, role FROM private_space_members WHERE space_id = ? AND EXISTS (SELECT 1 FROM private_spaces WHERE id = ? AND owner_id = ?) ORDER BY joined_at').bind(space.id, space.id, userId).all(),
      db.prepare(`SELECT id, role, expires_at AS expiresAt FROM private_space_invites WHERE space_id = ?
        AND expires_at > ? AND revoked_at IS NULL AND accepted_at IS NULL
        AND EXISTS (SELECT 1 FROM private_spaces WHERE id = ? AND owner_id = ?) ORDER BY expires_at`).bind(space.id, nowIso(), space.id, userId).all(),
    ]);
    return webJson({space, members: members.results, invites: invites.results});
  }
  if (method === 'PATCH' && !resource && !id) {
    const name = nameFrom(input);
    if (!name) return invalid('Escribe un nombre de hasta 60 caracteres.');
    const changed = await db.prepare('UPDATE private_spaces SET name = ? WHERE id = ? AND owner_id = ? AND archived_at IS NULL').bind(name, space.id, userId).run();
    if (!changed.meta.changes) return forbidden();
    return webJson({space: {...space, name}});
  }
  return badMethod();
}

export async function handlePrivateSpaces(request, env, user, path) {
  const {DB: db} = env;
  const method = request.method;
  const [, spaceId, resource, id] = path.split('/');
  if (resource === 'session') {
    if (method !== 'POST' || id || spaceId === 'invite') return badMethod();
    const space = await identifySpace(db, spaceId, user.userId);
    return space ? openSpace(env, user, space) : missing();
  }
  const input = ['POST', 'PATCH'].includes(method) ? await readInput(request) : {};
  if (input === null) return invalid('Los datos no tienen un formato válido o exceden el tamaño permitido.');
  if (!spaceId) {
    if (method === 'GET') return listSpaces(db, user.userId);
    if (method === 'POST') return createSpace(db, user.userId, input);
    return badMethod();
  }
  if (spaceId === 'invite') return method === 'POST' && !resource ? acceptInvite(db, user, input) : badMethod();
  const space = await identifySpace(db, spaceId, user.userId);
  if (!space) return missing();
  if (resource === 'documents') return documentsApi(db, method, space, user, id, input);
  if (!resource && !id && method === 'GET' && (space.role !== 'owner' || space.id === 'personal')) return webJson({space});
  return manageAccess(db, method, space, user, resource, id, input);
}
