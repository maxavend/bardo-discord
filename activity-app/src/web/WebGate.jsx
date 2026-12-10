// Pantallas previas a un canal en la web: entrar con Discord y elegir dónde
// trabajar. Usan el mismo lenguaje visual que el arranque de Bardo.
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ArrowLeft, ArrowUpRight, RotateCw as ArrowRotateRight, ChevronRight, Search as Magnifier, Plus, Server} from 'lucide-react';
import {Button, buttonVariants} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {UserMenu} from '../UserMenu.jsx';
import {Empty, EmptyHeader, EmptyDescription, EmptyMedia, EmptyContent} from '@/components/ui/empty';
import {channelPickerHref, goToChannel, readRecentChannels, signInUrl} from './web-session.js';
import {gateFetch, isDesktopApp} from '../desktop/desktop-bridge.js';
import {DesktopSignIn} from '../desktop/DesktopSignIn.jsx';
import {DiscordMark} from './DiscordMark.jsx';
import {DesktopWelcome} from '../desktop/DesktopWelcome.jsx';
import {ChannelRow, ServerChannels} from './ServerChannels.jsx';
import {LoadingSkeleton} from '../loading/LoadingSkeleton.jsx';
import {usePersonalRecorder} from '../planner/use-personal-recorder.jsx';
import {Toaster} from '@/components/ui/toaster';

const INSTALL_URL = 'https://discord.com/oauth2/authorize?client_id=1539704001535156254';
const selectedServer = () => new URLSearchParams(window.location.search).get('server');
const normalize = value => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es');
const hasNameAndId = item => typeof item?.id === 'string' && typeof item.name === 'string';

function usableGuild(guild) {
  return hasNameAndId(guild) && (guild.channels === null || (Array.isArray(guild.channels) && guild.channels.every(channel =>
    hasNameAndId(channel) && (channel.category == null || typeof channel.category === 'string'))));
}

function SignIn({message}) {
  return (
    <main className="web-gate web-gate--center">
      <section className="web-gate-card" aria-labelledby="web-gate-title">
        <span className="workspace-mark web-gate-mark" aria-hidden="true" />
        <h1 id="web-gate-title">Entra a Bardo</h1>
        <p>Tus documentos, reuniones y tareas de cada canal de Discord, ahora también en el navegador.</p>
        {message && <p className="web-gate-alert" role="alert">{message}</p>}
        <Button size="lg" className="web-gate-primary" nativeButton={false} render={<a href={signInUrl()} />}>
          <DiscordMark /> Continuar con Discord
        </Button>
        <p className="web-gate-note">Bardo no crea una cuenta aparte: solo pide tu nombre y avatar de Discord, y verás lo mismo que puedes ver allí.</p>
      </section>
    </main>
  );
}

function ServerIcon({guild}) {
  const [failed, setFailed] = useState(false);
  const initials = guild.name.split(/\s+/).filter(Boolean).slice(0, 2).map(word => word[0]).join('').toUpperCase();
  const src = guild.icon ? `https://cdn.discordapp.com/icons/${guild.id}/${guild.icon}.png?size=64` : null;
  return (
    <span className="workspace-icon web-gate-server-icon" aria-hidden="true">
      {src && !failed ? <img src={src} alt="" onError={() => setFailed(true)} /> : initials}
    </span>
  );
}

function EmptyState({title, children, action, icon: Icon = Server}) {
  return (
    <Empty className="web-home-empty">
      <EmptyHeader>
        <EmptyMedia variant="icon"><Icon aria-hidden="true" /></EmptyMedia>
        <h2>{title}</h2>
        <EmptyDescription>{children}</EmptyDescription>
      </EmptyHeader>
      {action && <EmptyContent>{action}</EmptyContent>}
    </Empty>
  );
}

function Search({query, setQuery, server}) {
  return (
    <div className="web-gate-search">
      <Magnifier width={18} height={18} aria-hidden="true" />
      <Input type="search" value={query} onChange={event => setQuery(event.target.value)}
        placeholder={server ? 'Buscar canal' : 'Buscar servidor'}
        aria-label={server ? 'Buscar canal' : 'Buscar servidor'} autoComplete="off" />
    </div>
  );
}

function ChannelPicker({user, message}) {
  const [voiceOpen, setVoiceOpen] = useState(() => location.hash === '#voice');
  const recorder = usePersonalRecorder(user.id, voiceOpen);
  useEffect(() => {
    const update = () => setVoiceOpen(location.hash === '#voice');
    window.addEventListener('hashchange', update);
    window.addEventListener('popstate', update);
    return () => {
      window.removeEventListener('hashchange', update);
      window.removeEventListener('popstate', update);
    };
  }, []);
  const [state, setState] = useState({status: 'loading', guilds: [], truncated: false, partial: false, scope: selectedServer()});
  const [query, setQuery] = useState('');
  const [serverId, setServerId] = useState(selectedServer);
  const [opening, setOpening] = useState(null);
  const [expired, setExpired] = useState(false);
  const request = useRef(null);
  const heading = useRef(null);
  const lastServer = useRef(serverId);
  const pendingFocus = useRef(false);

  const load = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    let timedOut = false;
    const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, 15000);
    setState(previous => previous.scope === serverId
      ? {...previous, status: previous.status === 'ready' ? 'ready' : 'loading', refreshing: true, message: null}
      : {status: 'loading', guilds: [], truncated: false, partial: false, scope: serverId, refreshing: true});
    try {
      const recent = [...new Set(readRecentChannels(user.id).map(item => item.guildId))].join(',');
      const query = serverId ? {guild_id: serverId} : {directory: '1', recent};
      const response = await gateFetch('channels', {query, signal: controller.signal});
      if (controller.signal.aborted) return;
      if (response.status === 401) { setExpired(true); return; }
      const payload = await response.json().catch(() => null);
      if (!response.ok || !Array.isArray(payload?.guilds)) {
        throw new Error(payload?.message || 'No pudimos leer tus servidores de Discord. Inténtalo de nuevo.');
      }
      if (controller.signal.aborted) return;
      const guilds = payload.guilds.filter(guild => usableGuild(guild) && (!serverId || Array.isArray(guild.channels)));
      const incomplete = guilds.length !== payload.guilds.length;
      if (incomplete && !guilds.length) throw new Error('La lista de canales llegó incompleta. Vuelve a consultarla.');
      setState({status: 'ready', scope: serverId, refreshing: false, guilds, truncated: Boolean(payload.truncated), partial: incomplete || Boolean(payload.partial)});
    } catch (error) {
      if (request.current !== controller || (controller.signal.aborted && !timedOut)) return;
      const detail = timedOut ? 'Discord está tardando demasiado. Inténtalo de nuevo.'
        : error instanceof TypeError ? 'No pudimos conectar con Bardo. Revisa tu conexión e inténtalo de nuevo.' : error.message;
      setState(previous => ({...previous, status: previous.status === 'ready' ? 'ready' : 'error', refreshing: false, message: detail}));
    } finally { clearTimeout(timeout); }
  }, [serverId, user.id]);

  useEffect(() => {
    void load();
    return () => request.current?.abort();
  }, [load]);

  useEffect(() => {
    const back = () => { setServerId(selectedServer()); setQuery(''); pendingFocus.current = true; };
    const restore = event => { if (event.persisted) setOpening(null); };
    window.addEventListener('popstate', back);
    window.addEventListener('pageshow', restore);
    return () => {
      window.removeEventListener('popstate', back);
      window.removeEventListener('pageshow', restore);
    };
  }, []);

  useEffect(() => {
    if (!pendingFocus.current || state.status !== 'ready' || state.scope !== serverId) return;
    const previousLink = !serverId && document.getElementById(`web-server-${lastServer.current}`);
    (previousLink || heading.current)?.focus();
    pendingFocus.current = false;
  }, [serverId, state.status, state.scope]);

  const navigate = (event, nextServer) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (nextServer || serverId) lastServer.current = nextServer || serverId;
    window.history.pushState(null, '', nextServer ? `/?server=${encodeURIComponent(nextServer)}` : channelPickerHref());
    pendingFocus.current = true;
    setServerId(nextServer);
    setQuery('');
    window.scrollTo(0, 0);
  };

  const server = state.guilds.find(item => item.id === serverId);
  const normalized = normalize(query.trim());
  const guilds = state.guilds.filter(guild => normalize(guild.name).includes(normalized));
  const channels = (server?.channels || []).filter(channel => normalize(`${channel.name} ${channel.category || ''}`).includes(normalized));
  const recents = useMemo(() => readRecentChannels(user.id).flatMap(({guildId, channelId}) => {
    const guild = state.guilds.find(item => item.id === guildId);
    const channel = guild?.channels?.find(item => item.id === channelId);
    return channel ? [{guild, channel}] : [];
  }), [state.guilds, user.id]);

  const open = (guildId, channelId) => { setOpening(channelId); goToChannel(guildId, channelId); };
  const retry = <Button variant="outline" disabled={state.refreshing} onClick={load}>{state.refreshing ? 'Actualizando…' : 'Intentar de nuevo'}</Button>;
  const install = <Button variant={state.status === 'ready' && !state.guilds.length ? 'default' : 'outline'} nativeButton={false} render={<a href={INSTALL_URL} target="_blank" rel="noopener noreferrer" />}><Plus aria-hidden="true" />Agregar Bardo a Discord<ArrowUpRight aria-hidden="true" /><span className="sr-only"> (abre otra pestaña)</span></Button>;

  if (expired) return isDesktopApp()
    ? <DesktopSignIn message="Tu sesión venció. Vuelve a entrar para ver tus servidores." onSignedIn={() => window.location.reload()} />
    : <SignIn message="Tu sesión venció. Vuelve a entrar para ver tus servidores." />;

  return (
    <main className="web-gate web-home">
      <div className="web-home-shell">
        <header className="web-home-header">
          {voiceOpen ? <nav aria-label="Ubicación"><a className="web-home-back" href="#home"><ArrowLeft width={16} height={16} aria-hidden="true" />Mis servidores</a></nav> : serverId ? <nav aria-label="Ubicación"><a href="/" onClick={event => navigate(event, null)} className="web-home-back"><ArrowLeft width={16} height={16} aria-hidden="true" />Mis servidores</a></nav> : <a href="/" onClick={event => navigate(event, null)} className="web-home-brand" aria-label="Bardo, inicio de tu cuenta">
            <span className="workspace-mark" aria-hidden="true" /><span>Bardo</span><span className="web-home-beta">Beta</span>
          </a>}
          <div className="web-home-account"><span>{user.global_name || user.username || 'Tu cuenta'}</span>{recorder.trigger}<UserMenu /></div>
        </header>
        {!voiceOpen && <div className="web-home-content">
          <div className="web-home-intro">
            <div className="web-home-heading">
              {server && <ServerIcon key={server.id} guild={server} />}
              <div>
                <p className="web-home-eyebrow">{serverId ? 'Tu servidor' : 'Tu cuenta de Bardo'}</p>
                <h1 ref={heading} tabIndex={-1}>{serverId ? server?.name || 'Canales del servidor' : 'Mis servidores'}</h1>
                <p>{serverId ? 'Elige un canal para abrir sus documentos, reuniones y tareas.' : 'Un lugar para trabajar con tus comunidades de Discord. Elige dónde quieres entrar.'}</p>
              </div>
            </div>
          </div>
          <div><a href="#voice" className={buttonVariants({variant: 'outline'})}>Notas de voz</a></div>
          {message && <p className="web-gate-alert" role="alert">{message}</p>}
          {(state.message || state.partial) && <div className="web-gate-alert web-home-notice" role="alert"><p>{state.message || 'No pudimos consultar todos tus servidores. Puedes entrar a los disponibles o intentar de nuevo.'}</p>{retry}</div>}
          {state.truncated && <p className="web-home-notice web-gate-note">Mostramos una parte de tus servidores con Bardo. Para llegar a otro, abre Bardo desde ese canal en Discord.</p>}
          {(state.status === 'loading' || state.scope !== serverId) && <LoadingSkeleton label={serverId ? 'Buscando tus canales…' : 'Buscando tus servidores…'} rows={2} />}
          {state.status === 'ready' && state.scope === serverId && <>
            <section className="web-home-directory" aria-label={serverId ? 'Canales disponibles' : 'Servidores disponibles'}>
              <div className={`web-home-toolbar${serverId ? ' web-home-toolbar--sticky' : ''}`}>
                <Search query={query} setQuery={setQuery} server={Boolean(serverId)} />
                <Button variant="outline" className="web-home-refresh" aria-label={state.refreshing ? 'Actualizando…' : 'Actualizar'} onClick={load} disabled={state.refreshing}><ArrowRotateRight aria-hidden="true" /><span className="web-home-refresh-label">{state.refreshing ? 'Actualizando…' : 'Actualizar'}</span></Button>
              </div>
              {state.refreshing && <p className="sr-only" role="status">Actualizando tus servidores…</p>}
              {!serverId && state.guilds.length > 0 && <>
                <p className="web-home-count">{state.guilds.length === 1 ? '1 servidor con Bardo' : `${state.guilds.length} servidores con Bardo`}</p>
                <ul className="web-home-servers">{guilds.map(guild => <li key={guild.id}>
                  <a id={`web-server-${guild.id}`} className="web-home-server" href={`/?server=${guild.id}`} onClick={event => navigate(event, guild.id)}>
                    <ServerIcon guild={guild} /><span className="web-home-server-copy"><span className="web-home-server-name">{guild.name}</span><span className="web-home-server-meta">{guild.channels === null ? 'Ver canales' : guild.channels.length === 1 ? '1 canal disponible' : `${guild.channels.length} canales disponibles`}</span></span><ChevronRight width={18} height={18} aria-hidden="true" />
                  </a>
                </li>)}</ul>
              </>}
              {!serverId && !state.guilds.length && <EmptyState title="No encontramos servidores con Bardo">Aquí aparecen los servidores donde estás tú y está instalado Bardo. Agrégalo a un servidor que administres o pide a su administrador que lo instale. Después, pulsa Actualizar; puede tardar un minuto en aparecer.</EmptyState>}
              {serverId && !server && <EmptyState title="Este servidor no está disponible" action={retry}>Comprueba que sigues en el servidor y que Bardo está instalado. También puedes volver a Mis servidores y elegir otro.</EmptyState>}
              {server && !server.channels?.length && <EmptyState title="No hay canales disponibles">Bardo está en este servidor, pero no encontramos canales a los que tengas acceso. Pide a su administrador que revise tus permisos y los de Bardo; después, pulsa Actualizar.</EmptyState>}
              {server?.channels?.length > 0 && <ServerChannels key={server.id} server={server} channels={channels} onOpen={open} opening={opening} onExpired={setExpired} />}
              {normalized && (serverId ? server?.channels?.length > 0 && !channels.length : state.guilds.length > 0 && !guilds.length) && <div className="web-home-no-results">
                <p role="status">{serverId ? 'Ningún canal coincide' : 'Ningún servidor coincide'} con «{query.trim()}».</p><Button variant="outline" onClick={() => setQuery('')}>Limpiar búsqueda</Button>
              </div>}
            </section>
            {!serverId && recents.length > 0 && !query && <section className="web-gate-group web-home-recents" aria-labelledby="web-home-recent">
              <h2 id="web-home-recent">Continuar en un canal</h2>
              <ul>{recents.map(({channel, guild}) => <ChannelRow key={channel.id} channel={channel} guild={guild} showGuild onOpen={open} opening={opening} />)}</ul>
            </section>}
          </>}
          {!serverId && <div className="web-home-install">{install}</div>}
          <footer className="web-home-footer"><Server width={16} height={16} aria-hidden="true" /><p>Solo ves los servidores donde estás tú y Bardo, y los canales a los que tienes acceso en Discord.</p></footer>
        </div>}
      </div>
      {recorder.panel}
      <Toaster />
    </main>
  );
}

function GateError({message, onRetry, canPickChannel}) {
  return (
    <main className="web-gate web-gate--center">
      <section className="web-gate-card" role="alert">
        <span className="workspace-mark web-gate-mark" aria-hidden="true" />
        <h1>No pudimos abrir Bardo</h1>
        <p>{message}</p>
        <Button size="lg" className="web-gate-primary" onClick={onRetry}>Intentar de nuevo</Button>
        {canPickChannel && <a href={channelPickerHref()} className="web-home-back">Elegir otro canal</a>}
      </section>
    </main>
  );
}

export function WebGate({gate, onRetry}) {
  const [welcomeDone, setWelcomeDone] = useState(false);
  if (gate.gate === 'signin') return isDesktopApp() ? <DesktopSignIn message={gate.message} onSignedIn={onRetry} /> : <SignIn message={gate.message} />;
  if (gate.gate === 'welcome' && !welcomeDone) return <DesktopWelcome user={gate.user} onDone={() => setWelcomeDone(true)} />;
  if (gate.gate === 'picker' || gate.gate === 'welcome') return <ChannelPicker user={gate.user} message={gate.message} />;
  return <GateError message={gate.message} onRetry={onRetry} canPickChannel={gate.canPickChannel} />;
}
