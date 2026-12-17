import {useCallback, useEffect, useState} from 'react';
import {ArrowLeft, ChevronRight, Copy, FileText, Lock, Plus} from '@keyline-icons/react';
import {Button, buttonVariants} from '@/components/ui/button';
import {Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger} from '@/components/ui/dialog';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import {discardDraft, draftKey, draftsFor, localInsertions, readDraft, startEdit} from '../private-drafts.js';
import {Input} from '@/components/ui/input';
import {Textarea} from '@/components/ui/textarea';
import {PersonalShareDialog} from '../PersonalShareDialog.jsx';
import {copyTextToClipboard} from '../docs-clipboard.js';
import {UserMenu} from '../UserMenu.jsx';
import {LoadingSkeleton} from '../loading/LoadingSkeleton.jsx';
import {gateFetch} from '../desktop/desktop-bridge.js';
import {channelPickerHref, webChannelUrl} from './web-session.js';

const endpoint = 'private-spaces';
const roles = {owner: 'Propietario', editor: 'Puede editar', viewer: 'Puede ver'};
const date = new Intl.DateTimeFormat('es', {day: 'numeric', month: 'short'});
export const privateSpacesHref = id => `/?private=${id ? encodeURIComponent(id) : '1'}`;
const documentHref = (space, id) => `${privateSpacesHref(space)}&doc=${encodeURIComponent(id)}`;

async function api(path, options) {
  const response = await gateFetch(path, options);
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw Object.assign(new Error(result?.message || 'No pudimos completar esta acción.'), {status: response.status});
  return result;
}

function useResource(path, watch = false) {
  const [state, setState] = useState({});
  const [revision, retry] = useState(0);
  const reload = useCallback(() => retry(value => value + 1), []);
  useEffect(() => {
    if (!watch || !path) return;
    const refresh = () => {
      if (!window.document.hidden && navigator.onLine) reload();
    };
    const timer = setInterval(refresh, 30000);
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    window.document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
      window.document.removeEventListener('visibilitychange', refresh);
    };
  }, [watch, path, reload]);
  useEffect(() => {
    if (!path) return undefined;
    const controller = new AbortController();
    api(path, {signal: controller.signal})
      .then(data => { if (!controller.signal.aborted) setState({path, data}); })
      .catch(error => {
        if (controller.signal.aborted) return;
        setState(previous => watch && previous.path === path && ![401, 403, 404].includes(error.status)
          ? {...previous, error} : {path, error});
      });
    return () => controller.abort();
  }, [path, revision, watch]);
  return {...(state.path === path ? state : {}), reload};
}

function useAction() {
  const [state, setState] = useState({busy: false});
  const run = async (path, options, onSuccess, onFailure) => {
    setState({busy: true});
    try {
      const data = await api(path, options);
      onSuccess?.(data);
      setState({busy: false});
    } catch (error) {
      setState({busy: false, error}); onFailure?.(error);
    }
  };
  return {...state, run};
}

function ErrorMessage({error, retry}) {
  if (!error) return null;
  return <div className="web-gate-alert flex flex-wrap items-center gap-3" role="alert">
    <span>{error.message}</span>
    {error.status === 401 ? <a href={window.location.href} className="underline">Volver a entrar</a>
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

function Confirm({label, title, description, disabled, onConfirm}) {
  const [open, setOpen] = useState(false);
  return <AlertDialog open={open} onOpenChange={setOpen}>
    <AlertDialogTrigger render={<Button variant="outline" size="sm" disabled={disabled} />}>{label}</AlertDialogTrigger>
    <AlertDialogContent>
      <AlertDialogHeader>
        <AlertDialogTitle className="wrap-anywhere">{title}</AlertDialogTitle>
        <AlertDialogDescription className="wrap-anywhere">{description}</AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogCancel>Cancelar</AlertDialogCancel>
        <AlertDialogAction variant="destructive" disabled={disabled} onClick={() => {
          setOpen(false);
          onConfirm();
        }}>{label}</AlertDialogAction>
      </AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>;
}

function SpaceDirectory({userId}) {
  const drafts = draftsFor(userId);
  const {data, error, reload} = useResource(endpoint, true);
  return <>
    <header className="docs-page-header"><h1 id="docs-title">Espacios privados</h1><SpaceName /></header>
    <p className="text-sm text-muted-foreground">Guarda tus notas en Personal o crea un espacio para invitar a otras personas y elegir quién puede ver o editar.</p>
    <ErrorMessage error={error} retry={reload} />
    {!data && !error && <LoadingSkeleton variant="library-rows" label="Cargando espacios privados…" />}
    {drafts.length > 0 && <section className={panelClass} aria-label="Borradores locales">
      <h2 className="section-title docs-panel-heading">Cambios sin guardar en este dispositivo</h2>
      {drafts.map(draft => <a className="text-sm hover:underline" key={draft.key} href={documentHref(draft.space, draft.id)}>
        {data?.spaces.find(item => item.id === draft.space)?.name || 'Recuperar cambios'} · {new Date(draft.at).toLocaleString('es')}
      </a>)}
    </section>}
    {data && [false, true].map(archived => {
      const spaces = data.spaces.filter(space => Boolean(space.archivedAt) === archived);
      return spaces.length > 0 && <section key={String(archived)} className={panelClass} aria-label={archived ? 'Archivados' : 'Tus espacios'}>
      {archived && <h2 className="section-title docs-panel-heading">Archivados</h2>}
      <ul className="divide-y divide-border">
        {spaces.map(space => <li key={space.id}>
          <a className="flex min-w-0 items-center gap-3 rounded-md py-3 hover:text-primary" href={privateSpacesHref(space.id)}>
            <Lock size={18} aria-hidden="true" />
            <span className="min-w-0 flex-1">
              <strong className="block text-sm wrap-anywhere">{space.name}</strong>
              <span className="text-xs text-muted-foreground">{space.id === 'personal' ? 'Documentos, reuniones y tareas personales' : roles[space.role]}</span>
            </span>
            <ChevronRight size={16} aria-hidden="true" />
          </a>
        </li>)}
      </ul>
    </section>;
    })}
  </>;
}

function RoleSelect({value, onChange, label, disabled, inherited}) {
  return <select aria-label={label} className="h-9 max-w-full rounded-lg border border-border bg-background px-2 text-sm"
    value={value} disabled={disabled} onChange={event => onChange(event.target.value)}>
    {inherited && <option value="inherit">Del espacio · {roles[inherited]}</option>}
    {inherited && <option value="none">Sin acceso</option>}
    <option value="viewer">Puede ver</option>
    <option value="editor">Puede editar</option>
  </select>;
}

function SpaceActions({space, refresh}) {
  const action = useAction();
  const owner = space.role === 'owner';
  const path = `${endpoint}/${space.id}`;
  const archive = () => action.run(path, {method: 'PATCH', body: {action: space.archivedAt ? 'restore' : 'archive'}}, refresh);
  return <section className={panelClass} aria-label="Gestión del espacio">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="flex-1 text-sm text-muted-foreground">
        {space.archivedAt ? 'Espacio archivado. Los documentos son de solo lectura.' :
          owner ? 'Para salir, transfiere primero la propiedad a otra persona.' : 'Puedes salir del espacio cuando quieras.'}
      </p>
      {owner ? space.archivedAt
        ? <Button size="sm" disabled={action.busy} onClick={archive}>Restaurar espacio</Button>
        : <Confirm label="Archivar espacio" title={`¿Archivar ${space.name}?`} disabled={action.busy} onConfirm={archive}
          description="Los documentos quedarán en modo lectura y se anularán las invitaciones pendientes. Podrás restaurar el espacio." />
        : <Confirm label="Salir del espacio" title={`¿Salir de ${space.name}?`} disabled={action.busy}
          description="Perderás el acceso a los documentos. Necesitarás otra invitación para volver."
          onConfirm={() => action.run(path, {method: 'DELETE'}, () => window.location.replace(privateSpacesHref()))} />}
    </div>
    <ErrorMessage error={action.error} />
  </section>;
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
      {!space.archivedAt && <SpaceName space={space} refresh={refresh} />}
    </div>
    <p className="text-xs text-muted-foreground">Los permisos específicos de cada documento tienen prioridad sobre el permiso del espacio.</p>
    <ul className="divide-y divide-border">
      <li className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"><strong>Tú</strong><span className="text-xs text-muted-foreground">Propietario</span></li>
      {members.map(member => <li key={member.userId} className="flex flex-wrap items-center justify-between gap-2 py-2">
        <span className="text-sm wrap-anywhere">{member.name}</span>
        <div className="flex flex-wrap items-center gap-2">
          <RoleSelect value={member.role} label={`Permiso de ${member.name}`} disabled={action.busy || Boolean(space.archivedAt)}
            onChange={next => void action.run(`${path}/members/${member.userId}`, {method: 'PATCH', body: {role: next}}, refresh)} />
          {!space.archivedAt && <Confirm disabled={action.busy} label="Transferir propiedad"
            title={`¿Dar la propiedad a ${member.name}?`}
            description="Podrá gestionar todo el espacio y quitarte el acceso. Pasarás a tener permiso de edición y se anularán las invitaciones pendientes."
            onConfirm={() => action.run(path, {method: 'PATCH', body: {action: 'transfer', userId: member.userId}}, refresh)} />}
          <Confirm label="Quitar acceso" disabled={action.busy} title={`¿Quitar el acceso de ${member.name}?`}
            description="Se eliminarán también sus permisos específicos por documento."
            onConfirm={() => action.run(`${path}/members/${member.userId}`, {method: 'DELETE'}, refresh)} />
        </div>
      </li>)}
    </ul>
    {!space.archivedAt && <>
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
      <Button size="sm" variant="secondary" onClick={() => void copyTextToClipboard(link).then(setCopied)}>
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
    </>}
    <ErrorMessage error={action.error} />
  </section>;
}

function SpaceDocuments({space}) {
  const {data, error, reload} = useResource(`${endpoint}/${space.id}/documents`, true);
  return <section className={panelClass} aria-labelledby="space-documents">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 id="space-documents" className="section-title docs-panel-heading">Documentos</h2>
      {!space.archivedAt && space.role !== 'viewer' && <a className={buttonVariants({size: 'sm'})} href={documentHref(space.id, 'new')}>
        <Plus aria-hidden="true" /> Nuevo documento
      </a>}
    </div>
    <ErrorMessage error={error} retry={reload} />
    {!data && !error && <LoadingSkeleton variant="library-rows" label="Cargando documentos…" />}
    {data && (data.documents.length ? <ul className="divide-y divide-border">
      {data.documents.map(document => <li key={document.id}>
        <a href={documentHref(space.id, document.id)} className="flex min-w-0 items-center gap-3 rounded-md py-3 text-sm hover:text-primary">
          <FileText size={18} aria-hidden="true" /><strong className="min-w-0 flex-1 wrap-anywhere">{document.title}</strong>
          {document.role && space.role !== 'owner' && <span className="text-xs text-muted-foreground">{roles[document.role]}</span>}
          <time className="text-xs text-muted-foreground" dateTime={document.updatedAt}>{date.format(new Date(document.updatedAt))}</time>
          <ChevronRight size={16} aria-hidden="true" />
        </a>
      </li>)}
    </ul> : <p className="text-sm text-muted-foreground">Todavía no hay documentos en este espacio.</p>)}
  </section>;
}

function DocumentAccess({members, permissions = [], path, reload}) {
  const action = useAction();
  if (!members?.length) return null;
  return <section className={panelClass} aria-labelledby="doc-access">
    <h2 id="doc-access" className="section-title docs-panel-heading">Permisos del documento</h2>
    <p className="text-xs text-muted-foreground">Elige quién puede abrir o editar solo este documento. «Del espacio» sigue el permiso general.</p>
    {members.map(member => <div className="flex flex-wrap items-center justify-between gap-2" key={member.userId}>
      <span className="text-sm wrap-anywhere">{member.name}</span>
      <RoleSelect inherited={member.role} label={`Acceso al documento de ${member.name}`} disabled={action.busy}
        value={permissions.find(p => p.userId === member.userId)?.role || 'inherit'}
        onChange={role => action.run(path, {method: 'PATCH', body: {permission: {userId: member.userId, role}}}, reload)} />
    </div>)}
    <ErrorMessage error={action.error} />
  </section>;
}

function Recovery({storageKey, refresh}) {
  const [discarded, setDiscarded] = useState(false);
  const draft = readDraft(storageKey);
  if (discarded || !draft) return null;
  const text = localInsertions(draft);
  return <section className={panelClass} aria-label="Recuperar cambios">
    <h2 className="section-title docs-panel-heading">Cambios sin guardar</h2>
    <p className="text-sm">Si recuperas el permiso de edición y la versión sigue igual, podrás retomar el borrador.
      {text ? ' También puedes copiar los fragmentos que escribiste.' : ' Solo hay eliminaciones.'}</p>
    {text && <Textarea readOnly aria-label="Texto añadido en este dispositivo" value={text} rows={5} onFocus={event => event.target.select()} />}
    <div><Confirm label="Descartar borrador" title="¿Descartar tus cambios?" description="Se eliminarán de este dispositivo."
      onConfirm={() => { discardDraft(storageKey); setDiscarded(true); refresh(); }} /></div>
  </section>;
}

function ShareNote({document, space, path, reload}) {
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const personal = space.id === 'personal';
  const copy = async () => {
    const scope = personal ? 'personal' : 'private-' + space.id;
    const copied = await copyTextToClipboard(webChannelUrl(scope, scope, document.id));
    if (copied) setOpen(false);
    setNotice(copied ? 'Enlace copiado' : 'No pudimos copiar el enlace. Revisa los permisos del navegador.');
  };
  return <div className="flex flex-wrap items-center gap-2">
    <a className={buttonVariants({variant: 'secondary'})} href={`/?workspace=${space.id}&document=${document.id}`}>Abrir en el espacio</a>
    <Button variant="outline" onClick={() => { setNotice(''); if (personal) setOpen(true); else void copy(); }}>
      {personal ? 'Compartir' : 'Copiar enlace'}
    </Button>
    <span role="status" className="text-sm text-muted-foreground">{notice}</span>
    {!personal && <p className="w-full text-xs text-muted-foreground">Solo podrán abrir el enlace las personas con acceso al documento.</p>}
    {personal && <PersonalShareDialog doc={open ? document : null} onClose={() => setOpen(false)}
      onShareLink={copy} onChangeAccess={async (_id, linkAccess) => {
        await api(path, {method: 'PATCH', body: {linkAccess}});
        reload();
      }} />}
  </div>;
}

function SpaceDocument({space, members, id, storageKey, refresh}) {
  const base = `${endpoint}/${space.id}/documents`;
  const path = id === 'new' ? null : `${base}/${id}`;
  const {data, error, reload} = useResource(path, true);
  const document = path ? data?.document : {title: '', markdown: ''};
  const recovery = error?.status !== 401 && <Recovery storageKey={storageKey} refresh={reload} />;
  if (!document) return error ? <><ErrorMessage error={error} retry={reload} />{recovery}</> : <LoadingSkeleton variant="reader" label="Cargando documento…" />;
  const readOnly = space.archivedAt || (document.role || space.role) === 'viewer';
  return <>
    <ErrorMessage error={error} retry={reload} />
    {path && <ShareNote document={document} space={space} path={path} reload={reload} />}
    {readOnly ? <>
      <article className={panelClass}>
        <p className="text-sm text-muted-foreground">{space.archivedAt ? 'Espacio archivado · Solo lectura' : 'Solo lectura'}</p>
        {path && <><h1 className="section-title docs-panel-heading">{document.title}</h1>
          <p className="whitespace-pre-wrap wrap-anywhere">{document.markdown}</p></>}
      </article>
      {recovery}
    </> : <DocumentForm spaceId={space.id} document={document} storageKey={storageKey} base={base}
      reload={reload} refresh={() => { refresh(); reload(); }} />}
    {path && space.role === 'owner' && !readOnly && <DocumentAccess members={members} permissions={data.permissions} path={path} reload={reload} />}
  </>;
}

function DocumentForm({spaceId, document, storageKey, base, reload, refresh}) {
  const action = useAction();
  const [edit, setEdit] = useState(() => startEdit(storageKey, document));
  const [status, setStatus] = useState(edit.restored ? 'Borrador recuperado' : '');
  const [value, setValue] = useState(edit.initial);
  const [conflict, setConflict] = useState(false);
  const change = event => {
    const {name, value: text} = event.target;
    const state = edit.change(name, text);
    setValue(previous => ({...previous, [name]: text}));
    setStatus(state === 'local' ? 'Borrador en este dispositivo' : state === 'memory' ? 'Sin espacio local. Copia tus cambios antes de salir.' : '');
  };
  const reset = current => {
    discardDraft(storageKey);
    setEdit(startEdit(storageKey, current));
    setValue(current);
    setStatus('');
    setConflict(false);
  };
  if (edit.conflict) return <Recovery storageKey={storageKey} refresh={() => reset(document)} />;
  return <form className={panelClass} onSubmit={event => {
    event.preventDefault();
    const body = {title: value.title.trim(), markdown: value.markdown, baseUpdatedAt: edit.base.updatedAt};
    void action.run(document.id ? `${base}/${document.id}` : base, {method: document.id ? 'PATCH' : 'POST', body}, result => {
      reset(result.document);
      if (!document.id) window.location.replace(documentHref(spaceId, result.document.id));
      else { setStatus('Guardado'); reload(); }
    }, failure => {
      if (failure.status === 409) setConflict(true);
      if ([401, 403, 404, 409].includes(failure.status)) refresh();
    });
  }}>
    <label className="grid gap-2 text-sm">Título<Input name="title" readOnly={action.busy} required maxLength={200} value={value.title} onChange={change} /></label>
    <label className="grid gap-2 text-sm">Contenido en Markdown
      <Textarea name="markdown" readOnly={action.busy} rows={12} className="resize-y leading-relaxed" value={value.markdown} onChange={change} />
    </label>
    <ErrorMessage error={action.error} />
    {conflict && <div><Confirm label="Cargar versión actual" title="¿Descartar los cambios locales?"
      description="Copia tus cambios antes de abrir la versión guardada."
      onConfirm={() => { discardDraft(storageKey); window.location.reload(); }} /></div>}
    <div className="flex flex-wrap items-center justify-end gap-3">
      <span role="status" className="text-sm text-muted-foreground">{status}</span>
      <Button type="submit" disabled={action.busy || conflict || !value.title.trim()}>{action.busy ? 'Guardando…' : 'Guardar documento'}</Button>
    </div>
  </form>;
}

function SpacePage({id, documentId, userId}) {
  const {data, error, reload} = useResource(`${endpoint}/${id}`, true);
  const storageKey = draftKey(userId, id, documentId);
  if (!data) return error ? <>
    <ErrorMessage error={error} retry={reload} />
    {documentId && error.status !== 401 && <Recovery storageKey={storageKey} refresh={reload} />}
  </> : <LoadingSkeleton variant="library-rows" label="Cargando espacio…" />;
  const {space} = data;
  if (documentId) return <>
    <a href={privateSpacesHref(space.id)} className="web-home-back"><ArrowLeft size={16} aria-hidden="true" /> {space.name}</a>
    <ErrorMessage error={error} retry={reload} />
    <SpaceDocument {...data} id={documentId} storageKey={storageKey} refresh={reload} />
  </>;
  return <>
    <header className="docs-page-header"><h1 id="docs-title" className="min-w-0 wrap-anywhere">{space.name}</h1>
      <span className="text-sm text-muted-foreground">{space.archivedAt && 'Archivado · '}{roles[space.role]}</span></header>
    <ErrorMessage error={error} retry={reload} />
    <section className={panelClass} aria-label="Herramientas del espacio">
      <div className="flex flex-wrap items-center gap-2">
        <a className={buttonVariants()} href={`/?workspace=${space.id}`}>Abrir espacio <ChevronRight aria-hidden="true" /></a>
        <a className={buttonVariants({variant: 'outline'})} href={`/?workspace=${space.id}#planner`}>Reuniones</a>
        <a className={buttonVariants({variant: 'outline'})} href={`/?workspace=${space.id}#kanban`}>Tareas</a>
        <a className={buttonVariants({variant: 'outline'})} href={`/?workspace=${space.id}#voice`}>Notas de voz</a>
      </div>
      <p className="text-xs text-muted-foreground">Abre el espacio para usar el editor completo, importar archivos o consultar tu calendario.</p>
    </section>
    <SpaceDocuments key={'documents-' + (space.archivedAt || space.role)} space={space} />
    {space.id !== 'personal' && space.role === 'owner' && <SpaceAccess key={space.archivedAt || 'active'} {...data} refresh={reload} />}
    {space.id !== 'personal' && <SpaceActions space={space} refresh={reload} />}
  </>;
}

function JoinSpace({token}) {
  const action = useAction();
  const [invitation, setInvitation] = useState(null);
  const [failure, setFailure] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    api(`${endpoint}/invite`, {method: 'POST', body: {previewToken: token}, signal: controller.signal})
      .then(result => { if (!controller.signal.aborted) setInvitation(result.invitation); })
      .catch(error => { if (!controller.signal.aborted) setFailure(error); });
    return () => controller.abort();
  }, [token]);
  return <section className={panelClass} aria-labelledby="join-space">
    <h1 id="join-space" className="section-title docs-panel-heading">Invitación a un espacio privado</h1>
    {!invitation && !failure && <LoadingSkeleton variant="library-rows" label="Revisando invitación…" />}
    <ErrorMessage error={failure || action.error} retry={() => window.location.reload()} />
    {invitation && <>
      <strong className="wrap-anywhere">{invitation.name}</strong>
      <p className="text-sm text-muted-foreground">{roles[invitation.role]} · Vence el {date.format(new Date(invitation.expiresAt))}</p>
      <Button className="self-start" disabled={action.busy} onClick={() => void action.run(`${endpoint}/invite`, {method: 'POST', body: {token}},
        ({spaceId}) => window.location.replace(privateSpacesHref(spaceId)))}>Aceptar invitación</Button>
    </>}
  </section>;
}

export function PrivateSpaces({user, message}) {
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
        {message && <p className="web-gate-alert" role="alert">{message}</p>}
        {token ? <JoinSpace token={token} /> : id ? <SpacePage key={user.id} id={id} documentId={documentId} userId={user.id} /> : <SpaceDirectory userId={user.id} />}
      </div>
    </div>
  </main>;
}
