// Canales de un servidor (ChannelPicker + ServerChannels de la web): el
// directorio se puede usar mientras se consulta su contenido. Secciones «Con
// contenido», «Canales sin contenido» y «Todos los canales» / «Contenido sin
// consultar», agrupadas por categoría de Discord.
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import type { SearchBarCommands } from 'react-native-screens';

import { LoadingSkeleton, useSession } from '@/shell';
import {
  ChannelRow,
  ContentSection,
  GuildIcon,
  Notice,
  RetryButton,
  SESSION_EXPIRED_MESSAGE,
  byCategory,
  normalize,
  splitChannels,
  useChannelContent,
  useGuildDirectory,
  useOpenChannel,
  type GuildChannel,
  type ChannelSummary,
} from '@/shell/server-picker';
import { useTokens } from '@/theme/theme';
import { Button, Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle, Text } from '@/ui';
import type { AppGuild } from '@/core';

function Categories({ channels, guild, opening, onOpen }: { channels: GuildChannel[]; guild: AppGuild; opening: string | null; onOpen: (g: string, c: string) => void }) {
  return (
    <View className="gap-3">
      {byCategory(channels).map(([category, list]) => (
        <View key={category} className="gap-1">
          <Text variant="caption" tone="muted" weight="medium" accessibilityRole="header" className="px-3">{category}</Text>
          <View className="rounded-3xl bg-card p-1">
            {list.map(channel => <ChannelRow key={channel.id} channel={channel} guild={guild} opening={opening} onOpen={onOpen} />)}
          </View>
        </View>
      ))}
    </View>
  );
}

function ServerChannels({ server, channels, opening, onOpen, onExpired }: {
  server: AppGuild;
  channels: GuildChannel[];
  opening: string | null;
  onOpen: (g: string, c: string) => void;
  onExpired: () => void;
}) {
  const { state, load } = useChannelContent(server.id, onExpired);
  const { populated, empty, unknown } = splitChannels(channels, state.data);
  return (
    <View className="gap-6">
      {state.loading ? (
        <Text variant="small" tone="muted" accessibilityLiveRegion="polite">
          {state.data ? 'Actualizando el contenido…' : 'Consultando el contenido de tus canales…'}
        </Text>
      ) : null}
      {state.error ? (
        <Notice tone="alert" action={<Button variant="outline" size="sm" onPress={() => void load()}>Reintentar resumen</Button>}>
          {state.data ? 'No pudimos actualizar el contenido. Mostramos el último resumen disponible.' : 'No pudimos consultar el contenido. Puedes entrar a cualquier canal o reintentar.'}
        </Notice>
      ) : null}
      {populated.length > 0 ? (
        <ContentSection title="Con contenido" count={populated.length} description="Contenido sin archivar. Los cambios más recientes aparecen primero.">
          <View className="rounded-3xl bg-card p-1">
            {populated.map(channel => (
              <ChannelRow key={channel.id} channel={channel} guild={server} summary={state.data!.get(channel.id) as ChannelSummary} opening={opening} onOpen={onOpen} />
            ))}
          </View>
        </ContentSection>
      ) : null}
      {empty.length > 0 ? (
        <ContentSection title="Canales sin contenido" count={empty.length} description="Entra a un canal para crear un documento, reunión o tarea.">
          <Categories channels={empty} guild={server} opening={opening} onOpen={onOpen} />
        </ContentSection>
      ) : null}
      {unknown.length > 0 ? (
        <ContentSection
          title={state.data ? 'Contenido sin consultar' : 'Todos los canales'}
          count={unknown.length}
          description={state.data ? 'Estos canales siguen disponibles, pero aún no tenemos su resumen.' : null}
        >
          <Categories channels={unknown} guild={server} opening={opening} onOpen={onOpen} />
        </ContentSection>
      ) : null}
    </View>
  );
}

export default function GuildChannels() {
  const { guildId, name } = useLocalSearchParams<{ guildId: string; name?: string }>();
  const { user } = useSession();
  const tokens = useTokens();
  const search = useRef<SearchBarCommands>(null);
  const [query, setQuery] = useState('');
  const onExpired = useCallback(() => router.replace({ pathname: '/sign-in', params: { message: SESSION_EXPIRED_MESSAGE } }), []);
  const recentGuildIds = useMemo(() => [], []);
  const { state, load } = useGuildDirectory({ serverId: guildId, recentGuildIds, onExpired });
  const { opening, open } = useOpenChannel(user?.id);

  const server = state.guilds.find(item => item.id === guildId);
  const normalized = normalize(query.trim());
  const channels = (server?.channels || []).filter(channel => normalize(`${channel.name} ${channel.category || ''}`).includes(normalized));
  const retry = <RetryButton refreshing={state.refreshing} onPress={() => void load()} />;
  const onOpen = (g: string, c: string) => void open(g, c);

  return (
    <>
      <Stack.Screen
        options={{
          title: server?.name ?? name ?? 'Canales del servidor',
          headerLargeTitle: false,
          headerSearchBarOptions: {
            ref: search,
            placeholder: 'Buscar canal',
            onChangeText: event => setQuery(event.nativeEvent.text),
            tintColor: tokens.primary,
          },
        }}
      />
      <ScrollView
        className="flex-1 bg-background"
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{ gap: 20, paddingHorizontal: 16, paddingBottom: 48 }}
        refreshControl={<RefreshControl tintColor={tokens.mutedForeground} refreshing={state.refreshing && state.status === 'ready'} onRefresh={() => void load()} />}
      >
        <View className="flex-row items-center gap-3">
          {server ? <GuildIcon guild={server} size={44} /> : null}
          <View className="min-w-0 flex-1 gap-0.5">
            <Text tone="muted">Elige un canal para ver sus documentos, reuniones y tareas.</Text>
          </View>
        </View>

        {state.message || state.partial ? (
          <Notice tone="alert" action={retry}>{state.message || 'No pudimos consultar todos tus servidores. Puedes entrar a los disponibles o intentar de nuevo.'}</Notice>
        ) : null}

        {state.status === 'loading' ? <LoadingSkeleton rows={2} /> : null}

        {state.status === 'error' ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>No pudimos cargar los canales</EmptyTitle>
              <EmptyDescription>{state.message || 'No pudimos leer tus servidores de Discord. Inténtalo de nuevo.'}</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>{retry}</EmptyContent>
          </Empty>
        ) : null}

        {state.status === 'ready' && !server ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>Este servidor no está disponible</EmptyTitle>
              <EmptyDescription>Comprueba que sigues en el servidor y que Bardo está instalado. También puedes volver a Mis servidores y elegir otro.</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>{retry}</EmptyContent>
          </Empty>
        ) : null}

        {server && !server.channels?.length ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>No hay canales disponibles</EmptyTitle>
              <EmptyDescription>Bardo está en este servidor, pero no encontramos canales a los que tengas acceso. Pide a su administrador que revise tus permisos y los de Bardo; después, desliza hacia abajo para actualizar.</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : null}

        {server && server.channels?.length ? (
          <ServerChannels key={server.id} server={server} channels={channels} opening={opening} onOpen={onOpen} onExpired={onExpired} />
        ) : null}

        {normalized && server?.channels?.length && !channels.length ? (
          <View className="items-start gap-3 py-4" accessibilityLiveRegion="polite">
            <Text>Ningún canal coincide con «{query.trim()}».</Text>
            <Button
              variant="outline"
              onPress={() => {
                search.current?.clearText();
                setQuery('');
              }}
            >
              Limpiar búsqueda
            </Button>
          </View>
        ) : null}
      </ScrollView>
    </>
  );
}
