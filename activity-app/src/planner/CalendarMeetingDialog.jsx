import {privateSpace} from '../private-workspace.js';
import {useMemo, useState} from 'react';
import {Calendar, CircleAlert, Download, Globe} from '@keyline-icons/react';
import {OptionSelect} from '@/components/option-select.jsx';
import {Accordion, AccordionContent, AccordionItem, AccordionTrigger} from '@/components/ui/accordion';
import {Alert, AlertDescription} from '@/components/ui/alert';
import {Empty, EmptyDescription} from '@/components/ui/empty';
import {Field, FieldDescription, FieldError, FieldGroup, FieldLabel} from '@/components/ui/field';
import {InputGroup, InputGroupAddon, InputGroupInput, InputGroupText} from '@/components/ui/input-group';
import {Spinner} from '@/components/ui/spinner';
import {ToggleGroupItem} from '@/components/ui/toggle-group';
import {CalendarError} from './CalendarError.jsx';
import {MeetingOptions} from './MeetingOptions.jsx';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle} from '@/components/ui/dialog';
import {toast} from '@/lib/toast';
import {civilMeetingTime, resolveMeetingTime} from '../../../src/meeting-time.js';
import {describeTimeZone} from '../settings/settings-client.js';
import {getPlannedSchedule} from './time-engine.js';
import {createCleanPlannerSession, DEFAULT_EMPTY_SESSION, formatMeetingDateLong, nextHalfHourSlot} from './planner-store.js';
import {describeSyncError, plannerRequest, toPlannerPayload} from './planner-sync.js';
import {downloadBlob, sanitizeFileName} from './audio-exporter.js';
import {availableSlots, meetingIcs, overlappingMeetings} from './calendar-model.js';
import {useCalendarMeetings} from './use-calendar-meetings.js';
import {eventStatusLabel, formatMeetingDuration} from './copy-tokens.js';

const presets = ['15', '30', '45', '60'];

function exportMeeting(meeting) {
  const blob = new Blob([meetingIcs(meeting)], {type: 'text/calendar;charset=utf-8'});
  downloadBlob(blob, sanitizeFileName(meeting.title, 'Reunión') + '.ics');
}

export function CalendarMeetingDialog({draft, date: selectedDate, zone, history, events, onClose, onOpen, onSave, hasPendingEdit, refresh}) {
  const {meeting} = draft;
  const [closing, setClosing] = useState(null);
  const [returnFocus] = useState(() => document.activeElement);
  const [instantOpen] = useState(() => returnFocus?.matches(':focus-visible') ||
    window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [title, setTitle] = useState(meeting?.title || '');
  const [date, setDate] = useState(draft.date || selectedDate);
  const [time, setTime] = useState(() => {
    if (draft.startTime) return draft.startTime;
    const next = nextHalfHourSlot(new Date(), zone);
    return date === next.date ? next.startTime : '10:00';
  });
  const [duration, setDuration] = useState(String(draft.duration || meeting?.row.targetDuration || 60));
  const [preferred, setPreferred] = useState(meeting?.start);
  const [showSlots, setShowSlots] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [stale, setStale] = useState(false);
  const editable = !meeting || meeting.status === 'scheduled';
  const minutes = Number(duration);
  const validDuration = Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440;
  const blocks = meeting?.row.blocksMinutes ?? getPlannedSchedule(meeting?.row || DEFAULT_EMPTY_SESSION).blocksMinutes;
  const length = Math.max(blocks, minutes);
  const resolved = useMemo(() => resolveMeetingTime(date, time, zone), [date, time, zone]);
  const day = Date.parse(date + 'T00:00:00Z');
  const validDay = editable && Number.isFinite(day) && date.length === 10 && date >= '0001-01-01';
  const dateError = editable && !validDay;
  const timeError = !dateError && resolved.error;
  const titleError = title.length > 0 && !title.trim();
  const instant = resolved.instants?.includes(preferred) ? preferred : resolved.scheduledAt;

  const finish = validDuration && instant ? civilMeetingTime(Date.parse(instant) + length * 60000, zone) : null;

  // Re-check the full day even if the dialog moves beyond the visible month.
  const {meetings, busy, error: loadError, refresh: retry} = useCalendarMeetings({
    from: validDay ? new Date(day - 86400000).toISOString() : null,
    until: validDay ? new Date(day + 3 * 86400000).toISOString() : null,
    zone, history, events,
  });
  const slots = useMemo(() => validDay && validDuration
    ? availableSlots(meetings, meeting?.id, date, zone, length) : [],
  [validDay, validDuration, meetings, meeting, date, zone, length]);
  const overlaps = overlappingMeetings(meetings, meeting?.id, instant, length);
  const expanded = showSlots ?? overlaps.length > 0;
  const disabled = !validDuration || !validDay || !title.trim() || !instant || saving || busy || loadError || stale || closing;

  function finishClose(reason) {
    onClose();
    if (reason === 'saved') toast(meeting ? 'Reunión actualizada' : 'Reunión programada');
  }

  function close(reason) {
    if (instantOpen || document.querySelector('.app-root[data-keyboard-nav]')) finishClose(reason);
    else setClosing(reason);
  }

  function chooseSlot(slot) {
    // Resolving a conflict must not collapse the accordion under the focused button.
    setShowSlots(true);
    setTime(slot);
  }

  async function submit(event) {
    event.preventDefault();
    if (disabled || !editable) return;
    if (meeting && hasPendingEdit(meeting.id)) {
      setError('Hay cambios pendientes en la agenda. Espera a que se guarden y vuelve a abrir la reunión.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      // Preserve the original meeting zone when editing in the space's calendar.
      const timeZone = meeting?.row.timeZone || zone;
      const fields = {...civilMeetingTime(instant, timeZone), scheduledAt: instant, timeZone,
        title: title.trim(), targetDuration: minutes};
      let saved;
      if (meeting) {
        if (history.remote) {
          if (!meeting.row.updatedAt) throw Object.assign(new Error(), {status: 409});
          const data = await plannerRequest('/api/planner/sessions/' + encodeURIComponent(meeting.id), {
            method: 'PATCH', body: JSON.stringify({...fields, baseUpdatedAt: meeting.row.updatedAt, reschedule: true}),
          });
          saved = data.session;
        } else saved = {...meeting.row, id: meeting.id, ...fields};
      } else {
        const clean = {...createCleanPlannerSession({timeZone}), ...fields, id: draft.key};
        if (history.remote) {
          const data = await plannerRequest('/api/planner/sessions', {
            method: 'POST', body: JSON.stringify(toPlannerPayload(clean)),
          });
          saved = data.session;
        } else saved = clean;
      }
      if (!saved?.id) throw new Error('No se confirmó el guardado.');
      onSave(saved, date);
      close('saved');
    } catch (failure) {
      if ([401, 403].includes(failure.status)) history.denyAccess(failure);
      else if ([404, 409].includes(failure.status)) {
        setStale(true);
        setError('La reunión cambió o dejó de estar disponible. Cierra esta ventana y vuelve a revisarla.');
        refresh();
      } else setError(describeSyncError(failure, {retrying: false}));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={!closing} onOpenChange={next => { if (!next && !saving && !closing) close('dismissed'); }}
      onOpenChangeComplete={shown => { if (!shown) finishClose(closing); }}>
      <DialogContent className="mc-dialog sm:max-w-[29rem]" finalFocus={() => returnFocus} showCloseButton={!saving}
        transition={instantOpen ? {duration: 0} : undefined}>
        <DialogHeader>
          <DialogTitle>
            {editable ? (meeting ? 'Editar reunión' : 'Programar reunión') : meeting.title}
          </DialogTitle>
          <DialogDescription className="flex flex-wrap items-center gap-1.5">
            <Globe size={16} aria-hidden="true" />
            {describeTimeZone(zone, instant ? new Date(instant) : undefined)}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex min-w-0 flex-col gap-5">
          {!editable && <p className="wrap-anywhere">
            {eventStatusLabel(meeting.status)} · {formatMeetingDateLong(meeting.date)} · {meeting.label}
          </p>}
          {editable && <FieldGroup className="gap-4">
            <Field className="gap-1.5" data-disabled={saving} data-invalid={titleError}>
              <FieldLabel htmlFor="mc-title">Título</FieldLabel>
              <Input id="mc-title" required maxLength={200} placeholder="Nombre de la reunión"
                aria-invalid={titleError} aria-describedby={titleError ? 'mc-title-error' : undefined}
                disabled={saving} value={title} onChange={e => setTitle(e.target.value)} />
              {titleError && <FieldError id="mc-title-error">Escribe un título que incluya algo más que espacios.</FieldError>}
            </Field>
            <FieldGroup className="grid grid-cols-1 @min-[21rem]/field-group:grid-cols-[1.2fr_1fr]">
              <Field className="min-w-0 gap-1.5" data-disabled={saving} data-invalid={dateError}>
                <FieldLabel htmlFor="mc-date">Fecha</FieldLabel>
                <Input id="mc-date" required type="date" min="0001-01-01" max="9999-12-31" disabled={saving}
                  aria-invalid={dateError} aria-describedby={dateError ? 'mc-date-error' : undefined}
                  value={date} onChange={e => setDate(e.target.value)} />
              </Field>
              <Field className="min-w-0 gap-1.5" data-disabled={saving} data-invalid={!!timeError}>
                <FieldLabel htmlFor="mc-time">Hora de inicio</FieldLabel>
                <Input id="mc-time" required type="time" disabled={saving}
                  aria-invalid={!!timeError} aria-describedby={timeError ? 'mc-time-error' : undefined}
                  value={time} onChange={e => setTime(e.target.value)} />
              </Field>
            </FieldGroup>
            {dateError && <FieldError id="mc-date-error">Elige una fecha válida.</FieldError>}
            {timeError && <FieldError id="mc-time-error">{timeError}</FieldError>}
            {resolved.instants?.length > 1 && <Field className="min-w-0 gap-1.5" data-disabled={saving}>
              <FieldLabel htmlFor="mc-occurrence">Esta hora se repite</FieldLabel>
              <OptionSelect id="mc-occurrence" className="w-full min-w-0" disabled={saving}
                value={instant} onValueChange={setPreferred} items={resolved.instants.map((value, i) => ({
                  value, label: (i ? 'Segunda' : 'Primera') + ' · ' + describeTimeZone(zone, new Date(value)),
                }))} />
            </Field>}
            <Field className="gap-1.5" data-disabled={saving} data-invalid={!validDuration}>
              <FieldLabel htmlFor="mc-duration">Duración en minutos</FieldLabel>
              <FieldGroup className="flex-row flex-wrap items-center gap-2">
                <InputGroup className="w-auto flex-[1_0_7rem]">
                  <InputGroupInput id="mc-duration" type="number" inputMode="numeric" min="1" max="1440" required
                    disabled={saving} aria-invalid={!validDuration}
                    aria-describedby={!validDuration ? 'mc-duration-error' : finish ? 'mc-end' : undefined}
                    value={duration} onChange={e => setDuration(e.target.value)} />
                  <InputGroupAddon align="inline-end"><InputGroupText>min</InputGroupText></InputGroupAddon>
                </InputGroup>
                <MeetingOptions indicator aria-label="Duraciones frecuentes" variant="solid" spacing={1}
                  className="flex-[2_0_12rem]" disabled={saving}
                  value={presets.includes(duration) ? duration : null} onChange={setDuration}>
                  {presets.map(value => <ToggleGroupItem key={value} value={value} className="flex-1 px-1"
                    aria-label={value + ' minutos'}>{value}</ToggleGroupItem>)}
                </MeetingOptions>
              </FieldGroup>
              {!validDuration && <FieldError id="mc-duration-error">Usa una duración de 1 a 1440 minutos.</FieldError>}
              {finish && <FieldDescription id="mc-end" aria-live="polite">
                {blocks > minutes && `La agenda ocupa ${formatMeetingDuration(blocks)}. `}
                Termina a las <strong>{finish.startTime}</strong>
                {finish.date !== date && ' del ' + formatMeetingDateLong(finish.date)}.
              </FieldDescription>}
            </Field>
            {busy ? <p role="status" className="flex items-center gap-2">
              <Spinner aria-hidden="true" />Comprobando horarios…
            </p> : loadError ? <CalendarError retry={retry}>{loadError}</CalendarError> : <>
              {!!overlaps.length && <Alert role="status">
                <CircleAlert aria-hidden="true" />
                <AlertDescription className="min-w-0 wrap-anywhere">
                  Coincide con {overlaps.map(item => `«${item.title}» (${item.label})`).join(', ')}. Puedes guardar igualmente.
                </AlertDescription>
              </Alert>}
              <Accordion value={expanded && validDay && validDuration ? ['slots'] : []} onValueChange={values => setShowSlots(values.includes('slots'))}>
                <AccordionItem value="slots" disabled={saving || !validDay || !validDuration}>
                  <AccordionTrigger className="items-center gap-2 py-3">Buscar horario libre en el {privateSpace() ? 'espacio' : 'canal'}</AccordionTrigger>
                  <AccordionContent>
                    <FieldDescription>De 09:00 a 18:00, según las reuniones del {privateSpace() ? 'espacio' : 'canal'} con zona confirmada.</FieldDescription>
                    {slots.length ? <MeetingOptions aria-label="Horarios libres" variant="solid" size="sm"
                      className="grid w-full grid-cols-[repeat(auto-fit,minmax(4.25rem,1fr))]" disabled={saving}
                      value={slots.includes(time) ? time : null} onChange={chooseSlot}>
                      {slots.map(slot => <ToggleGroupItem key={slot} value={slot}>{slot}</ToggleGroupItem>)}
                    </MeetingOptions> : <Empty className="p-3 sm:p-3">
                      <EmptyDescription>No hay horarios disponibles. Prueba otra fecha o duración.</EmptyDescription>
                    </Empty>}
                  </AccordionContent>
                </AccordionItem>
              </Accordion>
            </>}
          </FieldGroup>}
          {error && <CalendarError>{error}</CalendarError>}
          {meeting && <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" disabled={saving || stale} onClick={() => onOpen(meeting.row)}>
              <Calendar data-icon="inline-start" aria-hidden="true" />Abrir agenda
            </Button>
            <Button type="button" variant="ghost" disabled={saving || stale} onClick={() => exportMeeting(meeting)}>
              <Download data-icon="inline-start" aria-hidden="true" />Descargar .ics
            </Button>
          </div>}
          {editable && <DialogFooter className="flex-row flex-wrap justify-end">
            <DialogClose render={<Button type="button" variant="ghost" disabled={saving} />}>Cancelar</DialogClose>
            <Button type="submit" disabled={Boolean(disabled)}>
              {saving && <Spinner data-icon="inline-start" aria-hidden="true" />}
              {saving ? 'Guardando…' : meeting ? 'Guardar cambios' : 'Programar'}
            </Button>
          </DialogFooter>}
        </form>
      </DialogContent>
    </Dialog>
  );
}
