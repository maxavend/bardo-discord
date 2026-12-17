// Modelo del lector nativo: Markdown del servidor → HTML canónico de Bardo
// (`markdownToHtml`, el mismo de la web) → bloques para pintar con RN.
// Replica `sanitizedDocument` + `prepareReader` de App.jsx:154-238:
// - allowlist de etiquetas (las demás se desenvuelven y queda su texto),
// - enlaces solo http(s), mailto y tel (se normaliza «www…» a https://),
// - tareas `ul.checklist > li` numeradas en orden del documento,
// - índice «En este documento» con ≥3 encabezados h1-h3 con texto que no estén
//   dentro de un desplegable, una cita o una tabla.
import { markdownToHtml } from '@bardo/shared/editor/bardo-markdown.js';
import { isVoiceNoteId, voiceNoteName } from '@bardo/shared/voice/document-voice-reference.js';

import { hasClass, parseHtml, textContent, type HtmlElement, type HtmlNode } from './html-tree';

export interface Marks {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  code?: boolean;
  kbd?: boolean;
}

export type Inline =
  | { type: 'text'; text: string; marks: Marks; href?: string }
  | { type: 'br' };

export interface ListItem {
  inlines: Inline[];
  /** Listas anidadas dentro del ítem. */
  children: ListBlock[];
  /** Solo tareas: hecha o pendiente. */
  done?: boolean;
  /** Índice de la tarea en el documento (orden de `ul.checklist > li`). */
  checkIndex?: number;
}

export interface ListBlock {
  type: 'list';
  ordered: boolean;
  checklist: boolean;
  start: number;
  items: ListItem[];
}

export type Block =
  | { type: 'paragraph'; inlines: Inline[] }
  | { type: 'heading'; level: 1 | 2 | 3; inlines: Inline[]; text: string; section?: number }
  | { type: 'blockquote'; blocks: Block[] }
  | { type: 'callout'; inlines: Inline[] }
  | { type: 'hr' }
  | { type: 'code'; text: string; language: string | null }
  | ListBlock
  | { type: 'spoiler'; summary: string; blocks: Block[] }
  | { type: 'table'; head: Inline[][] | null; rows: Inline[][][] }
  | { type: 'voice'; id: string; name: string };

export interface ReaderSection {
  label: string;
  level: number;
}

export interface ReaderModel {
  blocks: Block[];
  sections: ReaderSection[];
  checklistCount: number;
}

const SAFE_URL_RE = /^(https?:\/\/|mailto:|tel:)/i;

/** normalizeUrl de App.jsx: vacío → '', con esquema → tal cual, si no https://. */
export function normalizeUrl(raw: string): string {
  const value = String(raw || '').trim();
  if (!value) return '';
  if (SAFE_URL_RE.test(value)) return value;
  return `https://${value}`;
}

function safeHref(raw: string | undefined): string | undefined {
  const href = normalizeUrl(raw || '');
  return href && SAFE_URL_RE.test(href) ? href : undefined;
}

const INLINE_MARKS: Record<string, keyof Marks> = {
  strong: 'bold',
  b: 'bold',
  em: 'italic',
  i: 'italic',
  u: 'underline',
  s: 'strike',
  del: 'strike',
  code: 'code',
  kbd: 'kbd',
};

const BLOCK_TAGS = new Set([
  'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'ul', 'ol', 'li', 'hr', 'table', 'thead', 'tbody', 'tr',
  'th', 'td', 'details', 'summary', 'div', 'bardo-voice-note',
]);

function pushText(out: Inline[], text: string, marks: Marks, href?: string) {
  if (!text) return;
  const last = out[out.length - 1];
  if (last?.type === 'text' && last.href === href && sameMarks(last.marks, marks)) {
    last.text += text;
    return;
  }
  out.push({ type: 'text', text, marks: { ...marks }, ...(href ? { href } : {}) });
}

function sameMarks(a: Marks, b: Marks) {
  return Boolean(a.bold) === Boolean(b.bold)
    && Boolean(a.italic) === Boolean(b.italic)
    && Boolean(a.underline) === Boolean(b.underline)
    && Boolean(a.strike) === Boolean(b.strike)
    && Boolean(a.code) === Boolean(b.code)
    && Boolean(a.kbd) === Boolean(b.kbd);
}

/** Contenido inline de un nodo. Las listas anidadas se omiten (las toma el ítem). */
function collectInlines(nodes: HtmlNode[], marks: Marks = {}, href?: string, out: Inline[] = []): Inline[] {
  for (const node of nodes) {
    if (node.kind === 'text') {
      pushText(out, node.text.replace(/\s*\n\s*/g, ' '), marks, href);
      continue;
    }
    const tag = node.tag;
    if (tag === 'br') {
      out.push({ type: 'br' });
      continue;
    }
    if (tag === 'ul' || tag === 'ol') continue;
    if (tag === 'button') continue;
    const mark = INLINE_MARKS[tag];
    if (mark) {
      collectInlines(node.children, { ...marks, [mark]: true }, href, out);
      continue;
    }
    if (tag === 'a') {
      collectInlines(node.children, marks, safeHref(node.attrs.href), out);
      continue;
    }
    if (tag === 'bardo-voice-note') {
      pushText(out, voiceNoteName(textContent(node)), marks, href);
      continue;
    }
    // Etiqueta no permitida o de bloque dentro de un inline: se desenvuelve.
    collectInlines(node.children, marks, href, out);
  }
  return out;
}

function trimInlines(inlines: Inline[]): Inline[] {
  const out = inlines.slice();
  while (out.length && out[out.length - 1].type === 'br') out.pop();
  const first = out[0];
  if (first?.type === 'text') {
    const text = first.text.replace(/^\s+/, '');
    if (text) out[0] = { ...first, text };
    else out.shift();
  }
  const last = out[out.length - 1];
  if (last?.type === 'text') {
    const text = last.text.replace(/\s+$/, '');
    if (text) out[out.length - 1] = { ...last, text };
    else out.pop();
  }
  return out;
}

export function inlinesText(inlines: Inline[]): string {
  return inlines.map(item => (item.type === 'br' ? '\n' : item.text)).join('');
}

interface BuildState {
  checklistIndex: number;
}

function isBlockElement(node: HtmlNode): node is HtmlElement {
  return node.kind === 'element' && BLOCK_TAGS.has(node.tag);
}

function buildList(node: HtmlElement, state: BuildState): ListBlock {
  const ordered = node.tag === 'ol';
  const checklist = !ordered && hasClass(node, 'checklist');
  const startAttr = node.attrs.start;
  const start = ordered && startAttr && /^\d{1,9}$/.test(startAttr) ? Number(startAttr) : 1;
  const items: ListItem[] = [];
  for (const child of node.children) {
    if (child.kind !== 'element' || child.tag !== 'li') continue;
    const item: ListItem = { inlines: [], children: [] };
    if (checklist) {
      item.done = hasClass(child, 'done');
      item.checkIndex = state.checklistIndex;
      state.checklistIndex += 1;
    }
    // Inline primero (en orden), luego las listas anidadas: así se numeran las
    // tareas igual que `querySelectorAll('ul.checklist > li')` (orden del documento).
    const inlineNodes: HtmlNode[] = [];
    const nested: HtmlElement[] = [];
    for (const part of child.children) {
      if (part.kind === 'element' && (part.tag === 'ul' || part.tag === 'ol')) nested.push(part);
      else if (part.kind === 'element' && part.tag === 'p') inlineNodes.push(...part.children, { kind: 'element', tag: 'br', attrs: {}, children: [] });
      else inlineNodes.push(part);
    }
    item.inlines = trimInlines(collectInlines(inlineNodes));
    items.push(item);
    // Las tareas anidadas van después de su padre en el orden del documento.
    for (const list of nested) item.children.push(buildList(list, state));
  }
  return { type: 'list', ordered, checklist, start, items };
}

function buildTable(node: HtmlElement): Block {
  let head: Inline[][] | null = null;
  const rows: Inline[][][] = [];
  const visitRow = (row: HtmlElement, inHead: boolean) => {
    const cells = row.children.filter((cell): cell is HtmlElement => cell.kind === 'element' && (cell.tag === 'td' || cell.tag === 'th'));
    const values = cells.map(cell => trimInlines(collectInlines(cell.children)));
    if (inHead && !head) head = values;
    else rows.push(values);
  };
  const visit = (parent: HtmlElement, inHead: boolean) => {
    for (const child of parent.children) {
      if (child.kind !== 'element') continue;
      if (child.tag === 'thead') visit(child, true);
      else if (child.tag === 'tbody' || child.tag === 'tfoot') visit(child, false);
      else if (child.tag === 'tr') visitRow(child, inHead);
    }
  };
  visit(node, false);
  return { type: 'table', head, rows };
}

function buildBlocks(nodes: HtmlNode[], state: BuildState, context: { nested: boolean }): Block[] {
  const blocks: Block[] = [];
  let loose: HtmlNode[] = [];
  const flushLoose = () => {
    const inlines = trimInlines(collectInlines(loose));
    loose = [];
    if (inlines.length) blocks.push({ type: 'paragraph', inlines });
  };

  for (const item of nodes) {
    if (!isBlockElement(item)) {
      const node = item as HtmlNode;
      if (node.kind === 'text' && !node.text.trim() && !loose.length) continue;
      if (node.kind === 'element' && !INLINE_MARKS[node.tag] && node.tag !== 'a' && node.tag !== 'br' && node.tag !== 'span') {
        // Contenedor no permitido: se desenvuelve.
        flushLoose();
        blocks.push(...buildBlocks(node.children, state, context));
        continue;
      }
      loose.push(node);
      continue;
    }
    const node = item;
    flushLoose();
    switch (node.tag) {
      case 'p': {
        const inlines = trimInlines(collectInlines(node.children));
        blocks.push({ type: 'paragraph', inlines });
        break;
      }
      case 'h1':
      case 'h2':
      case 'h3':
      case 'h4':
      case 'h5':
      case 'h6': {
        const level = (node.tag === 'h1' ? 1 : node.tag === 'h2' ? 2 : 3) as 1 | 2 | 3;
        const inlines = trimInlines(collectInlines(node.children));
        // Solo h1-h3 son títulos permitidos; h4-h6 se leen como h3 (markdownToHtml ya los convierte).
        blocks.push({ type: 'heading', level, inlines, text: inlinesText(inlines).trim() });
        break;
      }
      case 'blockquote':
        blocks.push({ type: 'blockquote', blocks: buildBlocks(node.children, state, { nested: true }) });
        break;
      case 'hr':
        blocks.push({ type: 'hr' });
        break;
      case 'pre': {
        const code = node.children.find((child): child is HtmlElement => child.kind === 'element' && child.tag === 'code');
        const language = code ? /(?:^|\s)language-([\w+#.-]+)/.exec(code.attrs.class || '')?.[1] ?? null : null;
        blocks.push({ type: 'code', text: textContent(node).replace(/\n$/, ''), language });
        break;
      }
      case 'ul':
      case 'ol':
        blocks.push(buildList(node, state));
        break;
      case 'details': {
        const summaryNode = node.children.find((child): child is HtmlElement => child.kind === 'element' && child.tag === 'summary');
        const summary = (summaryNode ? textContent(summaryNode) : '').replace(/\s+/g, ' ').trim() || 'Detalles';
        const rest = node.children.filter(child => child !== summaryNode);
        blocks.push({ type: 'spoiler', summary, blocks: buildBlocks(rest, state, { nested: true }) });
        break;
      }
      case 'table':
        blocks.push(buildTable(node));
        break;
      case 'div': {
        if (hasClass(node, 'doc-callout')) {
          blocks.push({ type: 'callout', inlines: trimInlines(collectInlines(node.children)) });
        } else {
          blocks.push(...buildBlocks(node.children, state, context));
        }
        break;
      }
      case 'bardo-voice-note': {
        const id = node.attrs['data-note-id'] || '';
        const name = voiceNoteName(textContent(node));
        if (isVoiceNoteId(id)) blocks.push({ type: 'voice', id, name });
        else blocks.push({ type: 'paragraph', inlines: [{ type: 'text', text: name, marks: {} }] });
        break;
      }
      default:
        // li, tr, td… sueltos: su contenido como bloques.
        blocks.push(...buildBlocks(node.children, state, context));
    }
  }
  flushLoose();
  return blocks;
}

/** HTML canónico → modelo del lector. */
export function readerModelFromHtml(html: string): ReaderModel {
  const tree = parseHtml(html);
  const state: BuildState = { checklistIndex: 0 };
  const blocks = buildBlocks(tree.children, state, { nested: false });
  // Índice: encabezados de primer nivel (no dentro de desplegable, cita ni tabla).
  const headings = blocks.filter((block): block is Extract<Block, { type: 'heading' }> => block.type === 'heading' && Boolean(block.text));
  let sections: ReaderSection[] = [];
  if (headings.length >= 3) {
    sections = headings.map((heading, index) => {
      heading.section = index;
      return { label: heading.text, level: heading.level };
    });
  }
  return { blocks, sections, checklistCount: state.checklistIndex };
}

/** Markdown del servidor → modelo del lector (quita el «# Título» inicial como la web). */
export function readerModelFromMarkdown(markdown: string, title: string): ReaderModel {
  return readerModelFromHtml(markdownToHtml(markdown || '', title || ''));
}

/** ¿El cuerpo está vacío? (solo `<p><br></p>`). */
export function isEmptyModel(model: ReaderModel): boolean {
  return model.blocks.every(block => block.type === 'paragraph' && !inlinesText(block.inlines).trim());
}
