// Conversión Markdown ⇄ HTML ⇄ Plate dentro del WebView (usa DOMParser).
// Mismo saneado que sanitizedDocument() de activity-app/src/App.jsx y los mismos
// módulos compartidos que la web, así un documento guardado desde el iPhone es
// idéntico al guardado desde Discord.
import { htmlToMarkdown, markdownToHtml } from '@bardo/shared/editor/bardo-markdown.js';
import { htmlToPlateValue, plateValueToHtml } from '@bardo/shared/editor/bardo-editor-serialization.js';
import { isVoiceNoteId } from '@bardo/shared/voice/document-voice-reference.js';
export { flattenPastedTitle } from '@bardo/shared/docs-text.js';

const ALLOWED = new Set([
  'P', 'H1', 'H2', 'H3', 'STRONG', 'B', 'EM', 'I', 'U', 'S', 'DEL',
  'CODE', 'PRE', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'HR', 'A',
  'DETAILS', 'SUMMARY', 'DIV', 'TABLE', 'THEAD', 'TBODY', 'TR', 'TH', 'TD',
  'BR', 'SPAN', 'KBD',
]);
const CLASSES = new Set(['checklist', 'done', 'spoiler', 'doc-callout']);

function normalizeUrl(raw: string) {
  const value = String(raw || '').trim();
  if (!value) return '';
  if (/^(https?:\/\/|mailto:|tel:)/i.test(value)) return value;
  return `https://${value}`;
}

export function sanitizeRichHtml(html = ''): string {
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  Array.from(doc.body.querySelectorAll('*')).forEach(el => {
    if (el.tagName === 'BARDO-VOICE-NOTE') {
      const id = el.getAttribute('data-note-id');
      const name = (el.textContent || '').trim().slice(0, 120) || 'Nota de voz';
      if (isVoiceNoteId(id)) {
        const replacement = doc.createElement('bardo-voice-note');
        replacement.setAttribute('data-note-id', String(id));
        replacement.textContent = name;
        el.replaceWith(replacement);
      } else {
        el.replaceWith(doc.createTextNode(name));
      }
      return;
    }
    if (!ALLOWED.has(el.tagName)) {
      el.replaceWith(...Array.from(el.childNodes));
      return;
    }
    Array.from(el.attributes).forEach(attr => {
      if (attr.name === 'href' && el.tagName === 'A') return;
      if (attr.name === 'start' && el.tagName === 'OL' && /^\d{1,9}$/.test(attr.value)) return;
      if (attr.name === 'class') return;
      el.removeAttribute(attr.name);
    });
    if (el.hasAttribute('class')) {
      const keep = Array.from(el.classList).filter(c => CLASSES.has(c) || (el.tagName === 'CODE' && /^language-[\w+#.-]+$/.test(c)));
      if (keep.length) el.className = keep.join(' ');
      else el.removeAttribute('class');
    }
    if (el.tagName === 'A') {
      const href = normalizeUrl(el.getAttribute('href') || '');
      if (!href || !/^(https?:\/\/|mailto:|tel:)/i.test(href)) {
        el.removeAttribute('href');
      } else {
        el.setAttribute('href', href);
        el.setAttribute('target', '_blank');
        el.setAttribute('rel', 'noreferrer');
      }
    }
  });
  Array.from(doc.body.querySelectorAll('.check-control')).forEach(el => el.remove());
  return doc.body.innerHTML;
}

/** Cuerpo Markdown (sin «# Título») → valor inicial de Plate. */
export function plateValueFromMarkdown(body: string, title: string) {
  const html = body.trim() ? sanitizeRichHtml(markdownToHtml(body, title)) : '<p><br></p>';
  return htmlToPlateValue(html);
}

/** Valor de Plate → HTML saneado y Markdown del cuerpo (lo que guarda el servidor). */
export function serializePlateValue(value: unknown[]) {
  const html = sanitizeRichHtml(plateValueToHtml(value as object[]));
  return { html, markdown: htmlToMarkdown(html).trim() };
}

/** Texto plano para «Copiar texto» (mismo formato que la web). */
export { htmlToPlainText as plainTextFromHtml } from '@bardo/shared/docs-text.js';
