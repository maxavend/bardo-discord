// Carga reproducible fuera del navegador. No lee datos ni escribe en disco.
import {parentPort, workerData} from 'node:worker_threads';
import {gzipSync} from 'node:zlib';

const input = Buffer.from(JSON.stringify(workerData));
parentPort.postMessage('ready');
function compress() {
  gzipSync(input);
  setImmediate(compress);
}
compress();
