// Las colecciones privadas viven fuera del canal. Personal comparte la semilla de Documentos.
import type { Details, Document, Permission } from '@/features/private/model';
import { requireApp } from './app';
import { demoDocuments, newPersonalDocument } from './docs';
import { fail, ok, route, type DemoRequest } from './router';
import { DEMO_USER, DAY } from './seed';

const spaces: Details[] = [
  { space: { id: 'personal', name: 'Personal', role: 'owner' } },
  { space: { id: 'design', name: 'Equipo de diseño', role: 'owner' },
    members: [{ userId: 'cami', name: 'Cami', role: 'editor' }], invites: [] },
];
const files = new Map<string, Document[]>([['design', [
  { id: 'brief', title: 'Brief de diseño', markdown: '# Objetivo\n\nRevisar el flujo de bienvenida.', updatedAt: new Date().toISOString() },
]]]);
const unavailable = () => fail(404, 'not_found', 'No encontramos este recurso.');
const forbidden = () => fail(403, 'forbidden', 'Tu permiso en este espacio no permite hacer ese cambio.');
const exceptions = new Map<string, Permission[]>();
let joined = false;
let next = 1;
function handler(request: DemoRequest) {
  if (!requireApp(request)) return fail(401, 'auth_required', 'Tu sesión terminó. Vuelve a iniciar sesión con Discord.');
  const { method, params: { space: key, resource, id } } = request;
  const { role, name, token, title, markdown, baseUpdatedAt, action, userId, permission, previewToken } = request.body || {};
  if (!key && method === 'GET') return ok({ spaces: spaces.map(row => row.space) });
  if (!key && method === 'POST' && name?.trim() && name.length <= 60) {
    const space = { id: 'space-' + next++, name: name.trim(), role: 'owner' as const };
    spaces.splice(1, 0, { space, members: [], invites: [] });
    files.set(space.id, []);
    return ok({ space }, 201);
  }
  if (key === 'invite' && method === 'POST') {
    if (joined || (previewToken ?? token) !== 'a'.repeat(64)) return fail(404, 'invite_unavailable', 'La invitación venció, ya fue usada o ya tienes acceso al espacio.');
    if (previewToken) return ok({ invitation: { name: 'Investigación', role: 'viewer', expiresAt: new Date(Date.now() + DAY).toISOString() } });
    joined = true;
    spaces.push({ space: { id: 'invited', name: 'Investigación', role: 'viewer' } });
    files.set('invited', [{ id: 'results', title: 'Hallazgos', markdown: 'Notas de las entrevistas', updatedAt: new Date().toISOString() }]);
    return ok({ spaceId: 'invited' });
  }
  const current = spaces.find(row => row.space.id === key);
  if (!current) return unavailable();
  const { space } = current;
  const owner = space.role === 'owner';
  if (!resource && method === 'GET') return ok(owner ? current : { space });
  if (!resource && method === 'DELETE') {
    if (owner) return forbidden();
    spaces.splice(spaces.indexOf(current), 1);
    return ok({ ok: true });
  }
  if (!resource && method === 'PATCH' && owner && key !== 'personal') {
    if (action === 'archive' || action === 'restore') {
      space.archivedAt = action === 'archive' ? new Date().toISOString() : null;
      current.invites = [];
      return ok({ space });
    }
    if (action === 'transfer' && !space.archivedAt) {
      if (!current.members?.some(member => member.userId === userId)) return unavailable();
      space.role = 'editor';
      current.invites = [];
      return ok({ ok: true });
    }
  }
  if (space.archivedAt && method !== 'GET' && method !== 'DELETE') return forbidden();
  if (resource === 'documents') {
    const docs = key === 'personal' ? demoDocuments.filter(row => row.space === 'personal' && row.ownerId === DEMO_USER.id && !row.archived) : files.get(key)!;
    const effective = space.archivedAt ? 'viewer' : space.role;
    if (method === 'GET' && !id) return ok({ documents: docs.map(item => ({
      id: item.id, title: item.title, role: effective, updatedAt: item.updatedAt,
    })).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) });
    const document = docs.find(item => item.id === id);
    const permissions = exceptions.get(id) ?? [];
    if (method === 'GET') return document ? ok({ document: { ...document, role: effective },
      ...(owner ? { permissions } : {}) }) : unavailable();
    if (method === 'PATCH' && permission) {
      if (!owner || key === 'personal') return forbidden();
      if (!document || !current.members?.some(member => member.userId === permission.userId)) return unavailable();
      if (!['viewer', 'editor', 'none', 'inherit'].includes(permission.role)) return forbidden();
      const nextPermissions = permissions.filter(item => item.userId !== permission.userId);
      if (permission.role !== 'inherit') nextPermissions.push(permission);
      exceptions.set(id, nextPermissions);
      return ok({ ok: true });
    }
    if (current.space.role === 'viewer') return forbidden();
    if (!title?.trim() || title.length > 200 || typeof markdown !== 'string') return fail(400, 'invalid_input', 'Revisa el título y el contenido.');
    if (method === 'POST' && !id) {
      const item = { id: 'document-' + next++, title, markdown, updatedAt: new Date().toISOString() };
      if (key === 'personal') newPersonalDocument(item);
      else files.get(key)!.unshift(item);
      return ok({ document: item }, 201);
    }
    if (method !== 'PATCH' || !document) return unavailable();
    if (document.updatedAt !== baseUpdatedAt) return fail(409, 'conflict', 'El documento cambió o está procesándose. Vuelve a abrirlo para ver la versión actual.');
    Object.assign(document, { title, markdown, updatedAt: new Date(Math.max(Date.now(), Date.parse(baseUpdatedAt) + 1)).toISOString() });
    return ok({ document });
  }
  if (current.space.role !== 'owner' || key === 'personal') return forbidden();
  if (!resource && method === 'PATCH' && name?.trim() && name.length <= 60) {
    current.space.name = name.trim();
    return ok({ space: current.space });
  }
  if (resource === 'members') {
    const member = current.members?.find(row => row.userId === id);
    if (!member) return unavailable();
    if (method === 'DELETE') {
      current.members = current.members?.filter(row => row !== member);
      for (const doc of files.get(key) ?? []) {
        exceptions.set(doc.id, (exceptions.get(doc.id) ?? []).filter(p => p.userId !== id));
      }
    }
    else if (method === 'PATCH' && ['viewer', 'editor'].includes(role)) member.role = role;
    else return forbidden();
    return ok({ ok: true });
  }
  if (resource === 'invites' && method === 'POST' && ['viewer', 'editor'].includes(role)) {
    const expiresAt = new Date(Date.now() + 7 * DAY).toISOString();
    current.invites?.push({ id: String(next++), role, expiresAt });
    return ok({ token: next.toString(16).padStart(64, '0'), expiresAt }, 201);
  }
  if (resource === 'invites' && method === 'DELETE' && id) {
    current.invites = current.invites?.filter(row => row.id !== id);
    return ok({ ok: true });
  }
  return unavailable();
}

for (const suffix of ['', '/:space', '/:space/:resource', '/:space/:resource/:id']) {
  for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) route(method, '/api/app/private-spaces' + suffix, handler);
}
