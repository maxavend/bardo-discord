function toArrayBuffer(value) {
  if (value instanceof ArrayBuffer) return value;

  if (ArrayBuffer.isView(value)) {
    return value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength);
  }

  if (Array.isArray(value)) {
    return Uint8Array.from(value).buffer;
  }

  throw new TypeError('Bardo esperaba bytes binarios compatibles con ArrayBuffer.');
}

function parsePages(value) {
  try {
    const pages = JSON.parse(value || '[]');
    return Array.isArray(pages) ? pages : [];
  } catch {
    return [];
  }
}

function mapDocumentRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    description: row.description || '',
    originalMarkdown: row.original_markdown || '',
    pages: parsePages(row.pages),
    sourceName: row.source_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at || row.created_at,
    archivedAt: row.archived_at || null,
    createdBy: row.created_by,
    createdByName: row.created_by_name || null,
    updatedBy: row.updated_by || null,
    updatedByName: row.updated_by_name || null,
    sourceMime: row.source_mime || null,
    sourceType: row.source_type || 'markdown',
    importStatus: row.import_status || 'ready',
    hasSource: Boolean(row.has_source),
  };
}

// D1 rejects rows above ~2 MB. Keep the original upload only while the row
// (source blob + normalized markdown) stays comfortably below that limit.
export const MAX_ROW_PAYLOAD_BYTES = 1_900_000;

// Every document read goes through these columns. `source_blob` is never
// selected or grouped (it can be 1.8 MB); only its presence is exposed.
const DOCUMENT_COLUMNS = `d.id, d.title, d.description, d.original_markdown, d.pages, d.source_name,
       d.created_at, d.updated_at, d.archived_at, d.created_by, d.created_by_name,
       d.updated_by, d.updated_by_name, d.source_mime, d.source_type, d.import_status,
       CASE WHEN d.source_blob IS NULL THEN 0 ELSE 1 END AS has_source`;

// Same row shape without the (potentially large) body, for `?summary=1`.
const DOCUMENT_SUMMARY_COLUMNS = `d.id, d.title, d.description, '' AS original_markdown, '[]' AS pages, d.source_name,
       d.created_at, d.updated_at, d.archived_at, d.created_by, d.created_by_name,
       d.updated_by, d.updated_by_name, d.source_mime, d.source_type, d.import_status,
       CASE WHEN d.source_blob IS NULL THEN 0 ELSE 1 END AS has_source`;

function documentBindings(messageId, document) {
  return [
    messageId,
    document.title,
    document.description || '',
    document.originalMarkdown || '',
    JSON.stringify(document.pages || []),
    document.sourceName || null,
    document.createdAt,
    document.createdBy,
    document.createdByName || null,
    document.updatedAt || document.createdAt,
    document.updatedBy || document.createdBy || null,
    document.updatedByName || document.createdByName || null,
  ];
}

/**
 * Plain INSERT (no upsert) so a duplicate id fails with a constraint error
 * instead of silently overwriting another document. An optional `source`
 * stores the original PDF/DOCX in the same statement, so an import can never
 * leave a "ready" placeholder without its file.
 */
export function insertDocumentStatement(db, messageId, document, source = null) {
  const buffer = source?.bytes ? toArrayBuffer(source.bytes) : null;
  return db
    .prepare(
      `INSERT INTO documents (
         id, title, description, original_markdown, pages, source_name, created_at, created_by,
         created_by_name, updated_at, updated_by, updated_by_name,
         source_blob, source_mime, source_type, import_status
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      ...documentBindings(messageId, document),
      buffer,
      buffer ? (source.mime || 'application/octet-stream') : null,
      source?.type || document.sourceType || 'markdown',
      buffer ? 'pending' : 'ready',
    );
}

export function isUniqueConstraintError(error) {
  return /UNIQUE constraint failed|SQLITE_CONSTRAINT_PRIMARYKEY|PRIMARY KEY must be unique/i
    .test(String(error?.message || error));
}

export async function saveDocument(db, messageId, document) {
  await db
    .prepare(
      `INSERT INTO documents (
         id, title, description, original_markdown, pages, source_name, created_at, created_by,
         created_by_name, updated_at, updated_by, updated_by_name
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         description = excluded.description,
         original_markdown = excluded.original_markdown,
         pages = excluded.pages,
         source_name = excluded.source_name,
         created_at = COALESCE(documents.created_at, excluded.created_at),
         created_by = COALESCE(documents.created_by, excluded.created_by),
         created_by_name = COALESCE(documents.created_by_name, excluded.created_by_name),
         updated_at = excluded.updated_at,
         updated_by = excluded.updated_by,
         updated_by_name = excluded.updated_by_name`,
    )
    .bind(...documentBindings(messageId, document))
    .run();
}

export async function saveDocumentSource(db, documentId, source) {
  const buffer = toArrayBuffer(source.bytes);

  await db
    .prepare(
      `UPDATE documents
       SET source_blob = ?, source_mime = ?, source_type = ?, import_status = 'pending'
       WHERE id = ?`,
    )
    .bind(buffer, source.mime || 'application/octet-stream', source.type, documentId)
    .run();
}

export async function loadDocument(db, messageId) {
  const row = await db
    .prepare(`SELECT ${DOCUMENT_COLUMNS} FROM documents d WHERE d.id = ?`)
    .bind(messageId)
    .first();

  return mapDocumentRow(row);
}

export async function documentExists(db, documentId) {
  const row = await db
    .prepare('SELECT 1 AS found FROM documents WHERE id = ? LIMIT 1')
    .bind(documentId)
    .first();
  return Boolean(row?.found);
}

// GLOB works on Unicode code points. SQLite LOWER only folds ASCII: match the
// accented vowels explicitly and escape wildcard characters typed by the user.
const searchLetters = {a: 'aAáÁàÀäÄâÂãÃ', e: 'eEéÉèÈëËêÊ', i: 'iIíÍìÌïÏîÎ',
  o: 'oOóÓòÒöÖôÔõÕ', u: 'uUúÚùÙüÜûÛ', n: 'nNñÑ', c: 'cCçÇ'};
function wordPattern(word) {
  const literal = Array.from(word, char => {
    if (searchLetters[char]) return `[${searchLetters[char]}]`;
    const upper = char.toUpperCase();
    if (upper !== char && Array.from(upper).length === 1) return `[${char}${upper}]`;
    if (char === '[') return '[[]';
    if (char === '*' || char === '?') return `[${char}]`;
    return char;
  }).join('');
  return `*${literal}*`;
}

function searchPatterns(query) {
  const words = query.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim().split(/\s+/u);
  return JSON.stringify(words.map(wordPattern));
}

function documentAudience({guildId, channelId, userId, space, privateSpace}) {
  if (space === 'personal') return {
    from: 'documents d JOIN personal_documents p ON p.document_id = d.id',
    where: `(p.owner_id = ? OR (d.archived_at IS NULL AND p.link_access != 'none' AND EXISTS (
      SELECT 1 FROM personal_document_visitors v WHERE v.document_id = d.id AND v.user_id = ?)))`,
    args: [userId, userId],
  };
  if (privateSpace) return {
    from: 'private_document_access a JOIN documents d ON d.id = a.document_id',
    where: 'a.space_id = ? AND a.user_id = ?',
    args: [privateSpace.id, userId],
  };
  return {
    from: 'document_channel_access a JOIN documents d ON d.id = a.document_id',
    where: `a.guild_id = ? AND a.channel_id = ? AND NOT EXISTS (
      SELECT 1 FROM personal_documents p WHERE p.document_id = d.id)`,
    args: [guildId, channelId],
  };
}

export async function countDocumentScope(db, scope) {
  const {from, where, args} = documentAudience(scope);
  const row = await db.prepare(`SELECT COUNT(*) FILTER (WHERE d.archived_at IS NULL) AS active,
    COUNT(*) FILTER (WHERE d.archived_at IS NOT NULL) AS archived FROM ${from} WHERE ${where}`)
    .bind(...args).first();
  return {active: Number(row.active), archived: Number(row.archived)};
}

export async function listDocumentScope(db, scope, {archived = false, limit = 150, summary = false, after = null, query = ''} = {}) {
  const {from, where, args} = documentAudience(scope);
  const time = archived ? 'd.archived_at' : "COALESCE(NULLIF(d.updated_at, ''), d.created_at)";
  const filters = [where, archived ? 'd.archived_at IS NOT NULL' : 'd.archived_at IS NULL'];
  if (after) {
    filters.push(`(${time}, d.id) < (?, ?)`);
    args.push(after.time, after.id);
  }
  if (query) {
    filters.push(`NOT EXISTS (SELECT 1 FROM json_each(?) term
      WHERE (COALESCE(d.title,'') || ' ' || COALESCE(d.description,'') || ' ' || COALESCE(d.original_markdown,'')) NOT GLOB term.value)`);
    args.push(searchPatterns(query));
  }
  const personal = scope.space === 'personal';
  const metadata = personal
    ? 'p.owner_id AS personal_owner_id, p.link_access AS personal_link_access'
    : scope.privateSpace ? 'a.role AS private_role'
    : `(SELECT GROUP_CONCAT(c.channel_id) FROM document_channel_access c
        WHERE c.document_id = d.id AND c.guild_id = a.guild_id) AS access_channel_ids`;
  const columns = summary ? DOCUMENT_SUMMARY_COLUMNS : DOCUMENT_COLUMNS;
  const result = await db.prepare(`SELECT ${columns}, ${metadata} FROM ${from}
    WHERE ${filters.join(' AND ')} ORDER BY ${time} DESC, d.id DESC LIMIT ?`)
    .bind(...args, Math.max(1, Math.min(Number(limit) || 150, 251))).all();
  return result.results.map(row => ({
    ...mapDocumentRow(row),
    ...(personal
      ? {personal: {ownerId: String(row.personal_owner_id), linkAccess: row.personal_link_access || 'none'}}
      : scope.privateSpace ? {role: row.private_role}
      : {accessChannels: String(row.access_channel_ids || '').split(',').filter(Boolean)}),
  }));
}

export async function listDocumentsForChannel(db, guildId, channelId, options) {
  if (!guildId || !channelId) return [];
  return listDocumentScope(db, {space: 'channel', guildId, channelId}, options);
}

// Revisar el permiso en la misma escritura que modifica el documento. Una
// revocación, un traslado o un archivo concurrentes no pueden dejarlo editable.
function writeGuard(scope, ownerOnly = false) {
  if (!scope) return {sql: '', args: []};
  if (scope.spaceId === 'personal') return {
    sql: ` AND EXISTS (SELECT 1 FROM personal_documents p WHERE p.document_id = documents.id
      AND (p.owner_id = ? ${ownerOnly ? '' : "OR (p.link_access = 'edit' AND documents.archived_at IS NULL)"}))`,
    args: [scope.userId],
  };
  return {
    sql: ` AND EXISTS (SELECT 1 FROM private_document_access a WHERE a.document_id = documents.id
      AND a.space_id = ? AND a.user_id = ? AND a.role IN (${ownerOnly ? "'owner'" : "'owner','editor'"}))`,
    args: [scope.spaceId, scope.userId],
  };
}

/**
 * Optimistic-concurrency update. With `baseUpdatedAt` the row is only written
 * if nobody saved in between. It never touches `archived_at`, never writes over
 * a document whose import is still pending, and drops the original upload only
 * when keeping it would push the row past D1's size limit.
 * Returns true when the row was written.
 */
export async function updateDocumentContent(db, documentId, document, {baseUpdatedAt = null, scope} = {}) {
  const guard = writeGuard(scope);
  const updatedAt = document.updatedAt || new Date().toISOString();
  const markdown = document.originalMarkdown || '';
  const markdownBytes = new TextEncoder().encode(markdown).byteLength;
  const result = await db
    .prepare(
      `UPDATE documents
       SET title = ?, description = ?, original_markdown = ?, pages = ?, updated_at = ?,
           updated_by = ?, updated_by_name = ?,
           source_blob = CASE
             WHEN source_blob IS NOT NULL AND LENGTH(source_blob) + ? > ? THEN NULL
             ELSE source_blob
           END
       WHERE id = ?
         AND COALESCE(import_status, 'ready') != 'pending'
         AND (? IS NULL OR COALESCE(NULLIF(updated_at, ''), created_at) = ?)${guard.sql}`,
    )
    .bind(
      document.title || 'Sin título',
      document.description || '',
      markdown,
      JSON.stringify(document.pages || []),
      updatedAt,
      document.updatedBy || null,
      document.updatedByName || null,
      markdownBytes,
      MAX_ROW_PAYLOAD_BYTES,
      documentId,
      baseUpdatedAt,
      baseUpdatedAt,
      ...guard.args,
    )
    .run();
  return Number(result?.meta?.changes ?? 1) > 0;
}

export async function archiveDocument(
  db,
  documentId,
  archivedAt = new Date().toISOString(),
  updatedBy = null,
  updatedByName = null,
  scope = null,
) {
  const guard = writeGuard(scope, true);
  const result = await db
    .prepare(
      `UPDATE documents
       SET archived_at = ?, updated_at = ?, updated_by = ?, updated_by_name = ?
       WHERE id = ?${guard.sql}`,
    )
    .bind(archivedAt, archivedAt, updatedBy, updatedByName, documentId, ...guard.args)
    .run();
  return Number(result?.meta?.changes ?? 1) > 0;
}

/**
 * Hard delete, only for documents that are already archived. Runs as one D1
 * batch (a transaction) and every statement is guarded by the same "is
 * archived" condition, so a concurrent restore can never leave an orphaned
 * document or ACL. Returns true when the document row was deleted.
 */
export async function deleteDocumentPermanently(db, documentId, scope = null) {
  // Tanto el vínculo con el espacio como sus excepciones se borran en cascada.
  if (scope && scope.spaceId !== 'personal') {
    const guard = writeGuard(scope, true);
    const result = await db.prepare(`DELETE FROM documents WHERE id = ? AND archived_at IS NOT NULL${guard.sql}`)
      .bind(documentId, ...guard.args).run();
    return Number(result.meta.changes) > 0;
  }
  const archivedGuard = 'EXISTS (SELECT 1 FROM documents WHERE id = ? AND archived_at IS NOT NULL)';
  const results = await db.batch([
    db.prepare(`DELETE FROM document_channel_access WHERE document_id = ? AND ${archivedGuard}`)
      .bind(documentId, documentId),
    db.prepare(`DELETE FROM document_guild_access WHERE document_id = ? AND ${archivedGuard}`)
      .bind(documentId, documentId),
    db.prepare(`DELETE FROM docs_launch_intents WHERE document_id = ? AND ${archivedGuard}`)
      .bind(documentId, documentId),
    db.prepare(`DELETE FROM activity_contexts WHERE document_id = ? AND ${archivedGuard}`)
      .bind(documentId, documentId),
    db.prepare(`DELETE FROM personal_document_visitors WHERE document_id = ? AND ${archivedGuard}`)
      .bind(documentId, documentId),
    db.prepare(`DELETE FROM personal_documents WHERE document_id = ? AND ${archivedGuard}`)
      .bind(documentId, documentId),
    db.prepare('DELETE FROM documents WHERE id = ? AND archived_at IS NOT NULL').bind(documentId),
  ]);
  return Number(results?.at(-1)?.meta?.changes || 0) > 0;
}

export async function restoreDocument(db, documentId, scope = null) {
  const guard = writeGuard(scope, true);
  const updatedAt = new Date().toISOString();
  const result = await db
    .prepare(`UPDATE documents SET archived_at = NULL, updated_at = ? WHERE id = ?${guard.sql}`)
    .bind(updatedAt, documentId, ...guard.args)
    .run();
  return Number(result?.meta?.changes ?? 1) > 0;
}

const SOURCE_MIME_TYPES = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

export async function loadDocumentSource(db, documentId) {
  const row = await db
    .prepare(
      `SELECT source_blob, source_mime, source_type, import_status
       FROM documents WHERE id = ?`,
    )
    .bind(documentId)
    .first();

  if (!row || !row.source_blob) return null;

  return {
    bytes: new Uint8Array(toArrayBuffer(row.source_blob)),
    // The type Discord reported at upload is never served back: only known formats.
    mime: SOURCE_MIME_TYPES[row.source_type] || 'application/octet-stream',
    type: row.source_type || null,
    importStatus: row.import_status || 'pending',
  };
}

/**
 * Stores the client-side conversion of a pending PDF/DOCX. It only applies
 * while the import is still pending, so a late or duplicated normalization can
 * never overwrite edits made after the first one. The original upload is kept
 * when the row still fits D1's size limit (so it can be re-imported).
 * Returns true when the row was written.
 */
export async function cacheNormalizedDocument(db, documentId, markdown, pages, metadata = {}) {
  const guard = writeGuard(metadata.scope);
  const updatedAt = metadata.updatedAt || new Date().toISOString();
  const markdownBytes = new TextEncoder().encode(markdown || '').byteLength;
  const result = await db
    .prepare(
      `UPDATE documents
       SET original_markdown = ?, pages = ?, import_status = 'ready',
           source_blob = CASE
             WHEN source_blob IS NOT NULL AND LENGTH(source_blob) + ? > ? THEN NULL
             ELSE source_blob
           END,
           updated_at = ?, updated_by = ?, updated_by_name = ?
       WHERE id = ? AND import_status = 'pending'${guard.sql}`,
    )
    .bind(
      markdown,
      JSON.stringify(pages),
      markdownBytes,
      MAX_ROW_PAYLOAD_BYTES,
      updatedAt,
      metadata.updatedBy || null,
      metadata.updatedByName || null,
      documentId,
      ...guard.args,
    )
    .run();
  return Number(result?.meta?.changes ?? 1) > 0;
}

// Un botón antiguo de Discord puede volver a apuntar a un id reutilizado.
// Nunca debe adoptar documentos privados como si carecieran de permisos.
const allowDiscordGrant = 'NOT EXISTS (SELECT 1 FROM private_space_documents WHERE document_id = ?)';

export function grantDocumentGuildAccessStatement(db, documentId, guildId, addedBy = null) {
  return db
    .prepare(
      `INSERT INTO document_guild_access (document_id, guild_id, added_at, added_by)
       SELECT ?, ?, ?, ? WHERE ${allowDiscordGrant}
       ON CONFLICT(document_id, guild_id) DO NOTHING`,
    )
    .bind(documentId, guildId, new Date().toISOString(), addedBy || null, documentId);
}

export async function grantDocumentGuildAccess(db, documentId, guildId, addedBy = null) {
  if (!documentId || !guildId) return;
  await grantDocumentGuildAccessStatement(db, documentId, guildId, addedBy).run();
}

export function grantDocumentChannelAccessStatement(db, documentId, guildId, channelId, addedBy = null) {
  return db
    .prepare(
      `INSERT INTO document_channel_access (document_id, guild_id, channel_id, added_at, added_by)
       SELECT ?, ?, ?, ?, ? WHERE ${allowDiscordGrant}
       ON CONFLICT(document_id, channel_id) DO NOTHING`,
    )
    .bind(documentId, guildId, channelId, new Date().toISOString(), addedBy || null, documentId);
}

export async function grantDocumentChannelAccess(db, documentId, guildId, channelId, addedBy = null) {
  if (!documentId || !guildId || !channelId) return;
  await grantDocumentChannelAccessStatement(db, documentId, guildId, channelId, addedBy).run();
}

export async function listDocumentGuildIds(db, documentId) {
  if (!documentId) return [];
  const result = await db
    .prepare('SELECT guild_id FROM document_guild_access WHERE document_id = ?')
    .bind(documentId)
    .all();
  return (result?.results || []).map(row => String(row.guild_id || '')).filter(Boolean);
}

export async function listDocumentChannelAccess(db, documentId, guildId) {
  if (!documentId || !guildId) return [];
  const result = await db
    .prepare(
      `SELECT channel_id
       FROM document_channel_access
       WHERE document_id = ? AND guild_id = ?
       ORDER BY added_at ASC`,
    )
    .bind(documentId, guildId)
    .all();
  return (result?.results || []).map(row => String(row.channel_id || '')).filter(Boolean);
}

export async function documentHasChannelAccess(db, documentId, guildId, channelId) {
  if (!documentId || !guildId || !channelId) return false;
  const row = await db
    .prepare(
      `SELECT 1 AS allowed
       FROM document_channel_access
       WHERE document_id = ? AND guild_id = ? AND channel_id = ?
       LIMIT 1`,
    )
    .bind(documentId, guildId, channelId)
    .first();
  return Boolean(row?.allowed);
}

export async function adoptLegacyDocumentsForGuild(db, guildId, userId = null) {
  if (!db || !guildId) return 0;
  const addedAt = new Date().toISOString();
  try {
    const res = await db
      .prepare(
        `INSERT INTO document_guild_access (document_id, guild_id, added_at, added_by)
         SELECT d.id, ?, ?, ?
         FROM documents d
         WHERE d.archived_at IS NULL
           AND NOT EXISTS (
             SELECT 1 FROM document_guild_access a WHERE a.document_id = d.id
           )
           AND NOT EXISTS (
             SELECT 1 FROM personal_documents p WHERE p.document_id = d.id
           )
           AND NOT EXISTS (
             SELECT 1 FROM private_space_documents p WHERE p.document_id = d.id
           )`,
      )
      .bind(guildId, addedAt, userId)
      .run();
    return res?.meta?.changes || 0;
  } catch (error) {
    console.error('Error adopting legacy documents for guild:', error);
    return 0;
  }
}

/** Cheap existence probe (index lookup) instead of COUNT(*) on every request. */
export async function hasAnyDocumentGuildAccess(db) {
  const row = await db.prepare('SELECT 1 AS found FROM document_guild_access LIMIT 1').first();
  return Boolean(row?.found);
}

export async function documentHasGuildAccess(db, documentId, guildId) {
  if (!documentId || !guildId) return false;
  const row = await db
    .prepare('SELECT 1 AS allowed FROM document_guild_access WHERE document_id = ? AND guild_id = ? LIMIT 1')
    .bind(documentId, guildId)
    .first();
  return Boolean(row?.allowed);
}

// ---------------------------------------------------------------------------
// Documentos personales: de una persona, sin canal (migración 0018).

export const PERSONAL_LINK_ACCESS = Object.freeze(['none', 'read', 'edit']);

export async function loadPersonalDocument(db, documentId) {
  if (!documentId) return null;
  const row = await db
    .prepare(`SELECT p.owner_id, p.link_access, d.archived_at FROM personal_documents p
      JOIN documents d ON d.id = p.document_id WHERE p.document_id = ?`)
    .bind(documentId)
    .first();
  return row ? {ownerId: String(row.owner_id), linkAccess: row.link_access || 'none', archived: Boolean(row.archived_at)} : null;
}

export function insertPersonalDocumentStatement(db, documentId, ownerId, now = new Date().toISOString()) {
  return db
    .prepare(
      `INSERT INTO personal_documents (document_id, owner_id, link_access, created_at, updated_at)
       VALUES (?, ?, 'none', ?, ?)`,
    )
    .bind(documentId, ownerId, now, now);
}

// Revalidar el permiso dentro de cada sentencia, incluso si el rol cambió
// entre la apertura del espacio y la escritura. Solo se interpolan fragmentos fijos.
const writableSpace = `SELECT id FROM private_spaces
  WHERE id = ? AND archived_at IS NULL AND (owner_id = ? OR EXISTS (
    SELECT 1 FROM private_space_members WHERE space_id = private_spaces.id AND user_id = ? AND role = 'editor'
  ))`;

function spaceDocumentScope(space, userId) {
  if (space.id === 'personal') {
    return {sql: "SELECT document_id, 'owner' AS role, link_access FROM personal_documents WHERE owner_id = ?", args: [userId]};
  }
  return {sql: 'SELECT document_id, role FROM private_document_access WHERE space_id = ? AND user_id = ?', args: [space.id, userId]};
}

export function insertSpaceDocumentStatement(db, id, spaceId, userId) {
  return db.prepare(`INSERT INTO private_space_documents (document_id, space_id) VALUES (?, (${writableSpace}))`)
    .bind(id, spaceId, userId, userId);
}

export function privateDocumentRole(db, spaceId, userId, documentId) {
  return db.prepare('SELECT role FROM private_document_access WHERE space_id = ? AND user_id = ? AND document_id = ?')
    .bind(spaceId, userId, documentId).first('role');
}

export async function movePersonalDocumentToSpace(db, documentId, ownerId, spaceId) {
  const moved = 'EXISTS (SELECT 1 FROM private_space_documents WHERE document_id = ? AND space_id = ?)';
  const [inserted] = await db.batch([
    db.prepare(`INSERT INTO private_space_documents (document_id, space_id)
      SELECT p.document_id, s.id FROM personal_documents p JOIN documents d ON d.id = p.document_id
      CROSS JOIN (${writableSpace}) s WHERE p.document_id = ? AND p.owner_id = ? AND d.archived_at IS NULL`)
      .bind(spaceId, ownerId, ownerId, documentId, ownerId),
    db.prepare(`DELETE FROM personal_document_visitors WHERE document_id = ? AND ${moved}`)
      .bind(documentId, documentId, spaceId),
    db.prepare(`DELETE FROM personal_documents WHERE document_id = ? AND owner_id = ? AND ${moved}`)
      .bind(documentId, ownerId, documentId, spaceId),
  ]);
  return Number(inserted.meta.changes) > 0;
}

export async function listSpaceDocuments(db, space, userId) {
  const scope = spaceDocumentScope(space, userId);
  const {results} = await db.prepare(`SELECT id, title, updated_at AS updatedAt, access.role FROM documents
    JOIN (${scope.sql}) access ON access.document_id = documents.id WHERE archived_at IS NULL ORDER BY updated_at DESC`).bind(...scope.args).all();
  return results;
}

export function loadSpaceDocument(db, space, userId, id, {onlyId = false} = {}) {
  const scope = spaceDocumentScope(space, userId);
  const fields = onlyId ? 'id' : 'id, title, original_markdown AS markdown, updated_at AS updatedAt'
    + (space.id === 'personal' ? ', access.link_access AS linkAccess' : '');
  return db.prepare(`SELECT ${fields}, access.role FROM documents JOIN (${scope.sql}) access ON access.document_id = documents.id WHERE archived_at IS NULL AND id = ?`)
    .bind(...scope.args, id).first();
}

export function updateSpaceDocument(db, space, userId, id, {title, markdown, pages, updatedAt, displayName, baseUpdatedAt}) {
  const scope = spaceDocumentScope(space, userId);
  return db.prepare(`UPDATE documents SET title = ?, original_markdown = ?, pages = ?, updated_at = ?, updated_by = ?, updated_by_name = ?
    WHERE id = ? AND updated_at = ? AND archived_at IS NULL AND import_status = 'ready' AND id IN (SELECT document_id FROM (${scope.sql}) WHERE role IN ('owner', 'editor')) RETURNING id`)
    .bind(title, markdown, JSON.stringify(pages), updatedAt, userId, displayName, id, baseUpdatedAt, ...scope.args).first();
}

/**
 * Documentos personales de una persona: los suyos y, fuera del archivo, los
 * ajenos que abrió por un enlace que sigue activo. Mismo formato que
 * listDocumentsForChannel, más el dueño y el permiso del enlace.
 */
export async function listPersonalDocuments(db, userId, options) {
  if (!userId) return [];
  return listDocumentScope(db, {space: 'personal', userId}, options);
}

/** Solo quien es dueño cambia el enlace. Devuelve true si se escribió. */
export async function setPersonalDocumentLinkAccess(db, documentId, ownerId, linkAccess) {
  if (!PERSONAL_LINK_ACCESS.includes(linkAccess)) return false;
  const result = await db
    .prepare(
      `UPDATE personal_documents SET link_access = ?, updated_at = ?
       WHERE document_id = ? AND owner_id = ?`,
    )
    .bind(linkAccess, new Date().toISOString(), documentId, ownerId)
    .run();
  return Number(result?.meta?.changes || 0) > 0;
}

export async function recordPersonalDocumentVisit(db, documentId, userId) {
  if (!documentId || !userId) return;
  await db
    .prepare(
      `INSERT INTO personal_document_visitors (document_id, user_id, last_opened_at)
       VALUES (?, ?, ?)
       ON CONFLICT(document_id, user_id) DO UPDATE SET last_opened_at = excluded.last_opened_at`,
    )
    .bind(documentId, userId, new Date().toISOString())
    .run();
}

/**
 * Lleva un documento personal a un canal: desde ahí sigue las reglas del canal
 * y deja de ser personal (y de estar en «Compartidos contigo»). Un solo batch,
 * con cada paso condicionado a que siga siendo de esa persona. Devuelve true si
 * se movió.
 */
export async function movePersonalDocumentToChannel(db, documentId, ownerId, guildId, channelId) {
  const now = new Date().toISOString();
  const ownedGuard = 'EXISTS (SELECT 1 FROM personal_documents WHERE document_id = ? AND owner_id = ?)';
  const results = await db.batch([
    db.prepare(
      `INSERT INTO document_guild_access (document_id, guild_id, added_at, added_by)
       SELECT ?, ?, ?, ? WHERE ${ownedGuard}
       ON CONFLICT(document_id, guild_id) DO NOTHING`,
    ).bind(documentId, guildId, now, ownerId, documentId, ownerId),
    db.prepare(
      `INSERT INTO document_channel_access (document_id, guild_id, channel_id, added_at, added_by)
       SELECT ?, ?, ?, ?, ? WHERE ${ownedGuard}
       ON CONFLICT(document_id, channel_id) DO NOTHING`,
    ).bind(documentId, guildId, channelId, now, ownerId, documentId, ownerId),
    db.prepare(`DELETE FROM personal_document_visitors WHERE document_id = ? AND ${ownedGuard}`)
      .bind(documentId, documentId, ownerId),
    db.prepare('DELETE FROM personal_documents WHERE document_id = ? AND owner_id = ?').bind(documentId, ownerId),
  ]);
  return Number(results?.at(-1)?.meta?.changes || 0) > 0;
}

export async function saveDocsLaunchIntent(db, userId, guildId, documentId, channelId = null) {
  if (!userId || !guildId || !documentId) return;
  const createdAt = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO docs_launch_intents (user_id, guild_id, document_id, channel_id, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id, guild_id) DO UPDATE SET
         document_id = excluded.document_id,
         channel_id = excluded.channel_id,
         created_at = excluded.created_at`,
    )
    .bind(userId, guildId, documentId, channelId || null, createdAt)
    .run();
}

export async function loadRecentDocsLaunchIntent(db, userId, guildId, maxAgeMs = 10 * 60 * 1000) {
  if (!userId || !guildId) return null;
  const cutoff = new Date(Date.now() - maxAgeMs).toISOString();
  const row = await db
    .prepare(
      `SELECT user_id, guild_id, document_id, channel_id, created_at
       FROM docs_launch_intents
       WHERE user_id = ? AND guild_id = ? AND created_at >= ?
       LIMIT 1`,
    )
    .bind(userId, guildId, cutoff)
    .first();

  if (!row) return null;
  return {
    userId: row.user_id,
    guildId: row.guild_id,
    documentId: row.document_id,
    channelId: row.channel_id || null,
    createdAt: row.created_at,
  };
}

/**
 * Launch intents also carry non-document destinations ("target:planner",
 * "target:new-doc:<título>", ...). Those are one-shot: the Activity consumes
 * them on boot so a later launch from the app launcher isn't re-routed.
 */
export const LAUNCH_TARGET_PREFIX = 'target:';

export async function deleteDocsLaunchIntent(db, userId, guildId, documentId) {
  if (!userId || !guildId || !documentId) return;
  await db
    .prepare('DELETE FROM docs_launch_intents WHERE user_id = ? AND guild_id = ? AND document_id = ?')
    .bind(userId, guildId, documentId)
    .run();
}

export async function saveDocsSession(db, tokenHash, session) {
  await db
    .prepare(
      `INSERT INTO docs_sessions (token_hash, user_id, guild_id, channel_id, username, avatar, created_at, expires_at, web_session_hash, app_grant_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(token_hash) DO UPDATE SET
         user_id = excluded.user_id,
         guild_id = excluded.guild_id,
         channel_id = excluded.channel_id,
         username = excluded.username,
         avatar = excluded.avatar,
         created_at = excluded.created_at,
         expires_at = excluded.expires_at,
         web_session_hash = excluded.web_session_hash,
         app_grant_id = excluded.app_grant_id`,
    )
    .bind(
      tokenHash,
      session.userId,
      session.guildId,
      session.channelId || null,
      session.username || null,
      session.avatar || null,
      session.createdAt,
      session.expiresAt,
      session.webSessionHash || null,
      session.appGrantId || null,
    )
    .run();
}

export async function loadDocsSession(db, tokenHash) {
  const row = await db
    .prepare(
      `SELECT token_hash, user_id, guild_id, channel_id, username, avatar, created_at, expires_at
       FROM docs_sessions WHERE token_hash = ?`,
    )
    .bind(tokenHash)
    .first();

  if (!row) return null;
  return {
    tokenHash: row.token_hash,
    userId: row.user_id,
    guildId: row.guild_id,
    channelId: row.channel_id || null,
    username: row.username || null,
    avatar: row.avatar || null,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  };
}

export async function deleteDocsSession(db, tokenHash) {
  await db.prepare('DELETE FROM docs_sessions WHERE token_hash = ?').bind(tokenHash).run();
}

export async function deleteExpiredDocsSessions(db, now = new Date().toISOString()) {
  await db.prepare('DELETE FROM docs_sessions WHERE expires_at <= ?').bind(now).run();
}

export async function saveActivityContext(db, instanceId, documentId) {
  const createdAt = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO activity_contexts (instance_id, document_id, created_at)
       VALUES (?, ?, ?)
       ON CONFLICT(instance_id) DO UPDATE SET
         document_id = excluded.document_id,
         created_at = excluded.created_at`,
    )
    .bind(instanceId, documentId, createdAt)
    .run();
}

export async function loadActivityContext(db, instanceId) {
  const row = await db
    .prepare('SELECT instance_id, document_id, created_at FROM activity_contexts WHERE instance_id = ?')
    .bind(instanceId)
    .first();

  if (!row) return null;

  return {
    instanceId: row.instance_id,
    documentId: row.document_id,
    createdAt: row.created_at,
  };
}

function parseJsonSafe(val, fallback) {
  try {
    return val ? JSON.parse(val) : fallback;
  } catch {
    return fallback;
  }
}

function mapPlannerSessionRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    guildId: row.guild_id,
    channelId: row.channel_id,
    title: row.title,
    hostId: row.host_id || null,
    hostName: row.host_name || null,
    date: row.date,
    startTime: row.start_time,
    timeZone: row.time_zone || null,
    scheduledAt: row.scheduled_at || null,
    targetDuration: Number(row.target_duration || 60),
    description: row.description || '',
    mentions: row.mentions || '',
    ...(row.blocks_minutes != null ? {blocksMinutes: row.blocks_minutes} : {blocks: parseJsonSafe(row.blocks_json, [])}),
    status: row.status || 'scheduled',
    createdAt: row.created_at,
    createdBy: row.created_by,
    updatedAt: row.updated_at,
    updatedBy: row.updated_by,
  };
}

/**
 * Live state as the client knows it. New rows keep the full client object in
 * `state_json`; rows written before migration 0012 are mapped from the legacy
 * columns to the same shape (legacy keys are kept for older clients).
 */
function mapPlannerLiveSessionRow(row) {
  if (!row) return null;

  const stored = parseJsonSafe(row.state_json, null);
  if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
    return {
      ...stored,
      sessionId: stored.sessionId || row.session_id,
      plannerSessionId: row.session_id,
      updatedAt: stored.updatedAt || row.updated_at,
    };
  }

  const blockStartedAt = row.block_started_at ? Number(row.block_started_at) : null;
  const sessionStartedAt = row.session_started_at ? Number(row.session_started_at) : null;
  const sessionPausedAt = row.session_paused_at ? Number(row.session_paused_at) : null;
  const totalPausedMs = Number(row.total_paused_ms || 0);
  const decisions = parseJsonSafe(row.decisions_json, []);
  const recordingsMeta = parseJsonSafe(row.recordings_meta_json, []);
  return {
    sessionId: row.session_id,
    status: row.status || 'idle',
    liveActiveBlockId: row.active_block_id || null,
    liveActivePointId: row.active_point_id || null,
    activeBlockStartedAt: blockStartedAt,
    sessionStartedAt,
    pausedAt: sessionPausedAt,
    accumulatedPausedMs: totalPausedMs,
    decisions,
    recordings: recordingsMeta,
    updatedAt: row.updated_at,
    // Legacy field names, kept so older clients keep working.
    guildId: row.guild_id,
    channelId: row.channel_id,
    activeBlockId: row.active_block_id || null,
    activePointId: row.active_point_id || null,
    blockStartedAt,
    blockElapsedBeforePauseMs: Number(row.block_elapsed_before_pause_ms || 0),
    sessionPausedAt,
    totalPausedMs,
    recordingsMeta,
    updatedBy: row.updated_by,
  };
}

function plannerSessionBindings(session, now) {
  return [
    session.id,
    session.guildId,
    session.channelId,
    session.title || 'Nueva sesión',
    session.hostId || null,
    session.hostName || null,
    session.date || now.split('T')[0],
    session.startTime || '10:00',
    session.targetDuration || 60,
    session.description || '',
    session.mentions || '',
    JSON.stringify(session.blocks || []),
    session.status || 'scheduled',
    session.createdAt || now,
    session.createdBy || 'unknown',
    session.updatedAt || now,
    session.updatedBy || session.createdBy || 'unknown',
    session.timeZone ?? null,
    session.scheduledAt ?? null,
  ];
}

/**
 * Insert or update a planner session. The ON CONFLICT branch only fires for a
 * row of the same guild AND channel, so a client-chosen id can never overwrite
 * another channel's meeting. Returns true when a row was written.
 */
export async function savePlannerSession(db, session) {
  const now = new Date().toISOString();
  const result = await db
    .prepare(
      `INSERT INTO planner_sessions (
         id, guild_id, channel_id, title, host_id, host_name, date, start_time,
         target_duration, description, mentions, blocks_json, status, created_at,
         created_by, updated_at, updated_by, time_zone, scheduled_at
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         host_id = excluded.host_id,
         host_name = excluded.host_name,
         date = excluded.date,
         start_time = excluded.start_time,
         time_zone = excluded.time_zone,
         scheduled_at = excluded.scheduled_at,
         target_duration = excluded.target_duration,
         description = excluded.description,
         mentions = excluded.mentions,
         blocks_json = excluded.blocks_json,
         status = excluded.status,
         updated_at = excluded.updated_at,
         updated_by = excluded.updated_by
       WHERE planner_sessions.guild_id = excluded.guild_id
         AND planner_sessions.channel_id = excluded.channel_id`,
    )
    .bind(...plannerSessionBindings(session, now))
    .run();
  return Number(result?.meta?.changes ?? 1) > 0;
}

/**
 * Scoped optimistic-concurrency update used by PATCH. With `baseUpdatedAt`
 * the row is only written when nobody saved in between. Returns true when the
 * row was written.
 */
export async function updatePlannerSession(db, session, {baseUpdatedAt = null, scheduledOnly = false} = {}) {
  const now = new Date().toISOString();
  const result = await db
    .prepare(
      `UPDATE planner_sessions
       SET title = ?, host_id = ?, host_name = ?, date = ?, start_time = ?, target_duration = ?,
           description = ?, mentions = ?, blocks_json = ?, status = ?, updated_at = ?, updated_by = ?,
           time_zone = ?, scheduled_at = ?
       WHERE id = ? AND guild_id = ? AND channel_id = ?
         AND (? IS NULL OR updated_at = ?)
         ${scheduledOnly ? "AND status = 'scheduled'" : ''}`,
    )
    .bind(
      session.title || 'Nueva sesión',
      session.hostId || null,
      session.hostName || null,
      session.date || now.split('T')[0],
      session.startTime || '10:00',
      session.targetDuration || 60,
      session.description || '',
      session.mentions || '',
      JSON.stringify(session.blocks || []),
      session.status || 'scheduled',
      session.updatedAt || now,
      session.updatedBy || 'unknown',
      session.timeZone ?? null,
      session.scheduledAt ?? null,
      session.id,
      session.guildId,
      session.channelId,
      baseUpdatedAt,
      baseUpdatedAt,
    )
    .run();
  return Number(result?.meta?.changes ?? 1) > 0;
}

/** Unscoped lookup used only to detect id collisions across guilds/channels. */
export async function loadPlannerSessionOwner(db, sessionId) {
  const row = await db
    .prepare('SELECT id, guild_id, channel_id FROM planner_sessions WHERE id = ?')
    .bind(sessionId)
    .first();
  return row ? {id: row.id, guildId: row.guild_id, channelId: row.channel_id} : null;
}

export async function loadPlannerSession(db, sessionId, guildId, channelId) {
  const row = await db
    .prepare(
      `SELECT * FROM planner_sessions
       WHERE id = ? AND guild_id = ? AND channel_id = ?`,
    )
    .bind(sessionId, guildId, channelId)
    .first();

  return mapPlannerSessionRow(row);
}

function listPlannerHistory(db, guildId, channelId, limit, archived, {query = '', before = null, range = null} = {}) {
  const keys = archived ? 'updated_at, date, id' : 'date, created_at, id';
  const order = archived ? 'updated_at DESC, date DESC, id DESC' : 'date DESC, created_at DESC, id DESC';
  const conditions = ['guild_id = ?', 'channel_id = ?', archived ? "status = 'archived'" : "(status IS NULL OR status != 'archived')"];
  const values = [guildId, channelId];
  let fields = '*';
  if (range) {
    // Do not send agenda contents to the grid. A long agenda can extend a reservation
    // into the next day, including when its start is outside the visible interval.
    const minutes = `COALESCE((SELECT SUM(json_extract(value, '$.durationMinutes'))
      FROM json_each(blocks_json) WHERE type = 'object'), 0)`;
    fields = `id, title, date, start_time, time_zone, scheduled_at, target_duration,
      status, created_at, updated_at, ${minutes} AS blocks_minutes`;
    conditions.push(`scheduled_at < ? AND (scheduled_at >= ? OR
      unixepoch(scheduled_at) + 60 * MAX(COALESCE(target_duration, 60), ${minutes}) > unixepoch(?))`);
    values.push(range.until, range.from, range.from);
  }
  if (query) {
    conditions.push('NOT EXISTS (SELECT 1 FROM json_each(?) term WHERE title NOT GLOB term.value)');
    values.push(searchPatterns(query));
  }
  if (before) {
    conditions.push(`(${keys}) < (?, ?, ?)`);
    values.push(...before);
  }
  return db.prepare(`SELECT ${fields} FROM planner_sessions WHERE ${conditions.join(' AND ')} ORDER BY ${order} LIMIT ?`)
    .bind(...values, limit).all();
}

export async function listPlannerSessionsForChannel(db, guildId, channelId, limit = 20, options) {
  const { results } = await listPlannerHistory(db, guildId, channelId, limit, false, options);

  return (results || []).map(mapPlannerSessionRow);
}

export async function listArchivedPlannerSessionsForChannel(db, guildId, channelId, limit = 20, options) {
  const { results } = await listPlannerHistory(db, guildId, channelId, limit, true, options);

  return (results || []).map(mapPlannerSessionRow);
}

export async function restorePlannerSession(db, sessionId, guildId, channelId, userId) {
  // Status-only change: updated_at is the content version used by PATCH
  // baseUpdatedAt, so archiving/restoring must not bump it.
  await db
    .prepare(
      `UPDATE planner_sessions
       SET status = 'scheduled', updated_by = ?
       WHERE id = ? AND guild_id = ? AND channel_id = ?`,
    )
    .bind(userId, sessionId, guildId, channelId)
    .run();
}

/**
 * Deletes a meeting and its live state atomically. Both statements are scoped
 * to the caller's guild+channel, so another channel's live state can never be
 * wiped. Returns true when the meeting row was deleted.
 */
export async function deletePlannerSessionPermanently(db, sessionId, guildId, channelId) {
  const results = await db.batch([
    db.prepare(
      `DELETE FROM planner_live_sessions
       WHERE session_id = ?
         AND EXISTS (
           SELECT 1 FROM planner_sessions WHERE id = ? AND guild_id = ? AND channel_id = ? AND status = 'archived'
         )`,
    ).bind(sessionId, sessionId, guildId, channelId),
    db.prepare("DELETE FROM planner_sessions WHERE id = ? AND guild_id = ? AND channel_id = ? AND status = 'archived'")
      .bind(sessionId, guildId, channelId),
  ]);
  return Number(results?.at(-1)?.meta?.changes || 0) > 0;
}

export async function archivePlannerSession(db, sessionId, guildId, channelId, userId) {
  // Status-only change: updated_at is the content version used by PATCH
  // baseUpdatedAt, so archiving/restoring must not bump it.
  await db
    .prepare(
      `UPDATE planner_sessions
       SET status = 'archived', updated_by = ?
       WHERE id = ? AND guild_id = ? AND channel_id = ?`,
    )
    .bind(userId, sessionId, guildId, channelId)
    .run();
}

/**
 * Mirrors the live runner status onto the meeting row so lists (/reus, the
 * Activity index) show it correctly. It never touches archived meetings and
 * does not bump `updated_at` (that would make every open editor conflict).
 */
function plannerStatusFromLiveStatement(db, sessionId, guildId, channelId, liveStatus) {
  const scope = 'id = ? AND guild_id = ? AND channel_id = ? AND (status IS NULL OR status != \'archived\')';
  if (liveStatus === 'running' || liveStatus === 'paused') {
    return db.prepare(`UPDATE planner_sessions SET status = 'live' WHERE ${scope}`)
      .bind(sessionId, guildId, channelId);
  }
  if (liveStatus === 'completed') {
    return db.prepare(`UPDATE planner_sessions SET status = 'completed' WHERE ${scope}`)
      .bind(sessionId, guildId, channelId);
  }
  if (liveStatus === 'idle') {
    return db.prepare(`UPDATE planner_sessions SET status = 'scheduled' WHERE ${scope} AND status = 'live'`)
      .bind(sessionId, guildId, channelId);
  }
  return null;
}

/**
 * Stores the full client live state verbatim (`state_json`) plus the legacy
 * columns that can be derived from it, and syncs the meeting status, in one
 * batch. The caller must have verified that the meeting belongs to the
 * guild+channel (the FK would otherwise surface as a 500).
 */
export async function saveLiveSessionState(db, liveState) {
  const now = new Date().toISOString();
  const statements = [db
    .prepare(
      `INSERT INTO planner_live_sessions (
         session_id, guild_id, channel_id, status, active_block_id, active_point_id,
         block_started_at, block_elapsed_before_pause_ms, session_started_at,
         session_paused_at, total_paused_ms, decisions_json, recordings_meta_json,
         updated_at, updated_by, state_json
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(session_id) DO UPDATE SET
         guild_id = excluded.guild_id,
         channel_id = excluded.channel_id,
         state_json = excluded.state_json,
         status = excluded.status,
         active_block_id = excluded.active_block_id,
         active_point_id = excluded.active_point_id,
         block_started_at = excluded.block_started_at,
         block_elapsed_before_pause_ms = excluded.block_elapsed_before_pause_ms,
         session_started_at = excluded.session_started_at,
         session_paused_at = excluded.session_paused_at,
         total_paused_ms = excluded.total_paused_ms,
         decisions_json = excluded.decisions_json,
         recordings_meta_json = excluded.recordings_meta_json,
         updated_at = excluded.updated_at,
         updated_by = excluded.updated_by`,
    )
    .bind(
      liveState.sessionId,
      liveState.guildId,
      liveState.channelId,
      liveState.status || 'idle',
      liveState.activeBlockId || null,
      liveState.activePointId || null,
      liveState.blockStartedAt || null,
      liveState.blockElapsedBeforePauseMs || 0,
      liveState.sessionStartedAt || null,
      liveState.sessionPausedAt || null,
      liveState.totalPausedMs || 0,
      JSON.stringify(liveState.decisions || []),
      JSON.stringify(liveState.recordingsMeta || []),
      now,
      liveState.updatedBy || 'unknown',
      liveState.stateJson ?? null,
    )];

  const statusStatement = plannerStatusFromLiveStatement(
    db,
    liveState.sessionId,
    liveState.guildId,
    liveState.channelId,
    liveState.status,
  );
  if (statusStatement) statements.push(statusStatement);
  await db.batch(statements);
}

export async function loadLiveSessionState(db, sessionId) {
  const row = await db
    .prepare('SELECT * FROM planner_live_sessions WHERE session_id = ?')
    .bind(sessionId)
    .first();

  return mapPlannerLiveSessionRow(row);
}

/**
 * Housekeeping for the daily cron. Only removes data that is expired by
 * definition: auth sessions past `expires_at`, launch intents (valid 10 min)
 * older than a day and Activity instance contexts older than 30 days. It never
 * touches documents, ACLs or meetings.
 */
export async function cleanupExpiredRecords(db, now = new Date()) {
  const nowIso = now.toISOString();
  const intentCutoff = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
  const contextCutoff = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const noticeCutoff = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000).toISOString();
  const results = await db.batch([
    db.prepare('DELETE FROM docs_sessions WHERE expires_at <= ?').bind(nowIso),
    db.prepare('DELETE FROM docs_launch_intents WHERE created_at < ?').bind(intentCutoff),
    db.prepare('DELETE FROM activity_contexts WHERE created_at < ?').bind(contextCutoff),
    // Solo el registro de avisos ya resueltos; las tareas nunca se borran solas.
    db.prepare("DELETE FROM kanban_notifications WHERE updated_at < ? AND status != 'pending'").bind(noticeCutoff),
  ]);
  return {
    sessions: Number(results?.[0]?.meta?.changes || 0),
    launchIntents: Number(results?.[1]?.meta?.changes || 0),
    activityContexts: Number(results?.[2]?.meta?.changes || 0),
    kanbanNotifications: Number(results?.[3]?.meta?.changes || 0),
  };
}

// ---------------------------------------------------------------------------
// Espacio de trabajo (nombre visible del canal en Bardo)

export const WORKSPACE_NAME_MAX = 60;

export async function loadWorkspaceName(db, guildId, channelId) {
  return db.prepare('SELECT name FROM workspaces WHERE guild_id = ? AND channel_id = ?')
    .bind(guildId, channelId).first('name');
}

/** Guarda el nombre; uno vacío vuelve al nombre del canal. */
export function workspaceNameStatement(db, guildId, channelId, name, userId) {
  if (!name) {
    return db.prepare('DELETE FROM workspaces WHERE guild_id = ? AND channel_id = ?').bind(guildId, channelId);
  }
  return db.prepare(`INSERT INTO workspaces (guild_id, channel_id, name, updated_at, updated_by) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(guild_id, channel_id) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at, updated_by = excluded.updated_by`)
    .bind(guildId, channelId, name, new Date().toISOString(), userId);
}

/**
 * La reserva y el límite por hora se comprueban en la misma escritura.
 * Distingue un envío confirmado de otro que todavía espera a Discord.
 */
export async function claimAgreementDm(db, {sessionId, agreementId, assigneeId, actorId}) {
  const now = new Date();
  const since = new Date(now.getTime() - 60 * 60 * 1000).toISOString();
  const result = await db.prepare(`INSERT INTO planner_agreement_dms (session_id, agreement_id, assignee_id, actor_id, status, created_at)
    SELECT ?, ?, ?, ?, 'pending', ? WHERE
      (SELECT COUNT(*) FROM planner_agreement_dms WHERE actor_id = ? AND created_at >= ?) < ?
    ON CONFLICT DO NOTHING`)
    .bind(sessionId, agreementId, assigneeId, actorId, now.toISOString(), actorId, since, 30).run();
  if (Number(result.meta?.changes) === 1) return 'claimed';
  const existing = await db.prepare('SELECT status FROM planner_agreement_dms WHERE session_id = ? AND agreement_id = ? AND assignee_id = ?')
    .bind(sessionId, agreementId, assigneeId).first();
  if (!existing) return 'rate_limited';
  return existing.status === 'sent' ? 'already_sent' : 'delivery_pending';
}

/** Enviado: queda reservado. Fallido: se libera para poder reintentarlo. */
export async function finishAgreementDm(db, {sessionId, agreementId, assigneeId}, sent) {
  const statement = sent
    ? db.prepare(`UPDATE planner_agreement_dms SET status = 'sent' WHERE session_id = ? AND agreement_id = ? AND assignee_id = ?`)
    : db.prepare('DELETE FROM planner_agreement_dms WHERE session_id = ? AND agreement_id = ? AND assignee_id = ?');
  await statement.bind(sessionId, agreementId, assigneeId).run();
}

/** MD de acuerdos que una persona pidió enviar desde `since` (límite por hora). */
export async function countAgreementDmsByActor(db, actorId, since) {
  const row = await db.prepare('SELECT COUNT(*) AS count FROM planner_agreement_dms WHERE actor_id = ? AND created_at >= ?')
    .bind(actorId, since).first();
  return Number(row?.count || 0);
}
