import {Play, Pause, VolumeX, Download} from '@keyline-icons/react';
import { Volume2 } from '@keyline-icons/react/shadcn';
import {createPortal} from 'react-dom';
import {createRoot} from 'react-dom/client';
import {currentUserId, currentVoiceStorage} from './voice-storage.js';
import {formatMsToClock} from '../planner/session-assistant-engine.js';
import {downloadBlob, extensionForMimeType, sanitizeFileName} from '../planner/audio-exporter.js';
import {getDocsStorageScope} from '../docs-storage.js';
import {loadWaveform} from './waveform-cache.js';
import {waveformPeaks} from './audio-excerpt.js';
import {isVoiceNoteId, voiceNoteName} from './document-voice-reference.js';

// The reader renders sanitized HTML, while Plate renders React. A custom
// element lets both use the same player. Its controls and temporary blob URL
// live in the shadow tree, so cloning/saving a document never persists them.
class DocumentVoicePlayer extends HTMLElement {
  static observedAttributes = ['data-note-id'];

  constructor() {
    super();
    const root = this.attachShadow({mode: 'open'});
    // Slate preserves whitespace. Keep template indentation out of the rendered block.
    root.innerHTML = `
      <style>
        :host { display:block; margin:.75rem 0; min-width:0; container-type:inline-size; white-space:normal; }
        section { padding:12px; display:grid; gap:8px; background:var(--muted); color:var(--foreground);
          border:1px solid var(--border); border-radius:var(--radius-xl); }
        strong { font-size:.875rem; line-height:1.4; overflow-wrap:anywhere; }
        small { font-size:.78rem; color:var(--muted-foreground); }
        .player { display:grid; grid-template-columns:40px minmax(0,1fr) auto; grid-template-areas:"play wave tools" ". time ."; column-gap:10px; row-gap:3px; align-items:center; min-width:0; }
        .wave { grid-area:wave; min-width:0; overflow:hidden; position:relative; display:grid; align-items:center; height:32px; border-radius:var(--radius-sm); }
        .wave:has(input:focus-visible) { outline:2px solid var(--ring); outline-offset:1px; }
        .wave::before { content:""; position:absolute; inset:50% 0 auto; height:2px; border-radius:2px; background:linear-gradient(to right,var(--primary) var(--progress, 0%),var(--border) var(--progress, 0%)); }
        .wave[data-ready]::before { display:none; }
        .wave::after { content:""; position:absolute; inset-block:3px; left:clamp(0px, var(--progress, 0%), calc(100% - 2px));
          width:2px; border-radius:2px; background:var(--primary); pointer-events:none; }
        .wave:has(:disabled)::after { visibility:hidden; }
        .wave svg { position:relative; width:100%; height:25px; overflow:visible; }
        .peaks,.played { fill:none; stroke-linecap:round; stroke-width:1.4px; }
        .peaks { stroke:var(--muted-foreground); }
        .played { stroke:var(--primary); clip-path:inset(0 var(--remaining, 100%) 0 0); }
        input { position:absolute; inset:0; box-sizing:border-box; padding:0; margin:0; width:100%; height:100%; opacity:0; cursor:pointer; }
        .times { grid-area:time; display:flex; justify-content:space-between; gap:6px; font-size:11px; font-variant-numeric:tabular-nums; color:var(--muted-foreground); white-space:nowrap; }
        .actions { grid-area:tools; display:flex; gap:3px; justify-content:end; }
        button { display:inline-grid; place-items:center; width:32px; height:32px; padding:0; border:0; border-radius:50%;
          color:inherit; background:transparent; font:inherit; cursor:pointer; }

        button:focus-visible { outline:2px solid var(--ring); outline-offset:2px; }
        button svg { width:15px; height:15px; }
        .play { grid-area:play; width:40px; height:40px; background:var(--primary); color:var(--primary-foreground); }
        @media (hover: hover) and (pointer: fine) {
          button:hover { background:var(--accent); }
          .play:hover { background:color-mix(in oklab,var(--primary) 90%,var(--foreground)); }
        }
        @media (prefers-reduced-motion: no-preference) {
          button:not(:focus-visible) { transition:transform 120ms var(--ease-smooth-out, ease-out); }
          button:active:not(:focus-visible) { transform:scale(.97); }
        }
        .play svg { width:17px; height:17px; fill:currentColor; }
        .triangle { translate:1px 0; }
        .play[data-playing] .triangle, .play:not([data-playing]) .pause { display:none; }
        .speed { width:44px; height:32px; flex:none; border-radius:999px; background:var(--secondary); font-size:12px; font-variant-numeric:tabular-nums; }
        .speed:focus-visible { outline-offset:-2px; }
        .speed:active:not(:focus-visible) { transform:none; }
        .mute:not([aria-pressed="true"]) .silenced, .mute[aria-pressed="true"] .speaker { display:none; }
        [hidden],small:empty,audio { display:none; }
        @container (max-width: 360px) {
          section:has(.player:not([hidden])) {
            grid-template-columns:40px minmax(0,1fr) auto;
            grid-template-areas:"title title tools" "play wave wave" ". time time";
            align-items:center;
            column-gap:8px;
            row-gap:4px;
          }
          section:has(.player:not([hidden])) > strong { grid-area:title; }
          section:has(.player:not([hidden])) > small { grid-column:1 / -1; }
          .player:not([hidden]) { display:contents; }
          .actions { gap:1px; }
          .actions button:not(.speed) { width:32px; }
        }
        :host([data-compact]) { margin:0; }
        :host([data-compact]) section { padding:8px 0; background:transparent; border:0; border-radius:0; }
        :host([data-compact]) strong { font-weight:600; line-height:1.25rem; }
        :host([data-compact]) small, :host([data-compact]) .times { font-size:.75rem; line-height:1rem; }
      </style>
      <section aria-label="Nota de voz">
        <strong><slot></slot></strong>
        <small role="status"></small>
        <div class="player" hidden>
          <button class="play" type="button" aria-label="Reproducir nota de voz">
          </button>
          <div class="wave">
            <svg viewBox="0 0 384 32" preserveAspectRatio="none" aria-hidden="true">
              <path class="peaks" vector-effect="non-scaling-stroke"/><path class="played" vector-effect="non-scaling-stroke"/>
            </svg>
            <input type="range" min="0" max="1" step="any" value="0" aria-label="Posición de reproducción">
          </div>
          <div class="times" aria-hidden="true"><span>00:00</span><span>00:00</span></div>
          <div class="actions">
            <button class="speed" type="button" aria-label="Velocidad de reproducción, 1×" title="Cambiar velocidad">1×</button>
            <button class="mute" type="button" aria-label="Silenciar audio" aria-pressed="false" title="Silenciar audio">
            </button>
            <button class="download" type="button" aria-label="Descargar audio" title="Descargar audio">
            </button>
          </div>
        </div>
        <audio preload="metadata"></audio>
        <span class="icon-root" hidden></span>
      </section>`.trim().replace(/>\s+</g, '><');
    this.audio = root.querySelector('audio');
    this.player = root.querySelector('.player');
    this.status = root.querySelector('small');
    this.wave = root.querySelector('.wave');
    this.seek = root.querySelector('input');
    this.elapsed = root.querySelector('.times > :first-child');
    this.total = root.querySelector('.times > :last-child');
    const play = root.querySelector('.play');
    const speed = root.querySelector('.speed');
    const mute = root.querySelector('.mute');
    const rates = [0.75, 1, 1.25, 1.5, 2];
    play.addEventListener('click', () => {
      if (this.audio.paused) void this.audio.play().catch(() => this.showPlaybackError());
      else this.audio.pause();
    });
    const updatePlay = () => {
      play.toggleAttribute('data-playing', !this.audio.paused);
      play.setAttribute('aria-label', this.audio.paused ? 'Reproducir nota de voz' : 'Pausar nota de voz');
    };
    this.audio.addEventListener('play', updatePlay);
    this.audio.addEventListener('pause', updatePlay);
    this.audio.addEventListener('ended', updatePlay);
    this.audio.addEventListener('error', () => {
      if (this.audio.hasAttribute('src')) this.showPlaybackError();
    });
    for (const event of ['loadedmetadata', 'durationchange', 'timeupdate', 'emptied']) {
      this.audio.addEventListener(event, () => this.syncTime());
    }
    this.seek.addEventListener('input', () => {
      if (!Number.isFinite(this.audio.duration)) return;
      this.audio.currentTime = Number(this.seek.value);
      this.syncTime();
    });
    this.seek.addEventListener('keydown', event => {
      if (!Number.isFinite(this.audio.duration)) return;
      if (event.key === 'Home' || event.key === 'End') {
        event.stopPropagation();
        return;
      }
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      event.stopPropagation();
      const seconds = event.key === 'ArrowLeft' ? -1 : 1;
      this.audio.currentTime = Math.max(0, Math.min(this.audio.duration, this.audio.currentTime + seconds));
      this.syncTime();
    });
    speed.addEventListener('click', () => {
      const next = rates[(rates.indexOf(this.audio.playbackRate) + 1) % rates.length];
      this.audio.playbackRate = next;
      speed.textContent = `${next}×`;
      speed.setAttribute('aria-label', `Velocidad de reproducción, ${next}×`);
    });
    mute.addEventListener('click', () => {
      this.audio.muted = !this.audio.muted;
      mute.setAttribute('aria-pressed', String(this.audio.muted));
    });
    root.querySelector('.download').addEventListener('click', () => {
      if (!this.blob) return;
      const name = sanitizeFileName(voiceNoteName(this.textContent), 'Nota de voz');
      downloadBlob(this.blob, `${name}.${extensionForMimeType(this.blob.type)}`);
    });
  }

  syncTime() {
    const duration = Number.isFinite(this.audio.duration) ? this.audio.duration : 0;
    const time = this.audio.currentTime;
    const position = duration ? Math.min(100, time / duration * 100) : 0;
    this.seek.max = duration || 1;
    this.seek.value = time;
    this.seek.disabled = !duration;
    this.seek.setAttribute('aria-valuetext', `${formatMsToClock(time * 1000)} de ${formatMsToClock(duration * 1000)}`);
    this.elapsed.textContent = formatMsToClock(time * 1000);
    this.total.textContent = formatMsToClock(duration * 1000);
    this.wave.style.setProperty('--remaining', `${100 - position}%`);
    this.wave.style.setProperty('--progress', `${position}%`);
  }

  showPlaybackError() {
    this.status.textContent = 'No se pudo reproducir este archivo de audio.';
  }

  async drawWaveform(blob, token, identity) {
    const Decoder = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!Decoder || blob.size > 12 * 1024 * 1024) return;
    const isCurrent = () => this.loadToken === token && identity.user === currentUserId()
      && identity.scope === getDocsStorageScope();
    const peaks = await loadWaveform(identity, isCurrent, async () => {
      const buffer = await new Decoder(1, 1, 8000).decodeAudioData(await blob.arrayBuffer());
      return waveformPeaks(buffer);
    });
    if (!peaks || !isCurrent()) return;
    const path = peaks.map((peak, index) => {
      const height = Math.max(0.6, peak * 14);
      return `M${index * 4 + 2} ${16 - height}v${height * 2}`;
    }).join('');
    for (const line of this.wave.querySelectorAll('path')) line.setAttribute('d', path);
    this.wave.setAttribute('data-ready', '');
  }

  connectedCallback() {
    this.start();
  }

  attributeChangedCallback() {
    if (this.isConnected) this.start();
  }

  disconnectedCallback() {
    this.cancel();
    queueMicrotask(() => {
      if (this.isConnected || !this.iconRoot) return;
      this.iconRoot.unmount();
      this.iconRoot = null;
    });
  }

  mountIcons() {
    if (this.iconRoot) return;
    const shadow = this.shadowRoot;
    this.iconRoot = createRoot(shadow.querySelector('.icon-root'));
    this.iconRoot.render(<>
      {createPortal(<><Play className="triangle" aria-hidden="true" /><Pause className="pause" aria-hidden="true" /></>, shadow.querySelector('.play'))}
      {createPortal(<><Volume2 className="speaker" aria-hidden="true" /><VolumeX className="silenced" aria-hidden="true" /></>, shadow.querySelector('.mute'))}
      {createPortal(<Download aria-hidden="true" />, shadow.querySelector('.download'))}
    </>);
  }

  cancel() {
    this.loadToken = null;
    this.blob = null;
    this.observer?.disconnect();
    if (this.objectUrl) {
      this.audio.pause();
      this.audio.removeAttribute('src');
      this.audio.load();
      URL.revokeObjectURL(this.objectUrl);
      this.objectUrl = null;
    }
  }

  start() {
    this.cancel();
    this.player.hidden = true;
    this.wave.removeAttribute('data-ready');
    for (const line of this.wave.querySelectorAll('path')) line.removeAttribute('d');
    this.status.textContent = 'Cargando nota de voz…';
    const token = {};
    this.loadToken = token;
    const load = async () => {
      this.observer?.disconnect();
      const id = this.getAttribute('data-note-id');
      const user = currentUserId();
      try {
        const scope = getDocsStorageScope();
        const entry = isVoiceNoteId(id) ? await currentVoiceStorage()?.getAudioEntry(id) : null;
        if (this.loadToken !== token || currentUserId() !== user || getDocsStorageScope() !== scope) return;
        const blob = entry?.blob;
        if (!blob) {
          this.status.textContent = 'Esta nota no está disponible en esta cuenta o dispositivo.';
          return;
        }
        this.objectUrl = URL.createObjectURL(blob);
        this.blob = blob;
        this.audio.src = this.objectUrl;
        this.mountIcons();
        this.player.hidden = false;
        this.syncTime();
        // Preparar los controles cerca del viewport, pero decodificar solo
        // cuando la onda sea visible. Así se puede enfocar la nota recién insertada.
        const draw = () => this.drawWaveform(blob, token, {user, scope, id, revision: entry.revision ?? null});
        if (globalThis.IntersectionObserver) {
          this.observer = new IntersectionObserver(entries => {
            if (this.loadToken !== token || !entries.some(entry => entry.isIntersecting)) return;
            this.observer.disconnect();
            void draw().catch(() => {});
          });
          this.observer.observe(this.wave);
        } else {
          void draw().catch(() => {});
        }
        this.status.textContent = '';
      } catch {
        if (this.loadToken === token) this.status.textContent = 'No pudimos leer el audio de este dispositivo.';
      }
    };
    if (!globalThis.IntersectionObserver) {
      void load();
      return;
    }
    this.observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting) && this.loadToken === token) void load();
    }, {rootMargin: '100px'});
    this.observer.observe(this);
  }
}

if (!customElements.get('bardo-voice-note')) customElements.define('bardo-voice-note', DocumentVoicePlayer);
