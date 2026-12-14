-- Migración 0024: Bardo para iPhone (SwiftUI).
-- Es otro cliente OAuth de primera parte, igual que Bardo Desktop: misma
-- identidad de Discord, mismo permiso bardo:app y la misma API /api/app/*.
-- Vuelve con su propio esquema; ASWebAuthenticationSession recibe la vuelta
-- directamente, así que otra app no puede interceptarla, y PKCE protege el canje.
INSERT OR IGNORE INTO mcp_clients (client_id, client_name, redirect_uris, created_at, first_party)
VALUES ('bardo_ios', 'Bardo para iPhone', '["bardo-ios://oauth/callback"]', '2026-12-11T00:00:00.000Z', 1);
