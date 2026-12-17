// Tareas del lector sobre el Markdown del servidor (sin DOM).
// La web marca `li.done` en el HTML y lo vuelve a convertir a Markdown con
// DOMParser (App.jsx:571-582, docs-text.js applyChecklistOps). En Hermes no hay
// DOMParser, así que aquí se cambia directamente «[ ]» ↔ «[x]» en la línea de
// la tarea. Para saber qué línea es la tarea N (en el mismo orden que
// `ul.checklist > li` de la web) se marca cada línea candidata, se pasa por el
// mismo `markdownToHtml` y se lee qué marca quedó en cada tarea.
import { markdownToHtml } from '@bardo/shared/editor/bardo-markdown.js';

import { readerModelFromHtml, type Block, type ListItem } from './reader-model';

export interface ChecklistOp {
  index: number;
  done: boolean;
}

// Una tarea: viñeta (-, *, +) + «[ ]» / «[x]» + espacio o fin de línea.
const TASK_LINE_RE = /^(\s*[-*+]\s+)\[([ xX])\](?=\s|$)/;
const MARK_OPEN = '⟦T';
const MARK_CLOSE = '⟧';
const MARK_RE = /⟦T(\d+)⟧/;

function firstMarker(item: ListItem): number | null {
  for (const inline of item.inlines) {
    if (inline.type !== 'text') continue;
    const match = MARK_RE.exec(inline.text);
    if (match) return Number(match[1]);
  }
  return null;
}

function collectTasks(blocks: Block[], out: Array<{ index: number; line: number | null }>) {
  for (const block of blocks) {
    if (block.type === 'list') {
      for (const item of block.items) {
        if (block.checklist && typeof item.checkIndex === 'number') out.push({ index: item.checkIndex, line: firstMarker(item) });
        collectTasks(item.children, out);
      }
    } else if (block.type === 'blockquote' || block.type === 'spoiler') {
      collectTasks(block.blocks, out);
    }
  }
}

/** Índice de tarea → número de línea del Markdown (o null si no se pudo ubicar). */
export function checklistLineMap(markdown: string, title: string): Array<number | null> {
  const lines = String(markdown || '').replace(/\r\n?/g, '\n').split('\n');
  const marked = lines.map((line, lineIndex) => {
    const match = TASK_LINE_RE.exec(line);
    if (!match) return line;
    const head = match[0];
    const rest = line.slice(head.length).replace(/^\s+/, '');
    return `${head} ${MARK_OPEN}${lineIndex}${MARK_CLOSE}${rest ? ` ${rest}` : ''}`;
  });
  const model = readerModelFromHtml(markdownToHtml(marked.join('\n'), title || ''));
  const tasks: Array<{ index: number; line: number | null }> = [];
  collectTasks(model.blocks, tasks);
  const map: Array<number | null> = [];
  tasks.forEach(task => {
    map[task.index] = task.line;
  });
  return map;
}

/**
 * Aplica cambios de tareas `{index, done}` sobre el Markdown. Devuelve el
 * Markdown nuevo, o null si algún índice ya no existe (igual que
 * `applyChecklistOps` de la web).
 */
export function applyChecklistOpsToMarkdown(markdown: string, title: string, ops: ChecklistOp[]): string | null {
  const source = String(markdown || '').replace(/\r\n?/g, '\n');
  const lines = source.split('\n');
  const map = checklistLineMap(source, title);
  for (const op of ops) {
    const line = map[Number(op?.index)];
    if (line === null || line === undefined || !lines[line]) return null;
    lines[line] = lines[line].replace(TASK_LINE_RE, (_, head: string) => `${head}[${op.done ? 'x' : ' '}]`);
  }
  return lines.join('\n');
}
