// Resumen de una reunión terminada o interrumpida (SessionRecapView): estado,
// acuerdos, cifras y grabaciones por bloque/tema. EQUIPO: planner.
import * as Clipboard from 'expo-clipboard';
import { CheckCircle2, Clock, Copy, FileText, Mic, Play } from 'lucide-react-native';
import { useState } from 'react';
import { RecapToCardsDialog } from '@/features/kanban/recap-to-cards-dialog';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { Badge, Button, Card, DropdownMenu, MenuIcon, Icon, IconButton, Text, toast, type MenuItem } from '@/ui';

import { usePlanner } from '../planner-context';
import {
  collectMeetingAgreements,
  computeSessionRecap,
  displayMeetingTime,
  facilitatorsText,
  formatSpokenDuration,
  getPlannedSchedule,
} from '../shared';
import { PlannerAudioPlayer } from './audio-player';
import { MemberAvatar } from './member-avatar';
import { viewEnter } from './motion';

const TRIAGE_LABELS: Record<string, string> = { task: 'En Tareas', dm: 'Enviado por MD', discarded: 'Descartado' };

export function formatRecapDate(isoDate?: string) {
  const [year, month, day] = String(isoDate || '').split('-').map(Number);
  if (!year || !month || !day) return '';
  const text = new Intl.DateTimeFormat('es-CL', { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(year, month - 1, day)).replace(/\./g, '');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Texto del resumen para pegar en Discord (mismo formato que la web). */
export function recapClipboardText(recap: any) {
  let text = `📋 **Resumen · ${recap.recapTitle}**\n`;
  text += recap.leftOpen
    ? `⏱ **Duración:** no se pudo medir porque la reunión quedó abierta · ${formatSpokenDuration(recap.plannedDurationMinutes)} planificados\n`
    : `⏱ **Duración:** ${formatSpokenDuration(recap.actualDurationMinutes)} de ${formatSpokenDuration(recap.plannedDurationMinutes)} planificados\n`;
  text += `📚 **Bloques:** ${recap.completedCount} de ${recap.totalBlocksCount} completados`;
  if (recap.skippedCount > 0) text += ` · ${recap.skippedCount} saltados`;
  text += '\n';
  text += `✅ **Temas tratados:** ${recap.completedPointsCount} de ${recap.totalPointsCount}`;
  if (recap.skippedPointsCount > 0) text += ` · ${recap.skippedPointsCount} saltados`;
  text += '\n';
  if (recap.totalRecordingsCount > 0) text += `🎙 **Grabaciones:** ${recap.totalRecordingsCount} (${formatSpokenDuration(recap.totalRecordedMinutes)} de audio)\n`;
  text += `📝 **Acuerdos:** ${recap.decisions.length}\n`;
  if (recap.decisions.length > 0) {
    text += '\n**Acuerdos:**\n';
    recap.decisions.forEach((decision: any) => {
      const ownerTag = decision.owner ? ` (@${String(decision.owner).replace(/^@/, '')})` : '';
      text += `- ${decision.content}${ownerTag}\n`;
    });
  }
  return text;
}

function Stat({ icon, label, value, hint }: { icon?: typeof Clock; label: string; value: string | number; hint?: string | null }) {
  return (
    <View className="min-w-0 gap-0.5" style={{ width: '50%', paddingRight: 12, marginBottom: 16 }}>
      <View className="flex-row items-center gap-1">
        {icon ? <Icon as={icon} size={12} color="mutedForeground" /> : null}
        <Text tone="muted" className="text-11">{label}</Text>
      </View>
      <Text weight="semibold" variant="heading" style={{ fontVariant: ['tabular-nums'] }}>{String(value)}</Text>
      {hint ? <Text tone="muted" className="text-11">{hint}</Text> : null}
    </View>
  );
}

export function SessionRecapView() {
  const planner = usePlanner();
  const { plannerState, sessionState } = planner;
  const recap = computeSessionRecap(plannerState, sessionState);
  const isInterrupted = recap.isInterrupted;
  const canReopen = recap.isCompleted && (plannerState?.blocks || []).length > 0;
  const schedule = getPlannedSchedule(plannerState || {});
  const metaLine = [
    formatRecapDate(plannerState?.date),
    plannerState?.startTime ? displayMeetingTime(plannerState, { endTime: schedule.plannedEnd }) : null,
    !recap.leftOpen && recap.actualDurationMinutes > 0 ? `Duró ${formatSpokenDuration(recap.actualDurationMinutes)}` : null,
    plannerState?.host ? facilitatorsText(plannerState.host) : null,
  ].filter(Boolean).join(' · ');
  const [review, setReview] = useState(false);
  const agreements = collectMeetingAgreements(plannerState, sessionState);
  const hasDecisions = agreements.length > 0;
  const triageById = new Map(agreements.map((agreement: any) => [agreement.id, agreement.triage]));

  const handleCopy = async () => {
    let copied = false;
    try {
      copied = await Clipboard.setStringAsync(recapClipboardText(recap));
    } catch {
      copied = false;
    }
    toast(copied ? 'Resumen copiado. Pégalo en el canal de Discord.' : 'No se pudo copiar el resumen. Inténtalo de nuevo.');
  };

  const menu: MenuItem[] = [
    ...(isInterrupted ? [{ label: 'Guardar acta en Documentos', icon: 'doc.text' as const, onSelect: () => void planner.handleSaveMeetingDoc('minutes') }] : []),
    ...(canReopen ? [{ label: 'Reabrir reunión', icon: 'arrow.counterclockwise' as const, onSelect: planner.handleReopenSession }] : []),
    { label: 'Nueva reunión', icon: 'plus', onSelect: () => void planner.handleCleanSession() },
  ];

  return (
    <Animated.View entering={viewEnter} className="gap-5 pb-16 pt-2">
      <View className="gap-3">
        <View className="min-w-0">
          <Text heading weight="semibold" accessibilityRole="header" style={{ fontSize: 24, lineHeight: 30 }}>{recap.recapTitle}</Text>
          <View className="mt-2 flex-row flex-wrap items-center gap-2">
            <Badge variant={isInterrupted ? 'destructive' : 'secondary'}>{recap.statusLabel}</Badge>
            {metaLine ? <Text variant="caption" tone="muted">{metaLine}</Text> : null}
          </View>
          {recap.recapDescription ? <Text tone="muted" className="mt-2">{recap.recapDescription}</Text> : null}
        </View>
        <View className="flex-row items-center gap-1">
          <IconButton label="Copiar resumen" onPress={() => void handleCopy()}><Icon as={Copy} /></IconButton>
          {isInterrupted ? (
            <Button size="sm" className="ml-1 shrink" onPress={planner.handleResumeSession}>
              <Icon as={Play} />
              Reanudar reunión
            </Button>
          ) : (
            <Button size="sm" className="ml-1 shrink" onPress={() => void planner.handleSaveMeetingDoc('minutes')}>
              <Icon as={FileText} />
              Guardar acta en Documentos
            </Button>
          )}
          <DropdownMenu
            accessibilityLabel="Más opciones del resumen"
            trigger={<MenuIcon />}
            items={menu}
          />
        </View>
      </View>

      {hasDecisions ? (
        <Card className="gap-3 rounded-2xl p-4">
          <View className="flex-row items-center gap-2">
            <Icon as={CheckCircle2} size={14} color="primary" />
            <Text weight="bold" accessibilityRole="header">Acuerdos ({agreements.length})</Text>
          </View>
          <Button size="sm" variant="outline" onPress={() => setReview(true)}>Revisar acuerdos</Button>
          <RecapToCardsDialog open={review} onOpenChange={setReview} sessionId={plannerState.id}
            sessionTitle={plannerState.title || 'Reunión'} agreements={agreements}
            onTriage={marks => planner.handleTriageAgreements(plannerState.id, marks)} />
          <View>
            {agreements.map((decision: any, index: number) => {
              const block = (plannerState.blocks || []).find((candidate: any) => candidate.id === decision.blockId);
              const point = (block?.subpoints || []).find((candidate: any) => candidate.id === decision.pointId);
              const ownerName = decision.owner ? String(decision.owner).trim().replace(/^@/, '') : null;
              const triage = TRIAGE_LABELS[triageById.get(decision.id) as string];
              return (
                <View key={decision.id || index} className={index < agreements.length - 1 ? 'flex-row flex-wrap items-center gap-2 border-b border-border-50 py-2' : 'flex-row flex-wrap items-center gap-2 py-2'}>
                  <View className="min-w-0 flex-1" style={{ flexBasis: 190 }}>
                    <Text variant="caption" weight="semibold">{decision.content}</Text>
                    {point || block ? <Text tone="muted" className="mt-0.5 text-11">{point ? `${block?.title} → ${point.title}` : block?.title}</Text> : null}
                  </View>
                  <View className="ml-auto flex-row items-center gap-1.5">
                    {triage ? <Text tone="muted" className="text-11">{triage}</Text> : null}
                    {ownerName ? (
                      <View className="flex-row items-center gap-1.5 rounded-full bg-muted-60 py-0.5 pl-0.5 pr-2">
                        <MemberAvatar name={ownerName} size="xs" />
                        <Text weight="medium" tone="muted" numberOfLines={1} className="text-11">{ownerName}</Text>
                      </View>
                    ) : null}
                  </View>
                </View>
              );
            })}
          </View>
        </Card>
      ) : null}

      <Card className="rounded-2xl p-4">
        <View className="flex-row flex-wrap">
          <Stat
            icon={Clock}
            label={recap.timeEffectiveLabel}
            value={recap.leftOpen ? '—' : formatSpokenDuration(recap.actualDurationMinutes)}
            hint={recap.leftOpen
              ? `Quedó abierta ${formatSpokenDuration(recap.actualDurationMinutes)}, así que no se puede medir`
              : `de ${formatSpokenDuration(recap.plannedDurationMinutes)} planificados`}
          />
          <Stat label="Bloques" value={`${recap.completedCount} de ${recap.totalBlocksCount}`} hint={recap.skippedCount > 0 ? `${recap.skippedCount} saltados` : null} />
          <Stat
            label="Temas tratados"
            value={recap.totalPointsCount > 0 ? `${recap.completedPointsCount} de ${recap.totalPointsCount}` : '—'}
            hint={recap.totalPointsCount === 0 ? 'Sin temas' : recap.skippedPointsCount > 0 ? `${recap.skippedPointsCount} saltados` : null}
          />
          {recap.totalRecordingsCount > 0 ? (
            <Stat icon={Mic} label="Grabaciones" value={recap.totalRecordingsCount} hint={`${formatSpokenDuration(recap.totalRecordedMinutes)} de audio`} />
          ) : null}
          <Stat
            icon={CheckCircle2}
            label="Acuerdos"
            value={recap.decisions.length}
            hint={hasDecisions ? (recap.decisions.length === 1 ? 'registrado' : 'registrados') : 'Ninguno anotado'}
          />
        </View>
      </Card>

      {recap.groupedRecordings.length > 0 ? (
        <Card className="gap-4 rounded-2xl p-4">
          <View className="flex-row items-center justify-between gap-2">
            <View className="flex-row items-center gap-2">
              <Icon as={Mic} size={14} color="primary" />
              <Text weight="bold" accessibilityRole="header">Grabaciones</Text>
            </View>
            <Text variant="caption" tone="muted">{formatSpokenDuration(recap.totalRecordedMinutes)} en total</Text>
          </View>
          <View className="gap-5">
            {recap.groupedRecordings.map(({ block, pointGroups, blockFallbackRecordings }: any) => (
              <View key={block.id} className="gap-2.5">
                <Text variant="caption" weight="semibold" tone="muted">{block.title}</Text>
                {pointGroups.map(({ point, recordings }: any) => (
                  <View key={point.id} className="gap-1.5">
                    <Text weight="semibold">{point.title}</Text>
                    {recordings.map((recording: any) => (
                      <PlannerAudioPlayer key={recording.id} recording={recording} onRename={planner.handleRenameRecording} onDelete={planner.handleDeleteRecording} />
                    ))}
                  </View>
                ))}
                {blockFallbackRecordings.length > 0 ? (
                  <View className="gap-1.5">
                    {pointGroups.length > 0 ? <Text variant="caption" weight="medium" tone="muted">Grabaciones del bloque</Text> : null}
                    {blockFallbackRecordings.map((recording: any) => (
                      <PlannerAudioPlayer key={recording.id} recording={recording} onRename={planner.handleRenameRecording} onDelete={planner.handleDeleteRecording} />
                    ))}
                  </View>
                ) : null}
              </View>
            ))}
          </View>
        </Card>
      ) : null}
    </Animated.View>
  );
}
