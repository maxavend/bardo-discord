import {defineConfig} from '@playwright/test';
import config from './playwright.config.js';

// Validación sobre un build aislado sin sobrescribir los archivos de activity/.
const outDir = process.env.BARDO_RC_DIR || '../activity';
const port = Number(process.env.BARDO_RC_PORT || 4187);
const baseURL = 'http://127.0.0.1:' + port;
// Playwright vuelve a cargar la configuración en los workers después del setup.
// Limitar el directorio de datos alternativo al proceso de Firefox en macOS.
const firefoxHome = process.platform === 'darwin' && process.env.BARDO_FIREFOX_HOME;
const firefoxLaunch = {
  timeout: 30000,
  ...(firefoxHome && {env: {...process.env, HOME: firefoxHome, CFFIXED_USER_HOME: firefoxHome}}),
};
const critical = /el Hub lleva|la búsqueda ignora|una columna larga|un fallo de almacenamiento|crear un documento \(título|reunión en vivo: tiempo|mover con el teclado|los cinco módulos|archivo PDF de 80|documento largo conserva|onda de una nota|cambia la conexión|la recuperación de audio espera/;

export default defineConfig({
  ...config,
  globalSetup: './scripts/prepare-browser-tests.mjs',
  use: {...config.use, baseURL},
  projects: [
    ...config.projects.filter(p => ['mobile-narrow', 'mobile-standard', 'laptop'].includes(p.name)),
    ...(process.env.BARDO_TEST_CHROME === '1' ? [
      {name: 'chrome-desktop', grep: critical, use: {browserName: 'chromium', channel: 'chrome', viewport: {width: 1280, height: 800}}},
    ] : []),
    config.projects.find(p => p.name === 'iphone-webkit'),
    {name: 'webkit-mobile', grep: critical, use: {browserName: 'webkit', isMobile: true, hasTouch: true, viewport: {width: 390, height: 844}}},
    {name: 'firefox-desktop', grep: critical, workers: 1, use: {browserName: 'firefox', launchOptions: firefoxLaunch, viewport: {width: 1280, height: 800}}},
  ],
  webServer: {
    ...config.webServer, url: baseURL,
    command: `node --input-type=module -e "import {preview} from 'vite'; await preview({build: {outDir: process.env.BARDO_RC_DIR}, preview: {host:'127.0.0.1', port:${port}, strictPort:true}})"`,
    env: {BARDO_RC_DIR: outDir},
  },
});
