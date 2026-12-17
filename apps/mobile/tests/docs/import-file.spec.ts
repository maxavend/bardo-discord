// Subir archivo: decodificación de texto, límites y mensajes (production-import-normalizer.js).
import {
  ImportError,
  MAX_LOCAL_UPLOAD_BYTES,
  convertPickedFile,
  decodeTextFile,
  decodeUtf8Strict,
  fileKind,
  fileTitle,
  registerDocumentConverter,
} from '@/features/docs/import-file';

const bytesOf = (text: string) => new TextEncoder().encode(text);
const reader = (bytes: Uint8Array) => async () => bytes;

afterEach(() => registerDocumentConverter(null));

describe('decodificación', () => {
  it('UTF-8 válido, con BOM o truncado', () => {
    expect(decodeUtf8Strict(bytesOf('canción'))).toBe('canción');
    expect(decodeUtf8Strict(new Uint8Array([0xef, 0xbb, 0xbf, 0x68, 0x69]))).toBe('hi');
    expect(decodeUtf8Strict(new Uint8Array([0x63, 0xc3]))).toBeNull();
  });

  it('cae a Windows-1252 si no es UTF-8', () => {
    // «canción» en Windows-1252: ó = 0xF3; “ = 0x93.
    expect(decodeTextFile(new Uint8Array([0x63, 0x61, 0x6e, 0x63, 0x69, 0xf3, 0x6e, 0x20, 0x93]))).toBe('canción “');
  });
});

describe('tipos y títulos', () => {
  it('reconoce extensiones', () => {
    expect(fileKind('notas.MD')).toBe('text');
    expect(fileKind('a.txt')).toBe('text');
    expect(fileKind('a.pdf')).toBe('pdf');
    expect(fileKind('a.docx')).toBe('docx');
    expect(fileKind('a.doc')).toBe('doc');
    expect(fileKind('a.png')).toBeNull();
  });

  it('título desde el nombre del archivo', () => {
    expect(fileTitle('Acta del lunes.md')).toBe('Acta del lunes');
  });
});

describe('convertPickedFile', () => {
  it('texto: agrega el título si falta', async () => {
    const result = await convertPickedFile({ uri: 'file:///a.md', name: 'Acta.md', size: 10 }, reader(bytesOf('Hola equipo')));
    expect(result.title).toBe('Acta');
    expect(result.markdown).toMatch(/^# Acta\n\nHola equipo/);
  });

  it('mensajes de error con la copia de la web', async () => {
    await expect(convertPickedFile({ uri: 'x', name: 'vacío.txt', size: 1 }, reader(bytesOf('   ')))).rejects.toMatchObject({ code: 'empty' });
    await expect(convertPickedFile({ uri: 'x', name: 'g.md', size: MAX_LOCAL_UPLOAD_BYTES + 1 }, reader(bytesOf('a')))).rejects.toMatchObject({ code: 'too_large' });
    await expect(convertPickedFile({ uri: 'x', name: 'v.doc', size: 1 }, reader(bytesOf('a')))).rejects.toThrow(/\.docx/);
    await expect(convertPickedFile({ uri: 'x', name: 'i.png', size: 1 }, reader(bytesOf('a')))).rejects.toBeInstanceOf(ImportError);
  });

  it('PDF y Word: sin conversor avisa; con conversor del editor lo usa', async () => {
    await expect(convertPickedFile({ uri: 'x', name: 'a.pdf', size: 1 }, reader(bytesOf('')))).rejects.toThrow(/todavía no lee PDF/);
    registerDocumentConverter(async file => ({ markdown: `Texto de ${file.kind}` }));
    const result = await convertPickedFile({ uri: 'x', name: 'Informe.pdf', size: 1 }, reader(bytesOf('')));
    expect(result.markdown).toBe('# Informe\n\nTexto de pdf');
  });
});
