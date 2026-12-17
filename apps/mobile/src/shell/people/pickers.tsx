// Selectores de personas y roles de la web (PlannerMemberPicker,
// SinglePersonPicker, MultiPersonPicker, MemberIdPicker). En el iPhone el menú
// se abre en una hoja nativa en lugar de un popover.
import { X } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { View } from 'react-native';

import { channelStore } from '@/core';
import { cn } from '@/lib/cn';
import { FieldTrigger, Icon, IconButton, SheetDialog, Text } from '@/ui';
import { getAllDiscordEntities, parseMentionsToArray, splitPeople, type DirectoryMember } from './directory';
import { MemberAvatar } from './member-avatar';
import { ParticipantMenu } from './participant-menu';

export interface PickerTriggerState {
  open: boolean;
  /** Abre la hoja (asignar al onPress del disparador). */
  onPress: () => void;
}

// ---------------------------------------------------------------------------

export interface PlannerMemberPickerProps {
  /** Menciones separadas por espacio: «@Ana @Diseño». */
  value?: string;
  onChange: (value: string) => void;
  singleSelect?: boolean;
  hideRoles?: boolean;
  placeholder?: string;
  onPickMember?: (member: DirectoryMember | null) => void;
  /** Título de la hoja. */
  title?: string;
}

/** Campo con chips de personas y roles (Participantes de una reunión). */
export function PlannerMemberPicker({
  value = '',
  onChange,
  singleSelect = false,
  hideRoles = false,
  placeholder = 'Buscar personas o roles…',
  onPickMember,
  title = 'Participantes',
}: PlannerMemberPickerProps) {
  const [open, setOpen] = useState(false);
  const selected = [...new Set(parseMentionsToArray(value).map(tag => (tag.startsWith('@') ? tag : `@${tag}`)))];
  const { members, roles } = getAllDiscordEntities();

  const remove = (tag: string) => {
    if (singleSelect) {
      onChange('');
      onPickMember?.(null);
      return;
    }
    onChange(selected.filter(item => item !== tag).join(' '));
  };

  const change = (keys: string[]) => {
    if (singleSelect) {
      const tag = keys[0] || '';
      const already = selected.some(item => item.toLowerCase() === tag.toLowerCase());
      onChange(already ? '' : tag);
      onPickMember?.(already ? null : members.find(member => member.tag.toLowerCase() === tag.toLowerCase()) || null);
      setOpen(false);
      return;
    }
    onChange(keys.join(' '));
  };

  return (
    <>
      <FieldTrigger expanded={open}
        label={selected.length ? `${title}: ${selected.join(', ')}` : placeholder}
        hint="Abre la lista para elegir personas o roles"
        onPress={() => setOpen(true)}
      >
        <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-1.5">
          {selected.map(tag => {
            const role = roles.find(item => item.tag.toLowerCase() === tag.toLowerCase());
            const member = members.find(item => item.tag.toLowerCase() === tag.toLowerCase());
            const label = role?.name || member?.globalName || tag;
            return (
              <View key={tag} className={cn('max-w-full flex-row items-center gap-1.5 rounded-xl border border-border-50 bg-secondary pr-1', role ? 'pl-2.5' : 'pl-1')}>
                {role ? (
                  <View className="size-2 rounded-full" style={{ backgroundColor: role.color }} />
                ) : (
                  <MemberAvatar name={label} member={member || null} size="xs" />
                )}
                <Text variant="caption" weight="medium" numberOfLines={1} className="shrink">{label}</Text>
                <IconButton label={`Quitar a ${label}`} onPress={() => remove(tag)}>
                  <Icon as={X} color="mutedForeground" />
                </IconButton>
              </View>
            );
          })}
          {selected.length === 0 ? <Text className="text-15" tone="muted">{placeholder}</Text> : null}
        </View>
      </FieldTrigger>
      <SheetDialog open={open} onOpenChange={setOpen} title={title}>
        <ParticipantMenu
          singleSelect={singleSelect}
          hideRoles={hideRoles}
          placeholder="Buscar…"
          selectedKeys={new Set(selected)}
          onSelectionChange={change}
          guestLabel={name => `Agregar a «${name}» como invitado`}
        />
      </SheetDialog>
    </>
  );
}

// ---------------------------------------------------------------------------

interface TriggerPickerProps {
  renderTrigger: (state: PickerTriggerState) => ReactNode;
  clearLabel?: string;
  title?: string;
}

/** Una persona (quien facilita una reunión o un tema). Elegir cierra la hoja. */
export function SinglePersonPicker({
  value = '',
  onChange,
  renderTrigger,
  clearLabel = 'Quitar a quien facilita',
  title = 'Quien facilita',
}: TriggerPickerProps & { value?: string; onChange?: (name: string) => void }) {
  const [open, setOpen] = useState(false);
  const pick = (name: string) => {
    onChange?.(name);
    setOpen(false);
  };
  return (
    <>
      {renderTrigger({ open, onPress: () => setOpen(true) })}
      <SheetDialog open={open} onOpenChange={setOpen} title={title}>
        <ParticipantMenu
          singleSelect
          hideRoles
          selectedKeys={value ? new Set([value]) : new Set()}
          onSelectionChange={keys => pick(keys[0] ? keys[0].replace(/^@/, '') : '')}
          onClear={value ? () => pick('') : undefined}
          clearLabel={clearLabel}
        />
      </SheetDialog>
    </>
  );
}

/** Una o más personas, guardadas como «Ana, Pedro». La hoja queda abierta. */
export function MultiPersonPicker({
  value = '',
  onChange,
  renderTrigger,
  clearLabel = 'Quitar a quienes facilitan',
  title = 'Quienes facilitan',
}: TriggerPickerProps & { value?: string; onChange?: (value: string) => void }) {
  const [open, setOpen] = useState(false);
  const names = splitPeople(value);
  return (
    <>
      {renderTrigger({ open, onPress: () => setOpen(true) })}
      <SheetDialog open={open} onOpenChange={setOpen} title={title}>
        <ParticipantMenu
          hideRoles
          selectedKeys={new Set(names.map(name => `@${name}`))}
          onSelectionChange={keys => onChange?.(keys.map(key => key.replace(/^@/, '')).join(', '))}
          onClear={names.length ? () => {
            onChange?.('');
            setOpen(false);
          } : undefined}
          clearLabel={clearLabel}
          placeholder="Buscar persona…"
        />
      </SheetDialog>
    </>
  );
}

export interface MemberRef {
  id: string;
  name: string;
}

/**
 * Una persona del servidor con su id de Discord (responsable de una tarea).
 * Sin invitados: el aviso y el MD necesitan a alguien real del canal.
 */
export function MemberIdPicker({
  value = null,
  onChange,
  renderTrigger,
  clearLabel = 'Quitar responsable',
  title = 'Responsable',
}: TriggerPickerProps & { value?: MemberRef | null; onChange?: (member: MemberRef | null) => void }) {
  const [open, setOpen] = useState(false);
  const production = Boolean(channelStore.getState().session);
  const pick = (member: MemberRef | null) => {
    onChange?.(member);
    setOpen(false);
  };
  return (
    <>
      {renderTrigger({ open, onPress: () => setOpen(true) })}
      <SheetDialog open={open} onOpenChange={setOpen} title={title}>
        <ParticipantMenu
          singleSelect
          hideRoles
          allowGuests={false}
          memberFilter={member => !production || /^\d+$/.test(String(member.id || ''))}
          selectedKeys={value?.name ? new Set([value.name]) : new Set()}
          onSelectMember={member => pick({ id: String(member.id), name: member.globalName || member.username || 'Miembro' })}
          onSelectionChange={() => {}}
          onClear={value ? () => pick(null) : undefined}
          clearLabel={clearLabel}
          placeholder="Buscar persona del servidor…"
        />
      </SheetDialog>
    </>
  );
}
