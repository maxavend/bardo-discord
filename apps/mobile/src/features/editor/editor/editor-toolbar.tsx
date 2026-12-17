// Barra del editor sobre el teclado (BardoToolbar.jsx de la web, nativa).
// Mismos grupos, nombres y orden: tipo de texto, deshacer/rehacer, estilos,
// listas y bloques, enlace, tabla (solo dentro de una tabla) y «Ver más».
// En vez de esconder botones en «Ver más» por ancho, la fila se desplaza en
// horizontal (patrón de iOS); «Ver más» y «Ocultar teclado» quedan fijos.
import * as Haptics from 'expo-haptics';
import {
  Bold,
  Code,
  IndentDecrease,
  IndentIncrease,
  Italic,
  Keyboard,
  Link,
  List,
  ListOrdered,
  ListTodo,
  Quote,
  Redo2,
  Strikethrough,
  Table2,
  Underline,
  Undo2,
  type LucideIcon,
} from 'lucide-react-native';
import { memo } from 'react';
import { View } from 'react-native';
import { FadingScrollView } from '@/ui/scroll-fades';

import { DropdownMenu, FilterMenu, Icon, IconButton, MenuIcon, type MenuItem } from '@/ui';
import type { EditorCommand, EditorUiState } from '../dom/protocol';

export const TOOLBAR_HEIGHT = 52;

const BLOCK_TYPES = [
  { id: 'p', label: 'Texto', shortcut: '' },
  { id: 'h1', label: 'Título 1', shortcut: '#' },
  { id: 'h2', label: 'Título 2', shortcut: '##' },
  { id: 'h3', label: 'Título 3', shortcut: '###' },
  { id: 'blockquote', label: 'Cita', shortcut: '' },
  { id: 'code_block', label: 'Bloque de código', shortcut: '' },
] as const;

const TABLE_ACTIONS = [
  { id: 'row-below', label: 'Agregar fila abajo', icon: 'arrow.down.to.line' },
  { id: 'row-above', label: 'Agregar fila arriba', icon: 'arrow.up.to.line' },
  { id: 'column-right', label: 'Agregar columna a la derecha', icon: 'arrow.right.to.line' },
  { id: 'column-left', label: 'Agregar columna a la izquierda', icon: 'arrow.left.to.line' },
] as const;

const TABLE_DESTRUCTIVE = [
  { id: 'delete-row', label: 'Eliminar fila' },
  { id: 'delete-column', label: 'Eliminar columna' },
  { id: 'delete-table', label: 'Eliminar tabla' },
] as const;

export interface EditorToolbarProps {
  state: EditorUiState;
  voice: { pick: boolean; record: boolean };
  onCommand: (command: EditorCommand) => void;
  onVoice: (action: 'pick' | 'record') => void;
}

function ToolButton({
  icon,
  label,
  active = false,
  disabled = false,
  onPress,
}: {
  icon: LucideIcon;
  label: string;
  active?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <IconButton
      label={label}
      accessibilityState={{ selected: active, disabled }}
      disabled={disabled}
      onPress={() => {
        Haptics.selectionAsync().catch(() => {});
        onPress();
      }}
      className={active ? 'bg-accent' : undefined}
    >
      <Icon as={icon} color={active ? 'accentForeground' : 'foreground'} />
    </IconButton>
  );
}

const Divider = () => <View className="mx-1 h-5 w-px bg-border" />;

export const EditorToolbar = memo(function EditorToolbar({ state, voice, onCommand, onVoice }: EditorToolbarProps) {
  const enabled = state.bodyFocused;
  const current = BLOCK_TYPES.find(item => item.id === state.block) || BLOCK_TYPES[0];
  const blockItems: MenuItem[] = BLOCK_TYPES.map(item => ({
    type: 'checkbox',
    label: item.shortcut ? `${item.label}  ${item.shortcut}` : item.label,
    checked: item.id === current.id,
    disabled: !enabled,
    onCheckedChange: () => onCommand(`block:${item.id}`),
  }));

  const tableItems: MenuItem[] = [
    ...TABLE_ACTIONS.map(action => ({ label: action.label, icon: action.icon, onSelect: () => onCommand(`table:${action.id}`) })),
    { type: 'separator' as const },
    ...TABLE_DESTRUCTIVE.map(action => ({ label: action.label, icon: 'trash' as const, destructive: true, onSelect: () => onCommand(`table:${action.id}`) })),
  ];

  const moreItems: MenuItem[] = [
    {
      type: 'section',
      items: [
        ...(voice.pick ? [{ label: 'Insertar nota de voz', icon: 'speaker.wave.2' as const, onSelect: () => onVoice('pick') }] : []),
        ...(voice.record ? [{ label: 'Grabar nota de voz', icon: 'mic' as const, onSelect: () => onVoice('record') }] : []),
        { label: 'Tabla', icon: 'tablecells', disabled: !enabled, onSelect: () => onCommand('table') },
        { label: 'Nota destacada', icon: 'info.circle', disabled: !enabled, onSelect: () => onCommand('callout') },
        { label: 'Desplegable', icon: 'chevron.right', disabled: !enabled, onSelect: () => onCommand('spoiler') },
        { label: 'Separador', icon: 'minus', disabled: !enabled, onSelect: () => onCommand('hr') },
      ],
    },
    {
      type: 'section',
      items: [
        { label: 'Copiar texto', icon: 'doc.on.doc', onSelect: () => onCommand('copyAll') },
        { label: 'Limpiar formato', icon: 'eraser', disabled: !enabled, onSelect: () => onCommand('removeFormat') },
      ],
    },
  ];

  return (
    <View
      accessibilityRole="toolbar"
      accessibilityLabel="Barra de herramientas del editor"
      style={{ height: TOOLBAR_HEIGHT }}
      className="flex-row items-center border-t border-border bg-background px-2"
    >
      <FadingScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="always"
        contentContainerStyle={{ alignItems: 'center', gap: 2, paddingRight: 8 }}
        style={{ flex: 1 }}
      >
        <View style={{ opacity: enabled ? 1 : 0.4 }}>
          <FilterMenu title={current.label} label={'Tipo de texto: ' + current.label}
            width={current.id === 'code_block' ? 164 : 104} items={blockItems} />
        </View>
        <Divider />
        <ToolButton icon={Undo2} label="Deshacer" disabled={!state.canUndo} onPress={() => onCommand('undo')} />
        <ToolButton icon={Redo2} label="Rehacer" disabled={!state.canRedo} onPress={() => onCommand('redo')} />
        <Divider />
        <ToolButton icon={Bold} label="Negrita" active={state.marks.bold} disabled={!enabled} onPress={() => onCommand('bold')} />
        <ToolButton icon={Italic} label="Cursiva" active={state.marks.italic} disabled={!enabled} onPress={() => onCommand('italic')} />
        <ToolButton icon={Underline} label="Subrayado" active={state.marks.underline} disabled={!enabled} onPress={() => onCommand('underline')} />
        <ToolButton icon={Strikethrough} label="Tachado" active={state.marks.strikethrough} disabled={!enabled} onPress={() => onCommand('strikethrough')} />
        <ToolButton icon={Code} label="Código en línea" active={state.marks.code} disabled={!enabled} onPress={() => onCommand('code')} />
        <Divider />
        <ToolButton icon={List} label="Lista" active={state.block === 'insertUnorderedList'} disabled={!enabled} onPress={() => onCommand('ul')} />
        <ToolButton icon={ListOrdered} label="Lista numerada" active={state.block === 'insertOrderedList'} disabled={!enabled} onPress={() => onCommand('ol')} />
        <ToolButton icon={ListTodo} label="Lista de pendientes" active={state.block === 'checklist'} disabled={!enabled} onPress={() => onCommand('checklist')} />
        <ToolButton icon={Quote} label="Cita" active={state.block === 'blockquote'} disabled={!enabled} onPress={() => onCommand('blockquote')} />
        {state.inList ? (
          <>
            <ToolButton icon={IndentDecrease} label="Reducir sangría" disabled={!enabled} onPress={() => onCommand('outdent')} />
            <ToolButton icon={IndentIncrease} label="Aumentar sangría" disabled={!enabled} onPress={() => onCommand('indent')} />
          </>
        ) : null}
        <Divider />
        <ToolButton icon={Link} label="Enlace" active={state.inLink} disabled={!enabled} onPress={() => onCommand('link')} />
        {state.inTable ? (
          <DropdownMenu
            accessibilityLabel="Opciones de tabla"
            items={tableItems}
            trigger={<MenuIcon icon={Table2} active />}
          />
        ) : null}
      </FadingScrollView>
      <DropdownMenu
        accessibilityLabel="Ver más"
        items={moreItems}
        trigger={<MenuIcon />}
      />
      <ToolButton icon={Keyboard} label="Ocultar teclado" onPress={() => onCommand('dismissKeyboard')} />
    </View>
  );
});
