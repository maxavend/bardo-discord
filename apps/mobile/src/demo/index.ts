// Punto de entrada del backend de demostración. Importa cada módulo para que
// registre sus rutas. Los equipos agregan rutas en su archivo, no aquí.
import './app';
import './private';
import './docs';
import './editor';
import './kanban';
import './planner';
import './settings';
import './directory';

export { demoFetch, listDemoRoutes, route, ok, fail, setDemoLatency } from './router';
export type { DemoRequest, DemoHandler, DemoResult } from './router';
export { demoOpenAuthSession, restoreDemoSession, resetDemoAuth, demoChannelFor } from './app';
export { demoVoiceNotes } from './voice';
export * from './seed';
