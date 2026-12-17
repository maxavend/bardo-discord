// Texto plano de un documento («Copiar texto» y «Ver como texto»). La web lo
// saca del HTML con DOMParser (docs-text.js htmlToPlainText); Hermes no tiene
// DOMParser, así que aquí: Markdown → HTML con el mismo markdownToHtml de la
// web → árbol mínimo → el mismo recorrido de htmlToPlainText. El HTML de
// markdownToHtml es bien formado y de un conjunto fijo de etiquetas.
import { markdownToHtml } from '@bardo/shared/editor/bardo-markdown.js';

import { bodyMarkdown } from './format';
import type { DocSummary } from './types';

interface TextNode {
  type: 3;
  text: string;
}
interface ElementNode {
  type: 1;
  tag: string;
  attrs: Record<string, string>;
  children: HtmlNode[];
}
type HtmlNode = TextNode | ElementNode;

const VOID = new Set(['BR', 'HR', 'IMG', 'INPUT', 'META', 'LINK', 'COL', 'WBR', 'SOURCE']);
const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

function decodeEntities(value: string) {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*|#39);/gi, (whole, name: string) => {
    if (name[0] === '#') {
      const code = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

function parseAttrs(source: string) {
  const attrs: Record<string, string> = {};
  const re = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(source))) attrs[match[1].toLowerCase()] = decodeEntities(match[2] ?? match[3] ?? match[4] ?? '');
  return attrs;
}

/** Árbol del HTML (tolerante: cierra lo que quede abierto al final). */
export function parseHtml(html: string): HtmlNode[] {
  const root: ElementNode = { type: 1, tag: '#ROOT', attrs: {}, children: [] };
  const stack: ElementNode[] = [root];
  const re = /<!--[\s\S]*?-->|<\/([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)([^>]*?)(\/?)>|([^<]+)|</g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(String(html || '')))) {
    const top = stack[stack.length - 1];
    if (match[0].startsWith('<!--')) continue;
    if (match[1]) {
      const tag = match[1].toUpperCase();
      const at = stack.map(node => node.tag).lastIndexOf(tag);
      if (at > 0) stack.length = at;
    } else if (match[2]) {
      const tag = match[2].toUpperCase();
      const node: ElementNode = { type: 1, tag, attrs: parseAttrs(match[3] || ''), children: [] };
      top.children.push(node);
      if (!VOID.has(tag) && !match[4]) stack.push(node);
    } else {
      top.children.push({ type: 3, text: decodeEntities(match[5] ?? match[0]) });
    }
  }
  return root.children;
}

const hasClass = (node: ElementNode, name: string) => (node.attrs.class || '').split(/\s+/).includes(name);
const textContent = (node: HtmlNode): string => (node.type === 3 ? node.text : node.children.map(textContent).join(''));

function descendants(node: ElementNode, tag: string, out: ElementNode[] = []) {
  for (const child of node.children) {
    if (child.type !== 1) continue;
    if (child.tag === tag) out.push(child);
    descendants(child, tag, out);
  }
  return out;
}

const BLOCK_TAGS = new Set([
  'P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE', 'UL', 'OL',
  'LI', 'TABLE', 'TR', 'DETAILS', 'SUMMARY', 'HR', 'SECTION', 'ARTICLE',
]);

/** Port de docs-text.js htmlToPlainText sobre el árbol mínimo. */
export function nodesToPlainText(nodes: HtmlNode[]): string {
  const lines: string[] = [];
  let current = '';
  const pushLine = () => {
    lines.push(current.replace(/[ \t]+/g, ' ').trim());
    current = '';
  };
  const blankLine = () => {
    if (current.trim()) pushLine();
    if (lines.length && lines[lines.length - 1] !== '') lines.push('');
  };

  const walk = (node: HtmlNode, context: { depth?: number } = {}) => {
    if (node.type === 3) {
      current += node.text.replace(/\s*\n\s*/g, ' ');
      return;
    }
    const tag = node.tag;
    if (hasClass(node, 'check-control')) return;
    if (tag === 'BR') {
      pushLine();
      return;
    }
    if (tag === 'HR') {
      blankLine();
      lines.push('———');
      lines.push('');
      return;
    }
    if (tag === 'PRE') {
      blankLine();
      textContent(node).replace(/\n$/, '').split('\n').forEach(line => lines.push(line));
      lines.push('');
      return;
    }
    if (tag === 'UL' || tag === 'OL') {
      if (current.trim()) pushLine();
      const ordered = tag === 'OL';
      const checklist = hasClass(node, 'checklist');
      let number = Number(node.attrs.start) || 1;
      const depth = (context.depth ?? -1) + 1;
      node.children.forEach(child => {
        if (child.type !== 1) return;
        if (child.tag !== 'LI') {
          walk(child, { ...context, depth });
          return;
        }
        const marker = checklist ? (hasClass(child, 'done') ? '☑ ' : '☐ ') : ordered ? `${number++}. ` : '• ';
        current = `${'  '.repeat(depth)}${marker}`;
        child.children.forEach(grand => {
          if (grand.type === 1 && (grand.tag === 'UL' || grand.tag === 'OL') && current.trim()) pushLine();
          walk(grand, { ...context, depth });
        });
        if (current.trim()) pushLine();
      });
      if (depth === 0) lines.push('');
      return;
    }
    if (tag === 'TABLE') {
      blankLine();
      descendants(node, 'TR').forEach(tr => {
        const cells = tr.children
          .filter((cell): cell is ElementNode => cell.type === 1 && (cell.tag === 'TD' || cell.tag === 'TH'))
          .map(cell => nodesToPlainText(cell.children).replace(/\n+/g, ' ').trim());
        lines.push(cells.join(' | '));
      });
      lines.push('');
      return;
    }
    const isBlock = BLOCK_TAGS.has(tag);
    if (isBlock) blankLine();
    node.children.forEach(child => walk(child, context));
    if (isBlock) blankLine();
  };

  nodes.forEach(node => walk(node));
  if (current.trim()) pushLine();
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function htmlToPlainText(html = '') {
  return nodesToPlainText(parseHtml(html));
}

/** Texto plano del cuerpo Markdown de un documento. */
export function markdownToPlainText(markdown: string, title = '') {
  const body = bodyMarkdown(markdown, title);
  return body ? htmlToPlainText(markdownToHtml(body, '')) : '';
}

/** Texto completo para copiar: título, descripción y cuerpo (documentPlainText). */
export function documentPlainText(doc: Partial<DocSummary>) {
  const parts = [String(doc?.title || 'Sin título').trim()];
  if (String(doc?.description || '').trim()) parts.push(String(doc.description).trim());
  const body = markdownToPlainText(doc?.markdown || '', doc?.title || '');
  if (body) parts.push(body);
  return parts.join('\n\n');
}
