// Destinos dentro del canal: el equivalente de los hash de la web
// (app-route.js: #doc-<id>, #planner-session:<id>, #kanban-card:<id>…).
// Inicio, los enlaces compartidos y los avisos de arranque navegan con estas
// funciones; cada módulo lee los parámetros en su pestaña:
//   /docs/<docId>                      lector (equipo editor: app/(channel)/(tabs)/docs/[docId])
//   /docs/<docId>/edit                 editor
//   /docs?space=personal               biblioteca personal
//   /docs?new=channel|personal[&title] documento nuevo
//   /docs?new=channel|personal&draft=1 retomar el borrador sin terminar
//   /meetings?session=<id>             una reunión
//   /meetings?new=1                    reunión nueva
//   /tasks?card=<id>                   una tarea
//   /tasks?new=1                       tarea nueva (alta rápida)
import { router, type Href } from 'expo-router';

import type { ModuleTab } from './preferences';

const go = (href: unknown) => router.navigate(href as Href);

export const TAB_PATHS: Record<ModuleTab, string> = {
  home: '/home',
  docs: '/docs',
  meetings: '/meetings',
  tasks: '/tasks',
  voice: '/voice',
};

export function openTab(tab: ModuleTab) {
  go(TAB_PATHS[tab]);
}

export function openDocument(id: string, { edit = false, resume = false }: { edit?: boolean; resume?: boolean } = {}) {
  go(edit
    ? { pathname: '/docs/[docId]/edit', params: { docId: id } }
    : { pathname: '/docs/[docId]', params: { docId: id, ...(resume ? { resume: '1' } : {}) } });
}

export function openDocsLibrary(space: 'channel' | 'personal' = 'channel') {
  go({ pathname: '/docs', params: { space } });
}

export function newDocument(space: 'channel' | 'personal', title?: string) {
  go({ pathname: '/docs', params: title ? { new: space, title } : { new: space } });
}

/** Retoma el borrador sin terminar (home-resume.ts) en el editor. */
export function openDraft(space: 'channel' | 'personal' = 'channel') {
  go({ pathname: '/docs', params: { new: space, draft: '1' } });
}

export function openMeeting(id: string) {
  go({ pathname: '/meetings', params: { session: id } });
}

export function newMeeting() {
  go({ pathname: '/meetings', params: { new: '1' } });
}

export function openTask(id: string) {
  go({ pathname: '/tasks', params: { card: id } });
}

export function newTask() {
  go({ pathname: '/tasks', params: { new: '1' } });
}

/**
 * Destino de un enlace de Bardo (`bardo:open:<destino>`, el `document=` de la
 * dirección web): doc, «edit:<id>», «planner-session:<id>», «kanban-card:<id>»,
 * «planner», «kanban», «docs», «home», «new-doc[:título]».
 */
export type LaunchTarget =
  | { type: 'home' }
  | { type: 'library' }
  | { type: 'voice' }
  | { type: 'planner'; id: string | null }
  | { type: 'kanban'; id: string | null }
  | { type: 'new-doc'; title: string }
  | { type: 'doc'; id: string; edit: boolean };

export function parseLaunchTarget(raw: string | null | undefined): LaunchTarget {
  const target = String(raw || '').trim().replace(/^bardo:open:/, '');
  if (!target || target === 'home') return { type: 'home' };
  if (target === 'voice') return { type: 'voice' };
  if (target === 'docs' || target === 'library') return { type: 'library' };
  if (target === 'planner') return { type: 'planner', id: null };
  if (target.startsWith('planner-session:')) return { type: 'planner', id: target.slice('planner-session:'.length) || null };
  if (target === 'kanban') return { type: 'kanban', id: null };
  if (target.startsWith('kanban-card:')) return { type: 'kanban', id: target.slice('kanban-card:'.length) || null };
  if (target === 'new-doc' || target.startsWith('new-doc:')) return { type: 'new-doc', title: target.slice('new-doc:'.length).trim() };
  if (target.startsWith('edit:')) return { type: 'doc', id: target.slice('edit:'.length), edit: true };
  return { type: 'doc', id: target, edit: false };
}

/** Navega al destino (ya resuelto el acceso). */
export function openLaunchTarget(target: LaunchTarget) {
  switch (target.type) {
    case 'voice':
      return openTab('voice');
    case 'library':
      return openDocsLibrary();
    case 'planner':
      return target.id ? openMeeting(target.id) : openTab('meetings');
    case 'kanban':
      return target.id ? openTask(target.id) : openTab('tasks');
    case 'new-doc':
      return newDocument('channel', target.title || undefined);
    case 'doc':
      return openDocument(target.id, { edit: target.edit });
    default:
      return openTab('home');
  }
}
