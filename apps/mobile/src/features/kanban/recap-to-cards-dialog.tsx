import { LoadingSkeleton } from '@/shell/boot-screen';
// Revisión de acuerdos de Reuniones. El origen coincide con RecapToCardsDialog
// en la web para que un reintento o un cambio de dispositivo no duplique tareas.
import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { defaultColumnId, todayIso } from '@bardo/shared/kanban/kanban-store.js';
import { KANBAN_LIMITS } from '@bardo/shared/kanban/kanban-shared.js';
import { MAX_DM_AGREEMENTS, MAX_DM_PEOPLE } from '@bardo/shared/../../src/limits.js';
import { channelJson, channelStore } from '@/core';
import { MemberIdPicker, getAllDiscordEntities, type MemberRef } from '@/shell/people';
import { Button, Select, SheetDialog, SheetScrollView, Text, toast } from '@/ui';
import { ensureKanbanLoaded, getKanbanEngine, reloadKanban, useKanbanSnapshot } from './runtime';
import { DatePanel } from './card-fields';

type Agreement = {
  id?: string; blockId?: string; content: string; origin: string;
  owner?: string; ownerId?: string; triage?: string;
};
type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sessionId: string;
  sessionTitle: string;
  agreements: Agreement[];
  onTriage: (marks: Record<string, string>) => void;
};
type Row = { agreement: Agreement; sourceRef: string; assignee: MemberRef | null; action: string };

function rowFor(sessionId: string, agreement: Agreement): Row {
  let hash = 5381;
  for (const ch of (agreement.blockId || '') + '|' + agreement.content) hash = (hash * 33 + ch.charCodeAt(0)) >>> 0;
  const key = (agreement.id || hash.toString(36)).replace(/:/g, '_').slice(0, 120);
  const owner = (agreement.owner || '').trim().replace(/^@/, '');
  const ownerId = /^\d+$/.test(agreement.ownerId || '') ? agreement.ownerId : null;
  const member = getAllDiscordEntities().members.find(item => /^\d+$/.test(item.id) && (ownerId
    ? item.id === ownerId
    : owner && [item.globalName, item.username].some(name => name?.toLowerCase() === owner.toLowerCase())));
  const assignee = member ? { id: member.id, name: member.globalName } : owner && ownerId ? { id: ownerId, name: owner } : null;
  return { agreement, sourceRef: 'planner:' + sessionId + ':' + key, assignee, action: agreement.triage ? '' : 'task' };
}

export function RecapToCardsDialog(props: Props) {
  return props.open ? <Review key={props.sessionId} {...props} /> : null;
}

function Review({ sessionId, sessionTitle, agreements, onOpenChange, onTriage }: Props) {
  const { view, loaded, loadError } = useKanbanSnapshot();
  const [rows, setRows] = useState(() => agreements.map(item => rowFor(sessionId, item)));
  const [existing, setExisting] = useState<Set<string | null | undefined> | null>(null);
  const [column, setColumn] = useState<string | null>(null);
  const [dateOpen, setDateOpen] = useState(false);
  const [dueDate, setDueDate] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const columns = (view.board?.columns || []).filter(item => !item.isDone);
  const columnId = columns.find(item => item.id === column)?.id || defaultColumnId(view.board);
  useEffect(() => {
    let active = true;
    const engine = getKanbanEngine();
    const load = async () => {
      await (attempt ? reloadKanban() : ensureKanbanLoaded());
      if (!active) return;
      const cards = await engine.cardsFromSource(sessionId);
      if (active) setExisting(new Set(cards.map(item => item.sourceRef)));
    };
    void load().catch(() => { if (active) setError('No pudimos cargar las tareas para revisar estos acuerdos.'); });
    return () => { active = false; };
  }, [sessionId, attempt]);

  const pending = rows.filter(row => row.action && !existing?.has(row.sourceRef));
  const tasks = pending.filter(row => row.action === 'task');
  const dms = pending.filter(row => row.action === 'dm');
  const invalid = dms.some(row => !row.assignee || !row.agreement.id) ? 'Elige un acuerdo guardado y un responsable de Discord en cada fila.'
    : dms.length > MAX_DM_AGREEMENTS || new Set(dms.map(row => row.assignee?.id)).size > MAX_DM_PEOPLE
      ? 'Selecciona hasta ' + MAX_DM_AGREEMENTS + ' acuerdos y ' + MAX_DM_PEOPLE + ' responsables para enviar por MD a la vez.' : '';
  function update(index: number, patch: Partial<Row>) {
    setRows(current => current.map((item, i) => index === i ? { ...item, ...patch } : item));
  }
  async function submit() {
    if (!existing || busy || invalid || !pending.length || (tasks.length && !columnId)) return;
    const channel = channelStore.getState().session;
    const marks: Record<string, string> = {};
    setBusy(true);
    setError('');
    try {
      if (tasks.length && columnId) {
        await getKanbanEngine().createFromAgreements({
          sessionId, sessionTitle, columnId,
          cards: tasks.map(({ sourceRef, agreement, assignee }) => ({
            sourceRef, title: agreement.content.slice(0, KANBAN_LIMITS.title),
            description: ('Acuerdo de la reunión «' + sessionTitle + '» (' + agreement.origin + ').'
              + (!assignee && agreement.owner ? '\nResponsable sugerido: ' + agreement.owner.replace(/^@/, '') : '')).slice(0, KANBAN_LIMITS.description),
            assignee, dueDate,
          })),
        });
        setExisting(new Set([...existing, ...tasks.map(row => row.sourceRef)]));
        for (const { agreement } of tasks) if (agreement.id) marks[agreement.id] = 'task';
      }
      if (channel !== channelStore.getState().session) return;
      if (dms.length) {
        const items = dms.map(row => ({ agreementId: row.agreement.id, assigneeId: row.assignee?.id }));
        const { itemResults } = await channelJson<{ itemResults: Array<{ agreementId: string; assigneeId: string; ok: boolean; code?: string }> }>(
          '/api/planner/sessions/' + encodeURIComponent(sessionId) + '/agreements/dm', { method: 'POST', body: { items } },
        );
        for (const result of itemResults) if (result.ok || result.code === 'already_sent') marks[result.agreementId] = 'dm';
        if (items.some(item => !item.agreementId || !marks[item.agreementId])) throw new Error('Hay acuerdos sin entrega confirmada. Revisa los responsables e inténtalo de nuevo.');
      }
      for (const { agreement, action } of pending) if (action === 'discard' && agreement.id) marks[agreement.id] = 'discarded';
      onOpenChange(false);
      toast('Acuerdos revisados.');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'No se pudo completar. Revisa tu conexión e inténtalo de nuevo.');
      setRows(current => current.map(row => row.agreement.id && marks[row.agreement.id] ? { ...row, action: '' } : row));
    } finally {
      if (channel === channelStore.getState().session && Object.keys(marks).length) onTriage(marks);
      setBusy(false);
    }
  }

  return (
    <SheetDialog open dismissible={!busy} title="Revisar acuerdos" onOpenChange={open => { if (!busy) onOpenChange(open); }}>
      <SheetScrollView contentContainerStyle={{ padding: 20, gap: 16 }}>
        <Text tone="muted">Elige si cada acuerdo pasa a Tareas, se envía por MD a su responsable o se descarta.</Text>
        {(!loaded || !existing) && (error || loadError) ? (
          <Button variant="outline" onPress={() => { setError(''); setAttempt(n => n + 1); }}>Reintentar</Button>
        ) : !loaded || !existing ? <LoadingSkeleton rows={2} /> : (
          <View className="gap-4" pointerEvents={busy ? 'none' : 'auto'}>
            {rows.map((row, index) => (
              <View key={row.sourceRef} className="gap-2 border-b border-border pb-3">
                <Text weight="medium">{row.agreement.content}</Text>
                {existing.has(row.sourceRef) ? <Text tone="muted">En Tareas</Text> : (
                  <>
                    <Select variant="segmented" accessibilityLabel={row.agreement.content} value={row.action}
                      options={[{ value: '', label: 'Omitir' }, { value: 'task', label: 'Tarea' }, { value: 'dm', label: 'MD' }, { value: 'discard', label: 'Descartar' }]}
                      onValueChange={action => update(index, { action })} />
                    {row.action === 'task' || row.action === 'dm' ? (
                      <MemberIdPicker value={row.assignee} onChange={assignee => update(index, { assignee })}
                        renderTrigger={({ onPress }) => <Button variant="outline" size="sm" onPress={onPress}>{row.assignee?.name || 'Elegir responsable'}</Button>} />
                    ) : null}
                  </>
                )}
              </View>
            ))}
            {tasks.length ? (
              <>
                <Select label="Columna" value={columnId} options={columns.map(item => ({ label: item.name, value: item.id }))} onValueChange={setColumn} />
                <Button variant="outline" onPress={() => setDateOpen(value => !value)}>{dueDate || 'Fecha límite'}</Button>
                {dateOpen ? <DatePanel value={dueDate} today={todayIso()} onChange={date => { setDueDate(date); setDateOpen(false); }} /> : null}
              </>
            ) : null}
            <Button loading={busy} disabled={!pending.length || Boolean(invalid) || Boolean(tasks.length && !columnId)} onPress={() => void submit()}>
              {dms.length ? 'Aplicar y enviar ' + dms.length + ' MD' : tasks.length ? 'Crear ' + tasks.length + (tasks.length === 1 ? ' tarea' : ' tareas') : 'Aplicar'}
            </Button>
          </View>
        )}
        {error || invalid || (!loaded && loadError) ? <Text accessibilityRole="alert">{error || invalid || 'No pudimos cargar las tareas para revisar estos acuerdos.'}</Text> : null}
      </SheetScrollView>
    </SheetDialog>
  );
}
