// Lista con búsqueda de personas y roles (SearchableParticipantMenu de la web).
// En el iPhone vive dentro de una hoja (ver pickers.tsx).
import { Check, Plus, X } from 'lucide-react-native';
import { useMemo, useState } from 'react';
import { SectionList, View } from 'react-native';

import { cn } from '@/lib/cn';
import { Icon, SearchField, PressableScale, useSheetListSize, Text } from '@/ui';
import { useTokens } from '@/theme/theme';
import { normalizeSearch } from '@/ui/command';
import { guestParticipant, hasExactMatch, roleHint, saveCustomParticipant, type DirectoryMember, type DirectoryRole } from './directory';
import { keyMatches, toggleMention } from '../model';
import { MemberAvatar } from './member-avatar';
import { useDiscordDirectory } from './use-discord-directory';

type Row =
  | { kind: 'clear'; key: string }
  | { kind: 'role'; key: string; role: DirectoryRole; selected: boolean }
  | { kind: 'member'; key: string; member: DirectoryMember; selected: boolean };

export interface ParticipantMenuProps {
  selectedKeys?: Set<string>;
  onSelectionChange: (keys: string[]) => void;
  onAddCustomParticipant?: (tag: string) => void;
  singleSelect?: boolean;
  hideRoles?: boolean;
  placeholder?: string;
  onClear?: () => void;
  clearLabel?: string;
  allowGuests?: boolean;
  onSelectMember?: (member: DirectoryMember) => void;
  memberFilter?: (member: DirectoryMember) => boolean;
  /** Texto del botón de invitado: «Agregar a «X»» o «… como invitado». */
  guestLabel?: (name: string) => string;
  autoFocus?: boolean;
}

export function ParticipantMenu({
  selectedKeys = new Set(),
  onSelectionChange,
  onAddCustomParticipant,
  singleSelect = false,
  hideRoles = false,
  placeholder,
  onClear,
  clearLabel = 'Quitar selección',
  allowGuests = true,
  onSelectMember,
  memberFilter,
  guestLabel = name => `Agregar a «${name}»`,
  autoFocus = true,
}: ParticipantMenuProps) {
  const tokens = useTokens();
  const [query, setQuery] = useState('');
  const measure = useSheetListSize(Boolean(query));
  const directory = useDiscordDirectory(query);
  const { roles } = directory;
  // Tareas necesita personas reales del servidor (con id), nunca invitados.
  const members = directory.members.filter(member => (allowGuests || !String(member.id || '').startsWith('custom-')) && (!memberFilter || memberFilter(member)));
  const trimmed = query.trim();
  const showGuest = allowGuests && Boolean(trimmed) && !hasExactMatch(trimmed, members, roles);

  const sections = useMemo(() => {
    const q = normalizeSearch(query.replace(/^@/, ''));
    const visible = (text: string) => !q || normalizeSearch(text).includes(q);
    const selected = [...selectedKeys];
    const list: Array<{ title: string; data: Row[] }> = [];
    if (onClear && selected.length && !trimmed) list.push({ title: '', data: [{ kind: 'clear', key: '__clear__' }] });
    if (!hideRoles) {
      const data: Row[] = roles
        .filter(role => visible(`${role.name} ${role.tag}`))
        .map(role => ({ kind: 'role', key: `role-${role.tag}`, role, selected: selected.some(key => keyMatches(key, role)) }));
      if (data.length) list.push({ title: 'Roles del servidor', data });
    }
    const data: Row[] = members
      .filter(member => visible(`${member.globalName} ${member.username} ${member.tag}`))
      .map(member => ({ kind: 'member', key: `member-${member.id}`, member, selected: selected.some(key => keyMatches(key, member)) }));
    if (data.length) {
      list.push({ title: `${directory.complete ? 'Personas del canal' : 'Personas del servidor'}${allowGuests ? ' e invitados' : ''}`, data });
    }
    return list;
  }, [query, trimmed, selectedKeys, onClear, hideRoles, roles, members, directory.complete, allowGuests]);

  const toggle = (tag: string) => {
    if (singleSelect) onSelectionChange([tag]);
    else onSelectionChange(toggleMention(selectedKeys, tag));
  };

  const addGuest = () => {
    const guest = guestParticipant(trimmed);
    if (!guest) return;
    saveCustomParticipant(guest);
    if (singleSelect) onSelectionChange([guest.tag]);
    else onSelectionChange([...new Set([...selectedKeys, guest.tag])]);
    onAddCustomParticipant?.(guest.tag);
    setQuery('');
  };

  const searchLabel = placeholder || (hideRoles ? 'Buscar persona…' : 'Buscar persona o rol…');

  return (
    <View className="flex-1 gap-2 px-4">
      <SearchField
        value={query}
        onChangeText={setQuery}
        placeholder={searchLabel}
        accessibilityLabel={searchLabel}
        autoFocus={autoFocus}
      />

      {showGuest ? (
        <PressableScale
          pressScale={0.99}
          accessibilityRole="button"
          onPress={addGuest}
          className="min-h-11 flex-row items-center gap-2 rounded-xl px-3 active:bg-accent"
        >
          <Icon as={Plus} size={16} color={tokens.primary} />
          <Text variant="small" weight="medium" tone="primary" numberOfLines={1} className="flex-1">{guestLabel(trimmed)}</Text>
        </PressableScale>
      ) : null}

      {directory.message ? (
        <View accessibilityLiveRegion="polite" className="flex-row flex-wrap items-center gap-x-2 px-3 py-1">
          <Text variant="caption" tone="muted">{directory.message}</Text>
          {directory.failed ? (
            <Text variant="caption" tone="muted" className="underline" accessibilityRole="button" onPress={directory.retry}>
              Reintentar búsqueda
            </Text>
          ) : null}
        </View>
      ) : null}

      <SectionList
        {...measure}
        sections={sections}
        keyExtractor={row => row.key}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        stickySectionHeadersEnabled={false}
        contentContainerStyle={{ paddingBottom: 24 }}
        renderSectionHeader={({ section }) => (section.title
          ? <Text variant="caption" tone="muted" weight="medium" accessibilityRole="header" className="px-3 pt-3 pb-1">{section.title}</Text>
          : null)}
        renderItem={({ item }) => {
          if (item.kind === 'clear') {
            return (
              <PressableScale pressScale={0.99} accessibilityRole="button" onPress={onClear} className="min-h-11 flex-row items-center gap-2 rounded-xl px-3 active:bg-accent">
                <Icon as={X} size={16} color={tokens.mutedForeground} />
                <Text variant="small" weight="medium" tone="muted">{clearLabel}</Text>
              </PressableScale>
            );
          }
          if (item.kind === 'role') {
            const { role, selected } = item;
            return (
              <PressableScale
                pressScale={0.99}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                accessibilityLabel={`${role.name}, ${roleHint(role)}`}
                onPress={() => toggle(role.tag)}
                className={cn('min-h-11 flex-row items-center gap-2 rounded-xl px-3 active:bg-accent', selected && 'bg-accent')}
              >
                <View style={{ backgroundColor: role.color }} className="size-5 items-center justify-center rounded-md">
                  <Text weight="bold" tone="inherit" maxFontSizeMultiplier={1} style={{ color: '#fff', fontSize: 11 }}>#</Text>
                </View>
                <Text variant="small" weight="medium" numberOfLines={1} className="flex-1">{role.name}</Text>
                <Text variant="caption" tone="muted" numberOfLines={1} className="max-w-[45%] text-right">{roleHint(role)}</Text>
                <Icon as={Check} size={16} color={selected ? tokens.foreground : 'transparent'} />
              </PressableScale>
            );
          }
          const { member, selected } = item;
          const hint = member.inCall ? 'En la actividad' : member.tag;
          return (
            <PressableScale
              pressScale={0.99}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              accessibilityLabel={`${member.globalName}, ${hint}`}
              onPress={() => (onSelectMember ? onSelectMember(member) : toggle(singleSelect ? member.globalName : member.tag))}
              className={cn('min-h-11 flex-row items-center gap-2 rounded-xl px-3 active:bg-accent', selected && 'bg-accent')}
            >
              <MemberAvatar name={member.globalName} member={member} size="md" />
              <Text variant="small" weight="medium" numberOfLines={1} className="flex-1">{member.globalName}</Text>
              <Text variant="caption" tone="muted" numberOfLines={1} className="max-w-[45%] text-right">{hint}</Text>
              <Icon as={Check} size={16} color={selected ? tokens.foreground : 'transparent'} />
            </PressableScale>
          );
        }}
        ListEmptyComponent={showGuest ? undefined : <Text tone="muted" variant="small" className="py-6 text-center">No hay resultados para esta búsqueda.</Text>}
      />
    </View>
  );
}
