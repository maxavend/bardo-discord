// Mis servidores (ChannelPicker de la web, nivel cuenta): servidores con Bardo,
// «Continuar en un canal», agregar Bardo a Discord y avisos de carga.
import { useLaunchReady } from '@/shell/launch-ready';
import { router, Stack } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { ArrowUpRight, Lock, Mic, Plus, Server } from 'lucide-react-native';
import { useCallback, useMemo, useRef, useState } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import type { SearchBarCommands } from 'react-native-screens';

import { INSTALL_URL, readRecentChannels } from '@/core';
import { LoadingSkeleton, useSession } from '@/shell';
import {
  ChannelRow,
  Notice,
  RetryButton,
  SESSION_EXPIRED_MESSAGE,
  ServerRow,
  normalize,
  useGuildDirectory,
  useOpenChannel,
} from '@/shell/server-picker';
import { useTokens } from '@/theme/theme';
import { Button, Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle, Icon, Text } from '@/ui';

export default function Servers() {
  const { user } = useSession();
  const tokens = useTokens();
  const search = useRef<SearchBarCommands>(null);
  const [query, setQuery] = useState('');
  const recentChannels = useMemo(() => (user ? readRecentChannels(user.id) : []), [user]);
  const recentGuildIds = useMemo(() => [...new Set(recentChannels.map(item => item.guildId))], [recentChannels]);
  const onExpired = useCallback(() => router.replace({ pathname: '/sign-in', params: { message: SESSION_EXPIRED_MESSAGE } }), []);
  const { state, load } = useGuildDirectory({ serverId: null, recentGuildIds, onExpired });
  useLaunchReady(state.status !== 'loading');
  const { opening, open } = useOpenChannel(user?.id);

  const normalized = normalize(query.trim());
  const guilds = state.guilds.filter(guild => normalize(guild.name).includes(normalized));
  const recents = recentChannels.flatMap(({ guildId, channelId }) => {
    const guild = state.guilds.find(item => item.id === guildId);
    const channel = guild?.channels?.find(item => item.id === channelId);
    return guild && channel ? [{ guild, channel }] : [];
  });
  const clearSearch = () => {
    search.current?.clearText();
    setQuery('');
  };
  const retry = <RetryButton refreshing={state.refreshing} onPress={() => void load()} />;
  const empty = state.status === 'ready' && !state.guilds.length;

  return (
    <>
      <Stack.Screen
        options={{
          headerSearchBarOptions: {
            ref: search,
            placeholder: 'Buscar servidor',
            onChangeText: event => setQuery(event.nativeEvent.text),
            hideWhenScrolling: true,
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
        <View className="gap-4">
          <Text tone="muted">Elige un servidor de Discord o abre tus espacios personales.</Text>
          <View className="flex-row flex-wrap gap-2">
            <Button variant="secondary" onPress={() => router.push('/private')}>
              <Icon as={Lock} />
              Espacios privados
            </Button>
            <Button variant="secondary" onPress={() => router.push('/voice-library')}>
              <Icon as={Mic} />
              Notas de voz
            </Button>
          </View>
        </View>

        {state.message || state.partial ? (
          <Notice tone="alert" action={retry}>{state.message || 'No pudimos consultar todos tus servidores. Puedes entrar a los disponibles o intentar de nuevo.'}</Notice>
        ) : null}
        {state.truncated ? <Text variant="small" tone="muted">Mostramos una parte de tus servidores con Bardo. Para llegar a otro, abre Bardo desde ese canal en Discord.</Text> : null}

        {state.status === 'loading' ? <LoadingSkeleton rows={2} /> : null}

        {state.status === 'ready' ? (
          <View accessibilityLabel="Servidores disponibles" className="gap-3">
            {state.guilds.length > 0 ? (
              <>
                <Text variant="title" heading weight="semibold" accessibilityRole="header">{state.guilds.length === 1 ? '1 servidor con Bardo' : `${state.guilds.length} servidores con Bardo`}</Text>
                <View className="rounded-3xl bg-card p-1">
                  {guilds.map(guild => (
                    <ServerRow
                      key={guild.id}
                      guild={guild}
                      onPress={() => router.push({ pathname: '/servers/[guildId]', params: { guildId: guild.id, name: guild.name } })}
                    />
                  ))}
                </View>
              </>
            ) : null}
            {empty ? (
              <Empty className="mt-2">
                <EmptyHeader>
                  <EmptyMedia><Icon as={Server} /></EmptyMedia>
                  <EmptyTitle>No encontramos servidores con Bardo</EmptyTitle>
                  <EmptyDescription>Aquí aparecen los servidores donde estás tú y está instalado Bardo. Agrégalo a un servidor que administres o pide a su administrador que lo instale. Después, desliza hacia abajo para actualizar; puede tardar un minuto en aparecer.</EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : null}
            {normalized && state.guilds.length > 0 && !guilds.length ? (
              <View className="items-start gap-3 py-4" accessibilityLiveRegion="polite">
                <Text>Ningún servidor coincide con «{query.trim()}».</Text>
                <Button variant="outline" onPress={clearSearch}>Limpiar búsqueda</Button>
              </View>
            ) : null}
          </View>
        ) : null}

        {state.status === 'error' ? (
          <Empty className="mt-2">
            <EmptyHeader>
              <EmptyMedia><Icon as={Server} /></EmptyMedia>
              <EmptyTitle>No pudimos cargar tus servidores</EmptyTitle>
              <EmptyDescription>{state.message || 'No pudimos leer tus servidores de Discord. Inténtalo de nuevo.'}</EmptyDescription>
            </EmptyHeader>
            <EmptyContent>{retry}</EmptyContent>
          </Empty>
        ) : null}

        {state.status === 'ready' && recents.length > 0 && !query ? (
          <View className="gap-2">
            <Text variant="title" heading weight="semibold" accessibilityRole="header">Continuar en un canal</Text>
            <View className="rounded-3xl bg-card p-1">
              {recents.map(({ guild, channel }) => (
                <ChannelRow key={channel.id} channel={channel} guild={guild} showGuild opening={opening} onOpen={(g, c) => void open(g, c)} />
              ))}
            </View>
          </View>
        ) : null}

        <View className="flex-row flex-wrap gap-2">
          <Button variant={empty ? 'default' : 'outline'} onPress={() => void WebBrowser.openBrowserAsync(INSTALL_URL)} accessibilityLabel="Agregar Bardo a Discord (abre el navegador)">
            <Icon as={Plus} />
            Agregar Bardo a Discord
            <Icon as={ArrowUpRight} />
          </Button>
        </View>

        <View className="flex-row items-start gap-2">
          <Icon as={Server} size={16} color={tokens.mutedForeground} />
          <Text variant="small" tone="muted" className="flex-1">Solo ves los servidores donde estás tú y Bardo, y los canales a los que tienes acceso en Discord.</Text>
        </View>
      </ScrollView>
    </>
  );
}
