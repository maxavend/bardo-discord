import {desktopBridge} from '../desktop/desktop-bridge.js';
import {describeMicrophoneError} from './recording-controller.js';

import {microphoneConstraints, readSignal, readSoundSettings} from '../voice/sound-settings.js';

let captureInUse = false;

export function canRecordAudio() {
  return typeof MediaRecorder !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia)
    && (Boolean(desktopBridge() || window.__BARDO_WEB__) || import.meta.env.DEV);
}

export function audioSourceOptions() {
  const desktop = desktopBridge();
  const systemLabel = desktop ? 'Audio del equipo' : 'Audio de una pestaña';
  const supportsSystem = Boolean(navigator.mediaDevices?.getDisplayMedia)
    && (desktop ? desktop.recording?.systemAudio === true : /(?:Chrome|Edg)\//.test(navigator.userAgent));
  return {desktop, systemLabel, supportsSystem};
}

export async function prepareAudioCapture(sources, preferences = readSoundSettings()) {
  if (captureInUse) throw new Error('Ya hay audio en uso en esta ventana. Detén la otra grabación para continuar.');
  captureInUse = true;
  const displays = [];
  const inputs = [];
  let closed = false;
  let context;
  let output;
  const close = () => {
    if (closed) return;
    closed = true;
    for (const stream of [...displays, output].filter(Boolean)) {
      for (const track of stream.getTracks()) track.stop();
    }
    if (context) void context.close().catch(() => {});
    captureInUse = false;
  };
  const {desktop, systemLabel} = audioSourceOptions();
  let openingMicrophone = false;
  try {
    // The picker must be opened during the click, before awaiting microphone permission.
    if (sources.includes('system')) {
      const display = await navigator.mediaDevices.getDisplayMedia({
        video: {displaySurface: desktop ? 'monitor' : 'browser', frameRate: {max: 1}},
        audio: true,
        ...(desktop ? {systemAudio: 'include'} : {systemAudio: 'exclude', monitorTypeSurfaces: 'exclude'}),
      });
      displays.push(display);
      const [video] = display.getVideoTracks();
      const surface = video?.getSettings().displaySurface;
      if (!desktop && surface && surface !== 'browser') {
        throw new Error('Elige una pestaña del navegador y activa Compartir audio de la pestaña.');
      }
      if (video) video.enabled = false;
      const track = display.getAudioTracks().find(track => track.readyState === 'live');
      if (!track) {
        throw new Error(desktop
          ? 'No recibimos audio del equipo. Revisa el permiso de grabación de audio en los ajustes del sistema.'
          : 'La pestaña no compartió audio. Inténtalo de nuevo con Compartir audio de la pestaña activado.');
      }
      inputs.push({id: 'system', label: systemLabel, track});
    }
    if (sources.includes('microphone')) {
      openingMicrophone = true;
      const microphone = await navigator.mediaDevices.getUserMedia({audio: microphoneConstraints(preferences)});
      displays.push(microphone);
      const track = microphone.getAudioTracks().find(track => track.readyState === 'live');
      if (!track) throw new Error('No encontramos un micrófono activo.');
      inputs.unshift({id: 'microphone', label: 'Micrófono', track});
      openingMicrophone = false;
    }

    context = new AudioContext();
    const mix = inputs.length === 2 ? context.createMediaStreamDestination() : null;
    for (const input of inputs) {
      const node = context.createMediaStreamSource(new MediaStream([input.track]));
      const meter = context.createAnalyser();
      meter.fftSize = 512;
      node.connect(meter);
      if (mix) {
        const gain = context.createGain();
        gain.gain.value = 0.5;
        node.connect(gain).connect(mix);
      }
      const samples = new Float32Array(meter.fftSize);
      input.signal = () => {
        meter.getFloatTimeDomainData(samples);
        return readSignal(samples);
      };
    }
    await context.resume();
    output = mix?.stream || new MediaStream([inputs[0].track]);
    if (inputs.some(({track}) => track.readyState !== 'live')) throw new Error('Se desconectó una de las fuentes. Vuelve a prepararla.');
    return {stream: output, inputs, preferences, close};
  } catch (error) {
    close();
    if (openingMicrophone) {
      const missingDevice = preferences.deviceId && ['OverconstrainedError', 'NotFoundError'].includes(error.name);
      const message = missingDevice ? 'El micrófono elegido ya no está disponible. Elige otra entrada en los ajustes de sonido.'
        : describeMicrophoneError(error, {desktop: Boolean(desktop)});
      throw Object.assign(new Error(message, {cause: error}), {
        source: 'microphone',
      });
    }
    if (['NotAllowedError', 'NotReadableError', 'AbortError'].includes(error.name)) {
      throw new Error(desktop
        ? 'No se pudo abrir el audio del equipo. Revisa los permisos de grabación de audio y vuelve a intentarlo.'
        : 'No se compartió audio. Elige una pestaña y activa Compartir audio de la pestaña.', {cause: error});
    }
    throw error;
  }
}
