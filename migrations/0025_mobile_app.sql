-- Migración 0025: Bardo para iPhone.
-- La app móvil es otro cliente OAuth de primera parte del mismo servidor, como
-- Bardo Desktop (0021). La identidad sigue siendo solo Discord.

-- Vuelve por su esquema propio (bardo://). A diferencia del loopback de
-- escritorio, un esquema propio debe coincidir exactamente; PKCE, state e iss
-- protegen el código si otra app reclamara el mismo esquema.
INSERT OR IGNORE INTO mcp_clients (client_id, client_name, redirect_uris, created_at, first_party)
VALUES ('bardo_mobile', 'Bardo para iPhone', '["bardo://oauth/callback"]', '2026-12-11T00:00:00.000Z', 1);
