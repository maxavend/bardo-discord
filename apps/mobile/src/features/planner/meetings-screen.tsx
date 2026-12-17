// Pantallas de Reuniones: Inicio (/meetings), agenda (/meetings/<id>) y
// resumen (/meetings/<id>/recap). El estado vive en PlannerProvider
// (app/(channel)/(tabs)/meetings/_layout.tsx). EQUIPO: planner.
import { useLaunchReady } from '@/shell/launch-ready';
import { Stack, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { LoadingSkeleton } from '@/shell';
import { Button, Text } from '@/ui';
import { useTokens } from '@/theme/theme';
import { layout } from '@/theme/tokens';

import { PlannerAgendaView } from './components/agenda-view';
import { PlannerFab, SyncPill, UndoBar, UpcomingBanner } from './components/dialogs';
import { PlannerHomeView } from './components/home-view';
import { SessionRecapView } from './components/recap-view';
import { PlannerSessionHeader } from './components/session-header';
import { SessionDock } from './components/session-dock';
import { agendaHref, usePlanner, type PlannerScreen } from './planner-context';

function useRegisterScreen(name: PlannerScreen, id: string | null = null) {
  const { setScreen } = usePlanner();
  useFocusEffect(useCallback(() => {
    setScreen(name, id);
  }, [setScreen, name, id]));
}

function useBottomInset() {
  const insets = useSafeAreaInsets();
  return Math.max(insets.bottom, layout.hubBarHeight + layout.hubBarGap + 8);
}

function Column({ children, refresh, hasFooter = false }: { children: ReactNode; refresh?: () => void; hasFooter?: boolean }) {
  const tokens = useTokens();
  const bottom = useBottomInset();
  const [pulling, setPulling] = useState(false);
  return (
    <ScrollView
      className="flex-1 bg-background"
      contentInsetAdjustmentBehavior="automatic"
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      contentContainerStyle={{ paddingBottom: hasFooter ? 16 : bottom + 16 }}
      refreshControl={refresh ? (
        <RefreshControl
          tintColor={tokens.mutedForeground}
          refreshing={pulling}
          onRefresh={() => {
            setPulling(true);
            refresh();
            setTimeout(() => setPulling(false), 400);
          }}
        />
      ) : undefined}
    >
      <View style={{ width: '100%', maxWidth: layout.libraryColumn, alignSelf: 'center', paddingHorizontal: 12, paddingTop: 12 }}>
        {children}
      </View>
    </ScrollView>
  );
}

function StatusMessage({ message, retry, onRetry }: { message: string; retry?: boolean; onRetry?: () => void }) {
  return (
    <View className="gap-3 p-5">
      <Text accessibilityLiveRegion="polite" tone="muted">{message}</Text>
      <View className="flex-row flex-wrap gap-2">
        {retry && onRetry ? <Button variant="secondary" onPress={onRetry}>Reintentar</Button> : null}
        <Button variant="ghost" onPress={() => router.dismissTo('/meetings' as never)}>Volver a Reuniones</Button>
      </View>
    </View>
  );
}

/** Hasta leer el historial no se muestra nada del servidor (como la web). */
function AccessGate({ children }: { children: ReactNode }) {
  const planner = usePlanner();
  const { history } = planner;
  if (planner.remote && !planner.verified) {
    if (history.error) {
      return (
        <View className="gap-3 p-5">
          <Text accessibilityLiveRegion="polite" tone="muted">{history.error}</Text>
          {!history.denied ? <Button variant="secondary" className="self-start" disabled={history.busy} onPress={history.loadMore}>Reintentar</Button> : null}
        </View>
      );
    }
    return (
      <View accessibilityLabel="Verificando el acceso a Reuniones…">
        <LoadingSkeleton variant="agenda" rows={3} />
      </View>
    );
  }
  return <>{children}</>;
}

export function MeetingsScreen() {
  const [refreshKey, setRefreshKey] = useState(0);
  const planner = usePlanner();
  const params = useLocalSearchParams<{ session?: string; new?: string }>();
  useRegisterScreen('home');
  useLaunchReady(!planner.remote || planner.verified || Boolean(planner.history.error));
  const handled = useRef<string | null>(null);

  // Enlaces de Inicio y compartidos: /meetings?session=<id> y /meetings?new=1.
  useEffect(() => {
    if (planner.remote && !planner.verified) return;
    const key = params.session ? `session:${params.session}` : params.new ? `new:${params.new}` : null;
    if (!key) { handled.current = null; return; }
    if (handled.current === key) return;
    handled.current = key;
    router.setParams({ session: undefined, new: undefined } as never);
    if (params.session) {
      if (planner.plannerState?.id === params.session) planner.handleTabChange('agenda');
      else router.push(agendaHref(params.session));
    } else {
      void planner.handleCleanSession();
    }
  }, [params.session, params.new, planner]);

  return (
    <Column refresh={() => { planner.history.reload(); setRefreshKey(value => value + 1); }}>
      <AccessGate>
        <PlannerHomeView refreshKey={refreshKey} />
      </AccessGate>
    </Column>
  );
}

export function MeetingAgendaScreen() {
  const planner = usePlanner();
  const { id } = useLocalSearchParams<{ id: string }>();
  useRegisterScreen('agenda', id || null);
  const bottom = useBottomInset();
  const isOpen = Boolean(id) && planner.plannerState?.id === id;
  const { openMeetingById, linkState, remote, verified } = planner;

  useEffect(() => {
    if (!id || isOpen || (remote && !verified) || linkState.id === id) return;
    void openMeetingById(id);
  }, [id, isOpen, remote, verified, linkState.id, openMeetingById]);

  let body: ReactNode;
  if (isOpen) {
    body = (
      <>
        <SyncPill />
        {planner.pollError ? <Text accessibilityLiveRegion="polite" tone="muted" className="py-2">{planner.pollError}</Text> : null}
        {planner.showUpcomingBanner ? <UpcomingBanner /> : null}
        <PlannerSessionHeader />
        <PlannerAgendaView dockSlot={planner.isLive && !planner.isEditing ? <SessionDock /> : null} />
      </>
    );
  } else if (linkState.id === id && linkState.error) {
    body = <StatusMessage message={linkState.error.message} retry={linkState.error.retry} onRetry={() => void openMeetingById(id)} />;
  } else {
    body = (
      <View accessibilityLabel="Abriendo reunión…">
        <LoadingSkeleton variant="agenda" rows={3} />
      </View>
    );
  }

  return (
    <View className="flex-1 bg-background">
      <Stack.Screen options={{ title: isOpen ? planner.plannerState?.title || 'Reunión' : 'Reunión', headerTitle: '' }} />
      <Column hasFooter={isOpen && (!planner.isLive || planner.isEditing)}>
        <AccessGate>{body}</AccessGate>
      </Column>
      {isOpen ? (
        <>
          <PlannerFab bottom={bottom} />
          <UndoBar bottom={bottom + 72} />
        </>
      ) : null}
    </View>
  );
}

export function MeetingRecapScreen() {
  const planner = usePlanner();
  const { id } = useLocalSearchParams<{ id: string }>();
  useRegisterScreen('recap', id || null);
  const isOpen = Boolean(id) && planner.plannerState?.id === id;

  // Un resumen de otra reunión se abre desde su agenda.
  useEffect(() => {
    if (id && !isOpen) router.replace(agendaHref(id));
  }, [id, isOpen]);

  return (
    <View className="flex-1 bg-background">
      <Stack.Screen options={{ title: 'Resumen', headerTitle: '' }} />
      <Column>{isOpen ? <SessionRecapView /> : <LoadingSkeleton variant="agenda" rows={3} />}</Column>
    </View>
  );
}
