import { useState, useEffect, useCallback, useLayoutEffect, useMemo, useRef, useId } from 'react';
import { useEditorRef, useEditorSelector } from 'platejs/react';
import {voiceCommands} from './voice-commands.js';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  BLOCK_LABELS,
  insertBlock,
  insertDefaultTable,
  setBlockType,
  toggleBardoList,
  toggleChecklist,
} from './bardo-editor-commands.js';
import {
  Heading1,
  Heading2,
  Heading3,
  TextAlignStart as Text,
  List as ListUl,
  ListOrdered as ListOl,
  SquareCheck,
  Quote as QuoteOpen,
  Info as CircleInfo,
  Code,
  Minus,
  ChevronRight,
  Table as LayoutCells,
} from '@keyline-icons/react';

// Mismos nombres que la barra de herramientas (BLOCK_LABELS).
const SLASH_ITEMS = [
  { id: 'p', label: BLOCK_LABELS.p, icon: Text, description: 'Párrafo normal', keywords: 'parrafo' },
  { id: 'h1', label: BLOCK_LABELS.h1, icon: Heading1, description: 'Título de sección grande', keywords: 'encabezado' },
  { id: 'h2', label: BLOCK_LABELS.h2, icon: Heading2, description: 'Título de sección mediano', keywords: 'encabezado subtitulo' },
  { id: 'h3', label: BLOCK_LABELS.h3, icon: Heading3, description: 'Título de sección pequeño', keywords: 'encabezado subtitulo' },
  { id: 'ul', label: BLOCK_LABELS.ul, icon: ListUl, description: 'Lista con viñetas', keywords: 'vinetas puntos' },
  { id: 'ol', label: BLOCK_LABELS.ol, icon: ListOl, description: 'Lista con números', keywords: 'pasos' },
  { id: 'checklist', label: BLOCK_LABELS.checklist, icon: SquareCheck, description: 'Elementos que puedes marcar como hechos', keywords: 'checklist pendientes tareas casillas' },
  { id: 'blockquote', label: BLOCK_LABELS.blockquote, icon: QuoteOpen, description: 'Texto citado', keywords: 'quote' },
  { id: 'callout', label: BLOCK_LABELS.callout, icon: CircleInfo, description: 'Recuadro para destacar un aviso', keywords: 'aviso destacado nota' },
  { id: 'code_block', label: BLOCK_LABELS.code_block, icon: Code, description: 'Código o texto con formato fijo', keywords: 'codigo' },
  { id: 'table', label: BLOCK_LABELS.table, icon: LayoutCells, description: 'Filas y columnas', keywords: 'tabla' },
  { id: 'hr', label: BLOCK_LABELS.hr, icon: Minus, description: 'Línea horizontal', keywords: 'linea divisor' },
  { id: 'spoiler', label: BLOCK_LABELS.spoiler, icon: ChevronRight, description: 'Contenido que se abre y se cierra', keywords: 'spoiler acordeon oculto' },
];

function normalizeSearch(value = '') {
  return String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

/**
 * Detecta un disparador "/consulta" justo antes del cursor, al inicio del bloque
 * o tras un espacio (así "y/o", fechas 07/10 o URLs no abren el menú).
 */
function findTrigger(editor) {
  const { selection } = editor;
  if (!selection || !editor.api.isCollapsed()) return null;
  const entry = editor.api.block();
  if (!entry || entry[0].type === 'code_block') return null;
  const { path, offset } = selection.anchor;
  let leaf;
  try {
    leaf = editor.api.node(path)?.[0];
  } catch {
    return null;
  }
  if (typeof leaf?.text !== 'string') return null;
  const before = leaf.text.slice(0, offset);
  const match = before.match(/(^|\s)\/([\p{L}\p{N}]{0,24})$/u);
  if (!match) return null;
  const start = offset - match[2].length - 1;
  return { path, start, end: offset, query: match[2], key: `${path.join('.')}:${start}` };
}

function getEditable(editor) {
  try {
    return editor.api.toDOMNode(editor) || null;
  } catch {
    return null;
  }
}

export function BardoSlashMenu({voiceActions}) {
  const editor = useEditorRef();
  const [, setFocusVersion] = useState(0);
  const triggerKey = useEditorSelector(ed => {
    const trigger = findTrigger(ed);
    return trigger ? `${trigger.key}|${trigger.query}` : '';
  }, []);
  const [dismissedKey, setDismissedKey] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [coords, setCoords] = useState({ top: 8, left: 8, height: 320 });
  const menuRef = useRef(null);
  const viewportRef = useRef(null);
  const menuId = useId();

  // Foco real del editable (no depende de eventos de foco del documento, que
  // no siempre llegan dentro del iframe de Discord).
  const editable = getEditable(editor);
  const focused = Boolean(editable && typeof document !== 'undefined' && editable.contains(document.activeElement));

  useEffect(() => {
    if (!editable) return undefined;
    const bump = () => setFocusVersion(version => version + 1);
    editable.addEventListener('focusin', bump);
    editable.addEventListener('focusout', bump);
    return () => {
      editable.removeEventListener('focusin', bump);
      editable.removeEventListener('focusout', bump);
    };
  }, [editable]);

  const trigger = triggerKey ? findTrigger(editor) : null;
  const query = trigger?.query || '';
  const isOpen = Boolean(trigger) && focused && dismissedKey !== trigger.key;

  const filteredItems = useMemo(() => {
    const q = normalizeSearch(query);
    const items = [...SLASH_ITEMS, ...voiceCommands.filter(item => voiceActions[item.id])];
    if (!q) return items;
    return items.filter(item =>
      normalizeSearch(item.label).includes(q)
        || normalizeSearch(item.description).includes(q)
        || normalizeSearch(item.keywords).includes(q)
        || item.id.includes(q)
    );
  }, [query, voiceActions]);

  // Reiniciar la selección cuando cambia la consulta.
  useEffect(() => {
    setSelectedIndex(0);
    // Escape dismisses this trigger, not every future slash at this position.
    if (!triggerKey) setDismissedKey('');
  }, [query, triggerKey]);

  const visible = isOpen && filteredItems.length > 0;
  useEffect(() => {
    if (!visible || !editable) return undefined;
    editable.setAttribute('aria-controls', menuId);
    editable.setAttribute('aria-haspopup', 'listbox');
    editable.setAttribute('aria-activedescendant', `${menuId}-${selectedIndex}`);
    return () => {
      editable.removeAttribute('aria-controls');
      editable.removeAttribute('aria-haspopup');
      editable.removeAttribute('aria-activedescendant');
    };
  }, [editable, menuId, selectedIndex, visible]);

  useLayoutEffect(() => {
    const menu = viewportRef.current;
    const item = menu?.querySelector('[aria-selected="true"]');
    if (!item) return;
    const menuRect = menu.getBoundingClientRect();
    const itemRect = item.getBoundingClientRect();
    // Scroll the popup alone, preserving the document's cursor/scroll position.
    // Keep the active option clear of the faded edges.
    const edge = 16;
    if (itemRect.bottom > menuRect.bottom - edge) menu.scrollTop += itemRect.bottom - menuRect.bottom + edge;
    else if (itemRect.top < menuRect.top + edge) menu.scrollTop -= menuRect.top + edge - itemRect.top;
  }, [selectedIndex, triggerKey, visible]);

  const closeMenu = useCallback(() => {
    const current = findTrigger(editor);
    setDismissedKey(current?.key || '');
  }, [editor]);

  const handleSelect = useCallback((itemId) => {
    if (!editor) return;
    const current = findTrigger(editor);
    editor.tf.focus();
    if (current) {
      // Borrar solo "/consulta" del disparador, nunca otro texto.
      const range = {
        anchor: { path: current.path, offset: current.start },
        focus: { path: current.path, offset: current.end },
      };
      if (editor.api.string(range) === `/${current.query}`) {
        editor.tf.delete({ at: range });
      }
    }

    if (voiceActions[itemId]) {
      voiceActions[itemId]();
    } else if (itemId === 'p' || itemId === 'h1' || itemId === 'h2' || itemId === 'h3') {
      setBlockType(editor, itemId);
    } else if (itemId === 'ul') {
      toggleBardoList(editor, 'disc');
    } else if (itemId === 'ol') {
      toggleBardoList(editor, 'decimal');
    } else if (itemId === 'checklist') {
      toggleChecklist(editor);
    } else if (itemId === 'blockquote') {
      setBlockType(editor, 'blockquote');
    } else if (itemId === 'callout') {
      insertBlock(editor, { type: 'callout', children: [{ text: 'Escribe una nota…' }] });
    } else if (itemId === 'code_block') {
      setBlockType(editor, 'code_block');
    } else if (itemId === 'table') {
      insertDefaultTable(editor);
    } else if (itemId === 'hr') {
      editor.tf.insertNodes([{ type: 'hr', children: [{ text: '' }] }, { type: 'p', children: [{ text: '' }] }], { select: true });
    } else if (itemId === 'spoiler') {
      insertBlock(editor, {
        type: 'toggle',
        summary: 'Detalles',
        children: [{ type: 'p', children: [{ text: 'Escribe contenido oculto…' }] }],
      });
    }
    setDismissedKey('');
  }, [editor, voiceActions]);

  // Keep the menu beside the caret, including when the editor scrolls.
  useLayoutEffect(() => {
    if (!visible) return undefined;
    function placeMenu() {
      const selection = window.getSelection();
      if (!selection?.rangeCount || !editable?.contains(selection.anchorNode)) return;
      const rect = selection.getRangeAt(0).getBoundingClientRect();
      const gap = 8;
      const below = window.innerHeight - rect.bottom - gap * 2;
      const above = rect.top - gap * 2;
      const contentHeight = Math.min(320, viewportRef.current?.scrollHeight || 320);
      const flip = below < contentHeight && above > below;
      const height = Math.max(0, Math.min(contentHeight, flip ? above : below));
      const top = Math.max(gap, flip ? rect.top - gap - height : rect.bottom + gap);
      const width = menuRef.current?.offsetWidth || 288;
      const left = Math.max(gap, Math.min(rect.left, window.innerWidth - width - gap));
      setCoords(previous => previous.top === top && previous.left === left && previous.height === height
        ? previous : {top, left, height});
    }
    placeMenu();
    window.addEventListener('resize', placeMenu);
    window.addEventListener('scroll', placeMenu, true);
    return () => {
      window.removeEventListener('resize', placeMenu);
      window.removeEventListener('scroll', placeMenu, true);
    };
  }, [editable, visible, triggerKey]);

  // Teclado: solo mientras el menú está abierto y solo dentro del editable.
  useEffect(() => {
    if (!visible || !editor || !editable) return undefined;

    const handleKeyDown = (e) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopPropagation();
        setSelectedIndex(prev => (prev + 1) % Math.max(1, filteredItems.length));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopPropagation();
        setSelectedIndex(prev => (prev - 1 + filteredItems.length) % Math.max(1, filteredItems.length));
      } else if (e.key === 'Enter' || e.key === 'Tab') {
        if (!filteredItems[selectedIndex]) return;
        e.preventDefault();
        e.stopPropagation();
        handleSelect(filteredItems[selectedIndex].id);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeMenu();
      }
    };

    editable.addEventListener('keydown', handleKeyDown, true);
    return () => editable.removeEventListener('keydown', handleKeyDown, true);
  }, [closeMenu, editable, editor, filteredItems, handleSelect, visible, selectedIndex]);

  // Cerrar al hacer clic fuera
  useEffect(() => {
    if (!isOpen) return undefined;
    const handleClickOutside = (e) => {
      if (menuRef.current && !menuRef.current.contains(e.target)) {
        closeMenu();
      }
    };
    document.addEventListener('pointerdown', handleClickOutside);
    return () => document.removeEventListener('pointerdown', handleClickOutside);
  }, [closeMenu, isOpen]);

  if (!isOpen || filteredItems.length === 0) return null;

  return (
    <ScrollArea
      ref={menuRef}
      id={menuId}
      role="listbox"
      aria-label="Insertar bloque"
      className="bardo-slash-menu fixed z-50 w-72 rounded-3xl border border-border bg-popover text-popover-foreground shadow-lg"
      onMouseDown={e => e.preventDefault()}
      viewportProps={{
        ref: viewportRef,
        tabIndex: -1,
        className: 'scroll-fade overscroll-contain scroll-py-10 p-1.5 pr-3',
        style: {maxHeight: 'var(--slash-menu-height)'},
      }}
      style={{
        position: 'fixed',
        top: `${coords.top}px`,
        left: `${coords.left}px`,
        maxWidth: 'calc(100vw - 16px)',
        '--slash-menu-height': `${coords.height}px`,
      }}
    >
      <div className="flex flex-col gap-0.5">
        {filteredItems.map((item, index) => {
          const Icon = item.icon;
          const isSelected = index === selectedIndex;
          return (
            <button
              key={item.id}
              type="button"
              id={`${menuId}-${index}`}
              role="option"
              aria-selected={isSelected}
              tabIndex={-1}
              className={`flex items-center gap-2.5 w-full px-2.5 py-2 rounded-xl text-left text-sm transition-colors ${
                isSelected ? 'bg-accent text-accent-foreground font-medium' : 'hover:bg-muted text-foreground'
              }`}
              onMouseDown={e => e.preventDefault()}
              onClick={() => handleSelect(item.id)}
              onMouseEnter={() => setSelectedIndex(index)}
            >
              <span className="flex items-center justify-center w-6 h-6 rounded-md bg-muted text-muted-foreground">
                <Icon width={14} height={14} aria-hidden="true" />
              </span>
              <div className="flex flex-col min-w-0">
                <span className="truncate leading-tight text-xs font-semibold">{item.label}</span>
              </div>
            </button>
          );
        })}
      </div>
    </ScrollArea>
  );
}
