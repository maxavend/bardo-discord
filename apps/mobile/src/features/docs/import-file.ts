// «Subir archivo»: conversión local de un archivo a Markdown, con las mismas
// reglas y mensajes que production-import-normalizer.js. .md/.markdown/.txt se
// leen aquí (UTF-8 estricto y, si falla, Windows-1252). PDF y Word necesitan
// unpdf/mammoth/turndown, que corren en el importador del equipo editor (un DOM
// component): se registra con registerDocumentConverter().

export const MAX_LOCAL_UPLOAD_BYTES = 25 * 1024 * 1024;
export const MAX_IMPORTED_MARKDOWN_BYTES = 1_800_000;

/** Tipos del selector (UPLOAD_ACCEPT, App.jsx:718). */
export const UPLOAD_TYPES = [
  'text/markdown',
  'text/x-markdown',
  'text/plain',
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
];

export type ImportErrorCode = 'unsupported' | 'too_large' | 'empty' | 'no_text' | 'too_many_pages' | 'password' | 'unreadable';

export class ImportError extends Error {
  code: ImportErrorCode;
  userMessage: string;
  constructor(code: ImportErrorCode, userMessage: string) {
    super(userMessage);
    this.name = 'ImportError';
    this.code = code;
    this.userMessage = userMessage;
  }
}

export interface PickedFile {
  uri: string;
  name: string;
  size?: number | null;
  mimeType?: string | null;
}

export interface ImportedDocument {
  title: string;
  markdown: string;
  sourceName: string;
}

/** Conversor de PDF/Word: recibe el archivo elegido y devuelve Markdown o lanza ImportError. */
export type DocumentConverter = (file: PickedFile & { kind: 'pdf' | 'docx'; title: string }) => Promise<{ markdown: string }>;

let converter: DocumentConverter | null = null;

/** El equipo editor registra su importador (ImporterDom) aquí. */
export function registerDocumentConverter(fn: DocumentConverter | null) {
  converter = fn;
  return () => {
    if (converter === fn) converter = null;
  };
}

export const hasDocumentConverter = () => Boolean(converter);

export function fileTitle(name: string) {
  return String(name || 'Documento')
    .replace(/\.[^.]+$/, '')
    .replace(/[._-]+/g, ' ')
    .trim()
    .slice(0, 200) || 'Documento';
}

export function ensureDocumentTitle(markdown: string, title: string) {
  const normalized = String(markdown || '').replace(/\r\n?/g, '\n').trim();
  if (!normalized) return `# ${title}`;
  const firstLine = normalized.split('\n').find(line => line.trim()) || '';
  return /^#\s+/.test(firstLine.trim()) ? normalized : `# ${title}\n\n${normalized}`;
}

export function utf8Length(value: string) {
  let bytes = 0;
  for (const char of String(value || '')) {
    const code = char.codePointAt(0)!;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
  }
  return bytes;
}

function assertImportSize(markdown: string) {
  if (utf8Length(markdown) > MAX_IMPORTED_MARKDOWN_BYTES) {
    throw new ImportError('too_large', 'El contenido de este archivo supera el máximo de un documento de Bardo (1,8 MB de texto). Divídelo en partes más pequeñas.');
  }
  return markdown;
}

/** UTF-8 estricto (como TextDecoder fatal): null si la secuencia no es válida. */
export function decodeUtf8Strict(bytes: Uint8Array): string | null {
  let out = '';
  let i = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  const chunk: number[] = [];
  const flush = () => {
    out += String.fromCodePoint(...chunk);
    chunk.length = 0;
  };
  while (i < bytes.length) {
    const b = bytes[i];
    let code: number;
    let extra: number;
    if (b < 0x80) { code = b; extra = 0; }
    else if (b >= 0xc2 && b <= 0xdf) { code = b & 0x1f; extra = 1; }
    else if (b >= 0xe0 && b <= 0xef) { code = b & 0x0f; extra = 2; }
    else if (b >= 0xf0 && b <= 0xf4) { code = b & 0x07; extra = 3; }
    else return null;
    if (extra && i + extra >= bytes.length) return null;
    for (let k = 1; k <= extra; k += 1) {
      const next = bytes[i + k];
      if (next === undefined || (next & 0xc0) !== 0x80) return null;
      code = (code << 6) | (next & 0x3f);
    }
    if ((extra === 2 && (code < 0x800 || (code >= 0xd800 && code <= 0xdfff))) || (extra === 3 && (code < 0x10000 || code > 0x10ffff))) return null;
    chunk.push(code);
    if (chunk.length >= 4096) flush();
    i += extra + 1;
  }
  flush();
  return out;
}

// Windows-1252: 0x80–0x9F tienen su propia tabla; el resto coincide con Latin-1.
const CP1252 = [
  0x20ac, 0xfffd, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0xfffd, 0x017d, 0xfffd,
  0xfffd, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0xfffd, 0x017e, 0x0178,
];

export function decodeWindows1252(bytes: Uint8Array) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    const b = bytes[i];
    out += String.fromCharCode(b >= 0x80 && b <= 0x9f ? CP1252[b - 0x80] : b);
  }
  return out;
}

/** decodeTextFile (production-import-normalizer.js:177-188). */
export function decodeTextFile(bytes: Uint8Array) {
  return decodeUtf8Strict(bytes) ?? decodeWindows1252(bytes);
}

export function fileKind(name: string): 'text' | 'pdf' | 'docx' | 'doc' | null {
  const lower = String(name || '').toLocaleLowerCase('es');
  if (/\.(?:md|markdown|txt)$/i.test(lower)) return 'text';
  if (/\.pdf$/i.test(lower)) return 'pdf';
  if (/\.docx$/i.test(lower)) return 'docx';
  if (/\.doc$/i.test(lower)) return 'doc';
  return null;
}

/**
 * convertDocumentFile (production-import-normalizer.js:190-214) con los bytes
 * leídos por `readBytes`. Lanza ImportError con el mensaje para el toast.
 */
export async function convertPickedFile(file: PickedFile, readBytes: (uri: string) => Promise<Uint8Array>): Promise<ImportedDocument> {
  const name = String(file?.name || '').trim();
  const title = fileTitle(name);
  if (!file || !name) throw new ImportError('unsupported', 'Selecciona un archivo para subir.');
  if (Number(file.size) > MAX_LOCAL_UPLOAD_BYTES) {
    throw new ImportError('too_large', 'El archivo es demasiado grande (máximo 25 MB). Divídelo en partes más pequeñas.');
  }
  const kind = fileKind(name);
  if (kind === 'text') {
    const text = decodeTextFile(await readBytes(file.uri));
    if (!text.trim()) throw new ImportError('empty', 'Este archivo está vacío. Elige uno que tenga texto.');
    return { title, markdown: assertImportSize(ensureDocumentTitle(text, title)), sourceName: name };
  }
  if (kind === 'pdf' || kind === 'docx') {
    if (!converter) {
      throw new ImportError('unsupported', kind === 'pdf'
        ? 'Esta versión de Bardo para iPhone todavía no lee PDF. Sube un archivo .md o .txt, o usa Bardo en la web.'
        : 'Esta versión de Bardo para iPhone todavía no lee documentos Word. Sube un archivo .md o .txt, o usa Bardo en la web.');
    }
    const { markdown } = await converter({ ...file, kind, title });
    return { title, markdown: assertImportSize(ensureDocumentTitle(markdown, title)), sourceName: name };
  }
  if (kind === 'doc') {
    throw new ImportError('unsupported', 'El formato Word antiguo (.doc) no es compatible. Ábrelo en Word, guárdalo como .docx y vuelve a subirlo.');
  }
  throw new ImportError('unsupported', 'Bardo no puede leer este tipo de archivo. Sube un archivo .md, .txt, .pdf o .docx.');
}
