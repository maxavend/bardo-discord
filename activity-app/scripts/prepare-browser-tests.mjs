import {mkdir, mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

// macOS 27 protege el directorio compartido de Firefox incluso con -profile.
// El perfil de pruebas y los datos de la aplicación deben ser desechables.
export default async function prepareBrowsers(config) {
  if (process.platform !== 'darwin' || !config.projects.some(p => p.name === 'firefox-desktop')) return;
  const home = await mkdtemp(join(tmpdir(), 'bardo-firefox-'));
  const cleanup = () => rm(home, {recursive: true, force: true, maxRetries: 3});
  try {
    // macOS añade una ACL a las carpetas de usuario que crea automáticamente.
    // Prepararlas aquí permite retirar el perfil al terminar la suite.
    for (const dir of ['Library/Application Support', 'Library/Caches', 'Downloads', 'Documents', 'Desktop']) {
      await mkdir(join(home, dir), {recursive: true});
    }
    process.env.BARDO_FIREFOX_HOME = home;
    return cleanup;
  } catch (error) {
    await cleanup();
    throw error;
  }
}
