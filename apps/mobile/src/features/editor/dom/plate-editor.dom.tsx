'use dom';

// Editor de documentos de Bardo (Plate 53) en un DOM component de Expo.
// Es BardoEditor.jsx de la web sin la cabecera ni la barra: esas son nativas
// (pantalla app/(channel)/(tabs)/docs/[docId]/edit.tsx). Aquí viven el título,
// la descripción, el cuerpo, el menú "/", el guardado automático (1,5 s) y la
// copia de seguridad (250 ms). La pantalla nativa manda comandos con la ref
// (useDOMImperativeHandle) y recibe snapshots y el estado de la barra por props
// asíncronas.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react';
import { useDOMImperativeHandle, type DOMImperativeFactory } from 'expo/dom';
import { Plate, PlateContainer, PlateContent, useEditorRef, useEditorSelector } from 'platejs/react';

import {
  currentBlockKind,
  insertBlock,
  insertDefaultTable,
  isInTable,
  runTableAction,
  setBlockType,
  toggleBardoList,
  toggleBlockquote,
  toggleChecklist,
  BLOCK_LABELS,
} from '@bardo/shared/editor/bardo-editor-commands.js';
import { isVoiceNoteId, voiceNoteIdFromClipboard, voiceNoteNode } from '@bardo/shared/voice/document-voice-reference.js';

import { createBardoEditor, indentBlock, type BardoEditorInstance } from './editor-kit';
import { colorVariables, EDITOR_CSS, type EditorColors } from './editor-css';
import { FONT_FACES_CSS } from './fonts.generated';
import { DomIcon, type DomIconName } from './icons';
import { flattenPastedTitle, plainTextFromHtml, plateValueFromMarkdown, serializePlateValue } from './dom-html';
import {
  AUTOSAVE_DELAY_MS,
  JOURNAL_DELAY_MS,
  type EditorCommand,
  type EditorInit,
  type EditorMeta,
  type EditorNotice,
  type EditorSnapshot,
  type EditorUiState,
  type LinkRequest,
  type SnapshotReason,
  type VoiceAction,
} from './protocol';

export interface PlateEditorRef extends DOMImperativeFactory {
  command: (...args: any[]) => void;
  flush: (...args: any[]) => void;
  applyLink: (...args: any[]) => void;
  removeLink: (...args: any[]) => void;
  insertVoiceNote: (...args: any[]) => void;
  cancelVoice: (...args: any[]) => void;
  renameVoiceNote: (...args: any[]) => void;
}

export interface PlateEditorProps {
  ref?: Ref<PlateEditorRef>;
  dom?: import('expo/dom').DOMProps;
  payload: string;
  colors: EditorColors;
  scheme: 'light' | 'dark';
  /** Alto de la barra nativa sobre el teclado (px). */
  bottomInset: number;
  voice: { pick: boolean; record: boolean };
  onReady: () => Promise<void> | void;
  onDirty: (dirty: boolean) => Promise<void> | void;
  onSnapshot: (reason: SnapshotReason, requestId: string | null, snapshot: EditorSnapshot, changed: boolean) => Promise<void> | void;
  onUiState: (state: EditorUiState) => Promise<void> | void;
  onLinkRequest: (request: LinkRequest) => Promise<void> | void;
  onCopyText: (text: string) => Promise<void> | void;
  onToast: (message: string) => Promise<void> | void;
  onVoiceCommand: (action: VoiceAction) => Promise<void> | void;
}

type SlashItem = { id: string; label: string; icon: DomIconName; description: string; keywords: string };

// Mismos nombres que la barra (BLOCK_LABELS) y que BardoSlashMenu.jsx.
const SLASH_ITEMS: SlashItem[] = [
  { id: 'p', label: BLOCK_LABELS.p, icon: 'Text', description: 'Párrafo normal', keywords: 'parrafo' },
  { id: 'h1', label: BLOCK_LABELS.h1, icon: 'Heading1', description: 'Título de sección grande', keywords: 'encabezado' },
  { id: 'h2', label: BLOCK_LABELS.h2, icon: 'Heading2', description: 'Título de sección mediano', keywords: 'encabezado subtitulo' },
  { id: 'h3', label: BLOCK_LABELS.h3, icon: 'Heading3', description: 'Título de sección pequeño', keywords: 'encabezado subtitulo' },
  { id: 'ul', label: BLOCK_LABELS.ul, icon: 'List', description: 'Lista con viñetas', keywords: 'vinetas puntos' },
  { id: 'ol', label: BLOCK_LABELS.ol, icon: 'ListOrdered', description: 'Lista con números', keywords: 'pasos' },
  { id: 'checklist', label: BLOCK_LABELS.checklist, icon: 'SquareCheck', description: 'Elementos que puedes marcar como hechos', keywords: 'checklist pendientes tareas casillas' },
  { id: 'blockquote', label: BLOCK_LABELS.blockquote, icon: 'Quote', description: 'Texto citado', keywords: 'quote' },
  { id: 'callout', label: BLOCK_LABELS.callout, icon: 'Info', description: 'Recuadro para destacar un aviso', keywords: 'aviso destacado nota' },
  { id: 'code_block', label: BLOCK_LABELS.code_block, icon: 'Code', description: 'Código o texto con formato fijo', keywords: 'codigo' },
  { id: 'table', label: BLOCK_LABELS.table, icon: 'Table2', description: 'Filas y columnas', keywords: 'tabla' },
  { id: 'hr', label: BLOCK_LABELS.hr, icon: 'Minus', description: 'Línea horizontal', keywords: 'linea divisor' },
  { id: 'spoiler', label: BLOCK_LABELS.spoiler, icon: 'ChevronRight', description: 'Contenido que se abre y se cierra', keywords: 'spoiler acordeon oculto' },
];

const VOICE_ITEMS: SlashItem[] = [
  { id: 'pick', label: 'Insertar nota de voz', icon: 'Volume', description: 'De tu biblioteca de voz', keywords: 'voice audio biblioteca extracto' },
  { id: 'record', label: 'Grabar nota de voz', icon: 'Mic', description: 'Grabar con el micrófono', keywords: 'voice audio grabar micrófono' },
];

const UNTITLED = 'Sin título';

function normalizeSearch(value = '') {
  return String(value).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

function normalizeLinkUrl(raw: string) {
  const value = String(raw || '').trim();
  if (!value) return '';
  if (/^(https?:\/\/|mailto:|tel:)/i.test(value)) return value;
  return `https://${value}`;
}

/** Disparador "/consulta" justo antes del cursor (al inicio o tras un espacio). */
function findTrigger(editor: any) {
  const { selection } = editor;
  if (!selection || !editor.api.isCollapsed()) return null;
  const entry = editor.api.block();
  if (!entry || entry[0].type === 'code_block') return null;
  const { path, offset } = selection.anchor;
  let leaf: any;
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
  return { path, start, end: offset, query: match[2] as string, key: `${path.join('.')}:${start}` };
}

function isEmptyValue(editor: any) {
  const text = editor.api.string([]) as string;
  if (text.trim()) return false;
  return !editor.children.some((node: any) => node.type && !['p', 'h1', 'h2', 'h3'].includes(node.type));
}

/** Aplica un comando de la barra o del menú "/" (mismo vocabulario que la web). */
function runBlockCommand(editor: any, id: string) {
  if (id === 'p' || id === 'h1' || id === 'h2' || id === 'h3') setBlockType(editor, id);
  else if (id === 'ul') toggleBardoList(editor, 'disc');
  else if (id === 'ol') toggleBardoList(editor, 'decimal');
  else if (id === 'checklist') toggleChecklist(editor);
  else if (id === 'blockquote') setBlockType(editor, 'blockquote');
  else if (id === 'callout') insertBlock(editor, { type: 'callout', children: [{ text: 'Escribe una nota…' }] });
  else if (id === 'code_block') setBlockType(editor, 'code_block');
  else if (id === 'table') insertDefaultTable(editor);
  else if (id === 'hr') editor.tf.insertNodes([{ type: 'hr', children: [{ text: '' }] }, { type: 'p', children: [{ text: '' }] }], { select: true });
  else if (id === 'spoiler') {
    insertBlock(editor, {
      type: 'toggle',
      summary: 'Detalles',
      children: [{ type: 'p', children: [{ text: 'Escribe contenido oculto…' }] }],
    });
  }
}

function SlashMenu({
  voice,
  bottomInset,
  onVoice,
}: {
  voice: { pick: boolean; record: boolean };
  bottomInset: number;
  onVoice: (action: VoiceAction) => void;
}) {
  const editor = useEditorRef() as any;
  const triggerKey = useEditorSelector((ed: any) => {
    const trigger = findTrigger(ed);
    return trigger ? `${trigger.key}|${trigger.query}` : '';
  }, []);
  const [dismissedKey, setDismissedKey] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [coords, setCoords] = useState({ top: 8, left: 8, height: 320 });
  const menuRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);

  const trigger = triggerKey ? findTrigger(editor) : null;
  const query = trigger?.query || '';
  const isOpen = Boolean(trigger) && dismissedKey !== trigger?.key;

  const items = useMemo(() => {
    const q = normalizeSearch(query);
    const all = [...SLASH_ITEMS, ...VOICE_ITEMS.filter(item => voice[item.id as VoiceAction])];
    if (!q) return all;
    return all.filter(item =>
      normalizeSearch(item.label).includes(q)
      || normalizeSearch(item.description).includes(q)
      || normalizeSearch(item.keywords).includes(q)
      || item.id.includes(q));
  }, [query, voice]);

  const [selectionFor, setSelectionFor] = useState({ query, triggerKey });
  if (query !== selectionFor.query || triggerKey !== selectionFor.triggerKey) {
    setSelectionFor({ query, triggerKey });
    setSelectedIndex(0);
    if (!triggerKey) setDismissedKey('');
  }

  const visible = isOpen && items.length > 0;

  const handleSelect = useCallback((id: string) => {
    const current = findTrigger(editor);
    editor.tf.focus();
    if (current) {
      // Borrar solo "/consulta", nunca otro texto.
      const range = { anchor: { path: current.path, offset: current.start }, focus: { path: current.path, offset: current.end } };
      if (editor.api.string(range) === `/${current.query}`) editor.tf.delete({ at: range });
    }
    if (id === 'pick' || id === 'record') onVoice(id);
    else runBlockCommand(editor, id);
    setDismissedKey('');
  }, [editor, onVoice]);

  // Junto al cursor, dentro del área visible sobre el teclado y la barra.
  useLayoutEffect(() => {
    if (!visible) return undefined;
    function place() {
      const selection = window.getSelection();
      if (!selection?.rangeCount) return;
      const rect = selection.getRangeAt(0).getBoundingClientRect();
      const viewport = window.visualViewport;
      const viewTop = viewport?.offsetTop ?? 0;
      const viewHeight = (viewport?.height ?? window.innerHeight) - bottomInset;
      const gap = 8;
      const below = viewTop + viewHeight - rect.bottom - gap * 2;
      const above = rect.top - viewTop - gap * 2;
      const contentHeight = Math.min(320, scrollRef.current?.scrollHeight || 320);
      const flip = below < Math.min(contentHeight, 180) && above > below;
      const height = Math.max(120, Math.min(contentHeight, flip ? above : below));
      const top = Math.max(viewTop + gap, flip ? rect.top - gap - height : rect.bottom + gap);
      const width = menuRef.current?.offsetWidth || 288;
      const left = Math.max(gap, Math.min(rect.left, window.innerWidth - width - gap));
      setCoords(prev => (prev.top === top && prev.left === left && prev.height === height ? prev : { top, left, height }));
    }
    place();
    window.visualViewport?.addEventListener('resize', place);
    window.visualViewport?.addEventListener('scroll', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.visualViewport?.removeEventListener('resize', place);
      window.visualViewport?.removeEventListener('scroll', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [visible, triggerKey, bottomInset]);

  // Teclado físico (iPad / teclado Bluetooth): flechas, Enter, Escape.
  useEffect(() => {
    if (!visible) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setSelectedIndex(prev => (prev + 1) % Math.max(1, items.length));
      } else if (event.key === 'ArrowUp') {
        event.preventDefault();
        setSelectedIndex(prev => (prev - 1 + items.length) % Math.max(1, items.length));
      } else if (event.key === 'Enter' || event.key === 'Tab') {
        if (!items[selectedIndex]) return;
        event.preventDefault();
        event.stopPropagation();
        handleSelect(items[selectedIndex].id);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        setDismissedKey(findTrigger(editor)?.key || '');
      }
    };
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [editor, handleSelect, items, selectedIndex, visible]);

  useEffect(() => {
    if (!visible) return undefined;
    const onPointerDown = (event: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setDismissedKey(findTrigger(editor)?.key || '');
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [editor, visible]);

  if (!visible) return null;
  return (
    <div
      ref={menuRef}
      className="slash-menu"
      role="listbox"
      aria-label="Insertar bloque"
      style={{ top: coords.top, left: coords.left }}
      onMouseDown={event => event.preventDefault()}
    >
      <div ref={scrollRef} className="slash-menu-scroll" style={{ maxHeight: coords.height }}>
        {items.map((item, index) => (
          <button
            key={item.id}
            type="button"
            role="option"
            aria-selected={index === selectedIndex}
            tabIndex={-1}
            className="slash-item"
            onMouseDown={event => event.preventDefault()}
            onClick={() => handleSelect(item.id)}
          >
            <span className="slash-item-icon"><DomIcon name={item.icon} size={14} /></span>
            <span className="slash-item-text">
              <span className="slash-item-label">{item.label}</span>
              <span className="slash-item-description">{item.description}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Publica el estado de la barra (marcas, bloque, tabla, historial) al cambiar. */
function UiStateReporter({ onUiState, focus }: { onUiState: PlateEditorProps['onUiState']; focus: { body: boolean; any: boolean } }) {
  const key = useEditorSelector((ed: any) => {
    let marks: Record<string, boolean> = {};
    let block = 'p';
    let inTable = false;
    let inList = false;
    let inLink = false;
    try {
      marks = ed.selection ? ed.api.marks() || {} : {};
      block = currentBlockKind(ed);
      inTable = isInTable(ed);
      const entry = ed.selection ? ed.api.block() : null;
      inList = Boolean(entry && (entry[0].listStyleType || entry[0].type === 'action_item'));
      inLink = Boolean(ed.selection && ed.api.above({ match: (n: any) => n.type === 'a' }));
    } catch {
      // Selección inválida durante una operación: se recalcula en la siguiente.
    }
    return JSON.stringify([
      Boolean(marks.bold), Boolean(marks.italic), Boolean(marks.underline), Boolean(marks.strikethrough), Boolean(marks.code),
      block, inTable, inList, inLink, Boolean(ed.history?.undos?.length), Boolean(ed.history?.redos?.length),
    ]);
  }, []);
  const lastSent = useRef('');
  useEffect(() => {
    const full = `${key}|${focus.body}|${focus.any}`;
    if (full === lastSent.current) return;
    lastSent.current = full;
    const [bold, italic, underline, strikethrough, code, block, inTable, inList, inLink, canUndo, canRedo] = JSON.parse(key);
    void onUiState({
      marks: { bold, italic, underline, strikethrough, code },
      block,
      inTable,
      inList,
      inLink,
      canUndo,
      canRedo,
      bodyFocused: focus.body,
      anyFocused: focus.any,
    });
  }, [focus.any, focus.body, key, onUiState]);
  return null;
}

function autoSize(input: HTMLTextAreaElement | null) {
  if (!input) return;
  input.style.height = 'auto';
  input.style.height = `${input.scrollHeight}px`;
}

function singleLinePaste(event: React.ClipboardEvent<HTMLTextAreaElement>, apply: (next: string) => void) {
  event.preventDefault();
  const text = flattenPastedTitle(event.clipboardData.getData('text/plain'));
  const input = event.currentTarget;
  const start = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? start;
  apply(input.value.slice(0, start) + text + input.value.slice(end));
  requestAnimationFrame(() => input.setSelectionRange(start + text.length, start + text.length));
}

export default function PlateEditorDom({ ref, payload, ...props }: PlateEditorProps) {
  const { colors, scheme, bottomInset, voice, onUiState } = props;
  const { init, meta, notice } = useMemo(() => JSON.parse(decodeURIComponent(payload)) as {
    init: EditorInit;
    meta: EditorMeta;
    notice: EditorNotice | null;
  }, [payload]);
  const readOnly = init.readOnly;

  // El editor se crea una vez por montaje: la pantalla nativa remonta el DOM
  // component (key) al abrir otro documento o una revisión nueva.
  const [editor] = useState<BardoEditorInstance>(() => createBardoEditor(plateValueFromMarkdown(init.body, init.title)));
  const [title, setTitle] = useState(init.title === UNTITLED ? '' : init.title);
  const [description, setDescription] = useState(init.description);
  const [focus, setFocus] = useState({ body: false, any: false });

  const titleRef = useRef(title);
  const descriptionRef = useRef(description);
  const titleInputRef = useRef<HTMLTextAreaElement>(null);
  const descriptionInputRef = useRef<HTMLTextAreaElement>(null);
  const shellRef = useRef<HTMLElement>(null);
  const dirtyRef = useRef(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const journalTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const callbacks = useRef(props);
  const linkContext = useRef<{ selection: any; entry: any; isCollapsed: boolean } | null>(null);
  const voicePoints = useRef<Partial<Record<VoiceAction, any>>>({});
  const bottomInsetRef = useRef(bottomInset);

  useEffect(() => {
    callbacks.current = props;
    bottomInsetRef.current = bottomInset;
  });

  const currentSnapshot = useCallback((): EditorSnapshot => {
    const { markdown } = serializePlateValue(editor.children as unknown[]);
    const nextTitle = titleRef.current.trim();
    const nextDescription = descriptionRef.current.trim();
    return {
      title: nextTitle,
      description: nextDescription,
      body: markdown,
      updatedAt: new Date().toISOString(),
      empty: !nextTitle && !nextDescription && isEmptyValue(editor),
    };
  }, [editor]);

  const setDirty = useCallback((dirty: boolean) => {
    if (dirtyRef.current === dirty) return;
    dirtyRef.current = dirty;
    void callbacks.current.onDirty(dirty);
  }, []);

  const emit = useCallback((reason: SnapshotReason, requestId: string | null) => {
    // La copia de seguridad de 250 ms no debe cancelar el autoguardado de 1,5 s.
    if (reason !== 'journal') {
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = null;
    }
    if (reason !== 'journal' && journalTimer.current) {
      clearTimeout(journalTimer.current);
      journalTimer.current = null;
    }
    let snapshot: EditorSnapshot;
    try {
      snapshot = currentSnapshot();
    } catch (error) {
      console.warn('Bardo Docs: no se pudo leer el documento', error);
      return;
    }
    const changed = dirtyRef.current;
    if (reason !== 'journal') setDirty(false);
    void callbacks.current.onSnapshot(reason, requestId, snapshot, changed);
  }, [currentSnapshot, setDirty]);

  const markDirty = useCallback(() => {
    if (readOnly) return;
    setDirty(true);
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => emit('autosave', null), AUTOSAVE_DELAY_MS);
    if (!journalTimer.current) {
      journalTimer.current = setTimeout(() => {
        journalTimer.current = null;
        if (dirtyRef.current) emit('journal', null);
      }, JOURNAL_DELAY_MS);
    }
  }, [emit, readOnly, setDirty]);

  useEffect(() => () => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    if (journalTimer.current) clearTimeout(journalTimer.current);
    // Al desmontar (otro documento, salir): último guardado si quedó algo.
    if (dirtyRef.current) emit('autosave', null);
  }, [emit]);

  // Al ocultar la app (iOS puede cerrar el WebView en segundo plano).
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden' && dirtyRef.current) emit('autosave', null);
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onHide);
    return () => {
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onHide);
    };
  }, [emit]);

  useLayoutEffect(() => {
    autoSize(titleInputRef.current);
    autoSize(descriptionInputRef.current);
  }, [title, description]);

  useEffect(() => {
    void callbacks.current.onReady();
    if (init.autoFocusTitle && !readOnly) titleInputRef.current?.focus();
    // Solo al montar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Foco: la barra nativa solo actúa sobre el cuerpo.
  useEffect(() => {
    const update = () => {
      const active = document.activeElement;
      const body = Boolean(active && (active as HTMLElement).closest?.('.editable-body'));
      const any = Boolean(active && active !== document.body);
      setFocus(prev => (prev.body === body && prev.any === any ? prev : { body, any }));
    };
    const deferred = () => setTimeout(update, 0);
    document.addEventListener('focusin', update);
    document.addEventListener('focusout', deferred);
    return () => {
      document.removeEventListener('focusin', update);
      document.removeEventListener('focusout', deferred);
    };
  }, []);

  // Mantener el cursor visible sobre la barra nativa y el teclado.
  useEffect(() => {
    let frame = 0;
    const keepCaretVisible = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const selection = window.getSelection();
        if (!selection?.rangeCount || !shellRef.current?.contains(selection.anchorNode)) return;
        const rect = selection.getRangeAt(0).getBoundingClientRect();
        if (!rect.height && !rect.top) return;
        const viewport = window.visualViewport;
        const top = viewport?.offsetTop ?? 0;
        const bottom = top + (viewport?.height ?? window.innerHeight) - bottomInsetRef.current - 16;
        if (rect.bottom > bottom) window.scrollBy({ top: rect.bottom - bottom, behavior: 'instant' as ScrollBehavior });
        else if (rect.top < top + 8) window.scrollBy({ top: rect.top - top - 8, behavior: 'instant' as ScrollBehavior });
      });
    };
    document.addEventListener('selectionchange', keepCaretVisible);
    window.visualViewport?.addEventListener('resize', keepCaretVisible);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('selectionchange', keepCaretVisible);
      window.visualViewport?.removeEventListener('resize', keepCaretVisible);
    };
  }, []);

  const insertVoiceNote = useCallback((note: { id: string; name?: string }, position?: any) => {
    if (readOnly || !isVoiceNoteId(note?.id)) return;
    const node = voiceNoteNode(note.id, note.name);
    const ed = editor as any;
    if (position) {
      try {
        ed.tf.select(position);
      } catch {
        // La posición ya no existe: se inserta en el cursor actual.
      }
    }
    const cursor = ed.selection?.focus;
    const currentIndex = cursor?.path[0];
    const current = currentIndex === undefined ? undefined : ed.children[currentIndex];
    let index = current ? currentIndex + 1 : ed.children.length;
    ed.tf.withoutNormalizing(() => {
      // Párrafo normal: se parte en el cursor. En listas, tablas u otros
      // bloques estructurados la nota va debajo, sin romperlos.
      if (current?.type === 'p' && !current.listStyleType && ed.api.isCollapsed()) {
        if (ed.api.isStart(cursor, [currentIndex])) index = currentIndex;
        else if (!ed.api.isEnd(cursor, [currentIndex])) ed.tf.splitNodes({ at: cursor, match: (n: any) => n === current });
      }
      const next = ed.children[index];
      ed.tf.insertNodes(node, { at: [index] });
      if (!next || ed.api.isVoid(next)) ed.tf.insertNodes({ type: 'p', children: [{ text: '' }] }, { at: [index + 1] });
      ed.tf.select(ed.api.start([index + 1]));
    });
    ed.tf.focus();
    markDirty();
  }, [editor, markDirty, readOnly]);

  const startVoice = useCallback((action: VoiceAction) => {
    const ed = editor as any;
    ed.tf.focus();
    const cursor = ed.selection?.focus || ed.api.end([]);
    voicePoints.current[action]?.unref();
    voicePoints.current[action] = ed.api.pointRef(cursor, { affinity: 'backward' });
    void callbacks.current.onVoiceCommand(action);
  }, [editor]);

  const openLink = useCallback(() => {
    const ed = editor as any;
    const selection = ed.selection;
    const isCollapsed = !selection || ed.api.isCollapsed();
    const entry = selection ? ed.api.above({ match: (n: any) => n.type === 'a' }) : null;
    linkContext.current = { selection, entry, isCollapsed };
    void callbacks.current.onLinkRequest({ isCollapsed, initialUrl: entry?.[0]?.url || '', isEditing: Boolean(entry) });
  }, [editor]);

  const restoreLinkSelection = useCallback(() => {
    const ed = editor as any;
    const context = linkContext.current;
    ed.tf.focus();
    if (context?.selection) {
      try {
        ed.tf.select(context.selection);
      } catch {
        // La selección cambió mientras el diálogo estaba abierto.
      }
    }
  }, [editor]);

  const runCommand = useCallback((command: EditorCommand) => {
    const ed = editor as any;
    if (command === 'dismissKeyboard') {
      (document.activeElement as HTMLElement | null)?.blur?.();
      window.getSelection()?.removeAllRanges();
      return;
    }
    if (command === 'copyAll') {
      const { html } = serializePlateValue(ed.children);
      void callbacks.current.onCopyText(plainTextFromHtml(html));
      return;
    }
    if (readOnly) return;
    if (command === 'focusBody') {
      ed.tf.focus({ edge: 'end' });
      return;
    }
    if (command === 'link') {
      openLink();
      return;
    }
    if (command === 'undo') ed.undo();
    else if (command === 'redo') ed.redo();
    else if (command === 'bold' || command === 'italic' || command === 'underline' || command === 'strikethrough' || command === 'code') {
      ed.tf.focus();
      ed.tf.toggleMark(command);
    } else if (command.startsWith('block:')) {
      setBlockType(ed, command.slice(6));
    } else if (command === 'blockquote') toggleBlockquote(ed);
    else if (command.startsWith('table:')) runTableAction(ed, command.slice(6));
    else if (command === 'indent') indentBlock(ed, 1);
    else if (command === 'outdent') indentBlock(ed, -1);
    else if (command === 'removeFormat') {
      ed.tf.focus();
      ['bold', 'italic', 'underline', 'strikethrough', 'code'].forEach(mark => ed.tf.removeMarks([mark]));
      void callbacks.current.onToast('Formato limpiado');
    } else runBlockCommand(ed, command);
    markDirty();
  }, [editor, markDirty, openLink, readOnly]);

  useDOMImperativeHandle(
    ref as Ref<PlateEditorRef>,
    () => ({
      command: (command: unknown) => runCommand(command as EditorCommand),
      flush: (requestId: unknown) => emit('flush', typeof requestId === 'string' ? requestId : null),
      applyLink: (rawUrl: unknown) => {
        const url = normalizeLinkUrl(String(rawUrl || ''));
        const context = linkContext.current;
        if (!url || !context) return;
        const ed = editor as any;
        restoreLinkSelection();
        if (context.entry) ed.tf.setNodes({ url }, { at: context.entry[1] });
        else if (context.isCollapsed) ed.tf.insertNodes({ type: 'a', url, target: '_blank', children: [{ text: url }] });
        else ed.tf.wrapNodes({ type: 'a', url, target: '_blank', children: [] }, { split: true });
        linkContext.current = null;
        markDirty();
      },
      removeLink: () => {
        const context = linkContext.current;
        if (!context?.entry) return;
        restoreLinkSelection();
        (editor as any).tf.unwrapNodes({ at: context.entry[1], match: (n: any) => n.type === 'a' });
        linkContext.current = null;
        markDirty();
      },
      insertVoiceNote: (id: unknown, name: unknown, action: unknown) => {
        const key = action === 'record' ? 'record' : action === 'pick' ? 'pick' : null;
        const point = key ? voicePoints.current[key] : null;
        const position = point?.unref?.() ?? undefined;
        if (key) delete voicePoints.current[key];
        insertVoiceNote({ id: String(id), name: typeof name === 'string' ? name : undefined }, position);
      },
      cancelVoice: (action: unknown) => {
        const key = action === 'record' ? 'record' : 'pick';
        voicePoints.current[key]?.unref();
        delete voicePoints.current[key];
      },
      renameVoiceNote: (id: unknown, name: unknown) => {
        (editor as any).tf.setNodes({ noteName: String(name) }, {
          at: [],
          match: (node: any) => node.type === 'voice_note' && node.noteId === id && node.noteName === 'Nota de voz',
        });
      },
    }),
    [editor, emit, insertVoiceNote, markDirty, restoreLinkSelection, runCommand],
  );

  const onBodyPaste = (event: React.ClipboardEvent) => {
    if (readOnly || !voice.pick) return false;
    const id = voiceNoteIdFromClipboard(event.clipboardData?.getData('text/plain'));
    if (!id) return false;
    event.preventDefault();
    insertVoiceNote({ id });
    return true;
  };

  const css = `${FONT_FACES_CSS}\n${colorVariables(colors, scheme)}\n${EDITOR_CSS}\n:root{--toolbar-space:${Math.max(0, bottomInset)}px;}`;

  return (
    <>
      <style>{css}</style>
      <Plate
        editor={editor as never}
        readOnly={readOnly}
        onChange={({ editor: changed }: { editor: any }) => {
          const ops = changed?.operations || [];
          if (ops.length && ops.every((op: any) => op.type === 'set_selection')) return;
          markDirty();
        }}
      >
        <PlateContainer>
          <article ref={shellRef} className="document-shell editor-shell">
            <header className="doc-intro">
              <div className="doc-meta">
                <span className="doc-badge">{meta.badge}</span>
                {meta.edited ? <span>{meta.edited}</span> : null}
              </div>
              <textarea
                ref={titleInputRef}
                className="doc-title"
                aria-label="Título"
                rows={1}
                value={title}
                readOnly={readOnly}
                placeholder={UNTITLED}
                enterKeyHint="next"
                onChange={event => {
                  titleRef.current = event.target.value;
                  setTitle(event.target.value);
                  markDirty();
                }}
                onKeyDown={event => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    descriptionInputRef.current?.focus();
                  }
                }}
                onPaste={event => singleLinePaste(event, next => {
                  titleRef.current = next;
                  setTitle(next);
                  markDirty();
                })}
              />
              <textarea
                ref={descriptionInputRef}
                className="doc-description"
                aria-label="Descripción"
                rows={1}
                value={description}
                readOnly={readOnly}
                placeholder="Agrega una descripción…"
                enterKeyHint="next"
                onChange={event => {
                  descriptionRef.current = event.target.value;
                  setDescription(event.target.value);
                  markDirty();
                }}
                onKeyDown={event => {
                  if (event.key === 'Enter') {
                    event.preventDefault();
                    (editor as any).tf.focus();
                  }
                }}
                onPaste={event => singleLinePaste(event, next => {
                  descriptionRef.current = next;
                  setDescription(next);
                  markDirty();
                })}
              />
            </header>

            {notice ? (
              <div className="notice" data-tone={notice.tone} role={notice.tone === 'error' ? 'alert' : 'status'}>
                {notice.text}
              </div>
            ) : null}

            <PlateContent
              className="doc-body editable-body"
              role="textbox"
              aria-label="Contenido del documento"
              aria-multiline="true"
              placeholder="Escribe o usa / para insertar un bloque…"
              autoCapitalize="sentences"
              autoCorrect="on"
              spellCheck
              onCompositionStartCapture={event => {
                if (readOnly || editor.selection || event.target !== event.currentTarget) return;
                const root = event.currentTarget;
                const selection = root.ownerDocument.getSelection();
                if (!selection?.rangeCount || !root.contains(selection.anchorNode) || !root.contains(selection.focusNode)) return;
                const range = editor.api.toSlateRange(selection, { exactMatch: false, suppressThrow: true });
                if (range) editor.tf.select(range);
              }}
              onPaste={onBodyPaste as never}
            />

            {!readOnly ? <SlashMenu voice={voice} bottomInset={bottomInset} onVoice={startVoice} /> : null}
            <UiStateReporter onUiState={onUiState} focus={focus} />
          </article>
        </PlateContainer>
      </Plate>
    </>
  );
}
