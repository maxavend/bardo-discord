import{o as e}from"./rolldown-runtime.BCiCTKAo.js";import{n as t,r as n,t as r}from"./react-vendor.RW6uIMVN.js";import{cn as i}from"./composite.DVgqkfe5.js";import{t as a}from"./download.SZZxlRim.js";import{T as o,c as s,f as c,n as l,o as u,w as d,y as f}from"./audio-exporter.Ce_wBmKa.js";import{_ as p,h as m}from"./docs-text.DA0iIL2R.js";import{n as h}from"./audio-excerpt.ZYG8Bbwc.js";var g=i(`list`,[[`path`,{d:`M3 5h.01`,key:`18ugdj`}],[`path`,{d:`M3 12h.01`,key:`nlz23k`}],[`path`,{d:`M3 19h.01`,key:`noohij`}],[`path`,{d:`M8 5h13`,key:`1pao27`}],[`path`,{d:`M8 12h13`,key:`1za7za`}],[`path`,{d:`M8 19h13`,key:`m83p4d`}]]),_=i(`volume-2`,[[`path`,{d:`M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z`,key:`uqj9uw`}],[`path`,{d:`M16 9a5 5 0 0 1 0 6`,key:`1q6k2b`}],[`path`,{d:`M19.364 18.364a9 9 0 0 0 0-12.728`,key:`ijwkga`}]]),v=i(`volume-x`,[[`path`,{d:`M11 4.702a.7.7 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.7.7 0 0 0 11 19.298z`,key:`1p7khw`}],[`path`,{d:`m16.5 14.5 5-5`,key:`cul3yw`}],[`path`,{d:`m16.5 9.5 5 5`,key:`1akey5`}]]),y=e(n(),1),b=t(),x=r();function S(){return window.__BARDO_USER__?.id||!1}function C(){let e=S();return e?f(globalThis.indexedDB,`personal:${e}`):null}var w=class extends HTMLElement{static observedAttributes=[`data-note-id`];constructor(){super();let e=this.attachShadow({mode:`open`});e.innerHTML=`<style>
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
      </section>`.replace(/>\s+</g,`><`),this.audio=e.querySelector(`audio`),this.player=e.querySelector(`.player`),this.status=e.querySelector(`small`),this.wave=e.querySelector(`.wave`),this.seek=e.querySelector(`input`),this.elapsed=e.querySelector(`.times > :first-child`),this.total=e.querySelector(`.times > :last-child`);let t=e.querySelector(`.play`),n=e.querySelector(`.speed`),r=e.querySelector(`.mute`),i=[.75,1,1.25,1.5,2];t.addEventListener(`click`,()=>{this.audio.paused?this.audio.play().catch(()=>this.showPlaybackError()):this.audio.pause()});let a=()=>{t.toggleAttribute(`data-playing`,!this.audio.paused),t.setAttribute(`aria-label`,this.audio.paused?`Reproducir nota de voz`:`Pausar nota de voz`)};this.audio.addEventListener(`play`,a),this.audio.addEventListener(`pause`,a),this.audio.addEventListener(`ended`,a),this.audio.addEventListener(`error`,()=>{this.audio.hasAttribute(`src`)&&this.showPlaybackError()});for(let e of[`loadedmetadata`,`durationchange`,`timeupdate`,`emptied`])this.audio.addEventListener(e,()=>this.syncTime());this.seek.addEventListener(`input`,()=>{Number.isFinite(this.audio.duration)&&(this.audio.currentTime=Number(this.seek.value),this.syncTime())}),this.seek.addEventListener(`keydown`,e=>{if(e.key===`Home`||e.key===`End`){e.stopPropagation();return}if(e.key!==`ArrowLeft`&&e.key!==`ArrowRight`)return;e.preventDefault(),e.stopPropagation();let t=e.key===`ArrowLeft`?-1:1;this.audio.currentTime=Math.max(0,Math.min(this.audio.duration,this.audio.currentTime+t)),this.syncTime()}),n.addEventListener(`click`,()=>{let e=i[(i.indexOf(this.audio.playbackRate)+1)%i.length];this.audio.playbackRate=e,n.textContent=`${e}×`,n.setAttribute(`aria-label`,`Velocidad de reproducción, ${e}×`)}),r.addEventListener(`click`,()=>{this.audio.muted=!this.audio.muted,r.setAttribute(`aria-pressed`,String(this.audio.muted))}),e.querySelector(`.download`).addEventListener(`click`,()=>{if(!this.blob)return;let e=s(p(this.textContent),`Nota de voz`);l(this.blob,`${e}.${u(this.blob.type)}`)})}syncTime(){let e=Number.isFinite(this.audio.duration)?this.audio.duration:0,t=this.audio.currentTime,n=e?Math.min(100,t/e*100):0;this.seek.max=e||1,this.seek.value=t,this.seek.disabled=!e,this.seek.setAttribute(`aria-valuetext`,`${c(t*1e3)} de ${c(e*1e3)}`),this.elapsed.textContent=c(t*1e3),this.total.textContent=c(e*1e3),this.wave.style.setProperty(`--remaining`,`${100-n}%`),this.wave.style.setProperty(`--progress`,`${n}%`)}showPlaybackError(){this.status.textContent=`No se pudo reproducir este archivo de audio.`}async drawWaveform(e,t){let n=window.OfflineAudioContext||window.webkitOfflineAudioContext;if(!n||e.size>12582912)return;let r=await new n(1,1,8e3).decodeAudioData(await e.arrayBuffer());if(this.loadToken!==t)return;let i=h(r).map((e,t)=>{let n=Math.max(.6,e*14);return`M${t*4+2} ${16-n}v${n*2}`}).join(``);for(let e of this.wave.querySelectorAll(`path`))e.setAttribute(`d`,i);this.wave.setAttribute(`data-ready`,``)}connectedCallback(){this.start()}attributeChangedCallback(){this.isConnected&&this.start()}disconnectedCallback(){this.cancel(),queueMicrotask(()=>{!this.isConnected&&this.iconRoot&&(this.iconRoot.unmount(),this.iconRoot=null)})}mountIcons(){if(this.iconRoot)return;let e=this.shadowRoot;this.iconRoot=(0,b.createRoot)(e.querySelector(`.icon-root`)),this.iconRoot.render((0,x.jsxs)(x.Fragment,{children:[(0,y.createPortal)((0,x.jsxs)(x.Fragment,{children:[(0,x.jsx)(d,{className:`triangle`,"aria-hidden":`true`}),(0,x.jsx)(o,{className:`pause`,"aria-hidden":`true`})]}),e.querySelector(`.play`)),(0,y.createPortal)((0,x.jsxs)(x.Fragment,{children:[(0,x.jsx)(_,{className:`speaker`,"aria-hidden":`true`}),(0,x.jsx)(v,{className:`silenced`,"aria-hidden":`true`})]}),e.querySelector(`.mute`)),(0,y.createPortal)((0,x.jsx)(a,{"aria-hidden":`true`}),e.querySelector(`.download`))]}))}cancel(){this.loadToken=null,this.observer?.disconnect(),this.objectUrl&&=(this.audio.pause(),this.audio.removeAttribute(`src`),this.audio.load(),URL.revokeObjectURL(this.objectUrl),null)}start(){this.cancel(),this.player.hidden=!0,this.blob=null,this.wave.removeAttribute(`data-ready`);for(let e of this.wave.querySelectorAll(`path`))e.removeAttribute(`d`);this.status.textContent=`Cargando nota de voz…`;let e={};this.loadToken=e;let t=async()=>{this.observer?.disconnect();let t=this.getAttribute(`data-note-id`),n=S();try{let r=m(t)?await C()?.get(t):null;if(this.loadToken!==e||S()!==n)return;if(!r){this.status.textContent=`Esta nota no está disponible en esta cuenta o dispositivo.`;return}this.objectUrl=URL.createObjectURL(r),this.blob=r,this.audio.src=this.objectUrl,this.mountIcons(),this.player.hidden=!1,this.syncTime(),this.drawWaveform(r,e).catch(()=>{}),this.status.textContent=``}catch{this.loadToken===e&&(this.status.textContent=`No pudimos leer el audio de este dispositivo.`)}};globalThis.IntersectionObserver?(this.observer=new IntersectionObserver(n=>{n.some(e=>e.isIntersecting)&&this.loadToken===e&&t()},{rootMargin:`100px`}),this.observer.observe(this)):t()}};customElements.get(`bardo-voice-note`)||customElements.define(`bardo-voice-note`,w);export{g as n,C as t};