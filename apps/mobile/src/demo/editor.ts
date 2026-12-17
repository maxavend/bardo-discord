// Demo del lector y el editor. EQUIPO: editor.
// Las rutas de /api/docs (GET/PATCH con baseUpdatedAt y 409 conflict, POST con
// 409 exists, /normalize, /source…) ya las implementa src/demo/docs.ts con las
// formas del Worker; aquí se agrega un documento que usa todos los bloques del
// editor (títulos, listas anidadas, tareas, cita, nota destacada, código,
// tabla, desplegable, separador y enlaces) para probar el lector nativo, el
// índice «En este documento» y el editor en modo demo.
import { demoDocuments, type DemoDocument } from './docs';
import { DAY } from './seed';

export const EDITOR_DEMO_DOC_ID = 'doc-guia-editor';

const MARKDOWN = [
  '# Guía del editor',
  '',
  'Este documento muestra **todo lo que puedes escribir** en Bardo: *cursiva*, ~~tachado~~, `código en línea` y [enlaces](https://bardo.app).',
  '',
  '## Tareas de la semana',
  '',
  '- [x] Revisar el acta de la reunión',
  '- [ ] Preparar la demo para el viernes',
  '  - [ ] Grabar el video',
  '  - [x] Escribir el guion',
  '- [ ] Enviar el resumen al canal',
  '',
  '## Listas',
  '',
  '1. Abrir Bardo desde Discord',
  '2. Elegir el canal',
  '3. Crear un documento',
  '',
  '- Ideas sueltas',
  '  - Una idea dentro de otra',
  '- Otra idea',
  '',
  '### Bloques especiales',
  '',
  '> Una cita para recordar lo importante.',
  '',
  '> [!NOTE]',
  '> Las notas destacadas sirven para avisos que nadie debe pasar por alto.',
  '',
  '```',
  'npm run deploy',
  '```',
  '',
  '| Tarea | Responsable | Fecha |',
  '| --- | --- | --- |',
  '| Diseño | Cami | Lunes |',
  '| Pruebas | Maxi | Miércoles |',
  '',
  '<details><summary>Detalles para quien quiera más</summary>',
  '',
  'El contenido de un desplegable queda oculto hasta que lo abres.',
  '',
  '</details>',
  '',
  '---',
  '',
  'Escribe **/** en una línea para insertar cualquier bloque.',
].join('\n');

function seedEditorDemo() {
  if (demoDocuments.some(item => item.id === EDITOR_DEMO_DOC_ID)) return;
  const updatedAt = new Date(Date.now() - DAY / 2).toISOString();
  const guide: DemoDocument = {
    id: EDITOR_DEMO_DOC_ID,
    space: 'channel',
    role: 'channel',
    linkAccess: null,
    ownerId: null,
    title: 'Guía del editor',
    description: 'Todos los bloques que puedes usar en un documento.',
    markdown: MARKDOWN,
    sourceName: null,
    sourceType: 'markdown',
    sourceMime: null,
    importStatus: 'ready',
    hasSource: false,
    createdAt: new Date(Date.now() - 2 * DAY).toISOString(),
    updatedAt,
    archivedAt: null,
    archived: false,
    createdBy: null,
    createdByName: 'Cami',
    updatedByName: 'Cami',
  };
  demoDocuments.push(guide);
}

seedEditorDemo();
