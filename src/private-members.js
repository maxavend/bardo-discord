// La sesión ya verificó la pertenencia al espacio. La asignación y el selector
// consultan el mismo directorio, sin traer perfiles de otros espacios.
export const canEditPrivateSpace = space =>
  !space.archivedAt && (space.role === 'owner' || space.role === 'editor');

export async function privateMembers(db, session, {id = null, query = ''} = {}) {
  const spaceId = session.privateSpace.id;
  let rows;
  if (spaceId === 'personal') {
    const name = session.username || 'Mi cuenta';
    rows = (!id || id === session.userId) && name.toLowerCase().includes(query.toLowerCase())
      ? [{id: session.userId, name}] : [];
  } else {
    const directory = await db.prepare(`WITH directory AS (
        SELECT s.owner_id AS id, COALESCE(a.name, 'Propietario') AS name
        FROM private_spaces s LEFT JOIN bardo_accounts a ON a.user_id = s.owner_id
        WHERE s.id = ?
        UNION ALL
        SELECT m.user_id, m.name FROM private_space_members m WHERE m.space_id = ?
      )
      SELECT id, name FROM directory
      WHERE (? IS NULL OR id = ?) AND instr(lower(name), lower(?)) > 0
      ORDER BY name COLLATE NOCASE, id LIMIT 101`)
      .bind(spaceId, spaceId, id, id, query).all();
    rows = directory.results;
  }
  const members = rows.slice(0, 100).map(({id, name}) => ({
    id, type: 'user', username: name, globalName: name, tag: `@${name}`, roles: [], avatar: null,
  }));
  return {members, truncated: rows.length > 100, available: true};
}
