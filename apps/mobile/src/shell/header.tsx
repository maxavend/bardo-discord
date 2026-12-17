// Cabecera persistente del canal (header de la web en móvil): a la izquierda el
// símbolo + el servidor (abre el selector de servidor y canal, aviso beta,
// Mis servidores y ajustes del canal); a la derecha tu avatar (perfil, ajustes
// por alcance, tema, Mis servidores, Conexiones de IA y Cerrar sesión).
import { router } from 'expo-router';
import { ChevronDown, ChevronLeft, Lock, Settings } from 'lucide-react-native';
import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { Pressable, useWindowDimensions, View } from 'react-native';

import { channelStore, useChannelState } from '@/core';
import { THEME_LABELS, useThemePreference, useTokens, type ThemePreference } from '@/theme/theme';
import { AlertDialog, Avatar, Badge, DropdownMenu, Icon, SheetDialog, SheetScrollView, ToolbarButton, PressableScale, Text, WorkspaceMark, SearchField, type MenuItem } from '@/ui';
import { AiConnectionsSheet } from './ai-connections';
import { ChannelRow, ServerRow, normalize, useGuildDirectory, useOpenChannel, SESSION_EXPIRED_MESSAGE } from './server-picker';
import { LoadingSkeleton } from './boot-screen';
import { leaveChannel } from './channel-actions';
import { readProfile, workspaceInfo } from './model';
import { useSession } from './session-provider';
import { saveThemePreference } from './theme-sync';

export { readProfile, workspaceInfo, type Profile, type WorkspaceInfo } from './model';

export type SettingsScope = 'personal' | 'space' | 'server';

/** Abre Ajustes en una pestaña (Personal, Espacio o Servidor). */
export function openSettings(tab: SettingsScope = 'personal') {
  router.push({ pathname: '/settings', params: { tab } } as never);
}

export function useWorkspace() {
  const { context } = useChannelState(channelStore);
  return workspaceInfo(context);
}

/** Nombre visible del espacio (compatibilidad con pantallas anteriores). */
export function useWorkspaceName() {
  return useWorkspace().displayName;
}

/** Aviso de beta (BetaNote de la web). */
export function BetaNote() {
  return (
    <View className="flex-row items-start gap-2">
      <Badge variant="secondary"><Text variant="caption" weight="medium">Beta</Text></Badge>
      <Text variant="small" tone="muted" className="flex-1">Bardo está en beta. Si algo no funciona, cuéntanos en el chat del canal.</Text>
    </View>
  );
}

/** Título de módulo con el punto final de la identidad. */
export function ModuleTitle({ children, variant = 'heading' }: { children: string; variant?: 'heading' | 'title' | 'display' }) {
  const tokens = useTokens();
  const size = variant === 'display' ? 33 : variant === 'heading' ? 26 : 18;
  const style = { fontSize: size, lineHeight: Math.ceil(size * 1.23), letterSpacing: -size * 0.035 };
  return (
    <Text accessibilityRole="header" accessibilityLabel={children} heading weight="bold"
      className="min-w-0 shrink" style={style} adjustsFontSizeToFit minimumFontScale={0.8} numberOfLines={2}>
      {children}<Text heading weight="bold" style={{ ...style, color: tokens.punto }}>.</Text>
    </Text>
  );
}

function PopoverAction({ icon, label, onPress }: { icon: typeof Settings; label: string; onPress: () => void }) {
  const tokens = useTokens();
  return (
    <PressableScale pressScale={0.99} accessibilityRole="button" accessibilityLabel={icon === ChevronLeft ? label + ', volver a Mis servidores' : label} onPress={onPress} className="min-h-11 flex-row items-center gap-2 rounded-xl px-2 active:bg-accent">
      <Icon as={icon} size={16} color={tokens.mutedForeground} />
      <Text numberOfLines={2} className="min-w-0 flex-1" weight="medium">{label}</Text>
    </PressableScale>
  );
}

function WorkspaceDirectory({ close }: { close: () => void }) {
  const { user } = useSession();
  const { session } = useChannelState(channelStore);
  const workspace = useWorkspace();
  const [selected, select] = useState<{ id: string; name: string } | null>(null);
  const [query, setQuery] = useState('');
  const change = (next: typeof selected) => { select(next); setQuery(''); };
  const onExpired = useCallback(() => router.replace({ pathname: '/sign-in', params: { message: SESSION_EXPIRED_MESSAGE } }), []);
  const { opening, open } = useOpenChannel(user?.id);
  const { state, load } = useGuildDirectory({ serverId: selected?.id ?? null, recentGuildIds: [], onExpired });
  const channels = state.guilds.find(item => item.id === selected?.id)?.channels;
  const matches = (name: string) => normalize(name).includes(normalize(query.trim()));
  const rows = selected
    ? (channels ?? []).filter(c => matches(c.name)).map(channel => (
        <ChannelRow key={channel.id} guild={selected} channel={channel} opening={opening}
          onOpen={(guildId, channelId) => {
            if (channelId === session?.channelId && guildId === session.guildId) close();
            else void open(guildId, channelId);
          }} />
      ))
    : state.guilds.filter(g => matches(g.name)).map(guild => (
        <ServerRow key={guild.id} guild={guild} onPress={() => change(guild)} />
      ));
  return (
    <SheetScrollView
      keyboardDismissMode="interactive"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12, paddingBottom: 16, gap: 16 }}
      freezeHeight={Boolean(query) || state.status === 'loading'}
    >
      {selected
        ? <PopoverAction icon={ChevronLeft} label={selected.name} onPress={() => change(null)} />
        : <View className="flex-row items-center gap-3">
            <WorkspaceMark size={26} />
            <View className="min-w-0 flex-1">
              <Text weight="semibold" numberOfLines={2}>{workspace.guildName ?? workspace.displayName}</Text>
              {workspace.channelName ? <Text tone="muted">#{workspace.channelName}</Text> : null}
            </View>
            <ToolbarButton secondary icon="gearshape" label="Ajustes de este canal" onPress={() => { close(); openSettings('space'); }} />
          </View>}
      <SearchField placeholder={selected ? 'Buscar canal' : 'Buscar servidor'} accessibilityLabel={selected ? 'Buscar canal' : 'Buscar servidor'} value={query} onChangeText={setQuery} />
      {state.status === 'loading' ? <LoadingSkeleton rows={3} /> : null}
      {!selected && !query ? (
        <PopoverAction icon={Lock} label="Espacios privados" onPress={() => {
          close();
          router.push('/private');
        }} />
      ) : null}
      {state.message ? <Pressable className="min-h-11 justify-center" accessibilityRole="button" onPress={() => void load()}><Text tone="destructive">{state.message}</Text><Text>Intentar de nuevo</Text></Pressable> : null}
      {state.status === 'ready' && !rows.length ? <Text tone="muted">{selected ? 'No se encontraron canales.' : 'No se encontraron servidores.'}</Text> : rows}
      {!selected ? <BetaNote /> : null}
    </SheetScrollView>
  );
}

/** El servidor sigue visible al cambiar de pestaña. */
export function WorkspaceChip() {
  const workspace = useWorkspace();
  const { width } = useWindowDimensions();
  const tokens = useTokens();
  const setOpen = useContext(DirectoryContext);
  const name = workspace.guildName || workspace.displayName || 'Bardo';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={name + ', cambiar servidor o canal'}
      onPress={() => setOpen(true)}
      hitSlop={5}
      style={{ maxWidth: Math.min(width - 132, 300) }}
      className="h-10 flex-row items-center gap-2 px-1"
    >
      <WorkspaceMark size={24} />
      <Text weight="semibold" heading numberOfLines={1} className="shrink">{name}</Text>
      <Icon as={ChevronDown} size={14} color={tokens.mutedForeground} />
    </Pressable>
  );
}

// Presentar desde el canal evita que iOS intente abrir la hoja desde
// una vista desmontada de UINavigationBar al cambiar de pestaña.
const DirectoryContext = createContext<(open: boolean) => void>(() => {});

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <DirectoryContext.Provider value={setOpen}>
      {children}
      <SheetDialog initialHeight={260} open={open} onOpenChange={setOpen} title="Mis servidores">
        {open && <WorkspaceDirectory close={() => setOpen(false)} />}
      </SheetDialog>
    </DirectoryContext.Provider>
  );
}

const THEME_ORDER: ThemePreference[] = ['light', 'dark', 'system'];
const THEME_ICONS = { light: 'sun.max', dark: 'moon', system: 'display' } as const;

export function AccountMenu() {
  const { user, signOut } = useSession();
  const { session, context } = useChannelState(channelStore);
  const [theme] = useThemePreference();
  const [connectionsOpen, setConnectionsOpen] = useState(false);
  const [logoutError, setLogoutError] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const profile = readProfile(user, context);
  const channelName = context?.channelName || null;
  const inChannel = Boolean(session);

  const logout = async () => {
    setLoggingOut(true);
    try {
      if (session) channelStore.leave();
      await signOut();
      router.replace('/sign-in');
    } catch {
      // Después de que la alerta se cierre sola al confirmar.
      setTimeout(() => setLogoutError(true), 0);
    } finally {
      setLoggingOut(false);
    }
  };

  const meta = profile ? [profile.username ? `@${profile.username}` : null, profile.role?.name].filter(Boolean).join(' · ') : '';
  const items: MenuItem[] = [
    {
      type: 'section',
      title: profile ? meta || undefined : 'Tus cambios quedan en este dispositivo.',
      items: [{ label: profile ? profile.name : 'Sin cuenta de Discord', icon: 'person.crop.circle', disabled: true, onSelect: () => {} }],
    },
  ];
  items.push({ label: 'Espacios privados', icon: 'lock', onSelect: () => router.push('/private') });
  if (inChannel) {
    items.push({
      type: 'section',
      title: 'Ajustes',
      items: [
        { label: 'Tus preferencias', icon: 'person', onSelect: () => openSettings('personal') },
        { label: channelName ? `Este canal (#${channelName})` : 'Este canal', icon: 'number', onSelect: () => openSettings('space') },
        { label: 'Todo el servidor', icon: 'server.rack', onSelect: () => openSettings('server') },
      ],
    });
  }
  items.push(
    {
      type: 'submenu',
      label: `Tema: ${THEME_LABELS[theme]}`,
      icon: THEME_ICONS[theme],
      items: THEME_ORDER.map(option => ({
        type: 'checkbox' as const,
        label: THEME_LABELS[option],
        icon: THEME_ICONS[option],
        checked: theme === option,
        onCheckedChange: () => saveThemePreference(option, user?.id ?? null),
      })),
    },
    {
      type: 'section',
      items: [
        ...(inChannel ? [{ label: 'Mis servidores', icon: 'arrow.left.arrow.right' as const, onSelect: leaveChannel }] : []),
        { label: 'Conexiones de IA', icon: 'powerplug', onSelect: () => setConnectionsOpen(true) },
        { label: loggingOut ? 'Cerrando sesión…' : 'Cerrar sesión', icon: 'rectangle.portrait.and.arrow.right', disabled: loggingOut, onSelect: () => void logout() },
      ],
    },
  );

  return (
    <>
      <View style={{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center' }}>
      <DropdownMenu
        accessibilityLabel={profile ? `Tu perfil y ajustes, ${profile.name}` : 'Ajustes'}
        items={items}
        trigger={<Avatar name={profile?.name ?? null} src={profile?.avatar ?? null} size="default" />}
      />
      </View>
      <AiConnectionsSheet open={connectionsOpen} onOpenChange={setConnectionsOpen} />
      <AlertDialog
        open={logoutError}
        onOpenChange={setLogoutError}
        title="No pudimos cerrar tu sesión"
        description="Tu sesión sigue abierta. Revisa tu conexión e inténtalo de nuevo."
        cancelLabel="Volver"
        confirmLabel={loggingOut ? 'Cerrando sesión…' : 'Intentar de nuevo'}
        confirmVariant="default"
        onConfirm={logout}
      />
    </>
  );
}

/** Opciones de Stack.Screen para las pantallas raíz de cada pestaña. */
export function channelHeaderOptions(title: string) {
  return {
    title,
    headerTitle: '',
    headerShadowVisible: false,
    // El Stack permite que el ScrollView continúe bajo la barra con Liquid Glass.
    // En iOS 27 automatic tiene su propio degradado. Tareas conserva su barra fija.
    scrollEdgeEffects: { top: 'automatic' as const },
    headerLeft: () => <WorkspaceChip />,
    headerRight: () => <AccountMenu />,
  };
}
