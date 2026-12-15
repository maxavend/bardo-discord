CREATE TABLE private_spaces (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  created_at TEXT NOT NULL
);

CREATE INDEX idx_private_space_owner ON private_spaces (owner_id);

CREATE TABLE private_space_members (
  space_id TEXT NOT NULL REFERENCES private_spaces(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('editor', 'viewer')),
  joined_at TEXT NOT NULL,
  PRIMARY KEY (space_id, user_id)
);

CREATE INDEX idx_private_space_member ON private_space_members (user_id);

CREATE TABLE private_space_invites (
  id TEXT PRIMARY KEY,
  space_id TEXT NOT NULL REFERENCES private_spaces(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('editor', 'viewer')),
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  accepted_at TEXT,
  accepted_by TEXT,
  claim_id TEXT
);

CREATE INDEX idx_private_space_invite_space ON private_space_invites (space_id);

CREATE TABLE private_space_documents (
  document_id TEXT PRIMARY KEY REFERENCES documents(id) ON DELETE CASCADE,
  space_id TEXT NOT NULL REFERENCES private_spaces(id) ON DELETE CASCADE
);

CREATE INDEX idx_private_space_documents_space ON private_space_documents (space_id);
