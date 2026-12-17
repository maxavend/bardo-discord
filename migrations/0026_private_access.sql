ALTER TABLE private_spaces ADD COLUMN archived_at TEXT;

CREATE TABLE private_document_permissions (
  space_id TEXT NOT NULL,
  document_id TEXT NOT NULL REFERENCES private_space_documents(document_id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('none','viewer','editor')),
  PRIMARY KEY(document_id, user_id),
  FOREIGN KEY(space_id, user_id) REFERENCES private_space_members(space_id, user_id) ON DELETE CASCADE
);
CREATE INDEX idx_private_permission_member ON private_document_permissions(space_id, user_id);

-- La misma consulta controla el listado, la lectura y el UPDATE condicional.
CREATE VIEW private_document_access AS
  SELECT d.space_id, d.document_id, s.owner_id AS user_id,
    CASE WHEN s.archived_at IS NULL THEN 'owner' ELSE 'viewer' END AS role
  FROM private_space_documents d JOIN private_spaces s ON s.id = d.space_id
  UNION ALL
  SELECT d.space_id, d.document_id, m.user_id,
    CASE WHEN s.archived_at IS NULL THEN COALESCE(p.role, m.role) ELSE 'viewer' END
  FROM private_space_documents d
  JOIN private_spaces s ON s.id = d.space_id
  JOIN private_space_members m ON m.space_id = s.id
  LEFT JOIN private_document_permissions p ON p.document_id = d.document_id AND p.user_id = m.user_id AND p.space_id = m.space_id
  WHERE COALESCE(p.role, m.role) <> 'none';

-- Los enlaces creados por otra administración no se reactivan al restaurar.
CREATE TRIGGER private_space_invalidate_invites AFTER UPDATE OF owner_id, archived_at ON private_spaces
WHEN NEW.owner_id <> OLD.owner_id OR NEW.archived_at IS NOT NULL
BEGIN
  UPDATE private_space_invites SET revoked_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  WHERE space_id = NEW.id AND accepted_at IS NULL AND revoked_at IS NULL;
END;

CREATE TRIGGER private_space_promote_member AFTER UPDATE OF owner_id ON private_spaces
WHEN NEW.owner_id <> OLD.owner_id
BEGIN
  DELETE FROM private_space_members WHERE space_id = NEW.id AND user_id = NEW.owner_id;
END;
