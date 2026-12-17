// «Copiar texto» y «Ver como texto»: Markdown → texto plano sin DOMParser.
import { documentPlainText, htmlToPlainText, markdownToPlainText } from '@/features/docs/plain-text';

describe('texto plano', () => {
  it('listas, tareas, citas y tablas', () => {
    const text = markdownToPlainText([
      '# Plan',
      '',
      'Hola **mundo** y [enlace](https://bardo.app).',
      '',
      '- [x] Hecho',
      '- [ ] Pendiente',
      '',
      '1. Uno',
      '2. Dos',
      '',
      '| A | B |',
      '| --- | --- |',
      '| 1 | 2 |',
    ].join('\n'), 'Plan');
    expect(text).toContain('Hola mundo y enlace');
    expect(text).toContain('☑ Hecho');
    expect(text).toContain('☐ Pendiente');
    expect(text).toMatch(/1\. Uno/);
    expect(text).toMatch(/2\. Dos/);
    expect(text).toContain('A | B');
    expect(text).toContain('1 | 2');
    expect(text).not.toMatch(/[<>*]/);
  });

  it('decodifica entidades y respeta saltos', () => {
    expect(htmlToPlainText('<p>Tom &amp; Jerry&nbsp;&lt;3</p><p>Segundo</p>')).toMatch(/^Tom & Jerry\s<3\n+Segundo$/);
    expect(htmlToPlainText('<p>a<br>b</p>')).toBe('a\nb');
  });

  it('incluye el título del documento', () => {
    const text = documentPlainText({ title: 'Acta', markdown: '# Acta\n\nAsistieron todos.' });
    expect(text.startsWith('Acta')).toBe(true);
    expect(text).toContain('Asistieron todos.');
  });
});
