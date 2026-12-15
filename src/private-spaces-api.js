import {
  insertDocumentStatement, insertPersonalDocumentStatement, insertSpaceDocumentStatement,
  listSpaceDocuments, loadSpaceDocument, updateSpaceDocument,
} from './db.js';
import {paginateMarkdown} from './pagination.js';
import {readRequestText} from './request-body.js';
import {webError, webJson} from './web-auth.js';

const ROLES = new Set(['editor', 'viewer']);
const MAX_BODY_BYTES = 500_000;
const PATH = /^private-spaces(?:\/(?:invite|[\w-]{1,80})(?:\/(?:members|invites|documents)(?:\/[\w-]{1,80})?)?)?$/;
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

function identifySpace(db, id, userId) {
  if (id === 'personal') return {id, name: 'Personal', role: 'owner'};
  return db.prepare(`SELECT s.id, s.name, CASE WHEN s.owner_id = ? THEN 'owner' ELSE m.role END AS role
    FROM private_spaces s LEFT JOIN private_space_members m ON m.space_id = s.id AND m.user_id = ?
    WHERE s.id = ? AND (s.owner_id = ? OR m.role IS NOT NULL)`)
    .bind(userId, userId, id, userId).first();
}

async function listSpaces(db, userId) {
  const {results} = await db.prepare(`SELECT s.id, s.name, CASE WHEN s.owner_id = ? THEN 'owner' ELSE m.role END AS role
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
  if (typeof input?.token !== 'string' || !/^[a-f0-9]{64}$/.test(input.token)) return missing();
  const hash = await secretHash(input.token);
  const now = nowIso();
  const claimId = crypto.randomUUID();
  const userName = String(user.globalName || user.username || 'Miembro').slice(0, 100);
  const [claimed] = await db.batch([
    db.prepare(`UPDATE private_space_invites SET accepted_by = ?, accepted_at = ?, claim_id = ?
      WHERE token_hash = ? AND expires_at > ? AND revoked_at IS NULL AND accepted_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM private_spaces s WHERE s.id = space_id AND s.owner_id = ?)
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

async function documentsApi(db, method, space, user, id, input) {
  if (method === 'GET' && !id) {
    return webJson({documents: await listSpaceDocuments(db, space, user.userId)});
  }
  if (method === 'GET') {
    const document = await loadSpaceDocument(db, space, user.userId, id);
    return document ? webJson({document}) : missing();
  }
  if (!(method === 'POST' && !id) && !(method === 'PATCH' && id)) return badMethod();
  if (!writeAllowed(space.role)) return forbidden();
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
      if (!current || !writeAllowed(current.role)) return forbidden();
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
  return existing ? webError(409, 'conflict', 'El documento cambió o está procesándose. Vuelve a abrirlo para ver la versión actual.') : missing();
}

async function manageAccess(db, method, space, userId, resource, id, input) {
  if (space.id === 'personal' || space.role !== 'owner') return forbidden();
  if (resource === 'members' && id && ['PATCH', 'DELETE'].includes(method)) {
    if (method === 'PATCH' && !ROLES.has(input?.role)) return invalid('Selecciona un permiso válido.');
    const row = method === 'PATCH'
      ? await db.prepare('UPDATE private_space_members SET role = ? WHERE space_id = ? AND user_id = ? RETURNING user_id')
        .bind(input.role, space.id, id).first()
      : await db.prepare('DELETE FROM private_space_members WHERE space_id = ? AND user_id = ? RETURNING user_id')
        .bind(space.id, id).first();
    return row ? webJson({ok: true}) : missing();
  }
  if (resource === 'invites' && method === 'DELETE' && id) {
    const row = await db.prepare(`UPDATE private_space_invites SET revoked_at = ?
      WHERE space_id = ? AND id = ? AND accepted_at IS NULL AND revoked_at IS NULL RETURNING id`)
      .bind(nowIso(), space.id, id).first();
    return row ? webJson({ok: true}) : missing();
  }
  if (resource === 'invites' && method === 'POST' && !id) {
    if (!ROLES.has(input?.role)) return invalid('Selecciona un permiso válido.');
    const token = crypto.randomUUID().replaceAll('-', '') + crypto.randomUUID().replaceAll('-', '');
    const expiresAt = new Date(Date.now() + 7 * 86400000).toISOString();
    await db.prepare('INSERT INTO private_space_invites (id, space_id, token_hash, role, expires_at) VALUES (?, ?, ?, ?, ?)')
      .bind(crypto.randomUUID(), space.id, await secretHash(token), input.role, expiresAt).run();
    return webJson({token, expiresAt}, 201);
  }
  if (method === 'GET' && !resource && !id) {
    const [members, invites] = await Promise.all([
      db.prepare('SELECT user_id AS userId, name, role FROM private_space_members WHERE space_id = ? ORDER BY joined_at').bind(space.id).all(),
      db.prepare(`SELECT id, role, expires_at AS expiresAt FROM private_space_invites WHERE space_id = ?
        AND expires_at > ? AND revoked_at IS NULL AND accepted_at IS NULL ORDER BY expires_at`).bind(space.id, nowIso()).all(),
    ]);
    return webJson({space, members: members.results, invites: invites.results});
  }
  if (method === 'PATCH' && !resource && !id) {
    const name = nameFrom(input);
    if (!name) return invalid('Escribe un nombre de hasta 60 caracteres.');
    await db.prepare('UPDATE private_spaces SET name = ? WHERE id = ? AND owner_id = ?').bind(name, space.id, userId).run();
    return webJson({space: {...space, name}});
  }
  return badMethod();
}

export async function handlePrivateSpaces(request, env, user, path) {
  const {DB: db} = env;
  const method = request.method;
  const [, spaceId, resource, id] = path.split('/');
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
  return manageAccess(db, method, space, user.userId, resource, id, input);
}
