// Datos de demostración compartidos: cuenta, servidores, canales y personas.
// Basados en activity-app/tests/web-gate.spec.js (USER, «Estudio Bardo», canal
// con nombre muy largo, canal de voz tipo 2, categorías) y test/helpers.
// Las fechas se calculan desde «ahora» para que Inicio siempre tenga algo urgente.

export const DEMO_TIME_ZONE = 'America/Santiago';

export const DEMO_USER = { id: '100', username: 'maxi', global_name: 'Maxi', avatar: null as string | null };

export interface DemoChannel {
  id: string;
  name: string;
  /** 0 texto, 2 voz, 13 escenario (Discord). */
  type: number;
  category: string | null;
}

export interface DemoGuild {
  id: string;
  name: string;
  icon: string | null;
  /** null = el directorio no trae canales («Ver canales»). */
  channels: DemoChannel[] | null;
}

export const DEMO_GUILDS: DemoGuild[] = [
  {
    id: '200',
    name: 'Estudio Bardo',
    icon: null,
    channels: [
      { id: '300', name: 'general', type: 0, category: null },
      { id: '301', name: 'diseño', type: 0, category: 'Equipos' },
      { id: '302', name: 'producto', type: 0, category: 'Equipos' },
      { id: '303', name: 'planificación-semanal', type: 0, category: 'Equipos' },
      { id: '304', name: 'bienvenida', type: 0, category: null },
      { id: '305', name: 'lanzamientos', type: 0, category: 'Proyectos' },
      { id: '306', name: 'investigación', type: 0, category: 'Proyectos' },
      { id: '309', name: 'Reunión diaria', type: 2, category: 'Voz' },
    ],
  },
  {
    id: '201',
    name: 'Comunidad de diseño y desarrollo',
    icon: null,
    channels: [
      { id: '310', name: 'bienvenida', type: 0, category: null },
      { id: '311', name: 'proyectos', type: 0, category: 'Comunidad' },
      { id: '312', name: 'Charlas', type: 13, category: 'Comunidad' },
    ],
  },
  { id: '202', name: 'Club de lectura', icon: null, channels: null },
];

const LATE_CHANNELS: Record<string, DemoChannel[]> = {
  '202': [
    { id: '320', name: 'libro-del-mes', type: 0, category: null },
    { id: '321', name: 'citas', type: 0, category: null },
  ],
};

export function demoGuild(id: string): DemoGuild | null {
  const guild = DEMO_GUILDS.find(item => item.id === id);
  if (!guild) return null;
  return guild.channels ? guild : { ...guild, channels: LATE_CHANNELS[id] || [] };
}

export function demoChannel(channelId: string): { guild: DemoGuild; channel: DemoChannel } | null {
  for (const base of DEMO_GUILDS) {
    const guild = demoGuild(base.id)!;
    const channel = guild.channels?.find(item => item.id === channelId);
    if (channel) return { guild, channel };
  }
  return null;
}

// Forma de formatDiscordMember (src/discord-permissions.js): globalName = apodo
// o nombre visible, tag = «@nombre», avatar = URL completa o null.
export const DEMO_MEMBERS = [
  { id: '100', type: 'user', username: 'maxi', globalName: 'Maxi', tag: '@Maxi', nick: null, avatar: null, roles: ['900'], color: '#C27AFF' },
  { id: '101', type: 'user', username: 'camila.rojas', globalName: 'Cami', tag: '@Cami', nick: 'Cami', avatar: null, roles: ['901'], color: '#5865F2' },
  { id: '102', type: 'user', username: 'diego_fuentes', globalName: 'Diego Fuentes', tag: '@Diego Fuentes', nick: null, avatar: null, roles: ['901'], color: null },
  { id: '103', type: 'user', username: 'valentina.soto', globalName: 'Valentina Soto', tag: '@Valentina Soto', nick: null, avatar: null, roles: ['902'], color: '#57F287' },
  { id: '104', type: 'user', username: 'tomas.araya', globalName: 'Tomás Araya', tag: '@Tomás Araya', nick: null, avatar: null, roles: [], color: null },
];

// Roles que pueden ver el canal, de mayor a menor posición (getChannelContext).
export const DEMO_ROLES = [
  { id: '900', type: 'role', name: 'Coordinación', tag: '@Coordinación', color: '#C27AFF', position: 3, memberCount: 1 },
  { id: '901', type: 'role', name: 'Diseño', tag: '@Diseño', color: '#5865F2', position: 2, memberCount: 2 },
  { id: '902', type: 'role', name: 'Producto', tag: '@Producto', color: '#57F287', position: 1, memberCount: 1 },
];

// Un tema por canal para enlazar la agenda, el documento y las tareas.
export const topics: Record<string, [string, string, string]> = {
  '301': ['Flujo de bienvenida', 'Revisar el contraste de los botones', 'Validar el formulario con VoiceOver'],
  '302': ['Beta de Bardo', 'Priorizar solicitudes del equipo', 'Definir las métricas de activación'],
  '303': ['Plan semanal', 'Confirmar los responsables', 'Revisar los bloqueos del sprint'],
  '304': ['Primeros pasos', 'Presentar al equipo', 'Compartir la guía de bienvenida'],
  '305': ['Lanzamiento en iOS', 'Verificar la instalación', 'Preparar las notas de versión'],
  '306': ['Entrevistas de producto', 'Agrupar las observaciones', 'Presentar los hallazgos'],
  '309': ['Reunión diaria', 'Revisar avances', 'Documentar los acuerdos'],
  '310': ['Encuentro de la comunidad', 'Proponer una fecha', 'Preparar la convocatoria'],
  '311': ['Portafolios', 'Seleccionar proyectos', 'Organizar la revisión entre pares'],
  '312': ['Charlas de diseño', 'Confirmar ponentes', 'Publicar el programa'],
  '320': ['Lectura del mes', 'Elegir el próximo capítulo', 'Preparar preguntas para el club'],
  '321': ['Citas destacadas', 'Anotar las páginas', 'Compartir los pasajes favoritos'],
};

// ---------------------------------------------------------------------------
// Fechas relativas a hoy, en la zona del espacio.

export function isoDay(offsetDays = 0, timeZone = DEMO_TIME_ZONE, now = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const date = ['year', 'month', 'day'].map(key => parts.find(part => part.type === key)?.value).join('-');
  return new Date(Date.parse(date + 'T00:00:00Z') + offsetDays * DAY).toISOString().slice(0, 10);
}

export function isoAt(offsetMs: number, now = Date.now()) {
  return new Date(now + offsetMs).toISOString();
}

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;
