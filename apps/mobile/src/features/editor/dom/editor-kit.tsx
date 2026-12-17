// Plugins y nodos de Plate 53 del editor de Bardo para el WebView del iPhone.
// Port de activity-app/src/editor/bardo-editor-kit.js y bardo-editor-nodes.jsx:
// mismos tipos de nodo, mismas propiedades y mismo comportamiento de teclado,
// así el HTML/Markdown que sale es idéntico al de la web. Cambios: íconos
// lucide como <svg> propio (sin lucide-react), clases CSS propias en vez de
// utilidades Tailwind y los enlaces no se abren desde el editor (como en la web,
// un toque coloca el cursor; se editan con el botón «Enlace»).
import { useCallback, useState } from 'react';
import { PathApi } from 'platejs';
import {
  BlockPlaceholderPlugin,
  createPlateEditor,
  createPlatePlugin,
  ParagraphPlugin,
  PlateElement,
  PlateLeaf,
  useReadOnly,
  type PlateElementProps,
  type PlateLeafProps,
} from 'platejs/react';
import {
  BlockquotePlugin,
  BoldPlugin,
  CodePlugin,
  H1Plugin,
  H2Plugin,
  H3Plugin,
  HorizontalRulePlugin,
  ItalicPlugin,
  StrikethroughPlugin,
  UnderlinePlugin,
} from '@platejs/basic-nodes/react';
import { LinkPlugin } from '@platejs/link/react';
import { ListPlugin } from '@platejs/list/react';
import { indentList, outdentList } from '@platejs/list';
import { TableCellHeaderPlugin, TableCellPlugin, TablePlugin, TableRowPlugin } from '@platejs/table/react';

import { DomIcon } from './icons';

export const BLOCK_PLACEHOLDER = 'Escribe / para insertar…';
const LIST_INDENT_PX = 24;
const MAX_LIST_INDENT = 6;

type AnyElement = Record<string, any>;

export function BardoLeaf(props: PlateLeafProps) {
  const { attributes, children, leaf } = props as PlateLeafProps & { leaf: AnyElement };
  let formatted = children;
  if (leaf.bold) formatted = <strong>{formatted}</strong>;
  if (leaf.italic) formatted = <em>{formatted}</em>;
  if (leaf.underline) formatted = <u>{formatted}</u>;
  if (leaf.strikethrough) formatted = <s>{formatted}</s>;
  if (leaf.code) formatted = <code>{formatted}</code>;
  if (leaf.kbd) formatted = <kbd>{formatted}</kbd>;
  return (
    <PlateLeaf {...props}>
      <span {...attributes}>{formatted}</span>
    </PlateLeaf>
  );
}

function BardoParagraphElement(props: PlateElementProps) {
  const element = props.element as AnyElement;
  if (element.listStyleType) {
    const indent = Math.max(1, Number(element.indent) || 1);
    return (
      <PlateElement as="div" {...props} className="bardo-list-item" style={{ marginLeft: `${indent * LIST_INDENT_PX}px` }}>
        {props.children}
      </PlateElement>
    );
  }
  return <PlateElement as="p" {...props}>{props.children}</PlateElement>;
}

const BardoH1Element = (props: PlateElementProps) => <PlateElement as="h1" {...props}>{props.children}</PlateElement>;
const BardoH2Element = (props: PlateElementProps) => <PlateElement as="h2" {...props}>{props.children}</PlateElement>;
const BardoH3Element = (props: PlateElementProps) => <PlateElement as="h3" {...props}>{props.children}</PlateElement>;
const BardoBlockquoteElement = (props: PlateElementProps) => <PlateElement as="blockquote" {...props}>{props.children}</PlateElement>;

function BardoHrElement(props: PlateElementProps) {
  return (
    <PlateElement as="div" {...props} className="hr-block">
      <hr contentEditable={false} />
      {props.children}
    </PlateElement>
  );
}

function BardoVoiceNoteElement(props: PlateElementProps) {
  const element = props.element as AnyElement;
  return (
    <PlateElement as="div" {...props}>
      <div contentEditable={false} className="voice-note" data-note-id={element.noteId}>
        <DomIcon name="Volume" size={16} />
        <span>{element.noteName || 'Nota de voz'}</span>
      </div>
      {props.children}
    </PlateElement>
  );
}

function BardoCodeBlockElement(props: PlateElementProps) {
  return (
    <PlateElement as="pre" {...props}>
      <code>{props.children}</code>
    </PlateElement>
  );
}

function BardoCalloutElement(props: PlateElementProps) {
  return <PlateElement as="div" {...props} className="doc-callout">{props.children}</PlateElement>;
}

function BardoChecklistElement(props: PlateElementProps) {
  const { editor, children } = props;
  const element = props.element as AnyElement;
  const readOnly = useReadOnly();
  const checked = Boolean(element.checked);
  const nestedIndent = Math.max(0, (Number(element.indent) || 1) - 1);
  const handleToggle = useCallback(
    (event: { preventDefault(): void; stopPropagation(): void }) => {
      event.preventDefault();
      event.stopPropagation();
      if (!editor || readOnly) return;
      const path = editor.api.findPath(element as never);
      if (path) editor.tf.setNodes({ checked: !checked } as never, { at: path });
    },
    [checked, editor, element, readOnly],
  );
  return (
    <PlateElement
      as="div"
      {...props}
      className={`checklist-item${checked ? ' done' : ''}`}
      style={nestedIndent ? { marginLeft: `${nestedIndent * LIST_INDENT_PX}px` } : undefined}
    >
      <button
        type="button"
        contentEditable={false}
        disabled={readOnly}
        className="check-control"
        aria-pressed={checked}
        aria-label={checked ? 'Marcar como pendiente' : 'Marcar como completado'}
        onClick={handleToggle}
        onMouseDown={event => event.preventDefault()}
      >
        <DomIcon name="Check" size={12} />
      </button>
      <div className="checklist-content">{children}</div>
    </PlateElement>
  );
}

function BardoSpoilerElement(props: PlateElementProps) {
  const { editor, children } = props;
  const element = props.element as AnyElement;
  const readOnly = useReadOnly();
  const [isOpen, setIsOpen] = useState(true);
  const summary = element.summary ?? 'Detalles';
  const handleSummaryChange = useCallback(
    (event: { target: { value: string } }) => {
      if (!editor || readOnly) return;
      const path = editor.api.findPath(element as never);
      if (path) editor.tf.setNodes({ summary: event.target.value } as never, { at: path });
    },
    [editor, element, readOnly],
  );
  return (
    <PlateElement as="div" {...props} className="spoiler" data-open={isOpen ? 'true' : 'false'}>
      <div contentEditable={false} className="spoiler-summary">
        <button
          type="button"
          className="spoiler-toggle"
          aria-expanded={isOpen}
          aria-label={isOpen ? 'Ocultar contenido del desplegable' : 'Mostrar contenido del desplegable'}
          onMouseDown={event => event.preventDefault()}
          onClick={() => setIsOpen(open => !open)}
        >
          <DomIcon name="ChevronRight" size={16} />
        </button>
        <input
          type="text"
          className="spoiler-title-input"
          aria-label="Título del desplegable"
          value={summary}
          readOnly={readOnly}
          onChange={handleSummaryChange}
          placeholder="Detalles"
        />
      </div>
      <div className="spoiler-content" hidden={!isOpen}>{children}</div>
    </PlateElement>
  );
}

function BardoLinkElement(props: PlateElementProps) {
  const element = props.element as AnyElement;
  const linkProps = {
    href: element.url || '#',
    rel: 'noreferrer',
    onClick: (event: { preventDefault(): void }) => event.preventDefault(),
  } as Record<string, unknown>;
  return (
    <PlateElement as="a" {...props} {...linkProps}>
      {props.children}
    </PlateElement>
  );
}

function BardoTableElement(props: PlateElementProps) {
  return (
    <PlateElement as="table" {...props}>
      <tbody>{props.children}</tbody>
    </PlateElement>
  );
}
const BardoTableRowElement = (props: PlateElementProps) => <PlateElement as="tr" {...props}>{props.children}</PlateElement>;
const BardoTableCellElement = (props: PlateElementProps) => <PlateElement as="td" {...props}>{props.children}</PlateElement>;
const BardoTableCellHeaderElement = (props: PlateElementProps) => <PlateElement as="th" {...props}>{props.children}</PlateElement>;

function blockText(editor: any, path: number[]) {
  try {
    return editor.api.string(path) as string;
  } catch {
    return '';
  }
}

/** Salto suave; un Enter sobre una última línea vacía sale del bloque. */
function softBreakOrExit(editor: any, path: number[]) {
  const text = blockText(editor, path);
  const atEnd = editor.api.isEnd(editor.selection?.focus, path);
  if (atEnd && (text === '' || text.endsWith('\n'))) {
    if (text.endsWith('\n')) editor.tf.deleteBackward('character');
    editor.tf.insertNodes({ type: 'p', children: [{ text: '' }] }, { at: PathApi.next(path), select: true });
    return;
  }
  editor.tf.insertText('\n');
}

/** Tab / Shift+Tab en listas; Enter en código, destacados y tareas (como la web). */
export const BardoKeyboardPlugin = createPlatePlugin({
  key: 'bardo_keyboard',
  handlers: {
    onKeyDown: ({ editor, event }: { editor: any; event: any }) => {
      if (event.defaultPrevented || event.nativeEvent?.isComposing) return false;
      if (event.key !== 'Tab' && event.key !== 'Enter') return false;
      if (!editor.selection) return false;
      const entry = editor.api.block();
      if (!entry) return false;
      const [node, path] = entry;

      if (event.key === 'Tab') {
        if (!node.listStyleType && node.type !== 'action_item') return false;
        event.preventDefault();
        indentBlock(editor, event.shiftKey ? -1 : 1);
        return true;
      }

      if (event.shiftKey || editor.api.isExpanded()) return false;

      if (node.type === 'code_block' || node.type === 'callout') {
        event.preventDefault();
        softBreakOrExit(editor, path);
        return true;
      }

      if (node.type === 'action_item') {
        event.preventDefault();
        if (blockText(editor, path) === '') {
          editor.tf.unsetNodes(['checked', 'indent'], { at: path });
          editor.tf.setNodes({ type: 'p' }, { at: path });
        } else {
          editor.tf.insertBreak();
          editor.tf.setNodes({ checked: false });
        }
        return true;
      }
      return false;
    },
  } as never,
});

/**
 * Sangría de listas y tareas (Tab / Shift+Tab de la web). En el iPhone no hay
 * Tab: la barra la ofrece con «Aumentar sangría» y «Reducir sangría».
 * Devuelve false si el bloque no es una lista.
 */
export function indentBlock(editor: any, direction: 1 | -1): boolean {
  const entry = editor.selection ? editor.api.block() : null;
  if (!entry) return false;
  const [node, path] = entry;
  if (!node.listStyleType && node.type !== 'action_item') return false;
  if (node.type === 'action_item') {
    const indent = Math.max(1, Number(node.indent) || 1);
    const next = direction < 0 ? indent - 1 : Math.min(MAX_LIST_INDENT, indent + 1);
    if (next <= 1) editor.tf.unsetNodes('indent', { at: path });
    else editor.tf.setNodes({ indent: next }, { at: path });
  } else if (direction < 0) {
    outdentList(editor);
  } else if ((Number(node.indent) || 1) < MAX_LIST_INDENT) {
    indentList(editor, { listStyleType: node.listStyleType });
  }
  return true;
}

export const bardoPlugins = [
  ParagraphPlugin.configure({ node: { component: BardoParagraphElement } }),
  H1Plugin.configure({ node: { component: BardoH1Element } }),
  H2Plugin.configure({ node: { component: BardoH2Element } }),
  H3Plugin.configure({ node: { component: BardoH3Element } }),
  BlockquotePlugin.configure({ node: { component: BardoBlockquoteElement } }),
  HorizontalRulePlugin.configure({ node: { component: BardoHrElement } }),
  BoldPlugin.configure({ node: { component: BardoLeaf } }),
  ItalicPlugin.configure({ node: { component: BardoLeaf } }),
  UnderlinePlugin.configure({ node: { component: BardoLeaf } }),
  StrikethroughPlugin.configure({ node: { component: BardoLeaf } }),
  CodePlugin.configure({ node: { component: BardoLeaf } }),
  LinkPlugin.configure({ node: { component: BardoLinkElement } }),
  ListPlugin,
  TablePlugin.configure({ node: { component: BardoTableElement } }),
  TableRowPlugin.configure({ node: { component: BardoTableRowElement } }),
  TableCellPlugin.configure({ node: { component: BardoTableCellElement } }),
  TableCellHeaderPlugin.configure({ node: { component: BardoTableCellHeaderElement } }),
  BlockPlaceholderPlugin.configure({
    options: {
      className: 'block-placeholder-target',
      placeholders: { p: BLOCK_PLACEHOLDER },
      query: ({ node, path }: { node: AnyElement; path: number[] }) => path.length === 1 && !node.listStyleType,
    },
  }),
  createPlatePlugin({ key: 'voice_note', node: { isElement: true, isVoid: true, component: BardoVoiceNoteElement } }),
  createPlatePlugin({ key: 'code_block', node: { isElement: true, component: BardoCodeBlockElement } }),
  createPlatePlugin({ key: 'callout', node: { isElement: true, component: BardoCalloutElement } }),
  createPlatePlugin({ key: 'action_item', node: { isElement: true, component: BardoChecklistElement } }),
  createPlatePlugin({ key: 'toggle', node: { isElement: true, component: BardoSpoilerElement } }),
  BardoKeyboardPlugin,
];

import { withLocalTextNormalization } from '@bardo/shared/editor/text-normalization.js';

export function createBardoEditor(initialValue: unknown[] = [{ type: 'p', children: [{ text: '' }] }]) {
  const editor = createPlateEditor({
    chunking: { chunkSize: 32, contentVisibilityAuto: false },
    plugins: bardoPlugins as never,
    value: initialValue as never,
    // Sin normalizar, los ítems numerados no tienen `listStart` (todos «1.»).
    shouldNormalizeEditor: true,
  });
  return withLocalTextNormalization(editor) as typeof editor;
}

export type BardoEditorInstance = ReturnType<typeof createBardoEditor>;
