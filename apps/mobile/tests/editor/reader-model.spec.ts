import { parseHtml, textContent } from '@/features/editor/model/html-tree';
import { inlinesText, readerModelFromHtml, readerModelFromMarkdown } from '@/features/editor/model/reader-model';
import { bodyMarkdown, composeMarkdown, formatChangeTime, toRemotePayload } from '@/features/editor/model/doc';

describe('html-tree', () => {
  it('decodifica entidades y tolera etiquetas sin cerrar', () => {
    const tree = parseHtml('<p>a &amp; b &lt;c&gt; &#039;d&#039;<strong>e');
    expect(textContent(tree)).toBe("a & b <c> 'd'e");
  });
});

describe('reader-model', () => {
  const markdown = [
    '# Plan',
    '',
    'Hola **mundo** y [enlace](https://bardo.app) y [malo](javascript:alert(1)).',
    '',
    '## Uno',
    '- [x] Hecha',
    '- [ ] Pendiente',
    '  - [ ] Anidada',
    '',
    '## Dos',
    '1. a',
    '2. b',
    '',
    '### Tres',
    '> [!NOTE]',
    '> Ojo',
    '',
    '```js',
    'const x = 1;',
    '```',
    '',
    '| A | B |',
    '| --- | --- |',
    '| 1 | 2 |',
    '',
    '<details><summary>Más</summary>',
    '',
    '## Oculto',
    '',
    '</details>',
    '',
    '---',
    '',
    '[Mi nota](bardo-voice:abc_123)',
  ].join('\n');

  const model = readerModelFromMarkdown(markdown, 'Plan');

  it('quita el título inicial y arma los bloques', () => {
    const types = model.blocks.map(block => block.type);
    expect(types[0]).toBe('paragraph');
    expect(types).toEqual(expect.arrayContaining(['heading', 'list', 'callout', 'code', 'table', 'spoiler', 'hr', 'voice']));
    expect(model.blocks.some(block => block.type === 'heading' && block.text === 'Plan')).toBe(false);
  });

  it('solo deja enlaces seguros', () => {
    const paragraph = model.blocks[0];
    if (paragraph.type !== 'paragraph') throw new Error('esperaba párrafo');
    const links = paragraph.inlines.filter(item => item.type === 'text' && item.href);
    expect(links).toHaveLength(1);
    expect(inlinesText(paragraph.inlines)).toContain('mundo');
    expect(paragraph.inlines.some(item => item.type === 'text' && item.marks.bold && item.text === 'mundo')).toBe(true);
  });

  it('numera las tareas en orden del documento', () => {
    expect(model.checklistCount).toBe(3);
    const list = model.blocks.find(block => block.type === 'list' && block.checklist);
    if (!list || list.type !== 'list') throw new Error('esperaba lista de tareas');
    expect(list.items[0].done).toBe(true);
    expect(list.items[0].checkIndex).toBe(0);
    expect(list.items[1].checkIndex).toBe(1);
    expect(list.items[1].children[0].items[0].checkIndex).toBe(2);
  });

  it('arma el índice con ≥3 encabezados fuera de desplegables', () => {
    expect(model.sections.map(section => section.label)).toEqual(['Uno', 'Dos', 'Tres']);
  });

  it('lee la tabla con encabezado', () => {
    const table = model.blocks.find(block => block.type === 'table');
    if (!table || table.type !== 'table') throw new Error('esperaba tabla');
    expect(table.head?.map(inlinesText)).toEqual(['A', 'B']);
    expect(table.rows[0].map(inlinesText)).toEqual(['1', '2']);
  });

  it('desenvuelve etiquetas no permitidas', () => {
    const html = readerModelFromHtml('<p>uno <span>dos</span> <img src="x"> tres</p><section><p>cuatro</p></section>');
    expect(html.blocks.map(block => (block.type === 'paragraph' ? inlinesText(block.inlines) : block.type))).toEqual(['uno dos  tres', 'cuatro']);
  });
});

describe('doc helpers', () => {
  it('compone y separa el Markdown con el título', () => {
    const markdown = composeMarkdown('Hola', 'cuerpo');
    expect(markdown).toBe('# Hola\n\ncuerpo');
    expect(bodyMarkdown(markdown, 'hola')).toBe('cuerpo');
    expect(toRemotePayload({ id: 'x', title: '', description: ' d ', markdown: '', space: 'personal' })).toEqual({
      id: 'x',
      title: 'Sin título',
      description: 'd',
      markdown: '# Sin título',
      space: 'personal',
    });
  });

  it('formatea la hora del cambio como la web', () => {
    const now = Date.parse('2026-12-14T12:00:00Z');
    expect(formatChangeTime({ updatedAt: '2026-12-14T11:59:30Z' }, now)).toBe('ahora');
    expect(formatChangeTime({ updatedAt: '2026-12-14T11:00:00Z' }, now)).toBe('hace 1 hora');
    expect(formatChangeTime({ updatedAt: '2026-12-12T12:00:00Z' }, now)).toBe('hace 2 días');
    expect(formatChangeTime({ updatedAt: '2026-11-01T12:00:00Z' }, now)).toMatch(/^a las \d{2}:\d{2} del 01\/11\/2026$/);
  });
});
