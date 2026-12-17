export type Role = 'viewer' | 'editor';
export type Space = { id: string; name: string; role: Role | 'owner'; archivedAt?: string | null };
export type Member = { userId: string; name: string; role: Role };
export type Invite = { id: string; expiresAt: string; role: Role };
export type Details = { space: Space; members?: Member[]; invites?: Invite[] };
export type Permission = { userId: string; role: Role | 'none' };
export type Summary = { role?: Space['role']; id: string; title: string; updatedAt: string };
export type Document = Summary & { markdown: string };
export const roles = { owner: 'Propietario', viewer: 'Puede ver', editor: 'Puede editar' };
export const validId = (value: unknown): value is string => typeof value === 'string' && /^[\w-]{1,80}$/.test(value);
export const validToken = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

// El fragmento de una invitación web nunca forma parte de la petición GET.
export function inviteToken(input: string, origin: string) {
  const value = input.trim();
  if (validToken(value)) return value;
  try {
    const url = new URL(value);
    if (url.origin !== origin || !url.searchParams.has('private')) return null;
    const token = new URLSearchParams(url.hash.slice(1)).get('invite');
    return validToken(token) ? token : null;
  } catch {
    return null;
  }
}

export type PrivateParams = { space?: string; doc?: string; invite?: string };
export function privateParams(params: PrivateParams): PrivateParams {
  if (validToken(params.invite)) return { invite: params.invite };
  if (!validId(params.space) || params.space === '1') return {};
  return validId(params.doc) ? { space: params.space, doc: params.doc } : { space: params.space };
}

export function privatePath(path: string) {
  if (!/^bardo:\/\/(?:private|open)?\/?(?:[?#]|$)/i.test(path)) return null;
  const [base, hash] = path.split('#');
  const query = new URLSearchParams(base.split('?')[1] ?? '');
  if (!/^bardo:\/\/private\b/i.test(path) && !query.has('private')) return null;
  const safe = privateParams({
    space: query.get('space') ?? query.get('private') ?? undefined,
    doc: query.get('doc') ?? undefined,
    invite: new URLSearchParams(hash).get('invite') ?? query.get('invite') ?? undefined,
  });
  const search = new URLSearchParams(safe).toString();
  return search ? '/private?' + search : '/private';
}
