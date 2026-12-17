// El identificador de trabajo lo calcula Bardo. Los canales de Discord solo
// admiten su propio espacio de nombres. Personal pertenece siempre al titular.
export function privateScope(id, userId) {
  return id === 'personal' ? `personal-${userId}` : `private-${id}`;
}

export function reservedScope(id) {
  return /^(?:personal|private)-/.test(id);
}

export function privateSpaceId({guildId, channelId, userId}) {
  if (!guildId || guildId !== channelId) return null;
  if (guildId === privateScope('personal', userId)) return 'personal';
  const id = /^private-([\w-]{1,80})$/.exec(guildId)?.[1];
  return id && id !== 'personal' ? id : null;
}

export function identifySpace(db, id, userId) {
  if (id === 'personal') return {id, name: 'Personal', role: 'owner'};
  return db.prepare(`SELECT s.id, s.name, s.archived_at AS archivedAt, CASE WHEN s.owner_id = ? THEN 'owner' ELSE m.role END AS role
    FROM private_spaces s LEFT JOIN private_space_members m ON m.space_id = s.id AND m.user_id = ?
    WHERE s.id = ? AND (s.owner_id = ? OR m.role IS NOT NULL)`)
    .bind(userId, userId, id, userId).first();
}
