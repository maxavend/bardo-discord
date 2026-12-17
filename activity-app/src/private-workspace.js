// The web gate installs this only after the server authorizes a workspace.
// Read it at render time: the same bundle can also boot inside Discord.
export const privateSpace = () => globalThis.window?.__BARDO_PRIVATE_SPACE__;
export const personalWorkspace = () => privateSpace()?.id === 'personal';
export function workspaceReadOnly() {
  const space = privateSpace();
  return Boolean(space && (space.archivedAt || space.role === 'viewer'));
}
export function workspaceAccessLabel() {
  const space = privateSpace();
  if (!space) return '';
  if (personalWorkspace()) return 'Espacio personal';
  if (space.archivedAt) return 'Espacio archivado · Solo lectura';
  return 'Espacio privado · ' + ({owner: 'Propietario', editor: 'Editor', viewer: 'Solo lectura'})[space.role];
}

export function isMemberId(id) {
  return /^\d+$/.test(String(id));
}
