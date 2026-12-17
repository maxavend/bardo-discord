import { applyChecklistOpsToMarkdown, checklistLineMap } from '@/features/editor/model/checklist';
import { readerModelFromMarkdown } from '@/features/editor/model/reader-model';

const markdown = [
  '# Lista',
  '',
  '```',
  '- [ ] no es tarea (código)',
  '```',
  '',
  '- [ ] uno',
  '- [x] dos',
  '  - [ ] dos.a',
  '- [ ] tres',
  '',
  '<details><summary>Más</summary>',
  '',
  '- [ ] oculta',
  '',
  '</details>',
].join('\n');

function doneStates(source: string) {
  const states: boolean[] = [];
  const walk = (blocks: ReturnType<typeof readerModelFromMarkdown>['blocks']) => {
    for (const block of blocks) {
      if (block.type === 'list') {
        for (const item of block.items) {
          if (block.checklist) states[item.checkIndex!] = Boolean(item.done);
          walk(item.children);
        }
      } else if (block.type === 'spoiler' || block.type === 'blockquote') walk(block.blocks);
    }
  };
  walk(readerModelFromMarkdown(source, 'Lista').blocks);
  return states;
}

describe('checklist sobre Markdown', () => {
  it('ubica cada tarea en su línea, ignorando el código', () => {
    expect(checklistLineMap(markdown, 'Lista')).toEqual([6, 7, 8, 9, 13]);
  });

  it('marca y desmarca sin tocar el resto', () => {
    const next = applyChecklistOpsToMarkdown(markdown, 'Lista', [{ index: 0, done: true }, { index: 1, done: false }, { index: 4, done: true }]);
    expect(next).not.toBeNull();
    expect(doneStates(next!)).toEqual([true, false, false, false, true]);
    expect(next).toContain('- [ ] no es tarea (código)');
  });

  it('devuelve null si el índice ya no existe', () => {
    expect(applyChecklistOpsToMarkdown(markdown, 'Lista', [{ index: 9, done: true }])).toBeNull();
  });
});
