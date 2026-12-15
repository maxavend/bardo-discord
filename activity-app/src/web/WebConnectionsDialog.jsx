// Configurar un cliente MCP y gestionar las autorizaciones de esta cuenta.
import {useEffect, useId, useMemo, useRef, useState} from 'react';
import {RotateCw as ArrowRotateRight, ChevronDown, Copy} from '@keyline-icons/react';
import {Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle} from '@/components/ui/dialog';
import {Button} from '@/components/ui/button';
import {Textarea} from '@/components/ui/textarea';
import {OverlayScrollArea} from '@/components/ui/scroll-area';
import {SHEET_DIALOG_CLASS, SHEET_DIALOG_SCROLL_CLASS} from '@/components/sheet-dialog';
import {copyTextToClipboard} from '../docs-clipboard.js';
import {LoadingSkeleton} from '../loading/LoadingSkeleton.jsx';
import {getMcpSetup, getMcpUrl} from './mcp-setup.js';
import {signInUrl} from './web-session.js';
import './web-connections.css';

const SCOPE_LABELS = {
  'bardo:read': 'Leer',
  'bardo:write': 'Crear y editar',
  'bardo:share': 'Publicar y borrar',
  'bardo:app': 'Acceso desde la app de escritorio',
};
const CLIENTS = [['codex', 'Codex'], ['claude', 'Claude Code'], ['other', 'Otro cliente']];
const dateFormat = new Intl.DateTimeFormat('es', {dateStyle: 'medium', timeStyle: 'short'});
const formatDate = value => {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : dateFormat.format(date);
};

function McpSetupSection() {
  const id = useId();
  const [client, setClient] = useState('codex');
  const [feedback, setFeedback] = useState(null);
  const fallback = useRef(null);
  const sequence = useRef(0);
  const url = getMcpUrl();
  const {prompt, commands} = getMcpSetup(client, url);
  useEffect(() => {
    if (feedback?.fallback && fallback.current) {
      fallback.current.focus();
      fallback.current.select();
    }
  }, [feedback]);

  const copy = async (text, title, success) => {
    const attempt = ++sequence.current;
    const ok = await copyTextToClipboard(text).catch(() => false);
    if (sequence.current !== attempt) return;
    setFeedback(ok ? {message: success} : {
      message: 'No se pudo acceder al portapapeles. Copia el texto seleccionado.',
      fallback: {text, title},
    });
  };
  return (
    <section className="mcp-section" aria-labelledby={id + '-setup'}>
      <h3 id={id + '-setup'}>Conectar un agente</h3>
      <fieldset className="mcp-clients">
        <legend className="sr-only">Elige tu agente</legend>
        <div className="mcp-client-options">
          {CLIENTS.map(([value, label]) => <label key={value}>
            <input type="radio" name={id + '-client'} value={value} checked={client === value} onChange={() => {
              sequence.current++;
              setFeedback(null);
              setClient(value);
            }} />
            <span>{label}</span>
          </label>)}
        </div>
      </fieldset>
      <p className="web-connection-hint">Pega el prompt en {client === 'other' ? 'tu agente' : CLIENTS.find(([key]) => key === client)[1]}. Si Bardo te pide autorización, elige los permisos en el navegador.</p>
      <Button className="mcp-prompt-button" onClick={() => void copy(prompt, 'Prompt para mi agente', 'Prompt copiado. Pégalo en tu agente para continuar.')}>
        <Copy aria-hidden="true" />Copiar prompt para mi agente
      </Button>
      <details className="mcp-manual">
        <summary>Configuración manual<ChevronDown width={16} height={16} aria-hidden="true" /></summary>
        <div className="mcp-manual-body">
          <div className="mcp-code-block">
            <div className="mcp-code-heading"><span>URL del servidor MCP</span>
              <Button variant="ghost" size="sm" onClick={() => void copy(url, 'URL del servidor MCP', 'URL copiada.')} aria-label="Copiar URL"><Copy aria-hidden="true" />Copiar URL</Button>
            </div>
            <code>{url}</code>
          </div>
          {commands ? <div className="mcp-code-block">
            <div className="mcp-code-heading"><span>Comandos de terminal</span>
              <Button variant="ghost" size="sm" onClick={() => void copy(commands, 'Comandos de terminal', 'Comandos copiados.')} aria-label="Copiar comandos"><Copy aria-hidden="true" />Copiar comandos</Button>
            </div>
            <pre><code>{commands}</code></pre>
          </div> : <p className="web-connection-hint">En los ajustes MCP de tu cliente, añade un servidor remoto con transporte Streamable HTTP, pega la URL y elige OAuth. Abre el enlace que te muestre para revisar y autorizar los permisos.</p>}
          {client === 'codex' && <p className="web-connection-hint">Si la conexión sigue pendiente de autorización, ejecuta <code>codex mcp login bardo</code> y sigue el enlace de Bardo.</p>}
          {client === 'claude' && <p className="web-connection-hint">Después de ejecutar el comando, abre <code>/mcp</code> en Claude Code, selecciona Bardo y sigue el enlace para autorizarlo.</p>}
        </div>
      </details>
      {feedback && <p className="web-connection-hint" role="status">{feedback.message}</p>}
      {feedback?.fallback && <label className="mcp-fallback">
        {feedback.fallback.title}
        <Textarea ref={fallback} value={feedback.fallback.text} readOnly rows={4} />
      </label>}
    </section>
  );
}

// Si un cliente tiene varias autorizaciones, distingue sus botones también
// para quienes navegan por lector de pantalla. Las fechas se formatean una vez.
function connectionDetails(connections) {
  const names = new Map();
  const dates = new Map();
  const rows = connections.map(connection => {
    const created = formatDate(connection.createdAt);
    const name = connection.clientName;
    const key = JSON.stringify([name, created]);
    names.set(name, (names.get(name) || 0) + 1);
    dates.set(key, (dates.get(key) || 0) + 1);
    return {connection, created, key};
  });
  return rows.map(({connection, created, key}) => {
    const duplicate = names.get(connection.clientName) > 1;
    const reference = duplicate && (!created || dates.get(key) > 1) ? connection.id.slice(-8) : null;
    return {connection, created, reference, detail: duplicate ? [created, reference].filter(Boolean).join(' · ') : ''};
  });
}

function ConnectionRow({connection, created, reference, detail, busy, revoking, onRevoke}) {
  const lastUsed = formatDate(connection.lastUsedAt);
  return (
    <li className="web-connection">
      <span className="web-connection-text">
        <span className="web-connection-name">{connection.clientName}</span>
        <span className="web-connection-meta">{connection.scopes.map(scope => SCOPE_LABELS[scope] || scope).join(' · ')}</span>
        {created && <span className="web-connection-meta">Autorizada el {created}</span>}
        {reference && <span className="web-connection-meta">Referencia {reference}</span>}
        <span className="web-connection-meta">{lastUsed ? `Último uso el ${lastUsed}` : 'Sin usar todavía'}</span>
      </span>
      <Button variant="outline" size="sm" disabled={busy} onClick={() => onRevoke(connection)}
        aria-label={`Revocar ${connection.clientName}${detail ? ' · ' + detail : ''}`}>
        {revoking ? 'Revocando…' : 'Revocar'}
      </Button>
    </li>
  );
}

const initialState = {status: 'loading', connections: []};

export function WebConnectionsDialog({open, onOpenChange}) {
  const id = useId();
  const [state, setState] = useState(initialState);
  const [revoking, setRevoking] = useState(null);
  const [notice, setNotice] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const pendingRevoke = useRef(null);
  const pendingLoad = useRef(null);
  const rows = useMemo(() => connectionDetails(state.connections), [state.connections]);

  useEffect(() => {
    if (!open) {
      setState(initialState);
      setNotice(null);
      return;
    }
    const controller = new AbortController();
    pendingLoad.current = controller;
    const load = async () => {
      setState(current => ({...current, status: current.connections.length ? 'refreshing' : 'loading'}));
      try {
        await pendingRevoke.current?.catch(() => {});
        if (controller.signal.aborted) return;
        const response = await fetch('/api/web/connections', {
          headers: {Accept: 'application/json'}, cache: 'no-store',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
        });
        if (controller.signal.aborted) return;
        if (response.status === 401) {
          setState({status: 'expired', connections: []});
          return;
        }
        const payload = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok || !Array.isArray(payload?.connections)) throw new Error('invalid_connections');
        setState({status: 'ready', connections: payload.connections});
      } catch {
        if (!controller.signal.aborted) setState(current => ({...current, status: 'error'}));
      }
    };
    void load();
    const onVisible = () => {
      if (document.visibilityState === 'visible' && !pendingRevoke.current) setAttempt(value => value + 1);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      controller.abort();
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [open, attempt]);

  const revoke = async connection => {
    if (pendingRevoke.current) return;
    pendingLoad.current?.abort();
    setRevoking(connection.id);
    setNotice(null);
    try {
      pendingRevoke.current = fetch(`/api/web/connections/${encodeURIComponent(connection.id)}`, {
        method: 'DELETE', headers: {Accept: 'application/json'}, signal: AbortSignal.timeout(15000),
      });
      const response = await pendingRevoke.current;
      if (response.status === 401) {
        setState({status: 'expired', connections: []});
        return;
      }
      const payload = await response.json().catch(() => null);
      const alreadyRevoked = response.status === 404 && payload?.error === 'not_found';
      if ((!response.ok || payload?.ok !== true) && !alreadyRevoked) {
        const detail = response.status === 403
          ? 'Bardo no pudo verificar la solicitud. Vuelve a abrir Bardo desde el navegador e inténtalo de nuevo.'
          : payload?.message || 'Inténtalo de nuevo.';
        setNotice(`No se confirmó la revocación de ${connection.clientName}. ${detail}`);
        return;
      }
      setState(current => ({...current, connections: current.connections.filter(item => item.id !== connection.id)}));
      setNotice(`Se revocó esta conexión de ${connection.clientName}.`);
    } catch {
      setNotice(`No pudimos revocar ${connection.clientName}. Inténtalo de nuevo.`);
    } finally {
      pendingRevoke.current = null;
      setRevoking(null);
    }
  };

  const loading = ['loading', 'refreshing'].includes(state.status);
  const refresh = () => {
    setNotice(null);
    setAttempt(value => value + 1);
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent scrollable={false} className={`sm:max-w-xl ${SHEET_DIALOG_CLASS}`}>
        <OverlayScrollArea className={SHEET_DIALOG_SCROLL_CLASS} contentClassName="mcp-dialog-body">
          <DialogHeader>
            <DialogTitle>Conexiones de IA</DialogTitle>
            <DialogDescription>Tu agente solo puede trabajar en los canales que ves en Discord.</DialogDescription>
          </DialogHeader>
          <McpSetupSection />
          <section className="mcp-section mcp-authorizations" aria-labelledby={id + '-connections'}>
            <div className="mcp-section-heading">
              <h3 id={id + '-connections'}>Herramientas autorizadas</h3>
              {state.status !== 'expired' && <Button variant="ghost" size="sm" aria-label="Actualizar conexiones" onClick={refresh} disabled={loading || Boolean(revoking)}>
                <ArrowRotateRight aria-hidden="true" />Actualizar
              </Button>}
            </div>
            {notice && <p className="web-connection-hint" role="status">{notice}</p>}
            {state.status === 'loading' && <LoadingSkeleton variant="list" rows={1} label="Cargando conexiones…" />}
            {state.status === 'refreshing' && <span role="status" className="sr-only">Actualizando conexiones…</span>}
            {state.status === 'error' && <div className="web-connection-error" role="alert">
              <p>No pudimos actualizar tus conexiones.{state.connections.length > 0 && ' Se muestra la última lista disponible.'}</p>
              <Button variant="outline" size="sm" onClick={refresh}>Intentar de nuevo</Button>
            </div>}
            {state.status === 'expired' && <div className="web-connection-error" role="alert">
              <p>Tu sesión venció. Vuelve a entrar para gestionar las conexiones de tu cuenta.</p>
              <Button variant="outline" size="sm" nativeButton={false} render={<a href={signInUrl()} />}>Entrar con Discord</Button>
            </div>}
            {state.status === 'ready' && !state.connections.length && <p className="web-connection-hint">Todavía no has conectado ninguna herramienta.</p>}
            {rows.length > 0 && <ul className="web-connection-list">
              {rows.map(row => <ConnectionRow key={row.connection.id} {...row} busy={loading || Boolean(revoking)} revoking={revoking === row.connection.id} onRevoke={revoke} />)}
            </ul>}
          </section>
        </OverlayScrollArea>
      </DialogContent>
    </Dialog>
  );
}
