import { discardDraft, draftKey, draftsFor, localInsertions, readDraft, startEdit } from '@bardo/shared/private-drafts.js';
import * as Clipboard from 'expo-clipboard';
import { Redirect, router, Stack, useCanGoBack, useLocalSearchParams, usePreventRemove } from 'expo-router';
import { Copy, FileText, Lock, type LucideIcon } from 'lucide-react-native';
import { useState } from 'react';
import { Alert, ScrollView, View } from 'react-native';

import { ORIGIN } from '@/core';
import { BootScreen, LoadingSkeleton, useSession } from '@/shell';
import { useTokens } from '@/theme/theme';
import { Button, Heading, Icon, Input, LibraryPanel, ListItem, Select, SheetDialog, SheetScrollView, Text, Textarea, ToolbarButton, toast } from '@/ui';
import { SpaceError, useAction, useResource } from './api';
import { inviteToken, privateParams, roles, type Details, type Document, type Permission, type PrivateParams, type Role, type Space, type Summary } from './model';

const date = new Intl.DateTimeFormat('es', { day: 'numeric', month: 'short' });
const destination = (params: PrivateParams) => ({ pathname: '/private' as const, params });
const choices = [{ value: 'viewer', label: roles.viewer }, { value: 'editor', label: roles.editor }] as const;

function Problem({ error, retry }: { error?: Error; retry?: () => void }) {
  if (!error) return null;
  return (
    <View className="items-start gap-2">
      <Text accessibilityRole="alert" tone="destructive">{error instanceof SpaceError ? error.message : 'No pudimos conectar con Bardo.'}</Text>
      {retry && <Button variant="outline" onPress={retry}>Reintentar</Button>}
    </View>
  );
}

function Row({ icon, title, detail, onPress, last }: { last: boolean; icon: LucideIcon; title: string; detail: string; onPress: () => void }) {
  return (
    <ListItem last={last} icon={icon} title={title} detail={detail} label={title + ', ' + detail} onPress={onPress} chevron />
  );
}

function NameForm({ space, close }: { space?: Space; close: () => void }) {
  const [name, setName] = useState(space?.name ?? '');
  const { busy, error, run } = useAction();
  async function save() {
    const result = await run<{ space: Space }>(space ? '/' + space.id : '', space ? 'PATCH' : 'POST', { name: name.trim() });
    if (!result) return;
    close();
    if (!space) router.push(destination({ space: result.space.id }));
  }
  return (
    <SheetDialog open dismissible={!busy} onOpenChange={next => !next && close()} title={space ? 'Cambiar nombre' : 'Crear espacio privado'}>
      <SheetScrollView contentContainerStyle={{ padding: 20, gap: 16 }}>
        <Text tone="muted">{space ? 'Las personas con acceso verán el nombre nuevo.' : 'El espacio es solo tuyo hasta que invites a alguien.'}</Text>
        <Input value={name} placeholder="Nombre del espacio" accessibilityLabel="Nombre del espacio" maxLength={60} editable={!busy} onChangeText={setName} />
        <Problem error={error} />
        <Button loading={busy} disabled={!name.trim()} onPress={save}>{space ? 'Guardar nombre' : 'Crear espacio'}</Button>
      </SheetScrollView>
    </SheetDialog>
  );
}

function Join({ token, onJoined }: { token?: string; onJoined?: () => void }) {
  const [link, setLink] = useState('');
  const { busy, error, run } = useAction();
  const invite = token || inviteToken(link, ORIGIN);
  const [preview, setPreview] = useState<{ name: string; role: Role; expiresAt: string }>();
  async function accept() {
    if (!invite) return;
    if (!preview) {
      const info = await run<{ invitation: typeof preview }>('/invite', 'POST', { previewToken: invite });
      if (info) setPreview(info.invitation);
      return;
    }
    const result = await run<{ spaceId: string }>('/invite', 'POST', { token: invite });
    if (!result) return;
    if (onJoined) {
      onJoined();
      router.push(destination({ space: result.spaceId }));
    } else router.replace(destination({ space: result.spaceId }));
  }
  return (
    <View className="gap-3">
      <Heading variant="title">Invitación a un espacio privado</Heading>
      {preview ? <>
        <Heading variant="heading">{preview.name}</Heading>
        <Text tone="muted">{roles[preview.role]} · Vence el {date.format(new Date(preview.expiresAt))}</Text>
      </> : <Text tone="muted">Revisa el nombre del espacio y tu permiso antes de aceptar.</Text>}
      {!token && <Input accessibilityLabel="Enlace de invitación" placeholder="Enlace de invitación" value={link} onChangeText={value => { setLink(value); setPreview(undefined); }}
        autoCapitalize="none" autoCorrect={false} editable={!busy} />}
      {link.trim() && !invite ? <Text tone="destructive">Revisa el enlace de invitación.</Text> : null}
      <Problem error={error} />
      <Button disabled={!invite} loading={busy} onPress={accept}>{preview ? 'Aceptar invitación' : 'Revisar invitación'}</Button>
    </View>
  );
}

function Directory({ userId }: { userId: string }) {
  const drafts = draftsFor(userId);
  const { data, error, retry, refresh } = useResource<{ spaces: Space[] }>('', true);
  const [mode, setMode] = useState<'create' | 'join'>();
  if (!data) return error ? <Problem error={error} retry={retry} /> : <LoadingSkeleton />;
  return (
    <>
      <View className="flex-row items-center gap-2">
        <Heading weight="bold" className="flex-1 text-24">Espacios privados</Heading>
        <ToolbarButton label="Nuevo espacio" onPress={() => setMode('create')} />
      </View>
      <Problem error={error} retry={refresh} />
      {drafts.length > 0 && <LibraryPanel gap={8}>
        <Heading variant="heading">Cambios sin guardar en este dispositivo</Heading>
        {drafts.map(({ key, space, id, at }, i) => <Row key={key} icon={FileText} last={i === drafts.length - 1}
          title={data.spaces.find(entry => entry.id === space)?.name || 'Recuperar cambios'}
          detail={new Date(at).toLocaleString('es')} onPress={() => router.push(destination({ space, doc: id }))} />)}
      </LibraryPanel>}
      {[false, true].map(archived => {
        const spaces = data.spaces.filter(item => Boolean(item.archivedAt) === archived);
        return spaces.length > 0 && <LibraryPanel key={String(archived)} gap={8}>
          {archived && <Heading variant="heading">Archivados</Heading>}
          {spaces.map((space, i) => <Row last={i === spaces.length - 1} key={space.id} icon={Lock} title={space.name}
            detail={space.id === 'personal' ? 'Tus documentos personales' : roles[space.role]}
            onPress={() => router.push(destination({ space: space.id }))} />)}
        </LibraryPanel>;
      })}
      <Button variant="secondary" onPress={() => setMode('join')}>Abrir invitación</Button>
      {mode === 'create' && <NameForm close={() => setMode(undefined)} />}
      <SheetDialog open={mode === 'join'} title="Abrir invitación" onOpenChange={open => !open && setMode(undefined)}>
        <SheetScrollView contentContainerStyle={{ padding: 20 }}><Join onJoined={() => setMode(undefined)} /></SheetScrollView>
      </SheetDialog>
    </>
  );
}

function SpaceActions({ space, refresh }: { space: Space; refresh: () => void }) {
  const { busy, error, run } = useAction();
  const owner = space.role === 'owner';
  const label = owner ? space.archivedAt ? 'Restaurar espacio' : 'Archivar espacio' : 'Salir del espacio';
  async function confirm() {
    if (!owner) {
      if (await run('/' + space.id, 'DELETE')) router.replace('/private');
    } else if (await run('/' + space.id, 'PATCH', { action: space.archivedAt ? 'restore' : 'archive' })) refresh();
  }
  return (
    <LibraryPanel gap={12}>
      <Text tone="muted">{space.archivedAt ? 'Espacio archivado. Los documentos son de solo lectura.' :
        owner ? 'Para salir, transfiere primero la propiedad a otra persona.' : 'Puedes salir del espacio cuando quieras.'}</Text>
      <Button variant={owner ? 'secondary' : 'destructive'} loading={busy} onPress={() => {
        if (owner && space.archivedAt) return void confirm();
        Alert.alert(owner ? '¿Archivar ' + space.name + '?' : '¿Salir de ' + space.name + '?',
          owner ? 'Los documentos quedarán en modo lectura y se anularán las invitaciones pendientes. Podrás restaurar el espacio.'
            : 'Perderás el acceso a los documentos. Necesitarás otra invitación para volver.',
          [{ text: 'Cancelar', style: 'cancel' }, { text: label, style: 'destructive', onPress: () => void confirm() }]);
      }}>{label}</Button>
      <Problem error={error} />
    </LibraryPanel>
  );
}

function Access({ details, refresh }: { details: Details; refresh: () => void }) {
  const { space, members = [], invites = [] } = details;
  const [rename, setRename] = useState(false);
  const [role, setRole] = useState<Role>('viewer');
  const [link, setLink] = useState('');
  const { busy, error, run } = useAction();
  const base = '/' + space.id;
  const change = async (path: string, next?: Role) => {
    if (await run(base + path, next ? 'PATCH' : 'DELETE', next ? { role: next } : undefined)) {
      if (path.startsWith('/invites/')) setLink('');
      refresh();
    }
  };
  const invite = async () => {
    const result = await run<{ token: string }>(base + '/invites', 'POST', { role });
    if (result) {
      setLink(ORIGIN + '/?private=1#invite=' + result.token);
      refresh();
    }
  };
  return (
    <LibraryPanel gap={12}>
      <View className="flex-row items-center gap-3">
        <Heading variant="heading" weight="bold" className="flex-1">Personas y permisos</Heading>
        {!space.archivedAt && <ToolbarButton secondary icon="pencil" label="Cambiar nombre" onPress={() => setRename(true)} />}
      </View>
      {rename && <NameForm space={space} close={() => { setRename(false); refresh(); }} />}
      <View className="gap-4">
        <View className="flex-row justify-between"><Text weight="semibold">Tú</Text><Text tone="muted">Propietario</Text></View>
        <Text tone="muted" variant="small">Los permisos específicos de cada documento tienen prioridad sobre el permiso del espacio.</Text>
        {members.map(member => (
          <View key={member.userId} className="gap-1">
            <Text weight="medium">{member.name}</Text>
            <View className="flex-row flex-wrap items-center justify-between gap-1">
              <Select<Role> value={member.role} options={[...choices]} disabled={busy || Boolean(space.archivedAt)} accessibilityLabel={'Permiso de ' + member.name}
                onValueChange={next => void change('/members/' + member.userId, next)} />
              <Button size="sm" variant="destructive" disabled={busy} onPress={() => Alert.alert(
                '¿Quitar el acceso de ' + member.name + ' a este espacio?', 'Se eliminarán también sus permisos específicos por documento.',
                [{ text: 'Cancelar', style: 'cancel' }, { text: 'Quitar acceso', style: 'destructive', onPress: () => void change('/members/' + member.userId) }],
              )}>Quitar acceso</Button>
              {!space.archivedAt && <Button size="sm" variant="outline" disabled={busy} onPress={() => Alert.alert(
                '¿Dar la propiedad a ' + member.name + '?',
                'Podrá gestionar todo el espacio y quitarte el acceso. Pasarás a tener permiso de edición y se anularán las invitaciones pendientes.',
                [{ text: 'Cancelar', style: 'cancel' }, { text: 'Transferir propiedad', style: 'destructive', onPress: async () => {
                  if (await run(base, 'PATCH', { action: 'transfer', userId: member.userId })) refresh();
                } }],
              )}>Transferir propiedad</Button>}
            </View>
          </View>
        ))}
        {!space.archivedAt && <>
          <View className="flex-row flex-wrap items-center justify-between gap-2">
            <Select<Role> value={role} options={[...choices]} onValueChange={setRole} disabled={busy} accessibilityLabel="Permiso de la invitación" />
            <Button variant="secondary" disabled={busy} onPress={invite}>Crear invitación</Button>
          </View>
          <Text tone="muted" variant="small">El enlace sirve para una persona y vence en 7 días.</Text>
          {link ? <Button onPress={async () => {
            try { await Clipboard.setStringAsync(link); toast('Copiado'); }
            catch { toast('No se pudo copiar el enlace.'); }
          }}><Icon as={Copy} />Copiar enlace</Button> : null}
          {invites.map(entry => (
            <View key={entry.id} className="flex-row items-center gap-2">
              <Text className="flex-1" variant="small">{roles[entry.role]} · vence el {date.format(new Date(entry.expiresAt))}</Text>
              <Button size="sm" variant="outline" disabled={busy} onPress={() => void change('/invites/' + entry.id)}>Revocar</Button>
            </View>
          ))}
        </>}
        <Problem error={error} />
      </View>
    </LibraryPanel>
  );
}

function SpacePage({ spaceId, doc, userId }: { spaceId: string; doc?: string; userId: string }) {
  const storageKey = draftKey(userId, spaceId, doc);
  const { data, error, retry, refresh } = useResource<Details>('/' + spaceId, true);
  const base = '/' + spaceId + '/documents';
  if (!data) return error ? <>
    <Problem error={error} retry={retry} />
    {doc && !(error instanceof SpaceError && error.status === 401) && <Recovery storageKey={storageKey} reload={retry} />}
  </> : <LoadingSkeleton />;
  const { space } = data;
  if (doc) return <>
    <Problem error={error} retry={refresh} />
    <DocumentPage details={data} id={doc} base={base} storageKey={storageKey} refresh={refresh} />
  </>;
  return (
    <>
      <View className="gap-1">
        <Heading weight="bold" className="text-24">{space.name}</Heading>
        <Text tone="muted">{space.archivedAt ? 'Archivado · ' : ''}{roles[space.role]}</Text>
      </View>
      <Problem error={error} retry={refresh} />
      <SpaceDocuments key={'documents-' + (space.archivedAt || space.role)} space={space} />
      {space.id !== 'personal' && space.role === 'owner' && <Access key={space.archivedAt || 'active'} details={data} refresh={refresh} />}
      {space.id !== 'personal' && <SpaceActions space={space} refresh={refresh} />}
    </>
  );
}

function SpaceDocuments({ space }: { space: Space }) {
  const list = useResource<{ documents: Summary[] }>('/' + space.id + '/documents', true);
  return (
    <LibraryPanel gap={8}>
      <View className="flex-row items-center justify-between">
        <Heading variant="heading" weight="bold">Documentos</Heading>
        {!space.archivedAt && space.role !== 'viewer' && <ToolbarButton label="Nuevo documento" onPress={() => router.push(destination({ space: space.id, doc: 'new' }))} />}
      </View>
      {list.data ? (list.data.documents.length ? list.data.documents.map((item, i, items) => (
        <Row last={i === items.length - 1} key={item.id} title={item.title} icon={FileText} detail={(item.role && space.role !== 'owner' ? roles[item.role] + ' · ' : '') + date.format(new Date(item.updatedAt))}
          onPress={() => router.push(destination({ space: space.id, doc: item.id }))} />
      )) : <Text tone="muted">Todavía no hay documentos en este espacio.</Text>) :
        list.error ? <Problem error={list.error} retry={list.retry} /> : <LoadingSkeleton rows={2} />}
    </LibraryPanel>
  );
}

function DocumentAccess({ details, path, permissions = [], reload }: {
  details: Details; path: string; permissions?: Permission[]; reload: () => void;
}) {
  const { busy, error, run } = useAction();
  if (!details.members?.length) return null;
  return <LibraryPanel gap={12}>
    <Heading variant="heading">Permisos del documento</Heading>
    <Text tone="muted" variant="small">«Del espacio» sigue el permiso general. Las demás opciones se aplican solo a este documento.</Text>
    {details.members.map(member => (
      <View key={member.userId} className="gap-1">
        <Text weight="medium">{member.name}</Text>
        <Select<Permission['role'] | 'inherit'> accessibilityLabel={'Acceso al documento de ' + member.name}
          value={permissions.find(p => p.userId === member.userId)?.role ?? 'inherit'} disabled={busy}
          options={[{ value: 'inherit', label: 'Del espacio · ' + roles[member.role] }, { value: 'none', label: 'Sin acceso' }, ...choices]}
          onValueChange={async role => {
            if (await run(path, 'PATCH', { permission: { userId: member.userId, role } })) reload();
          }} />
      </View>
    ))}
    <Problem error={error} />
  </LibraryPanel>;
}

function Recovery({ storageKey, reload }: { storageKey: string; reload: () => void }) {
  const draft = readDraft(storageKey);
  if (!draft) return null;
  const text = localInsertions(draft);
  return <LibraryPanel gap={12}>
    <Heading variant="heading">Cambios sin guardar</Heading>
    <Text tone="muted">Si recuperas el permiso de edición y la versión sigue igual, podrás retomar el borrador.</Text>
    {text ? <>
      <Text selectable>{text}</Text>
      <Button variant="secondary" onPress={async () => {
        try { await Clipboard.setStringAsync(text); toast('Texto copiado'); }
        catch { toast('No se pudo copiar el texto.'); }
      }}>Copiar texto añadido</Button>
    </> : <Text>Solo hay eliminaciones.</Text>}
    <Button variant="destructive" onPress={() => Alert.alert('¿Descartar tus cambios?', 'Se eliminarán de este dispositivo.', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Descartar', style: 'destructive', onPress: () => { discardDraft(storageKey); reload(); } },
    ])}>Descartar borrador</Button>
  </LibraryPanel>;
}

function DocumentPage({ details, id, base, storageKey, refresh }: {
  details: Details; id: string; base: string; storageKey: string; refresh: () => void;
}) {
  const { space } = details;
  const isNew = id === 'new';
  const path = base + '/' + id;
  const resource = useResource<{ document: Document; permissions?: Permission[] }>(isNew ? null : path, true);
  const { data, error, retry } = resource;
  const recovery = !(error instanceof SpaceError && error.status === 401) && <Recovery storageKey={storageKey} reload={retry} />;
  if (!isNew && !data) return error ? <><Problem error={error} retry={retry} />{recovery}</> : <LoadingSkeleton />;
  if (space.archivedAt || (data?.document.role ?? space.role) === 'viewer') return <>
    <Problem error={error} retry={resource.refresh} />
    <Text tone="muted">{space.archivedAt ? 'Espacio archivado · Solo lectura' : 'Solo lectura'}</Text>
    {data && <><Heading>{data.document.title}</Heading><Text selectable>{data.document.markdown}</Text></>}
    {recovery}
  </>;
  return <>
    <Problem error={error} retry={resource.refresh} />
    <EditDocument base={base} initial={data?.document} storageKey={storageKey} reload={retry}
      refresh={() => { resource.refresh(); refresh(); }} />
    {!isNew && space.role === 'owner' && <DocumentAccess details={details} path={path}
      permissions={data?.permissions} reload={resource.refresh} />}
  </>;
}

function EditDocument({ initial, base, reload, refresh, storageKey }: {
  initial?: Document; base: string; reload: () => void; refresh: () => void; storageKey: string;
}) {
  const [saved, setSaved] = useState(initial);
  const [edit, setEdit] = useState(() => startEdit(storageKey, initial ?? { title: '', markdown: '' }));
  const [title, setTitle] = useState<string>(edit.initial.title);
  const [markdown, setMarkdown] = useState<string>(edit.initial.markdown);
  const [status, setStatus] = useState(edit.restored ? 'Borrador recuperado' : '');
  const { error, busy, run } = useAction();
  const dirty = title !== (saved?.title ?? '') || markdown !== (saved?.markdown ?? '');
  usePreventRemove(dirty || busy, ({ repeat }) => {
    if (!busy) Alert.alert('¿Salir sin guardar?', status === 'memory' ? 'No pudimos guardar el borrador en este dispositivo.' : 'Podrás retomar el borrador en este dispositivo.', [
      { text: 'Cancelar', style: 'cancel' }, { text: 'Salir', onPress: () => repeat() },
    ]);
  });
  if (edit.conflict) return <Recovery storageKey={storageKey} reload={reload} />;
  function change(field: 'title' | 'markdown', text: string) {
    const state = edit.change(field, text);
    if (field === 'title') setTitle(text);
    else setMarkdown(text);
    setStatus(state);
  }
  const save = async () => {
    const result = await run<{ document: Document }>(saved ? base + '/' + saved.id : base, saved ? 'PATCH' : 'POST',
      { title: title.trim(), markdown, baseUpdatedAt: saved?.updatedAt });
    if (!result) { refresh(); return; }
    discardDraft(storageKey);
    setSaved(result.document);
    setEdit(startEdit(storageKey, result.document));
    setStatus('');
    setTitle(result.document.title);
    setMarkdown(result.document.markdown);
    if (!saved) router.setParams({ doc: result.document.id });
    else refresh();
    toast('Guardado');
  };
  const conflict = error instanceof SpaceError && error.status === 409;
  return (
    <View className="gap-3">
      <Text weight="semibold">Título</Text>
      <Input accessibilityLabel="Título" value={title} maxLength={200} editable={!busy} onChangeText={text => change('title', text)} />
      <Text weight="semibold">Contenido en Markdown</Text>
      <Textarea accessibilityLabel="Contenido en Markdown" className="min-h-64" value={markdown}
        editable={!busy} scrollEnabled={false} onChangeText={text => change('markdown', text)} />
      {dirty && <Text variant="small" tone="muted">{status === 'memory' ? 'Sin espacio local. Copia tus cambios antes de salir.'
        : edit.restored ? 'Borrador recuperado' : 'Borrador en este dispositivo'}</Text>}
      <Problem error={error} />
      {conflict && (
        <Button variant="outline" onPress={() => Alert.alert('¿Cargar la versión actual?', 'Se descartarán tus cambios sin guardar.', [
          { text: 'Cancelar', style: 'cancel' }, { text: 'Volver a abrir', style: 'destructive', onPress: () => { discardDraft(storageKey); reload(); } },
        ])}>Volver a abrir</Button>
      )}
      <Button loading={busy} disabled={!title.trim() || !dirty || conflict} onPress={save}>{busy ? 'Guardando…' : 'Guardar documento'}</Button>
    </View>
  );
}

export function PrivateScreen() {
  const tokens = useTokens();
  const canGoBack = useCanGoBack();
  const params = privateParams(useLocalSearchParams<PrivateParams>());
  const { user, status } = useSession();
  if (status === 'booting') return <BootScreen />;
  if (status !== 'signed-in' || !user) return <Redirect href={{ pathname: '/sign-in', params: { private: '1', ...params } }} />;
  const { space, invite, doc } = params;
  return (
    <>
      <Stack.Screen options={{
        headerShown: true, headerShadowVisible: false, headerTintColor: tokens.foreground, headerBackButtonDisplayMode: 'minimal',
        title: '', contentStyle: { backgroundColor: tokens.background },
        headerLeft: canGoBack ? undefined : () => (
          <ToolbarButton secondary icon="chevron.left" label="Volver" onPress={() => router.replace(doc && space ? destination({ space }) : space || invite ? '/private' : '/servers')} />
        ),
      }} />
      <ScrollView key={[user.id, space, invite ? 'invite' : '', doc].join(':')} contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets keyboardDismissMode="interactive" keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ gap: 16, paddingHorizontal: 12, paddingTop: 12, paddingBottom: 48 }}>
        {invite ? <Join token={invite} /> : space ? <SpacePage spaceId={space} doc={doc} userId={user.id} /> : <Directory userId={user.id} />}
      </ScrollView>
    </>
  );
}
