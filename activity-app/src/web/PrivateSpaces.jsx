import {useEffect, useState} from 'react';
import {ArrowLeft, ChevronRight, Copy, FileText, Lock, Plus} from '@keyline-icons/react';
import {Button, buttonVariants} from '@/components/ui/button';
import {Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger} from '@/components/ui/dialog';
import {Input} from '@/components/ui/input';
import {Textarea} from '@/components/ui/textarea';
import {UserMenu} from '../UserMenu.jsx';
import {LoadingSkeleton} from '../loading/LoadingSkeleton.jsx';
import {gateFetch} from '../desktop/desktop-bridge.js';
import {channelPickerHref, signInUrl} from './web-session.js';

const endpoint = 'private-spaces';
const roles = {owner: 'Propietario', editor: 'Puede editar', viewer: 'Puede ver'};
const date = new Intl.DateTimeFormat('es', {day: 'numeric', month: 'short'});
export const privateSpacesHref = id => `/?private=${id ? encodeURIComponent(id) : '1'}`;
const documentHref = (space, id) => `${privateSpacesHref(space)}&doc=${encodeURIComponent(id)}`;

async function api(path, options) {
  const response = await gateFetch(path, options);
  const result = await response.json();
  if (!response.ok) throw Object.assign(new Error(result?.message || 'No pudimos completar esta acción.'), {status: response.status});
  return result;
}

function useResource(path) {
  const [state, setState] = useState({});
  const [revision, retry] = useState(0);
  useEffect(() => {
    if (!path) return undefined;
    const controller = new AbortController();
    api(path, {signal: controller.signal})
      .then(data => { if (!controller.signal.aborted) setState({path, data}); })
      .catch(error => { if (!controller.signal.aborted) setState({path, error}); });
    return () => controller.abort();
  }, [path, revision]);
  return {...(state.path === path ? state : {}), reload: () => retry(value => value + 1)};
}

function useAction() {
  const [state, setState] = useState({busy: false});
  const run = async (path, options, onSuccess) => {
    setState({busy: true});
    try {
      const data = await api(path, options);
      onSuccess?.(data);
      setState({busy: false});
    } catch (error) {
      setState({busy: false, error});
    }
  };
  return {...state, run};
}

function ErrorMessage({error, retry}) {
  if (!error) return null;
  return <div className="web-gate-alert flex flex-wrap items-center gap-3" role="alert">
    <span>{error.message}</span>
    {error.status === 401 ? <a href={signInUrl()} className="underline">Volver a entrar</a>
      : retry && <Button size="sm" variant="outline" onClick={retry}>Reintentar</Button>}
  </div>;
}

function SpaceName({space, refresh}) {
  const [open, setOpen] = useState(false);
  const action = useAction();
  return <Dialog open={open} onOpenChange={setOpen}>
    <DialogTrigger render={<Button variant={space ? 'secondary' : 'default'} size={space ? 'default' : 'lg'} />}>
      {!space && <Plus aria-hidden="true" />}{space ? 'Cambiar nombre' : 'Nuevo espacio'}
    </DialogTrigger>
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{space ? 'Cambiar nombre' : 'Crear espacio privado'}</DialogTitle>
        <DialogDescription>{space ? 'Las personas con acceso verán el nombre nuevo.' : 'El espacio es solo tuyo hasta que invites a alguien.'}</DialogDescription>
      </DialogHeader>
      <form className="grid gap-3" onSubmit={event => {
        event.preventDefault();
        const name = new FormData(event.currentTarget).get('name');
        void action.run(space ? `${endpoint}/${space.id}` : endpoint, {method: space ? 'PATCH' : 'POST', body: {name}}, result => {
          if (space) { refresh(); setOpen(false); }
          else window.location.assign(privateSpacesHref(result.space.id));
        });
      }}>
        <label className="grid gap-2 text-sm">Nombre del espacio
          <Input name="name" required maxLength={60} defaultValue={space?.name} />
        </label>
        <ErrorMessage error={action.error} />
        <Button type="submit" className="justify-self-end" disabled={action.busy}>{space ? 'Guardar nombre' : 'Crear espacio'}</Button>
      </form>
    </DialogContent>
  </Dialog>;
}

const panelClass = 'docs-panel gap-3';

function SpaceDirectory() {
  const {data, error, reload} = useResource(endpoint);
  return <>
    <header className="docs-page-header"><h1 id="docs-title">Espacios privados</h1><SpaceName /></header>
    <ErrorMessage error={error} retry={reload} />
    {!data && !error && <LoadingSkeleton variant="library-rows" label="Cargando espacios privados…" />}
    {data && <section className={panelClass} aria-label="Tus espacios">
      <ul className="divide-y divide-border">
        {data.spaces.map(space => <li key={space.id}>
          <a className="flex min-w-0 items-center gap-3 rounded-md py-3 hover:text-primary" href={privateSpacesHref(space.id)}>
            <Lock size={18} aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <strong className="block text-sm wrap-anywhere">{space.name}</strong>
              <span className="text-xs text-muted-foreground">{space.id === 'personal' ? 'Tus documentos personales' : roles[space.role]}</span>
            </span>
            <ChevronRight size={16} aria-hidden="true" />
          </a>
        </li>)}
      </ul>
    </section>}
  </>;
}

function RoleSelect({value, onChange, label, disabled}) {
  return <select aria-label={label} className="h-9 rounded-lg border border-border bg-background px-2 text-sm"
    value={value} disabled={disabled} onChange={event => onChange(event.target.value)}>
    <option value="viewer">Puede ver</option>
    <option value="editor">Puede editar</option>
  </select>;
}

function SpaceAccess({space, members = [], invites = [], refresh}) {
  const [role, setRole] = useState('viewer');
  const [link, setLink] = useState('');
  const [copied, setCopied] = useState(false);
  const action = useAction();
  const path = `${endpoint}/${space.id}`;
  return <section className={panelClass} aria-labelledby="space-access">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 id="space-access" className="section-title docs-panel-heading">Personas y permisos</h2>
      <SpaceName space={space} refresh={refresh} />
    </div>
    <ul className="divide-y divide-border">
      <li className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"><strong>Tú</strong><span className="text-xs text-muted-foreground">Propietario</span></li>
      {members.map(member => <li key={member.userId} className="flex flex-wrap items-center justify-between gap-2 py-2">
        <span className="text-sm wrap-anywhere">{member.name}</span>
        <div className="flex flex-wrap items-center gap-2">
          <RoleSelect value={member.role} label={`Permiso de ${member.name}`} disabled={action.busy}
            onChange={next => void action.run(`${path}/members/${member.userId}`, {method: 'PATCH', body: {role: next}}, refresh)} />
          <Button variant="ghost" size="sm" disabled={action.busy} onClick={() => {
            if (window.confirm(`¿Quitar el acceso de ${member.name} a este espacio?`)) void action.run(`${path}/members/${member.userId}`, {method: 'DELETE'}, refresh);
          }}>Quitar acceso</Button>
        </div>
      </li>)}
    </ul>
    <div className="flex flex-wrap items-center gap-2">
      <RoleSelect value={role} onChange={setRole} label="Permiso de la invitación" disabled={action.busy} />
      <Button size="sm" disabled={action.busy} onClick={() => void action.run(`${path}/invites`, {method: 'POST', body: {role}}, ({token}) => {
        setLink(`${window.location.origin}${privateSpacesHref()}#invite=${token}`);
        setCopied(false);
        refresh();
      })}>Crear invitación</Button>
    </div>
    <p className="text-xs text-muted-foreground">El enlace sirve para una persona y vence en 7 días.</p>
    {link && <div className="flex flex-wrap items-center gap-2">
      <Input className="min-w-0 flex-1" aria-label="Enlace de invitación" value={link} readOnly onFocus={event => event.target.select()} />
      <Button size="sm" variant="secondary" onClick={() => void navigator.clipboard.writeText(link).then(() => setCopied(true), () => setCopied(false))}>
        <Copy aria-hidden="true" />{copied ? 'Copiado' : 'Copiar enlace'}
      </Button>
    </div>}
    {invites.length > 0 && <ul className="divide-y divide-border" aria-label="Invitaciones pendientes">
      {invites.map(invite => <li key={invite.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
        <span className="text-sm">{roles[invite.role]} <span className="text-xs text-muted-foreground">· vence el {date.format(new Date(invite.expiresAt))}</span></span>
        <Button size="sm" variant="ghost" disabled={action.busy}
          onClick={() => void action.run(`${path}/invites/${invite.id}`, {method: 'DELETE'}, () => { setLink(''); refresh(); })}>Revocar</Button>
      </li>)}
    </ul>}
    <ErrorMessage error={action.error} />
  </section>;
}

function SpaceDocuments({space}) {
  const {data, error, reload} = useResource(`${endpoint}/${space.id}/documents`);
  return <section className={panelClass} aria-labelledby="space-documents">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 id="space-documents" className="section-title docs-panel-heading">Documentos</h2>
      {space.role !== 'viewer' && <a className={buttonVariants({size: 'sm'})} href={documentHref(space.id, 'new')}>
        <Plus aria-hidden="true" /> Nuevo documento
      </a>}
    </div>
    <ErrorMessage error={error} retry={reload} />
    {!data && !error && <LoadingSkeleton variant="library-rows" label="Cargando documentos…" />}
    {data && (data.documents.length ? <ul className="divide-y divide-border">
      {data.documents.map(document => <li key={document.id}>
        <a href={documentHref(space.id, document.id)} className="flex min-w-0 items-center gap-3 rounded-md py-3 text-sm hover:text-primary">
          <FileText size={18} aria-hidden="true" /><strong className="min-w-0 flex-1 wrap-anywhere">{document.title}</strong>
          <time className="text-xs text-muted-foreground" dateTime={document.updatedAt}>{date.format(new Date(document.updatedAt))}</time>
          <ChevronRight size={16} aria-hidden="true" />
        </a>
      </li>)}
    </ul> : <p className="text-sm text-muted-foreground">Todavía no hay documentos en este espacio.</p>)}
  </section>;
}

function SpaceDocument({space, id}) {
  const isNew = id === 'new';
  const base = `${endpoint}/${space.id}/documents`;
  const {data, error, reload} = useResource(isNew ? null : `${base}/${id}`);
  const document = isNew ? {title: '', markdown: ''} : data?.document;
  if (isNew && space.role === 'viewer') return <p role="alert">Tu permiso en este espacio solo permite leer documentos.</p>;
  if (error) return <ErrorMessage error={error} retry={reload} />;
  if (!document) return <LoadingSkeleton variant="reader" label="Cargando documento…" />;
  return <DocumentForm key={id} document={document} base={base} space={space} />;
}

function DocumentForm({document, base, space}) {
  const action = useAction();
  const [version, setVersion] = useState(document.updatedAt);
  const [status, setStatus] = useState('');
  if (space.role === 'viewer') return <article className={panelClass}>
    <h1 className="section-title docs-panel-heading">{document.title}</h1>
    <p className="whitespace-pre-wrap wrap-anywhere">{document.markdown}</p>
  </article>;
  return <form className={panelClass} onSubmit={event => {
    event.preventDefault();
    setStatus('');
    const form = new FormData(event.currentTarget);
    const body = {title: form.get('title'), markdown: form.get('markdown'), baseUpdatedAt: version};
    void action.run(document.id ? `${base}/${document.id}` : base, {method: document.id ? 'PATCH' : 'POST', body}, result => {
      if (!document.id) window.location.replace(documentHref(space.id, result.document.id));
      else { setVersion(result.document.updatedAt); setStatus('Guardado'); }
    });
  }}>
    <label className="grid gap-2 text-sm">Título<Input name="title" required maxLength={200} defaultValue={document.title} /></label>
    <label className="grid gap-2 text-sm">Contenido en Markdown
      <Textarea name="markdown" rows={12} className="resize-y leading-relaxed" defaultValue={document.markdown} />
    </label>
    <ErrorMessage error={action.error} />
    <div className="flex items-center justify-end gap-3">
      <span role="status" className="text-sm text-muted-foreground">{status}</span>
      <Button type="submit" disabled={action.busy}>{action.busy ? 'Guardando…' : 'Guardar documento'}</Button>
    </div>
  </form>;
}

function SpacePage({id, documentId}) {
  const {data, error, reload} = useResource(`${endpoint}/${id}`);
  if (!data) return error ? <ErrorMessage error={error} retry={reload} /> : <LoadingSkeleton variant="library-rows" label="Cargando espacio…" />;
  const {space} = data;
  if (documentId) return <>
    <a href={privateSpacesHref(space.id)} className="web-home-back"><ArrowLeft size={16} aria-hidden="true" /> {space.name}</a>
    <SpaceDocument space={space} id={documentId} />
  </>;
  return <>
    <header className="docs-page-header"><h1 id="docs-title">{space.name}</h1><span className="text-sm text-muted-foreground">{roles[space.role]}</span></header>
    <SpaceDocuments space={space} />
    {space.id !== 'personal' && space.role === 'owner' && <SpaceAccess {...data} refresh={reload} />}
  </>;
}

function JoinSpace({token}) {
  const action = useAction();
  return <section className={panelClass} aria-labelledby="join-space">
    <h1 id="join-space" className="section-title docs-panel-heading">Invitación a un espacio privado</h1>
    <p className="text-sm text-muted-foreground">Acepta la invitación para abrir el espacio con tu cuenta de Bardo.</p>
    <ErrorMessage error={action.error} />
    <Button className="self-start" disabled={action.busy} onClick={() => void action.run(`${endpoint}/invite`, {method: 'POST', body: {token}},
      ({spaceId}) => window.location.replace(privateSpacesHref(spaceId)))}>Aceptar invitación</Button>
  </section>;
}

export function PrivateSpaces({user}) {
  const params = new URLSearchParams(window.location.search);
  const target = params.get('private');
  const id = /^[\w-]{1,80}$/.test(target || '') && target !== '1' ? target : null;
  const rawDoc = params.get('doc');
  const documentId = /^[\w-]{1,80}$/.test(rawDoc || '') ? rawDoc : null;
  const token = new URLSearchParams(window.location.hash.slice(1)).get('invite');
  return <main className="web-gate web-home">
    <div className="web-home-shell">
      <header className="web-home-header">
        <a href={id || token ? privateSpacesHref() : channelPickerHref()} className="web-home-back">
          <ArrowLeft size={16} aria-hidden="true" /> {id || token ? 'Espacios privados' : 'Mis servidores'}
        </a>
        <div className="web-home-account"><span>{user.global_name || user.username || 'Tu cuenta'}</span><UserMenu /></div>
      </header>
      <div className="web-home-content grid gap-6 pb-8">
        {token ? <JoinSpace token={token} /> : id ? <SpacePage id={id} documentId={documentId} /> : <SpaceDirectory />}
      </div>
    </div>
  </main>;
}
