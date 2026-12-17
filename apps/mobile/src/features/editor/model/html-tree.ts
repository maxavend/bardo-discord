// Analizador mínimo de HTML para el lector nativo. Solo necesita entender el
// HTML canónico que produce `markdownToHtml` (activity-app/src/editor/
// bardo-markdown.js): etiquetas conocidas, atributos entre comillas dobles y
// las cinco entidades que escapa `escapeHtml`. No depende del DOM (Hermes no
// tiene DOMParser). Etiquetas desconocidas se conservan como nodos genéricos y
// el modelo del lector decide qué hacer con ellas (igual que el allowlist de
// `sanitizedDocument` en App.jsx: se desenvuelven y queda su texto).

export interface HtmlText {
  kind: 'text';
  text: string;
}

export interface HtmlElement {
  kind: 'element';
  tag: string;
  attrs: Record<string, string>;
  children: HtmlNode[];
}

export type HtmlNode = HtmlText | HtmlElement;

const VOID_TAGS = new Set(['br', 'hr', 'img', 'input', 'meta', 'link', 'wbr', 'col', 'area', 'base', 'source', 'embed']);

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
};

export function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return match;
      try {
        return String.fromCodePoint(code);
      } catch {
        return match;
      }
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });
}

const ATTR_RE = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;

function parseAttrs(source: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  ATTR_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = ATTR_RE.exec(source))) {
    const name = match[1].toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? '';
    attrs[name] = decodeEntities(value);
  }
  return attrs;
}

/** Convierte HTML en un árbol. Tolera etiquetas sin cerrar (las cierra al final). */
export function parseHtml(html: string): HtmlElement {
  const root: HtmlElement = { kind: 'element', tag: '#root', attrs: {}, children: [] };
  const stack: HtmlElement[] = [root];
  const source = String(html || '');
  let index = 0;

  const top = () => stack[stack.length - 1];
  const pushText = (raw: string) => {
    if (!raw) return;
    const text = decodeEntities(raw);
    const parent = top();
    const last = parent.children[parent.children.length - 1];
    if (last?.kind === 'text') last.text += text;
    else parent.children.push({ kind: 'text', text });
  };

  while (index < source.length) {
    const open = source.indexOf('<', index);
    if (open < 0) {
      pushText(source.slice(index));
      break;
    }
    if (open > index) pushText(source.slice(index, open));

    if (source.startsWith('<!--', open)) {
      const end = source.indexOf('-->', open + 4);
      index = end < 0 ? source.length : end + 3;
      continue;
    }

    const close = source.indexOf('>', open + 1);
    if (close < 0) {
      // «<» suelto: texto literal.
      pushText(source.slice(open));
      break;
    }
    const inner = source.slice(open + 1, close);

    if (inner.startsWith('/')) {
      const tag = inner.slice(1).trim().toLowerCase();
      // Cierra hasta la etiqueta correspondiente si está abierta; si no, se ignora.
      const at = stack.map(item => item.tag).lastIndexOf(tag);
      if (at > 0) stack.length = at;
      index = close + 1;
      continue;
    }
    if (inner.startsWith('!') || inner.startsWith('?')) {
      index = close + 1;
      continue;
    }

    const nameMatch = /^([a-zA-Z][\w-]*)/.exec(inner);
    if (!nameMatch) {
      pushText(source.slice(open, close + 1));
      index = close + 1;
      continue;
    }
    const tag = nameMatch[1].toLowerCase();
    const selfClosing = inner.endsWith('/');
    const attrs = parseAttrs(inner.slice(nameMatch[1].length, selfClosing ? -1 : undefined));
    const element: HtmlElement = { kind: 'element', tag, attrs, children: [] };
    top().children.push(element);
    if (!selfClosing && !VOID_TAGS.has(tag)) stack.push(element);
    index = close + 1;
  }
  return root;
}

export function hasClass(node: HtmlElement, name: string): boolean {
  return String(node.attrs.class || '').split(/\s+/).includes(name);
}

/** Texto plano de un nodo (como `textContent`). */
export function textContent(node: HtmlNode): string {
  if (node.kind === 'text') return node.text;
  return node.children.map(textContent).join('');
}
