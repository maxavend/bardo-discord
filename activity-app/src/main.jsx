import {privateSpace} from './private-workspace.js';
import React, {lazy, Suspense, useState, useEffect, useCallback, useRef} from 'react';
import {createRoot} from 'react-dom/client';
import {applyDiscordTheme, collectDiscordThemeDiagnostics} from './discord-theme.js';
import {BootSkeleton} from './loading/LoadingSkeleton.jsx';
import {parseRoute} from './app-route.js';
import {isLeavingPage, reloadIfVersionChanged, retryAssetAndReload} from './app-version.js';
import {warmRouteModule} from './route-modules.js';
import {syncThemePreference} from './theme-sync.js';
import {authenticateBardoDiscord, isEmbeddedActivity, launchCustomId, logBreadcrumb} from './production-discord-auth.js';
import {reportChannelAccessFailure} from './production-launch-auth.js';
import {desktopBridge, isDesktopApp} from './desktop/desktop-bridge.js';
import '@fontsource-variable/inter/opsz.css';
import './styles.css';
import './desktop/title-bar.css';
import './editor-focus.css';
import './keyboard-sticky.css';
import './keyboard-sticky.js';
import './no-zoom.js';

const loadApp = () => import('./App.jsx');
// Pantallas previas al canal en la web: Discord nunca las descarga.
const WebGate = lazy(() => import('./web/WebGate.jsx').then(module => ({default: module.WebGate})));
// Bardo para escritorio: menú nativo, selector rápido y atajos. La web no lo descarga.
const DesktopShell = lazy(() => import('./desktop/DesktopShell.jsx').then(module => ({default: module.DesktopShell})));
if (isDesktopApp()) {
  document.documentElement.dataset.bardoDesktop = 'true';
  const titleBar = desktopBridge().titleBar;
  // El preload activa el diseño únicamente cuando la ventana acepta el protocolo.
  if (titleBar?.version === 1) void titleBar.ready().catch(() => {});
}

function requestedRouteType(customId) {
  const target = customId?.slice('bardo:open:'.length);
  if (!target) return parseRoute().type;
  if (target === 'planner' || target.startsWith('planner-session:')) return 'planner';
  if (target === 'kanban' || target.startsWith('kanban-card:')) return 'kanban';
  if (target === 'new-doc' || target.startsWith('new-doc:')) return 'new';
  if (target.startsWith('edit:')) return 'edit';
  if (target === 'docs') return 'library';
  if (target === 'home') return 'home';
  return 'doc';
}

// Choose only a layout here. Content and account storage are read after authentication.
function requestedBootVariant() {
  const params = new URLSearchParams(location.search);
  const embedded = isEmbeddedActivity();
  const web = isDesktopApp() || Boolean(document.querySelector('meta[name="bardo-web"]'));
  if (web && !embedded && !(params.get('guild') && params.get('channel')) && !window.__BARDO_CHANNEL_ID__) return 'gate';

  const customId = launchCustomId(window.__BARDO_DISCORD_SDK__);
  const type = requestedRouteType(customId);
  if (type === 'planner') {
    const detail = customId ? customId.startsWith('bardo:open:planner-session:')
      : parseRoute().tab !== 'home';
    return detail ? 'agenda' : 'meetings';
  }
  return {voice: 'voice', library: 'documents', doc: 'reader', edit: 'reader', new: 'reader', kanban: 'board'}[type] || 'home';
}

function ActivityBootShell({stage, variant = requestedBootVariant()}) {
  const labels = {
    authorize_started: 'Esperando autorización de Discord…',
    authorize_success: 'Verificando tu sesión…',
    token_exchange_success: 'Verificando tu sesión…',
    authenticate_success: 'Verificando tu sesión…',
    docs_hydrated: 'Abriendo tu espacio…',
  };
  return <BootSkeleton variant={variant} label={labels[stage]} showStatus={stage === 'authorize_started'}
    withSpaceContext={variant === 'home' && isEmbeddedActivity()} />;
}

function ThemeDiagnosticsOverlay() {
  const [diagnostics, setDiagnostics] = useState(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('bardo_theme_debug') !== '1') return undefined;
    const refresh = () => setDiagnostics(collectDiscordThemeDiagnostics());
    refresh();
    const timer = window.setInterval(refresh, 500);
    return () => window.clearInterval(timer);
  }, []);

  if (!diagnostics) return null;
  return (
    <pre className="theme-diagnostics" aria-label="Diagnóstico temporal del tema">
      {JSON.stringify(diagnostics, null, 2)}
    </pre>
  );
}

// ── Error screen — same visual language, clear recovery ─────────────────────
function ActivityErrorShell({message, onRetry, retryLabel = 'Intentar de nuevo', pickerHref}) {
  const [retrying, setRetrying] = useState(false);
  const retry = async () => {
    setRetrying(true);
    try { await onRetry(); } finally { setRetrying(false); }
  };
  return (
    <main className="boot-screen" aria-live="polite">
      <section className="boot-content boot-content--error" aria-label="Error al cargar Bardo">
        <p className="boot-eyebrow">Error al abrir Bardo</p>
        <h1>No pudimos abrir tu espacio</h1>
        <p className="boot-error-message">{message}</p>
        <button className="boot-retry-button" type="button" disabled={retrying} onClick={retry}>
          {retrying ? 'Reintentando…' : retryLabel}
        </button>
        {pickerHref && <a href={pickerHref}>{privateSpace() ? 'Ver espacios privados' : 'Elegir otro canal'}</a>}
      </section>
    </main>
  );
}

// ── Recuperación ante fallos fuera del arranque ─────────────────────────────
// Sin esto, un error al dibujar desmonta toda la app y queda la pantalla vacía.
const CHUNK_ERROR_MESSAGE = 'No pudimos descargar una parte de Bardo. Revisa tu conexión y vuelve a cargar la página.';
const isStaleChunkError = error => /dynamically imported module|Importing a module script failed|error loading dynamically imported|Unable to preload CSS/i
  .test(String(error?.message || error || ''));

/** Los diagnósticos de carga solo incluyen metadatos del bundle de Bardo. */
async function reportClientError(kind, error) {
  try {
    if (isLeavingPage() || !(document.querySelector('meta[name="bardo-web"]') || isEmbeddedActivity() || isDesktopApp())) return;
    const build = document.querySelector('script[type="module"][src*="/assets/index"]')?.getAttribute('src');
    const report = {kind, build};
    const assetUrl = kind !== 'render' && String(error?.message || '').match(/https?:\/\/[^\s'")]+/)?.[0];
    if (assetUrl) {
      const url = new URL(assetUrl);
      if (url.origin === location.origin && /^\/assets\/[\w.-]+\.(js|css)$/.test(url.pathname)) {
        report.asset = url.pathname;
        try {
          const response = await fetch(url.pathname, {method: 'HEAD', cache: 'no-store', credentials: 'omit', redirect: 'error'});
          report.status = response.status;
        } catch {
          report.status = 0;
        }
      }
    }
    const payload = JSON.stringify(report);
    if (isLeavingPage()) return;
    if (!navigator.sendBeacon?.('/api/client-error', new Blob([payload], {type: 'application/json'}))) {
      fetch('/api/client-error', {method: 'POST', body: payload, keepalive: true, headers: {'Content-Type': 'application/json'}}).catch(() => {});
    }
  } catch {
    // El aviso es solo diagnóstico.
  }
}

window.addEventListener('vite:preloadError', (event) => {
  reportClientError('preload', event.payload);
  // El límite de errores de la vista recupera un módulo obsoleto al abrirlo.
  // Pasar el puntero por una pestaña no debe recargar el trabajo en curso.
});

class RootErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = {error: null};
  }

  static getDerivedStateFromError(error) {
    return {error};
  }

  componentDidCatch(error, info) {
    console.error('Bardo render failed:', error, info?.componentStack);
    logBreadcrumb('render_error', {error: error instanceof Error ? error.message : String(error)});
    const stale = isStaleChunkError(error);
    reportClientError(stale ? 'chunk' : 'render', error);
    if (stale) void reloadIfVersionChanged();
  }

  render() {
    if (!this.state.error) return this.props.children;
    const stale = isStaleChunkError(this.state.error);
    return (
      <ActivityErrorShell
        message={stale
          ? CHUNK_ERROR_MESSAGE
          : 'Algo falló al mostrar esta pantalla. Vuelve a cargar la página para abrir tu espacio.'}
        retryLabel="Volver a cargar"
        onRetry={stale ? retryAssetAndReload : () => window.location.reload()}
      />
    );
  }
}

function DocumentOnlyUnavailable({message, onRetry}) {
  return (
    <main className="app-root min-h-screen flex items-center justify-center p-6 bg-background text-foreground">
      <div className="container-surface flex flex-col items-center gap-4 max-w-md text-center p-6 rounded-2xl bg-surface border border-border">
        <div className="w-12 h-12 rounded-2xl bg-warning/10 border border-warning/20 flex items-center justify-center text-warning text-xl">
          📄
        </div>
        <p className="text-sm text-muted-foreground">{message}</p>
        {onRetry && (
          <button className="boot-retry-button" type="button" onClick={onRetry}>
            Reintentar
          </button>
        )}
      </div>
    </main>
  );
}

function ThemedApp({App, productionState, onRetry}) {
  if (productionState?.active && !productionState?.ready) {
    return <DocumentOnlyUnavailable message={productionState.message || 'No se pudo cargar Bardo. Inténtalo de nuevo.'} onRetry={onRetry} />;
  }
  return <App />;
}

function ActivityRoot() {
  const [status, setStatus] = useState('booting');
  const [App, setApp] = useState(null);
  const [stage, setStage] = useState('activity_boot_started');
  const [errorMessage, setErrorMessage] = useState('');
  const [productionState, setProductionState] = useState({active: false, ready: true, documentId: null});
  const [webGate, setWebGate] = useState(null);
  const [accessFailure, setAccessFailure] = useState(() => window.__bardoChannelAccessFailure || null);
  const booting = useRef(false);
  const loadingPreview = import.meta.env.DEV && new URLSearchParams(window.location.search).get('bardo_loading') === '1';

  const runBootstrap = useCallback(async () => {
    if (booting.current) return;
    booting.current = true;
    try {
      applyDiscordTheme({allowSystem: false});
      setStatus('booting');
      setErrorMessage('');
      setWebGate(null);

      const auth = await authenticateBardoDiscord({
        onStageChange: (nextStage) => setStage(nextStage),
      });
      // Wait one frame for Discord mobile to finish applying its host color
      // scheme, then resolve the Activity theme before rendering the app.
      // rAF never fires while the page is hidden (Activity opened in the
      // background), so cap the wait instead of stalling on the boot screen.
      if (auth.sdk) await new Promise((resolve) => {
        requestAnimationFrame(() => resolve());
        window.setTimeout(resolve, 100);
      });
      applyDiscordTheme();

      // Web sin canal abierto: entrar con Discord o elegir dónde trabajar.
      if (auth.gate) {
        setWebGate(auth);
        setStatus('gate');
        return;
      }

      if (auth.embedded && !auth.ready) {
        window.__BARDO_PRODUCTION__ = true;
        setProductionState({
          active: true,
          ready: false,
          documentId: null,
          message: auth.message || 'No pudimos verificar tu sesión de Discord. Inténtalo de nuevo.',
        });
        setStatus('error');
        setErrorMessage(auth.message || 'No pudimos verificar tu sesión de Discord. Inténtalo de nuevo.');
        return;
      }

      // Los módulos de trabajo solo se descargan al abrir un espacio.
      warmRouteModule(requestedRouteType(auth.customId));
      const appModule = loadApp();
      if (auth.embedded) {
        // El tema guardado en la cuenta llega junto con el resto del arranque.
        const themeSync = syncThemePreference();
        setStage('docs_hydrated');
        logBreadcrumb('docs_hydrated');
        const prepare = import('./production-bridge.js').then(({prepareBardoProduction}) => prepareBardoProduction(auth));
        await Promise.all([appModule, prepare]);

        await Promise.race([themeSync, new Promise(resolve => window.setTimeout(resolve, 1500))]);
        setStage('document_resolved');
        logBreadcrumb('document_resolved');
        setStage('render_ready');
        logBreadcrumb('render_ready');
        setProductionState({
          active: true,
          ready: true,
          documentId: window.__BARDO_DOCUMENT_ID__ || null,
        });
      } else {
        setProductionState({active: false, ready: true, documentId: null});
      }

      const {default: ReadyApp} = await appModule;
      setApp(() => ReadyApp);
      setStatus('ready');
    } catch (error) {
      if (isLeavingPage()) return;
      if (isStaleChunkError(error)) {
        if (await reloadIfVersionChanged() || isLeavingPage()) return;
        setErrorMessage(CHUNK_ERROR_MESSAGE);
        setStatus('chunk-error');
        return;
      }
      console.error('Bardo Activity bootstrap failed:', error);
      const msg = error instanceof Error ? error.message : 'Error desconocido al inicializar Bardo.';
      logBreadcrumb('bootstrap_error', {error: msg});
      setErrorMessage(msg);
      setStatus('error');
    } finally {
      booting.current = false;
    }
  }, []);

  useEffect(() => {
    const onDenied = event => setAccessFailure(event.detail);
    window.addEventListener('bardo-channel-access-lost', onDenied);
    runBootstrap();
    return () => window.removeEventListener('bardo-channel-access-lost', onDenied);
  }, [runBootstrap]);

  useEffect(() => {
    if (status !== 'ready' || !productionState.active || accessFailure) return;
    let active = true;
    let pending = null;
    const checkAccess = async () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine || pending) return;
      const controller = new AbortController();
      pending = controller;
      const timeout = window.setTimeout(() => controller.abort(), 10_000);
      try {
        const response = await fetch('/api/discord/channel-context', {
          method: 'HEAD', cache: 'no-store', signal: controller.signal,
        });
        if (!active) return;
        reportChannelAccessFailure(response.status);
        const space = privateSpace();
        if (space && response.ok) {
          const role = response.headers.get('X-Bardo-Space-Role');
          const archived = response.headers.get('X-Bardo-Space-Archived');
          if ((role && role !== space.role) || (archived !== null && (archived === '1') !== Boolean(space.archivedAt))) {
            // Guardar el último cambio antes de retirar los controles de edición.
            if (window.__bardoBeforeNavigate?.() !== false) setAccessFailure('changed');
          } else {
            window.dispatchEvent(new Event('bardo-private-access-check'));
          }
        }
      } catch {
        // Without a response we cannot distinguish disconnection from denial.
      } finally {
        clearTimeout(timeout);
        pending = null;
      }
    };
    const onPageShow = event => { if (event.persisted) void checkAccess(); };
    const interval = window.setInterval(checkAccess, 60_000);
    document.addEventListener('visibilitychange', checkAccess);
    window.addEventListener('online', checkAccess);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      active = false;
      pending?.abort();
      clearInterval(interval);
      document.removeEventListener('visibilitychange', checkAccess);
      window.removeEventListener('online', checkAccess);
      window.removeEventListener('pageshow', onPageShow);
    };
  }, [status, productionState.active, accessFailure]);

  if (loadingPreview) {
    return <><ActivityBootShell stage="activity_boot_started" /><ThemeDiagnosticsOverlay /></>;
  }

  if (accessFailure) {
    const expired = accessFailure === 401;
    const changed = accessFailure === 'changed';
    return <ActivityErrorShell
      message={changed ? 'Tus permisos en este espacio cambiaron. Vuelve a abrirlo para continuar.' : expired ? 'Tu sesión venció. Vuelve a entrar a Bardo.' : privateSpace() ? 'Ya no tienes acceso a este espacio.' : 'Ya no tienes acceso a este canal de Discord.'}
      onRetry={() => window.location.reload()}
      retryLabel={changed ? 'Volver a abrir' : expired ? 'Volver a entrar' : 'Reintentar'}
      pickerHref={!expired && window.__BARDO_WEB__ ? (privateSpace() ? '/?private=1' : isDesktopApp() ? '/?pick=1' : '/') : null}
    />;
  }

  if (status === 'gate') {
    return <Suspense fallback={<ActivityBootShell variant="gate" />}><WebGate gate={webGate} onRetry={runBootstrap} /></Suspense>;
  }

  if (status === 'booting') {
    return <><ActivityBootShell stage={stage} /><ThemeDiagnosticsOverlay /></>;
  }

  if (status === 'error' || status === 'chunk-error') {
    const needsReload = status === 'chunk-error';
    return <><ActivityErrorShell message={errorMessage} onRetry={needsReload ? retryAssetAndReload : runBootstrap}
      retryLabel={needsReload ? 'Volver a cargar' : 'Intentar de nuevo'} /><ThemeDiagnosticsOverlay /></>;
  }

  return <><ThemedApp App={App} productionState={productionState} onRetry={runBootstrap} /><ThemeDiagnosticsOverlay /></>;
}

// Un fallo en la capa de escritorio (selector, atajos) nunca tumba la app.
class DesktopShellBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = {failed: false};
  }
  static getDerivedStateFromError() {
    return {failed: true};
  }
  componentDidCatch(error) {
    console.error('Bardo: la capa de escritorio falló', error);
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

const rootElement = document.getElementById('root');
if (rootElement) {
  createRoot(rootElement).render(
    <React.StrictMode>
      <RootErrorBoundary>
        <ActivityRoot />
      </RootErrorBoundary>
      {isDesktopApp() && <DesktopShellBoundary><Suspense fallback={null}><DesktopShell /></Suspense></DesktopShellBoundary>}
    </React.StrictMode>,
  );
}
