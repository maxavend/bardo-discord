import {civilMeetingTime, resolveMeetingTime} from '../../src/meeting-time.js';
import {markdownToHtml} from '../../activity-app/src/editor/bardo-markdown.js';
import {buildSeed} from './build-seed.mjs';
import {NOW_ISO, TIME_ZONE, WEEKLY_ID} from './data.mjs';

export const VOICE_NOTES = [
  {id: 'lumen-voz-escaneo', name: 'Hallazgo · Escaneo de cédula', spoken: 'En las últimas pruebas, tres personas pensaron que tenían que volver a empezar después de un error de escaneo. [slnc 900] Mostremos cómo corregir la foto y guardemos los datos que ya ingresaron.'},
  {id: 'lumen-voz-weekly', name: 'Preparación de la weekly', spoken: 'Esta semana vamos a revisar el prototipo de registro, el criterio de éxito del piloto y los bloqueos que quedan con el proveedor de verificación.'},
  {id: 'lumen-voz-copy', name: 'Alternativas de texto para la verificación', spoken: 'Primera alternativa: verifica tu identidad para proteger tu cuenta. [slnc 800] Segunda alternativa: confirma que eres tú con una foto de tu cédula.'},
  {id: 'lumen-voz-usabilidad', name: 'Notas de la prueba de usabilidad', spoken: 'La participante encontró el botón para retomar. Dudó al ver el mensaje de tiempo agotado, pero siguió cuando entendió que sus datos estaban guardados.'},
  {id: 'lumen-voz-pagos', name: 'Idea · Pausar un cobro mensual', spoken: 'Mostremos qué día se iba a cobrar y cuándo se reanuda el próximo cobro. [slnc 700] La persona debería poder deshacer la pausa desde el mismo aviso.'},
  {id: 'lumen-voz-retro', name: 'Acuerdo de la retro', spoken: 'Vamos a llevar un registro de los errores del escaneo y revisarlo cada viernes. Camila reúne los ejemplos y Diego actualiza el tablero.'},
];

const DAY_MS = 86_400_000;
const originalDay = civilMeetingTime(NOW_ISO, TIME_ZONE).date;
const fieldsToShift = ['createdAt', 'updatedAt', 'completedAt', 'archivedAt', 'dueDate'];
const extraDocs = [
  ['piloto', 'Protocolo del piloto · Onboarding', 'Definir quiénes entran al piloto, qué observamos y quién puede pausarlo.', '### Criterios de entrada\n\n- Probar con 5 personas que emitan boletas por primera vez.\n- Confirmar que se pueda retomar el registro en otro dispositivo.\n\n### Cuándo pausar\n\nDetener el piloto si una persona pierde sus datos al reintentar el escaneo.'],
  ['audio', 'Investigación · Notas de audio', 'Observaciones breves para revisar durante la weekly.', '## Escaneo de cédula\n\nLas personas necesitan saber qué hacer con el mensaje de error y cómo retomar el registro.\n\n[Hallazgo · Escaneo de cédula](bardo-voice:lumen-voz-escaneo)\n\n## Texto de verificación\n\n[Alternativas de texto para la verificación](bardo-voice:lumen-voz-copy)'],
  ['riesgos', 'Verificación de identidad · Riesgos abiertos', 'Dependencias pendientes del proveedor de verificación.', '## Riesgos de la semana\n\n| Riesgo | Responsable | Próximo paso |\n| --- | --- | --- |\n| Reintentos lentos en red móvil | Diego | Medir con conexión limitada |\n| Poca claridad en el texto | Josefina | Probar dos versiones |'],
  ['reclutamiento', 'Guion de reclutamiento · Test moderado', 'Invitación y criterios para entrevistar a trabajadores independientes.', '## A quién invitar\n\nPersonas que hayan emitido una boleta al menos una vez y que lleven sus cobros desde el teléfono.\n\n## Preguntas\n\n1. ¿Cómo cobras hoy?\n2. ¿Qué parte del registro te genera más dudas?'],
  ['comunicacion', 'Plan de comunicación del piloto', 'Mensajes para soporte antes y después de activar el piloto.', '## Antes del piloto\n\nCompartir el alcance con Soporte, publicar las preguntas frecuentes y aclarar cómo reportar un caso bloqueado.'],
  ['seguimiento', 'Lista de verificación · Piloto móvil', 'Qué revisar en iOS y Android durante las primeras 48 horas.', '- [x] Probar en un teléfono pequeño.\n- [ ] Verificar que volver atrás conserva los datos.\n- [ ] Revisar los textos con y sin conexión.'],
  ['personal', 'Preguntas para mi próxima entrevista', 'Apuntes privados de Sofía antes de hablar con participantes.', '## Preguntas pendientes\n\n- ¿En qué momento esperarías poder guardar el registro?\n- ¿Qué información te gustaría saber antes de escanear tu cédula?', 'personal'],
  ['personal-ideas', 'Ideas sueltas · Pendientes de diseño', 'Un espacio privado para guardar alternativas antes de compartirlas con el equipo.', '## Para explorar\n\nExplicar por qué se pide la cédula antes de abrir la cámara. Probar un enlace de ayuda al lado del texto.', 'personal'],
  ['informe-anterior', 'Informe de activación · Edición anterior', 'Archivo de referencia previo al nuevo registro.', 'El informe queda archivado para conservar los supuestos del ciclo anterior. Las métricas vigentes están en el brief del piloto.', 'archived'],
];

const extraTasks = [
  ['col-todo','Escribir la invitación al piloto','u-sofia','high',0,'tag-copy','lumen-doc-comunicacion'],
  ['col-doing','Preparar los casos de prueba sin conexión','u-sofia','urgent',-1,'tag-a11y','lumen-doc-seguimiento'],
  ['col-review','Revisar riesgos con el proveedor de verificación','u-andres','high',1,'tag-frontend','lumen-doc-riesgos'],
  ['col-todo','Seleccionar segmentos para las entrevistas','u-camila','normal',3,'tag-research','lumen-doc-reclutamiento'],
  ['col-doing','Comparar los textos del paso de verificación','u-josefina','normal',2,'tag-copy','doc-voz-tono'],
  ['col-review','Revisar permisos de acceso al piloto','u-sofia','normal',4,'tag-diseno','lumen-doc-piloto'],
  ['col-done','Publicar el guion de reclutamiento','u-camila','normal',-5,'tag-research','lumen-doc-reclutamiento'],
  ['col-done','Validar el evento de reintento','u-ignacia','normal',-3,'tag-datos','lumen-doc-riesgos'],
];

const extraMeetings = [
  ['piloto','Seguimiento del piloto móvil',1,'scheduled','Revisar el embudo y los casos que no pudieron terminar el registro.','Ignacia Vera'],
  ['pruebas','Observaciones del test moderado',4,'scheduled','Contrastar los hallazgos de cámara, mensajes y recuperación.','Camila Rivas'],
  ['lectura','Lectura de métricas de activación',-2,'completed','Priorizar los cambios que reduzcan el abandono después del escaneo.','Ignacia Vera'],
  ['kickoff','Kickoff · Proyecto de verificación',-16,'archived','Definir la primera versión del flujo y los límites de la integración.','Tomás Fuentes'],
];

function moveDate(value, offset) {
  const shifted = new Date(Date.parse(value) + offset * DAY_MS).toISOString();
  return value.length === 10 ? shifted.slice(0, 10) : shifted;
}

function moveDates(record, offset) {
  for (const field of fieldsToShift) {
    if (record[field]) record[field] = moveDate(record[field], offset);
  }
}

export function buildPreviewSeed(now = Date.now()) {
  const seed = buildSeed();
  const today = civilMeetingTime(now, TIME_ZONE).date;
  const offset = (Date.parse(today) - Date.parse(originalDay)) / DAY_MS;
  const dateAt = offsetFromToday => moveDate(today, offsetFromToday);
  const timestamp = (offsetFromToday, time = '12:00') => resolveMeetingTime(dateAt(offsetFromToday), time, TIME_ZONE).scheduledAt;
  const {storage, globals} = seed;
  const docs = storage['bardo.docs.heroui.v1'].docs;
  const kanban = storage['bardo.kanban.board.v1'];

  docs.forEach(doc => moveDates(doc, offset));
  for (const [index, [id, title, description, markdown, state]] of extraDocs.entries()) {
    const updatedAt = timestamp(-index, '08:00');
    docs.push({
      id: `lumen-doc-${id}`, title, description, body: markdownToHtml(markdown, title),
      origin: 'Creado en Bardo', importStatus: 'ready', updatedAt, createdAt: updatedAt,
      createdByName: 'Sofía Herrera', updatedByName: 'Sofía Herrera',
      ...(state === 'personal' ? {space:'personal', role:'owner', linkAccess:'none', ownerUserId:globals.__BARDO_USER__.id} : {}),
      ...(state === 'archived' ? {archived:true, archivedAt:updatedAt} : {}),
    });
  }
  storage['bardo.workspace.name.v1'] = 'Lumen · Demo';
  storage['bardo.docs.heroui.draft.v1'] = {
    title: 'Notas para la weekly de producto',
    description: 'Borrador del equipo de Onboarding',
    body: markdownToHtml('## Pendientes\n\n- Mostrar el flujo de recuperación.\n- Acordar el alcance del piloto.'),
  };
  storage['bardo.docs.heroui.last-opened.v1'] = {id:'doc-brief-onboarding', offset:0, at:now};

  Object.values(kanban.cards).forEach(card => moveDates(card, offset));
  for (const [index, [columnId, title, accountId, priority, due, tagId, docId]] of extraTasks.entries()) {
    const member = globals.__bardoChannelContext.members.find(person => person.id === accountId);
    const number = 25 + index;
    const id = `card-${number}`;
    kanban.cards[id] = {
      id, number, columnId, title, priority, rank: `Z${index}`, version:1, rev:0,
      description:'Revisar el documento vinculado y registrar el resultado antes de cerrar esta tarea.',
      assignee:{id:accountId, name:member.globalName}, dueDate:dateAt(due),
      tagIds:[tagId], docIds:[docId], subtasks:[], createdAt:timestamp(-7), updatedAt:timestamp(-1),
      completedAt:columnId === 'col-done' ? timestamp(due) : null,
    };
  }
  kanban.board.projects = [
    {id:'lumen-onboarding', name:'Onboarding v3', color:'purple'},
    {id:'lumen-piloto', name:'Piloto móvil', color:'green'},
  ];
  for (const card of Object.values(kanban.cards)) {
    if (card.number >= 25) card.projectId = 'lumen-piloto';
    else if (card.number >= 15) card.projectId = 'lumen-onboarding';
  }

  for (const meeting of globals.__bardoChannelSessions) {
    moveDates(meeting, offset);
    meeting.date = moveDate(meeting.date, offset);
    if (meeting.id === WEEKLY_ID) {
      const soon = new Date(now + 25 * 60_000);
      Object.assign(meeting, civilMeetingTime(soon, TIME_ZONE), {scheduledAt:soon.toISOString()});
    } else {
      meeting.scheduledAt = resolveMeetingTime(meeting.date, meeting.startTime, TIME_ZONE).scheduledAt;
    }
    meeting.timeZone = TIME_ZONE;
  }
  const weekly = globals.__bardoChannelSessions.find(meeting => meeting.id === WEEKLY_ID);
  Object.assign(storage['bardo-planner-session-state-v1'], weekly, {host:weekly.hostName});
  for (const [id, title, day, status, description, hostName] of extraMeetings) {
    globals.__bardoChannelSessions.push({
      id:`lumen-meeting-${id}`, title, description, status, hostName,
      ...civilMeetingTime(timestamp(day, '11:30'), TIME_ZONE), timeZone:TIME_ZONE,
      scheduledAt:timestamp(day, '11:30'), targetDuration:30, updatedAt:timestamp(Math.min(day, -1)),
      blocks:[{
        id:`lumen-block-${id}`, type:'block', title:'Contexto, hallazgos y próximos pasos',
        durationMinutes:30, manualDuration:30, leader:hostName, subpoints:[],
        decisions:status === 'completed' ? [{id:`lumen-acuerdo-${id}`, content:'Revisar los intentos fallidos del escaneo antes de ampliar el piloto.', owner:'Ignacia Vera'}] : [],
      }],
    });
  }
  return seed;
}
