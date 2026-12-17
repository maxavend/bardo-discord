-- Identidades separadas. Los identificadores históricos de Discord se conservan.
-- El identificador g_… deriva del sub de Google, nunca del correo.
CREATE TABLE bardo_accounts (
  user_id TEXT PRIMARY KEY,
  provider TEXT NOT NULL CHECK(provider IN ('discord', 'google')),
  name TEXT,
  created_at TEXT NOT NULL
);
