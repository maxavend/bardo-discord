import {parseRoute} from './app-route.js';

export const loadEditor = () => import('./editor/BardoEditor.jsx');
export const loadPlanner = () => import('./planner/PlannerModule.jsx');
export const loadKanban = () => import('./kanban/KanbanModule.jsx');
const loaders = {new: loadEditor, edit: loadEditor, planner: loadPlanner, kanban: loadKanban};

export function warmRouteModule(type) {
  // Una descarga anticipada es opcional. El destino gestiona su propio error si se abre.
  loaders[type]?.().catch(() => {});
}

// Anticipa solo el destino señalado. Un movimiento rápido del cursor sobre
// varias pestañas no debería descargar todos los módulos del espacio.
export function listenForRouteIntent() {
  const controlAt = target => target?.closest?.('a[href^="#"], [data-route-href]');
  const warm = control => {
    // La red y el modo de ahorro pueden cambiar sin recargar la app.
    const connection = navigator.connection;
    if (navigator.onLine === false || connection?.saveData ||
        ['slow-2g', '2g', '3g'].includes(connection?.effectiveType) || navigator.deviceMemory <= 2) return;
    const href = control?.getAttribute('data-route-href') || control?.getAttribute('href');
    if (href && !document.hidden) warmRouteModule(parseRoute(href).type);
  };
  let hoverTimer;
  const cancelHover = () => window.clearTimeout(hoverTimer);
  const enter = event => {
    if (event.pointerType !== 'mouse') return;
    const control = controlAt(event.target);
    if (!control || control === controlAt(event.relatedTarget)) return;
    cancelHover();
    hoverTimer = window.setTimeout(() => warm(control), 100);
  };
  const leave = event => {
    if (controlAt(event.target) !== controlAt(event.relatedTarget)) cancelHover();
  };
  const select = event => {
    if (event.type === 'pointerdown' && (event.button !== 0 || !event.isPrimary)) return;
    cancelHover();
    warm(controlAt(event.target));
  };
  document.addEventListener('pointerover', enter);
  document.addEventListener('pointerout', leave);
  document.addEventListener('pointerdown', select);
  document.addEventListener('focusin', select);
  return () => {
    cancelHover();
    document.removeEventListener('pointerover', enter);
    document.removeEventListener('pointerout', leave);
    document.removeEventListener('pointerdown', select);
    document.removeEventListener('focusin', select);
  };
}
