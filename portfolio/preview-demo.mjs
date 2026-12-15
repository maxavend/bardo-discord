import {execFile} from 'node:child_process';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {VOICE_NOTES} from './mock/preview-data.mjs';

const run = promisify(execFile);
const appRoot = fileURLToPath(new URL('../activity-app/', import.meta.url));
const requireApp = createRequire(new URL('../activity-app/package.json', import.meta.url));
const {createServer, normalizePath} = await import(requireApp.resolve('vite'));
const entry = normalizePath(fileURLToPath(new URL('./mock/preview-entry.mjs', import.meta.url)));
const port = Number(process.argv[2] || 5195);

async function makeAudioSamples() {
  const directory = await mkdtemp(join(tmpdir(), 'bardo-lumen-audio-'));
  const samples = new Map();
  try {
    for (const {id, spoken} of VOICE_NOTES) {
      const input = join(directory, `${id}.aiff`);
      const output = join(directory, `${id}.mp3`);
      await run('say', ['-v', 'Paulina', '-r', '175', '-o', input, spoken]);
      await run('ffmpeg', ['-v', 'error', '-i', input, '-ac', '1', '-b:a', '64k', output]);
      samples.set(`/__lumen-audio/${id}.mp3`, await readFile(output));
    }
    return samples;
  } finally {
    await rm(directory, {recursive: true, force: true});
  }
}

const samples = await makeAudioSamples();
await run(process.execPath, [join(appRoot, 'scripts/assemble-source.mjs')], {cwd: appRoot});
const server = await createServer({
  root: appRoot,
  cacheDir: 'node_modules/.vite-lumen',
  configFile: join(appRoot, 'vite.config.js'),
  server: {
    host: '127.0.0.1', port, strictPort: true,
    fs: {allow: [appRoot, fileURLToPath(new URL('./mock/', import.meta.url)), fileURLToPath(new URL('../src/', import.meta.url))]},
  },
  plugins: [{
    name: 'bardo-lumen-demo',
    configureServer(vite) {
      vite.middlewares.use((request, response, next) => {
        const sample = samples.get(request.url);
        if (!sample) return next();
        response.writeHead(200, {'Content-Type': 'audio/mpeg', 'Content-Length': sample.length});
        response.end(sample);
      });
    },
    transformIndexHtml: {
      order: 'pre',
      handler: html => html
        .replace('<title>Bardo</title>', '<title>Bardo · Demo Lumen</title>')
        .replace('src="/src/main.jsx"', `src="/@fs${entry}"`),
    },
  }],
});
await server.listen();
console.log(`Bardo · Demo Lumen — http://127.0.0.1:${port}/#home`);
