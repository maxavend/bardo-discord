import{o as e}from"./rolldown-runtime.BCiCTKAo.js";import{n as t,r as n,t as r}from"./react-vendor.RW6uIMVN.js";import{k as i}from"./index.DWb7Cq8t.js";import{Dt as a,G as o,Tt as s,an as c,on as l}from"./Combination.CDb2GITZ.js";import{_ as u,h as d}from"./docs-text.CUtA9Lfs.js";import{l as f}from"./recording-storage.rDI6vQ6O.js";import{currentUserId as p,currentVoiceStorage as m}from"./voice-storage.BKExeTG3.js";import{c as h,f as g,n as _,o as v}from"./audio-exporter.B2nH-fLB.js";import{n as y}from"./audio-excerpt.DeuG1l3-.js";var b=e(n(),1),x=t(),S=r(),C=class extends HTMLElement{static observedAttributes=[`data-note-id`];constructor(){super();let e=this.attachShadow({mode:`open`});e.innerHTML=`<style>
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
      </section>`.replace(/>\s+</g,`><`),this.audio=e.querySelector(`audio`),this.player=e.querySelector(`.player`),this.status=e.querySelector(`small`),this.wave=e.querySelector(`.wave`),this.seek=e.querySelector(`input`),this.elapsed=e.querySelector(`.times > :first-child`),this.total=e.querySelector(`.times > :last-child`);let t=e.querySelector(`.play`),n=e.querySelector(`.speed`),r=e.querySelector(`.mute`),i=[.75,1,1.25,1.5,2];t.addEventListener(`click`,()=>{this.audio.paused?this.audio.play().catch(()=>this.showPlaybackError()):this.audio.pause()});let a=()=>{t.toggleAttribute(`data-playing`,!this.audio.paused),t.setAttribute(`aria-label`,this.audio.paused?`Reproducir nota de voz`:`Pausar nota de voz`)};this.audio.addEventListener(`play`,a),this.audio.addEventListener(`pause`,a),this.audio.addEventListener(`ended`,a),this.audio.addEventListener(`error`,()=>{this.audio.hasAttribute(`src`)&&this.showPlaybackError()});for(let e of[`loadedmetadata`,`durationchange`,`timeupdate`,`emptied`])this.audio.addEventListener(e,()=>this.syncTime());this.seek.addEventListener(`input`,()=>{Number.isFinite(this.audio.duration)&&(this.audio.currentTime=Number(this.seek.value),this.syncTime())}),this.seek.addEventListener(`keydown`,e=>{if(!Number.isFinite(this.audio.duration))return;if(e.key===`Home`||e.key===`End`){e.stopPropagation();return}if(e.key!==`ArrowLeft`&&e.key!==`ArrowRight`)return;e.preventDefault(),e.stopPropagation();let t=e.key===`ArrowLeft`?-1:1;this.audio.currentTime=Math.max(0,Math.min(this.audio.duration,this.audio.currentTime+t)),this.syncTime()}),n.addEventListener(`click`,()=>{let e=i[(i.indexOf(this.audio.playbackRate)+1)%i.length];this.audio.playbackRate=e,n.textContent=`${e}×`,n.setAttribute(`aria-label`,`Velocidad de reproducción, ${e}×`)}),r.addEventListener(`click`,()=>{this.audio.muted=!this.audio.muted,r.setAttribute(`aria-pressed`,String(this.audio.muted))}),e.querySelector(`.download`).addEventListener(`click`,()=>{if(!this.blob)return;let e=h(u(this.textContent),`Nota de voz`);_(this.blob,`${e}.${v(this.blob.type)}`)})}syncTime(){let e=Number.isFinite(this.audio.duration)?this.audio.duration:0,t=this.audio.currentTime,n=e?Math.min(100,t/e*100):0;this.seek.max=e||1,this.seek.value=t,this.seek.disabled=!e,this.seek.setAttribute(`aria-valuetext`,`${g(t*1e3)} de ${g(e*1e3)}`),this.elapsed.textContent=g(t*1e3),this.total.textContent=g(e*1e3),this.wave.style.setProperty(`--remaining`,`${100-n}%`),this.wave.style.setProperty(`--progress`,`${n}%`)}showPlaybackError(){this.status.textContent=`No se pudo reproducir este archivo de audio.`}async drawWaveform(e,t,n){let r=window.OfflineAudioContext||window.webkitOfflineAudioContext;if(!r||e.size>12582912)return;let a=()=>this.loadToken===t&&n.user===p()&&n.scope===i(),o=await f(n,a,async()=>{let t=await new r(1,1,8e3).decodeAudioData(await e.arrayBuffer());return y(t)});if(!o||!a())return;let s=o.map((e,t)=>{let n=Math.max(.6,e*14);return`M${t*4+2} ${16-n}v${n*2}`}).join(``);for(let e of this.wave.querySelectorAll(`path`))e.setAttribute(`d`,s);this.wave.setAttribute(`data-ready`,``)}connectedCallback(){this.start()}attributeChangedCallback(){this.isConnected&&this.start()}disconnectedCallback(){this.cancel(),queueMicrotask(()=>{!this.isConnected&&this.iconRoot&&(this.iconRoot.unmount(),this.iconRoot=null)})}mountIcons(){if(this.iconRoot)return;let e=this.shadowRoot;this.iconRoot=(0,x.createRoot)(e.querySelector(`.icon-root`)),this.iconRoot.render((0,S.jsxs)(S.Fragment,{children:[(0,b.createPortal)((0,S.jsxs)(S.Fragment,{children:[(0,S.jsx)(a,{className:`triangle`,"aria-hidden":`true`}),(0,S.jsx)(s,{className:`pause`,"aria-hidden":`true`})]}),e.querySelector(`.play`)),(0,b.createPortal)((0,S.jsxs)(S.Fragment,{children:[(0,S.jsx)(c,{className:`speaker`,"aria-hidden":`true`}),(0,S.jsx)(l,{className:`silenced`,"aria-hidden":`true`})]}),e.querySelector(`.mute`)),(0,b.createPortal)((0,S.jsx)(o,{"aria-hidden":`true`}),e.querySelector(`.download`))]}))}cancel(){this.loadToken=null,this.blob=null,this.observer?.disconnect(),this.objectUrl&&=(this.audio.pause(),this.audio.removeAttribute(`src`),this.audio.load(),URL.revokeObjectURL(this.objectUrl),null)}start(){this.cancel(),this.player.hidden=!0,this.wave.removeAttribute(`data-ready`);for(let e of this.wave.querySelectorAll(`path`))e.removeAttribute(`d`);this.status.textContent=`Cargando nota de voz…`;let e={};this.loadToken=e;let t=async()=>{this.observer?.disconnect();let t=this.getAttribute(`data-note-id`),n=p();try{let r=i(),a=d(t)?await m()?.getAudioEntry(t):null;if(this.loadToken!==e||p()!==n||i()!==r)return;let o=a?.blob;if(!o){this.status.textContent=`Esta nota no está disponible en esta cuenta o dispositivo.`;return}this.objectUrl=URL.createObjectURL(o),this.blob=o,this.audio.src=this.objectUrl,this.mountIcons(),this.player.hidden=!1,this.syncTime();let s=()=>this.drawWaveform(o,e,{user:n,scope:r,id:t,revision:a.revision??null});globalThis.IntersectionObserver?(this.observer=new IntersectionObserver(t=>{this.loadToken===e&&t.some(e=>e.isIntersecting)&&(this.observer.disconnect(),s().catch(()=>{}))}),this.observer.observe(this.wave)):s().catch(()=>{}),this.status.textContent=``}catch{this.loadToken===e&&(this.status.textContent=`No pudimos leer el audio de este dispositivo.`)}};globalThis.IntersectionObserver?(this.observer=new IntersectionObserver(n=>{n.some(e=>e.isIntersecting)&&this.loadToken===e&&t()},{rootMargin:`100px`}),this.observer.observe(this)):t()}};customElements.get(`bardo-voice-note`)||customElements.define(`bardo-voice-note`,C);