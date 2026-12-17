// Selector de personas y roles (SearchableParticipantMenu, SinglePersonPicker,
// MultiPersonPicker y PlannerMemberPicker de la web) como hoja nativa con
// búsqueda: roles del servidor, personas del canal/servidor e invitados.
import { Check, UserPlus, X } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';

import { Button, Icon, SearchField, SheetDialog, SheetScrollView, Text } from '@/ui';
import { cn } from '@/lib/cn';

import {
  createGuest,
  hasCompleteDirectory,
  roleHint,
  saveCustomParticipant,
  toggleSelection,
  useDiscordDirectory,
  type PlannerMember,
} from '../people';
import { normalizeSearchText } from '../history';
import { MemberAvatar } from './member-avatar';

export interface PeoplePickerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** Claves seleccionadas («@Nombre»). */
  selectedKeys: Set<string>;
  onSelectionChange: (keys: string[]) => void;
  singleSelect?: boolean;
  hideRoles?: boolean;
  placeholder?: string;
  onClear?: () => void;
  clearLabel?: string;
  allowGuests?: boolean;
  /** Persona elegida del directorio (con su id de Discord). */
  onPickMember?: (member: PlannerMember | null) => void;
}

function matches(query: string, ...values: Array<string | undefined | null>) {
  const terms = normalizeSearchText(query).split(' ').filter(Boolean);
  if (!terms.length) return true;
  const haystack = normalizeSearchText(values.filter(Boolean).join(' '));
  return terms.every(term => haystack.includes(term));
}

function isKeySelected(selected: Set<string>, tag: string, name: string) {
  const lowerTag = tag.toLowerCase();
  const lowerName = name.toLowerCase();
  return [...selected].some(key => {
    const lower = key.toLowerCase();
    return lower === lowerTag || lower === `@${lowerName}` || lower === lowerName;
  });
}

function Row({ selected, onPress, children, label }: { selected: boolean; onPress: () => void; children: ReactNode; label: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
      className={cn('min-h-12 flex-row items-center gap-3 rounded-xl px-3 py-2 active:bg-muted', selected && 'bg-muted-50')}
    >
      {children}
      {selected ? <Icon as={Check} color="primary" size={16} /> : null}
    </Pressable>
  );
}

export function PeoplePicker({
  open,
  onOpenChange,
  title,
  selectedKeys,
  onSelectionChange,
  singleSelect = false,
  hideRoles = false,
  placeholder,
  onClear,
  clearLabel = 'Quitar selección',
  allowGuests = true,
  onPickMember,
}: PeoplePickerProps) {
  const [search, setSearch] = useState('');
  const directory = useDiscordDirectory(search, open);
  const trimmed = search.trim();
  const members = directory.members
    .filter(member => allowGuests || !String(member.id || '').startsWith('custom-'))
    .filter(member => matches(trimmed.replace(/^@/, ''), member.globalName, member.username, member.tag));
  const roles = hideRoles ? [] : directory.roles.filter(role => matches(trimmed.replace(/^@/, ''), role.name, role.tag));
  const hasExactMatch = [...directory.roles, ...directory.members].some(entity => {
    const label = ((entity as PlannerMember).globalName || (entity as any).name || '').toLowerCase();
    return entity.tag.toLowerCase() === `@${trimmed}`.toLowerCase() || entity.tag.toLowerCase() === trimmed.toLowerCase() || label === trimmed.toLowerCase();
  });

  const close = () => {
    setSearch('');
    onOpenChange(false);
  };

  const toggle = (tag: string) => {
    if (singleSelect) {
      onSelectionChange([tag]);
      close();
      return;
    }
    onSelectionChange(toggleSelection(selectedKeys, tag));
  };

  const addGuest = () => {
    const guest = createGuest(trimmed);
    if (!guest) return;
    saveCustomParticipant(guest);
    if (singleSelect) {
      onPickMember?.(null);
      onSelectionChange([guest.tag]);
      close();
      return;
    }
    onSelectionChange([...new Set([...selectedKeys, guest.tag])]);
    setSearch('');
  };

  const peopleHeading = `${hasCompleteDirectory() ? 'Personas del canal' : 'Personas del servidor'}${allowGuests ? ' e invitados' : ''}`;
  const empty = !roles.length && !members.length;

  return (
    <SheetDialog open={open} onOpenChange={next => (next ? onOpenChange(true) : close())} title={title}>
      <View className="px-5 pb-2">
        <SearchField
          value={search}
          onChangeText={setSearch}
          placeholder={placeholder || (hideRoles ? 'Buscar persona…' : 'Buscar persona o rol…')}
          accessibilityLabel={placeholder || (hideRoles ? 'Buscar persona…' : 'Buscar persona o rol…')}
          autoFocus
          maxLength={100}
        />
      </View>
      <SheetScrollView freezeHeight={Boolean(search)} contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 20 }}>
        {allowGuests && trimmed && !hasExactMatch ? (
          <Pressable accessibilityRole="button" onPress={addGuest} className="min-h-12 flex-row items-center gap-3 rounded-xl px-3 py-2 active:bg-muted">
            <Icon as={UserPlus} color="primary" size={16} />
            <Text className="flex-1">Agregar a «<Text weight="semibold">{trimmed}</Text>»</Text>
          </Pressable>
        ) : null}

        {directory.message ? (
          <View accessibilityLiveRegion="polite" className="flex-row flex-wrap items-center gap-2 px-3 py-2">
            <Text variant="caption" tone="muted">{directory.message}</Text>
            {directory.failed ? (
              <Button variant="link" size="sm" onPress={directory.retry}>Reintentar búsqueda</Button>
            ) : null}
          </View>
        ) : null}

        {onClear && selectedKeys.size > 0 && !trimmed ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              onClear();
              close();
            }}
            className="min-h-12 flex-row items-center gap-3 rounded-xl px-3 py-2 active:bg-muted"
          >
            <Icon as={X} color="mutedForeground" size={16} />
            <Text tone="muted">{clearLabel}</Text>
          </Pressable>
        ) : null}

        {roles.length > 0 ? (
          <View className="mt-2">
            <Text variant="caption" weight="medium" tone="muted" className="px-3 pb-1">Roles del servidor</Text>
            {roles.map(role => {
              const selected = isKeySelected(selectedKeys, role.tag, role.name);
              return (
                <Row key={role.tag} selected={selected} label={role.name} onPress={() => toggle(role.tag)}>
                  <View style={{ backgroundColor: role.color }} className="size-5 items-center justify-center rounded-full">
                    <Text weight="bold" style={{ color: '#fff', fontSize: 10 }}>#</Text>
                  </View>
                  <View className="min-w-0 flex-1">
                    <Text numberOfLines={1}>{role.name}</Text>
                    <Text variant="caption" tone="muted" numberOfLines={1}>{roleHint(role)}</Text>
                  </View>
                </Row>
              );
            })}
          </View>
        ) : null}

        {members.length > 0 ? (
          <View className="mt-2">
            <Text variant="caption" weight="medium" tone="muted" className="px-3 pb-1">{peopleHeading}</Text>
            {members.map(member => {
              const selected = isKeySelected(selectedKeys, member.tag, member.globalName);
              return (
                <Row
                  key={member.id}
                  selected={selected}
                  label={member.globalName}
                  onPress={() => {
                    onPickMember?.(singleSelect && selected ? null : member);
                    toggle(singleSelect ? `@${member.globalName}` : member.tag);
                  }}
                >
                  <MemberAvatar name={member.globalName} member={member} size="md" />
                  <View className="min-w-0 flex-1">
                    <Text numberOfLines={1}>{member.globalName}</Text>
                    <Text variant="caption" tone="muted" numberOfLines={1}>{member.inCall ? 'En la actividad' : member.tag}</Text>
                  </View>
                </Row>
              );
            })}
          </View>
        ) : null}

        {empty && !(allowGuests && trimmed && !hasExactMatch) ? (
          <Text tone="muted" className="px-3 py-6 text-center">No hay resultados para esta búsqueda.</Text>
        ) : null}
      </SheetScrollView>
    </SheetDialog>
  );
}
