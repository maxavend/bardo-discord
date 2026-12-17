// Contrato entre la pantalla nativa del editor y el DOM component de Plate.
// Solo tipos y constantes serializables: lo importan ambos lados.

export const AUTOSAVE_DELAY_MS = 1500;
export const JOURNAL_DELAY_MS = 250;

export type MarkName = 'bold' | 'italic' | 'underline' | 'strikethrough' | 'code';
export type BlockTypeId = 'p' | 'h1' | 'h2' | 'h3' | 'blockquote' | 'code_block';
export type TableActionId = 'row-below' | 'row-above' | 'column-right' | 'column-left' | 'delete-row' | 'delete-column' | 'delete-table';

export type EditorCommand =
  | 'undo'
  | 'redo'
  | MarkName
  | `block:${BlockTypeId}`
  | 'ul'
  | 'ol'
  | 'checklist'
  | 'blockquote'
  | 'callout'
  | 'spoiler'
  | 'hr'
  | 'table'
  | `table:${TableActionId}`
  | 'indent'
  | 'outdent'
  | 'link'
  | 'copyAll'
  | 'removeFormat'
  | 'dismissKeyboard'
  | 'focusBody';

/** Estado de la barra: marcas activas, tipo de bloque, tabla, historial. */
export interface EditorUiState {
  marks: Record<MarkName, boolean>;
  /** 'p' | 'h1'… | 'insertUnorderedList' | 'insertOrderedList' | 'checklist' | 'code_block'… */
  block: string;
  inTable: boolean;
  inList: boolean;
  inLink: boolean;
  canUndo: boolean;
  canRedo: boolean;
  /** El cuerpo (no el título) tiene el foco: la barra se habilita. */
  bodyFocused: boolean;
  /** Algún campo del editor tiene el foco (teclado visible). */
  anyFocused: boolean;
}

export const EMPTY_UI_STATE: EditorUiState = {
  marks: { bold: false, italic: false, underline: false, strikethrough: false, code: false },
  block: 'p',
  inTable: false,
  inList: false,
  inLink: false,
  canUndo: false,
  canRedo: false,
  bodyFocused: false,
  anyFocused: false,
};

export interface EditorInit {
  /** Cambia al abrir otro documento o una revisión nueva (remonta el editor). */
  key: string;
  title: string;
  description: string;
  /** Cuerpo en Markdown, sin «# Título». */
  body: string;
  readOnly: boolean;
  /** Pone el cursor en el título al abrir (documento nuevo). */
  autoFocusTitle: boolean;
}

export interface EditorSnapshot {
  title: string;
  description: string;
  /** Cuerpo en Markdown, sin «# Título». */
  body: string;
  updatedAt: string;
  /** Sin título, descripción ni texto (para descartar un borrador vacío). */
  empty: boolean;
}

export type SnapshotReason = 'autosave' | 'journal' | 'flush';

export interface LinkRequest {
  isCollapsed: boolean;
  initialUrl: string;
  isEditing: boolean;
}

export interface EditorMeta {
  badge: string;
  edited: string | null;
}

export interface EditorNotice {
  text: string;
  tone: 'error' | 'muted';
}

export type VoiceAction = 'pick' | 'record';
