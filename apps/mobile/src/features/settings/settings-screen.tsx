// Ajustes (SettingsDialog de la web) en tres pestañas: Personal (tema, al abrir
// Bardo, aviso por MD), Espacio (nombre, zona horaria, avisos de Tareas y
// cómo funciona Bardo en el canal) y Servidor (valores para los canales sin
// ajuste propio). EQUIPO: shell. Usa /api/settings y /api/settings/<sección>.
import { useLocalSearchParams } from 'expo-router';
import { CircleCheck, CircleX, Info } from 'lucide-react-native';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';

import { APP_VERSION, channelJson, isDemoMode } from '@/core';
import { cn } from '@/lib/cn';
import {
  applySettingsSnapshot,
  describeTimeZone,
  getStartModulePreference,
  saveThemePreference,
  setStartModulePreference,
  useSession,
  useWorkspace,
  type SettingsScope,
  type StartModule,
} from '@/shell';
import { useColorScheme, useThemePreference, useTokens, type ThemePreference } from '@/theme/theme';
import { layout, libraryColors } from '@/theme/tokens';
import { Button, Icon, Input, Switch, Tabs, TabsContent, Text, Select, Skeleton, ToolbarButton, toast } from '@/ui';
import { TimeZonePicker } from './time-zone-picker';

export const WORKSPACE_NAME_MAX = 60;

type Inherit<T> = T | null;
type Source = 'space' | 'server' | 'default';

export interface SettingsSnapshot {
  personal: { taskDmNotices: boolean; theme: ThemePreference | null };
  space: { timeZone: Inherit<string>; taskChannelNotices: Inherit<boolean>; taskDmNotices: Inherit<boolean>; name: string | null };
  server: { timeZone: Inherit<string>; timeZoneDetected?: boolean; taskChannelNotices: Inherit<boolean>; taskDmNotices: Inherit<boolean> };
  defaults: { timeZone: string; taskChannelNotices: boolean; taskDmNotices: boolean };
  effective: { timeZone: string; taskChannelNotices: boolean; taskDmNotices: boolean; sources: Record<'timeZone' | 'taskChannelNotices' | 'taskDmNotices', Source> };
  permissions: { canEditSpace: boolean; canEditServer: boolean };
  bot?: { available: boolean; unavailable?: boolean; checks: Array<{ id: string; label: string; ok: boolean | null; detail?: string | null }> };
}

const SOURCE_TEXT: Record<Source, string> = {
  space: 'Elegido para este canal',
  server: 'Igual que el servidor',
  default: 'Valor de Bardo',
};

type Patch = (section: SettingsScope, fields: Record<string, unknown>) => Promise<boolean>;

function Section({ title, description, children }: { title: string; description?: string | null; children: ReactNode }) {
  const colors = libraryColors[useColorScheme()];
  return (
    <View className="gap-3">
      <View className="gap-1 px-1">
        <Text variant="heading" weight="bold" accessibilityRole="header">{title}</Text>
        {description ? <Text variant="small" tone="muted">{description}</Text> : null}
      </View>
      <View className="overflow-hidden rounded-3xl" style={{ borderCurve: 'continuous', backgroundColor: colors.panel }}>{children}</View>
    </View>
  );
}

function Row({ label, hint, children, first }: { label: string; hint?: ReactNode; children: ReactNode; first?: boolean }) {
  return (
    <View className={cn('gap-2 px-4 py-3', !first && 'border-t border-border-60')}>
      <View className="min-w-0 gap-0.5">
        <Text weight="medium">{label}</Text>
        {typeof hint === 'string' ? <Text variant="small" tone="muted">{hint}</Text> : hint}
      </View>
      <View className="flex-row flex-wrap items-center gap-2">{children}</View>
    </View>
  );
}

/** Interruptor en la misma línea que su etiqueta (filas de avisos). */
function SwitchRow({ label, hint, checked, disabled, onChange, first }: { label: string; hint?: ReactNode; checked: boolean; disabled?: boolean; onChange: (value: boolean) => void; first?: boolean }) {
  return (
    <View className={cn('flex-row items-center gap-4 px-4 py-3', !first && 'border-t border-border-60')}>
      <View className="min-w-0 flex-1 gap-0.5">
        <Text weight="medium">{label}</Text>
        {typeof hint === 'string' ? <Text variant="small" tone="muted">{hint}</Text> : hint}
      </View>
      <Switch checked={checked} disabled={disabled} onCheckedChange={onChange} accessibilityLabel={label} />
    </View>
  );
}

function LockedNotice({ children }: { children: string }) {
  return (
    <View accessibilityRole="text" className="rounded-xl bg-muted-60 px-3 py-2">
      <Text variant="small" tone="muted">{children}</Text>
    </View>
  );
}

function BotChecks({ bot }: { bot: SettingsSnapshot['bot'] }) {
  const tokens = useTokens();
  if (!bot) return null;
  if (!bot.available) {
    return (
      <Text variant="small" tone="muted" className="px-4 py-3">
        {bot.unavailable ? 'Discord no respondió. Vuelve a abrir Ajustes en un momento.' : 'El bot de Bardo no está configurado en este entorno.'}
      </Text>
    );
  }
  return (
    <View>
      {bot.checks.map((check, index) => {
        const status = check.ok === true ? 'Funciona' : check.ok === false ? 'No funciona' : 'Depende';
        return (
          <View key={check.id} accessible accessibilityLabel={`${status}: ${check.label}. ${check.detail ?? ''}`} className={cn('flex-row gap-3 px-4 py-3', index > 0 && 'border-t border-border-60')}>
            <Icon
              as={check.ok === true ? CircleCheck : check.ok === false ? CircleX : Info}
              size={16}
              color={check.ok === true ? tokens.primary : check.ok === false ? tokens.destructive : tokens.mutedForeground}
              style={{ marginTop: 2 }}
            />
            <View className="min-w-0 flex-1 gap-0.5">
              <Text weight="medium">{check.label}</Text>
              {check.detail ? <Text variant="small" tone="muted">{check.detail}</Text> : null}
              {check.ok === false ? <Text variant="small" tone="muted">Pídeselo a quien administra el servidor.</Text> : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

function PersonalTab({ snapshot, onPatch, saving }: { snapshot: SettingsSnapshot | null; onPatch: Patch; saving: boolean }) {
  const { user } = useSession();
  const [theme] = useThemePreference();
  const [startModule, setStartModule] = useState<StartModule>(getStartModulePreference);
  return (
    <View className="gap-6">
      <Section title="Apariencia" description="El tema se guarda en tu cuenta; lo demás, en este dispositivo.">
        <Row label="Tema" first>
          <Select
            variant="segmented"
            accessibilityLabel="Tema"
            value={theme}
            onValueChange={next => saveThemePreference(next, user?.id ?? null)}
            options={[
              { value: 'light', label: 'Claro' },
              { value: 'dark', label: 'Oscuro' },
              { value: 'system', label: 'Sistema' },
            ]}
          />
        </Row>
        <Row label="Al abrir Bardo">
          <Select
            variant="segmented"
            accessibilityLabel="Al abrir Bardo"
            value={startModule}
            onValueChange={next => {
              setStartModule(next);
              setStartModulePreference(next);
            }}
            options={[
              { value: 'home', label: 'Inicio' },
              { value: 'last', label: 'Lo último que usaste' },
            ]}
          />
        </Row>
      </Section>
      {snapshot ? (
        <Section title="Avisos">
          <SwitchRow
            first
            label="Mensaje directo cuando te asignan una tarea"
            checked={snapshot.personal?.taskDmNotices !== false}
            disabled={saving}
            onChange={checked => void onPatch('personal', { taskDmNotices: checked })}
          />
        </Section>
      ) : null}
    </View>
  );
}

function NoticeSwitches({ level, snapshot, canEdit, saving, onPatch }: { level: 'space' | 'server'; snapshot: SettingsSnapshot; canEdit: boolean; saving: boolean; onPatch: Patch }) {
  const items: Array<['taskChannelNotices' | 'taskDmNotices', string]> = [
    ['taskChannelNotices', 'Mencionar en el canal al asignar una tarea'],
    ['taskDmNotices', 'Enviar un mensaje directo a quien recibe la tarea'],
  ];
  return (
    <>
      {items.map(([key, label], index) => {
        const value = level === 'space' ? snapshot.effective[key] : (snapshot.server[key] ?? snapshot.defaults?.[key] ?? true);
        const source = snapshot.effective.sources?.[key];
        const overridden = level === 'space' && source === 'space';
        const hint = level === 'space' ? (
          <View className="flex-row flex-wrap items-center gap-x-2">
            <Text variant="small" tone="muted">{SOURCE_TEXT[source] || ''}</Text>
            {overridden && canEdit ? (
              <Text variant="small" tone="muted" className="underline" accessibilityRole="button" disabled={saving} onPress={() => void onPatch(level, { [key]: null })}>
                Usar lo del servidor
              </Text>
            ) : null}
          </View>
        ) : null;
        return (
          <SwitchRow
            key={key}
            first={level === 'server' ? false : index === 0}
            label={label}
            hint={hint}
            checked={Boolean(value)}
            disabled={!canEdit || saving}
            onChange={checked => void onPatch(level, { [key]: checked })}
          />
        );
      })}
    </>
  );
}

function SpaceNameRow({ canEdit, snapshot, onPatch, saving }: { canEdit: boolean; snapshot: SettingsSnapshot; onPatch: Patch; saving: boolean }) {
  const workspace = useWorkspace();
  const storedName = snapshot.space?.name || '';
  const [draft, setDraft] = useState(storedName);
  const [previousName, setPreviousName] = useState(storedName);
  if (storedName !== previousName) {
    setPreviousName(storedName);
    setDraft(storedName);
  }
  const fallback = workspace.channelName ? `#${workspace.channelName}` : 'Bardo';
  const dirty = draft.replace(/\s+/g, ' ').trim() !== storedName;
  const save = async () => {
    if (!canEdit || !dirty || saving) return;
    if (await onPatch('space', { name: draft })) toast('Nombre guardado.');
  };
  return (
    <View className="gap-2 px-4 py-3">
      <Text weight="medium" nativeID="settings-space-name">Nombre del espacio</Text>
      <View className="flex-row items-center gap-2">
        <Input
          value={draft}
          maxLength={WORKSPACE_NAME_MAX}
          placeholder={fallback}
          editable={canEdit && !saving}
          onChangeText={setDraft}
          onSubmitEditing={() => void save()}
          returnKeyType="done"
          accessibilityLabel="Nombre del espacio"
          accessibilityLabelledBy="settings-space-name"
          className="flex-1"
        />
        {canEdit && dirty ? <ToolbarButton label="Guardar nombre" icon="checkmark" busy={saving} onPress={() => void save()} /> : null}
      </View>
      <Text variant="small" tone="muted">Si lo dejas vacío, se usa {workspace.channelName ? 'el nombre del canal' : '«Bardo»'}.</Text>
    </View>
  );
}

function SpaceTab({ snapshot, onPatch, saving }: { snapshot: SettingsSnapshot; onPatch: Patch; saving: boolean }) {
  const canEdit = Boolean(snapshot.permissions?.canEditSpace);
  const effective = snapshot.effective;
  const serverZone = snapshot.server?.timeZone || snapshot.defaults?.timeZone;
  return (
    <View className="gap-6">
      {!canEdit ? <LockedNotice>Solo quien gestiona este canal puede cambiarlos.</LockedNotice> : null}
      <Section title="Este canal" description="Lo ve todo el canal.">
        <SpaceNameRow canEdit={canEdit} snapshot={snapshot} onPatch={onPatch} saving={saving} />
        <Row label="Zona horaria" hint={effective?.sources?.timeZone === 'server' ? undefined : SOURCE_TEXT[effective?.sources?.timeZone]}>
          <TimeZonePicker
            value={snapshot.space?.timeZone || null}
            inheritLabel={`Igual que el servidor (${describeTimeZone(serverZone)})`}
            disabled={!canEdit || saving}
            onChange={timeZone => void onPatch('space', { timeZone })}
          />
        </Row>
      </Section>
      {effective ? (
        <Section title="Avisos de Tareas">
          <NoticeSwitches level="space" snapshot={snapshot} canEdit={canEdit} saving={saving} onPatch={onPatch} />
        </Section>
      ) : null}
      <Section title="Bardo en este canal">
        <BotChecks bot={snapshot.bot} />
      </Section>
    </View>
  );
}

function ServerTab({ snapshot, onPatch, saving }: { snapshot: SettingsSnapshot; onPatch: Patch; saving: boolean }) {
  const canEdit = Boolean(snapshot.permissions?.canEditServer);
  const server = snapshot.server || ({} as SettingsSnapshot['server']);
  const defaults = snapshot.defaults || ({} as SettingsSnapshot['defaults']);
  return (
    <View className="gap-6">
      {!canEdit ? <LockedNotice>Solo quien administra el servidor puede cambiarlos.</LockedNotice> : null}
      <Section title="Para todo el servidor" description="Se aplica a los canales sin ajuste propio.">
        <Row
          first
          label="Zona horaria"
          hint={server.timeZoneDetected ? 'Detectada automáticamente' : server.timeZone ? null : 'Valor de Bardo'}
        >
          <TimeZonePicker
            value={server.timeZone || defaults.timeZone || null}
            disabled={!canEdit || saving}
            onChange={timeZone => void onPatch('server', { timeZone })}
          />
        </Row>
        <NoticeSwitches level="server" snapshot={snapshot} canEdit={canEdit} saving={saving} onPatch={onPatch} />
      </Section>
    </View>
  );
}

const TABS: SettingsScope[] = ['personal', 'space', 'server'];

export function SettingsScreen() {
  const params = useLocalSearchParams<{ tab?: string }>();
  const initialTab = TABS.includes(params.tab as SettingsScope) ? (params.tab as SettingsScope) : 'personal';
  const [tab, setTab] = useState<SettingsScope>(initialTab);
  const [snapshot, setSnapshot] = useState<SettingsSnapshot | null>(null);
  const [state, setState] = useState<{ loading: boolean; error: string | null; saving: boolean }>({ loading: true, error: null, saving: false });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => setTab(initialTab), [initialTab]);

  useEffect(() => {
    let active = true;
    setState(previous => ({ ...previous, loading: true, error: null }));
    channelJson<SettingsSnapshot>('/api/settings')
      .then(data => {
        if (!active) return;
        setSnapshot(data);
        setState(previous => ({ ...previous, loading: false }));
      })
      .catch(error => {
        if (active) setState(previous => ({ ...previous, loading: false, error: (error as Error)?.message || 'No se pudieron cargar los ajustes.' }));
      });
    return () => {
      active = false;
    };
  }, [attempt]);

  const onPatch = useCallback<Patch>(async (section, fields) => {
    setState(previous => ({ ...previous, saving: true, error: null }));
    try {
      const next = await channelJson<SettingsSnapshot | { personal: SettingsSnapshot['personal'] }>(`/api/settings/${section}`, { method: 'PATCH', body: fields, idempotent: true });
      // PATCH personal solo con el tema devuelve {personal}; lo demás, el snapshot completo.
      if ('effective' in next) setSnapshot(next);
      else setSnapshot(current => (current ? { ...current, personal: next.personal } : current));
      if (section !== 'personal' && 'effective' in next) applySettingsSnapshot(next);
      return true;
    } catch (error) {
      setState(previous => ({ ...previous, error: (error as Error)?.message || 'No se pudo guardar el ajuste. Revisa tu conexión e inténtalo de nuevo.' }));
      return false;
    } finally {
      setState(previous => ({ ...previous, saving: false }));
    }
  }, []);

  const props = { snapshot, onPatch, saving: state.saving };
  return (
    <ScrollView
      className="flex-1 bg-background"
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 16, gap: 20, paddingBottom: layout.hubContentInset }}
    >
      <Tabs value={tab} onValueChange={value => setTab(value as SettingsScope)} className="gap-5">
        <Select<SettingsScope>
          variant="segmented"
          value={tab}
          onValueChange={setTab}
          accessibilityLabel="Ajustes"
          options={[
            { value: 'personal', label: 'Personal' },
            { value: 'space', label: 'Espacio' },
            { value: 'server', label: 'Servidor' },
          ]}
        />
        {state.loading && !snapshot ? (
          <View accessibilityRole="progressbar" accessibilityLabel="Cargando ajustes…" className="gap-4">
            <Skeleton width="40%" height={20} />
            <Skeleton width="84%" height={15} />
            <Skeleton width="100%" height={158} className="rounded-2xl" />
            <Skeleton width="35%" height={20} />
            <Skeleton width="100%" height={84} className="rounded-2xl" />
          </View>
        ) : null}
        {state.saving ? <Text tone="muted" accessibilityLiveRegion="polite">Guardando el ajuste…</Text> : null}
        {state.error ? (
          <View accessibilityRole="alert" className="items-start gap-2">
            <Text tone="destructive">{state.error}</Text>
            {!snapshot ? <Button variant="secondary" size="sm" onPress={() => setAttempt(value => value + 1)}>Intentar de nuevo</Button> : null}
          </View>
        ) : null}
        <TabsContent value="personal">{!state.loading || snapshot ? <PersonalTab {...props} /> : null}</TabsContent>
        <TabsContent value="space">{snapshot ? <SpaceTab {...props} snapshot={snapshot} /> : null}</TabsContent>
        <TabsContent value="server">{snapshot ? <ServerTab {...props} snapshot={snapshot} /> : null}</TabsContent>
      </Tabs>
      <Text variant="small" tone="muted" className="text-center">Bardo {APP_VERSION}{isDemoMode() ? ' · modo demo' : ''}</Text>
    </ScrollView>
  );
}
