// Mis servidores y canales (ChannelPicker + ServerChannels de la web/WebGate):
// lógica de carga con plazo de 15 s, filas de servidor y de canal, resumen de
// contenido por canal y los avisos con el mismo texto que la web.
import { router, useFocusEffect } from 'expo-router';
import { ChevronRight, Hash, Mic } from 'lucide-react-native';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { Image } from 'expo-image';

import { ApiError, gateFetch, guildIconUrl, type AppGuild } from '@/core';
import { cn } from '@/lib/cn';
import { useTokens } from '@/theme/theme';
import { Button, Icon, PressableScale, Text, initials, toast } from '@/ui';
import { openChannel } from './channel-actions';
import {
  SESSION_EXPIRED_MESSAGE,
  summaryCounts,
  updatedLabel,
  usableGuild,
  validChannelContent,
  type ChannelSummary,
  type GuildChannel,
} from './model';

const VOICE_TYPES = new Set([2, 13]);

export {
  SESSION_EXPIRED_MESSAGE,
  byCategory,
  hasContent,
  normalize,
  splitChannels,
  summaryCounts,
  updatedLabel,
  usableGuild,
  validChannelContent,
  type ChannelSummary,
  type GuildChannel,
} from './model';

/** Corre una consulta con plazo de 15 s; distingue el plazo de la cancelación. */
async function withTimeout<T>(run: (signal: AbortSignal) => Promise<T>, controller: AbortController) {
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 15000);
  try {
    return { value: await run(controller.signal), timedOut: false };
  } catch (error) {
    return { error, timedOut };
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Directorio (lista de servidores o canales de un servidor).

export interface DirectoryState {
  status: 'loading' | 'ready' | 'error';
  guilds: AppGuild[];
  truncated: boolean;
  partial: boolean;
  refreshing: boolean;
  message: string | null;
}

export function useGuildDirectory({ serverId, recentGuildIds, onExpired }: { serverId: string | null; recentGuildIds: string[]; onExpired: () => void }) {
  const [loadedServer, setLoadedServer] = useState<string | null>(serverId);
  const [state, setState] = useState<DirectoryState>({ status: 'loading', guilds: [], truncated: false, partial: false, refreshing: true, message: null });
  const request = useRef<AbortController | null>(null);
  const recent = recentGuildIds.join(',');

  const load = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const result = await withTimeout(async signal => {
      const query: Record<string, string> = serverId ? { guild_id: serverId } : recent ? { directory: '1', recent } : { directory: '1' };
      const response = await gateFetch('channels', { query, signal });
      if (signal.aborted) return null;
      if (response.status === 401) return 'expired' as const;
      const payload = await response.json().catch(() => null) as { guilds?: unknown[]; truncated?: boolean; partial?: boolean; message?: string } | null;
      if (!response.ok || !Array.isArray(payload?.guilds)) {
        throw new Error(payload?.message || 'No pudimos leer tus servidores de Discord. Inténtalo de nuevo.');
      }
      const guilds = payload.guilds.filter((guild): guild is AppGuild => usableGuild(guild) && (!serverId || Array.isArray(guild.channels)));
      const incomplete = guilds.length !== payload.guilds.length;
      if (incomplete && !guilds.length) throw new Error('La lista de canales llegó incompleta. Vuelve a consultarla.');
      return { guilds, truncated: Boolean(payload.truncated), partial: incomplete || Boolean(payload.partial) };
    }, controller);
    if (request.current !== controller) return;
    setLoadedServer(serverId);
    if ('value' in result) {
      if (result.value === 'expired') {
        onExpired();
        return;
      }
      if (!result.value) return;
      setState({ status: 'ready', refreshing: false, message: null, ...result.value });
      return;
    }
    if (controller.signal.aborted && !result.timedOut) return;
    const error = result.error as Error;
    const detail = result.timedOut
      ? 'Discord está tardando demasiado. Inténtalo de nuevo.'
      : error instanceof TypeError ? 'No pudimos conectar con Bardo. Revisa tu conexión e inténtalo de nuevo.' : error?.message || 'No pudimos leer tus servidores de Discord. Inténtalo de nuevo.';
    setState({ status: 'error', guilds: [], truncated: false, partial: false, refreshing: false, message: detail });
  }, [serverId, recent, onExpired]);

  useFocusEffect(useCallback(() => {
    void load();
    return () => request.current?.abort();
  }, [load]));

  const reload = useCallback(() => {
    setState(previous => ({ ...previous, status: previous.status === 'ready' ? 'ready' : 'loading', refreshing: true, message: null }));
    return load();
  }, [load]);
  const visible: DirectoryState = loadedServer === serverId
    ? state
    : { status: 'loading', guilds: [], truncated: false, partial: false, refreshing: true, message: null };
  return { state: visible, load: reload };
}

// ---------------------------------------------------------------------------
// Resumen de contenido de los canales de un servidor.

export interface ContentState {
  data: Map<string, ChannelSummary> | null;
  loading: boolean;
  error: boolean;
}

export function useChannelContent(guildId: string, onExpired: () => void) {
  const [state, setState] = useState<ContentState>({ data: null, loading: true, error: false });
  const request = useRef<AbortController | null>(null);

  const load = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const result = await withTimeout(async signal => {
      const response = await gateFetch('channel-content', { query: { guild_id: guildId }, signal });
      if (signal.aborted) return null;
      if (response.status === 401) return 'expired' as const;
      if (response.status === 403) return 'forbidden' as const;
      const payload = await response.json().catch(() => null);
      if (!response.ok || !validChannelContent(payload, guildId)) throw new Error('content_unavailable');
      return new Map(payload.channels.map(item => [item.id, item]));
    }, controller);
    if (request.current !== controller) return;
    if ('value' in result) {
      if (result.value === 'expired') return onExpired();
      if (result.value === 'forbidden') return setState({ data: null, loading: false, error: true });
      if (!result.value) return;
      setState({ data: result.value, loading: false, error: false });
      return;
    }
    if (controller.signal.aborted && !result.timedOut) return;
    setState(previous => ({ ...previous, loading: false, error: true }));
  }, [guildId, onExpired]);

  useFocusEffect(useCallback(() => {
    void load();
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [load]));

  const reload = useCallback(() => {
    setState(previous => ({ ...previous, loading: true, error: false }));
    return load();
  }, [load]);
  return { state, load: reload };
}

// ---------------------------------------------------------------------------
// Abrir un canal desde la lista.

export function useOpenChannel(userId: string | undefined) {
  const [opening, setOpening] = useState<string | null>(null);
  const open = useCallback(async (guildId: string, channelId: string) => {
    if (opening) return;
    setOpening(channelId);
    try {
      await openChannel(guildId, channelId, { userId });
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) {
        router.replace({ pathname: '/sign-in', params: { message: SESSION_EXPIRED_MESSAGE } });
        return;
      }
      toast.error(cause instanceof ApiError && cause.message ? cause.message : 'No pudimos abrir este canal. Inténtalo de nuevo.');
    } finally {
      setOpening(null);
    }
  }, [opening, userId]);
  return { opening, open };
}

// ---------------------------------------------------------------------------
// Vistas.

/** Ícono del servidor; sin imagen, sus iniciales, como en Discord. */
export function GuildIcon({ guild, size = 40 }: { guild: Pick<AppGuild, 'id' | 'name' | 'icon'>; size?: number }) {
  const [failed, setFailed] = useState(false);
  const src = guildIconUrl(guild.id, guild.icon);
  return (
    <View accessible={false} style={{ width: size, height: size, borderRadius: size * 0.28 }} className="items-center justify-center overflow-hidden bg-muted">
      {src && !failed
        ? <Image source={{ uri: src }} style={{ width: size, height: size }} onError={() => setFailed(true)} />
        : <Text variant="small" weight="semibold">{initials(guild.name)}</Text>}
    </View>
  );
}

export function ServerRow({ guild, onPress }: { guild: AppGuild; onPress: () => void }) {
  const tokens = useTokens();
  const meta = guild.channels === null ? 'Ver canales' : guild.channels.length === 1 ? '1 canal disponible' : `${guild.channels.length} canales disponibles`;
  return (
    <PressableScale
      pressScale={0.98}
      accessibilityRole="button"
      accessibilityLabel={`${guild.name}, ${meta}`}
      onPress={onPress}
      className="min-h-16 flex-row items-center gap-3 rounded-2xl bg-card px-3 py-3 active:bg-accent"
    >
      <GuildIcon guild={guild} />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text weight="semibold" numberOfLines={2}>{guild.name}</Text>
        <Text variant="small" tone="muted" numberOfLines={1}>{meta}</Text>
      </View>
      <Icon as={ChevronRight} size={18} color={tokens.mutedForeground} />
    </PressableScale>
  );
}

export function ChannelRow({ channel, guild, showGuild, summary, opening, onOpen }: {
  channel: GuildChannel;
  guild: Pick<AppGuild, 'id' | 'name'>;
  showGuild?: boolean;
  summary?: ChannelSummary;
  opening: string | null;
  onOpen: (guildId: string, channelId: string) => void;
}) {
  const tokens = useTokens();
  const busy = opening === channel.id;
  const counts = summary ? summaryCounts(summary) : [];
  const context = summary ? [channel.category, updatedLabel(summary.updatedAt)].filter(Boolean) : [];
  const description = [showGuild ? guild.name : null, ...counts, ...context].filter(Boolean).join(', ');
  return (
    <PressableScale
      pressScale={0.98}
      disabled={Boolean(opening)}
      accessibilityRole="button"
      accessibilityLabel={description ? `${channel.name}, ${description}` : channel.name}
      accessibilityState={{ busy, disabled: Boolean(opening) }}
      onPress={() => onOpen(guild.id, channel.id)}
      className={cn('min-h-12 flex-row items-center gap-3 rounded-xl px-3 py-2.5 active:bg-accent', opening && !busy && 'opacity-60')}
    >
      <Icon as={VOICE_TYPES.has(channel.type) ? Mic : Hash} size={18} color={tokens.primary} />
      <View className="min-w-0 flex-1 gap-1">
        <Text weight="medium" numberOfLines={1}>{channel.name}</Text>
        {showGuild ? <Text variant="small" tone="muted" numberOfLines={1}>{guild.name}</Text> : null}
        {summary ? (
          <View className="flex-row flex-wrap gap-x-2">
            {counts.map(count => <Text key={count} variant="small" weight="medium">{count}</Text>)}
            {context.map(item => <Text key={item} variant="small" tone="muted">{item}</Text>)}
          </View>
        ) : null}
      </View>
      {busy
        ? <View className="flex-row items-center gap-1.5"><ActivityIndicator size="small" color={tokens.mutedForeground} /><Text variant="small" tone="muted">Abriendo…</Text></View>
        : <Icon as={ChevronRight} size={16} color={tokens.mutedForeground} />}
    </PressableScale>
  );
}

export function ContentSection({ title, count, description, children }: { title: string; count: number; description?: string | null; children: ReactNode }) {
  return (
    <View className="gap-2">
      <View className="flex-row items-center gap-2">
        <Text variant="title" heading weight="semibold" accessibilityRole="header">{title}</Text>
        <View className="min-w-5 rounded-full bg-muted px-1.5" accessible accessibilityLabel={`${count} ${count === 1 ? 'canal' : 'canales'}`}>
          <Text variant="caption" weight="semibold" className="text-center">{count}</Text>
        </View>
      </View>
      {description ? <Text variant="small" tone="muted">{description}</Text> : null}
      {children}
    </View>
  );
}

export function Notice({ children, action, tone = 'default' }: { children: ReactNode; action?: ReactNode; tone?: 'default' | 'alert' }) {
  return (
    <View accessibilityRole={tone === 'alert' ? 'alert' : undefined} className="gap-3 rounded-2xl border border-border p-4">
      <Text variant="small">{children}</Text>
      {action ? <View className="flex-row">{action}</View> : null}
    </View>
  );
}

export function RetryButton({ refreshing, onPress }: { refreshing: boolean; onPress: () => void }) {
  return <Button variant="outline" size="sm" disabled={refreshing} onPress={onPress}>{refreshing ? 'Actualizando…' : 'Intentar de nuevo'}</Button>;
}
