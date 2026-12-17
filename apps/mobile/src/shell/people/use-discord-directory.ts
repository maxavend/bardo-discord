// Búsqueda de personas en Discord (useDiscordDirectory de la web): si el canal
// trae su lista completa se busca localmente; si no, se consulta
// /api/discord/members con espera de 300 ms y respetando Retry-After.
import { useEffect, useReducer, useRef, useState } from 'react';

import { bardoEvents, channelFetch, channelStore, useChannelState } from '@/core';
import { DISCORD_PALETTES, getAllDiscordEntities, hasCompleteDirectory, type DirectoryMember, type DirectoryRole } from './directory';

interface RemoteResult {
  search: string;
  scope: string;
  members: DirectoryMember[];
  truncated?: boolean;
  error?: boolean;
  message?: string;
}

export interface DiscordDirectory {
  members: DirectoryMember[];
  roles: DirectoryRole[];
  /** Línea de estado bajo la búsqueda (vacía si no hay nada que decir). */
  message: string;
  failed: boolean;
  retry: () => void;
  /** El canal trae la lista completa (encabezado «Personas del canal»). */
  complete: boolean;
}

/** Texto de estado de la web para una búsqueda remota. */
export function directoryMessage(search: string, current: RemoteResult | null, { remote }: { remote: boolean }) {
  if (!remote) return '';
  if (search.length < 2) return 'Escribe al menos 2 letras.';
  if (search.length > 100) return 'La búsqueda admite hasta 100 caracteres.';
  if (!current) return 'Buscando en Discord…';
  return current.message || (current.truncated ? 'Hay más coincidencias. Escribe un nombre más completo.' : 'Puede que no todas tengan acceso a este canal.');
}

export function useDiscordDirectory(query: string, active = true): DiscordDirectory {
  const { session, context } = useChannelState(channelStore);
  const [result, setResult] = useState<RemoteResult | null>(null);
  const [retryCount, setRetryCount] = useState(0);
  const [, refresh] = useReducer((value: number) => value + 1, 0);
  const retryAt = useRef(0);
  const search = query.trim().replace(/^@/, '');
  const complete = hasCompleteDirectory(context);
  const scope = session ? `${session.guildId}:${session.channelId}:${session.user?.id}` : 'local';
  const remote = Boolean(session) && !complete;

  useEffect(() => bardoEvents.on('bardo-participants-change', () => refresh()), []);

  useEffect(() => {
    if (!remote || !active || search.length < 2 || search.length > 100) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await channelFetch(`/api/discord/members?${new URLSearchParams({ query: search })}`, { signal: controller.signal, retry: false });
        const payload = await response.json().catch(() => ({})) as { members?: DirectoryMember[]; truncated?: boolean; message?: string; retryAfterMs?: number };
        if (controller.signal.aborted) return;
        if (!response.ok) {
          const wait = Math.max(Number(payload.retryAfterMs) || 0, Number(response.headers.get('Retry-After')) * 1000 || 0);
          retryAt.current = Date.now() + wait;
          setResult({
            search, scope, members: [], error: true,
            message: wait
              ? `Discord está ocupado. Inténtalo de nuevo en ${Math.ceil(wait / 1000)} segundos.`
              : payload.message || 'No se pudo buscar en Discord. Inténtalo de nuevo o agrega a la persona como invitada.',
          });
          return;
        }
        setResult({ members: payload.members || [], truncated: payload.truncated, message: payload.message, search, scope });
      } catch {
        if (!controller.signal.aborted) {
          setResult({ search, scope, members: [], error: true, message: 'No se pudo conectar con Discord. Inténtalo de nuevo o agrega a la persona como invitada.' });
        }
      }
    }, Math.max(300, retryAt.current - Date.now()));
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [remote, active, search, scope, retryCount]);

  const entities = getAllDiscordEntities({ context });
  const current = result?.search === search && result?.scope === scope ? result : null;
  const byId = new Map(entities.members.map(member => [member.id, member]));
  (current?.members || []).forEach((member, index) => {
    byId.set(member.id, { ...member, avatarColor: DISCORD_PALETTES[index % DISCORD_PALETTES.length], ...byId.get(member.id) });
  });

  return {
    roles: entities.roles,
    members: [...byId.values()],
    message: directoryMessage(search, current, { remote }),
    failed: Boolean(current?.error),
    retry: () => {
      setResult(null);
      setRetryCount(value => value + 1);
    },
    complete,
  };
}
