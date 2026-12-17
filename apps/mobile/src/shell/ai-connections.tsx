// «Conexiones de IA» (WebConnectionsDialog de la web) en una hoja: configurar
// un cliente MCP (prompt, URL y comandos para copiar) y ver o revocar las
// herramientas autorizadas por la cuenta. La lista usa /api/app/connections;
// si el Worker todavía no la expone, la hoja lo dice y ofrece abrir Bardo web.
import * as Clipboard from 'expo-clipboard';
import * as WebBrowser from 'expo-web-browser';
import { ChevronDown, Copy, RotateCw } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, View } from 'react-native';

import { getMcpSetup } from '@bardo/shared/web/mcp-setup.js';
import { ORIGIN, appApi, type AppConnection } from '@/core';
import { cn } from '@/lib/cn';
import { useTokens } from '@/theme/theme';
import { Button, Icon, PressableScale, SheetDialog, SheetScrollView, Skeleton, Text, Textarea, ToggleGroup } from '@/ui';
import { SCOPE_LABELS, connectionDetails, formatConnectionDate } from './model';

type Client = 'codex' | 'claude' | 'other';
const CLIENTS: Array<{ value: Client; label: string }> = [
  { value: 'codex', label: 'Codex' },
  { value: 'claude', label: 'Claude Code' },
  { value: 'other', label: 'Otro cliente' },
];

export const mcpUrl = () => new URL('/mcp', ORIGIN).href;

function CodeBlock({ title, text, copyLabel, onCopy }: { title: string; text: string; copyLabel: string; onCopy: () => void }) {
  return (
    <View className="gap-2 rounded-2xl border border-border bg-muted-50 p-3">
      <View className="flex-row items-center justify-between gap-2">
        <Text variant="caption" tone="muted" weight="medium">{title}</Text>
        <Button variant="ghost" size="sm" onPress={onCopy} accessibilityLabel={copyLabel}>
          <Icon as={Copy} />
          {copyLabel}
        </Button>
      </View>
      <Text variant="caption" selectable style={{ fontFamily: 'Menlo' }}>{text}</Text>
    </View>
  );
}

function McpSetupSection() {
  const tokens = useTokens();
  const [client, setClient] = useState<Client>('codex');
  const [manualOpen, setManualOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; fallback?: { title: string; text: string } } | null>(null);
  const sequence = useRef(0);
  const url = mcpUrl();
  const { prompt, commands } = getMcpSetup(client, url);
  const clientName = client === 'other' ? 'tu agente' : CLIENTS.find(item => item.value === client)!.label;

  const copy = async (text: string, title: string, success: string) => {
    const attempt = ++sequence.current;
    const ok = await Clipboard.setStringAsync(text).catch(() => false);
    if (sequence.current !== attempt) return;
    setFeedback(ok ? { message: success } : { message: 'No se pudo acceder al portapapeles. Copia el texto seleccionado.', fallback: { text, title } });
  };

  return (
    <View className="gap-3">
      <Text variant="title" accessibilityRole="header">Conectar un agente</Text>
      <ToggleGroup
        type="single"
        variant="outline"
        accessibilityLabel="Elige tu agente"
        value={client}
        onValueChange={value => {
          sequence.current++;
          setFeedback(null);
          setClient(value as Client);
        }}
        items={CLIENTS}
      />
      <Text variant="small" tone="muted">
        Pega el prompt en {clientName}. Si Bardo te pide autorización, elige los permisos en el navegador.
      </Text>
      <Button onPress={() => void copy(prompt, 'Prompt para mi agente', 'Prompt copiado. Pégalo en tu agente para continuar.')} haptic>
        <Icon as={Copy} />
        Copiar prompt para mi agente
      </Button>

      <PressableScale
        pressScale={0.99}
        accessibilityRole="button"
        accessibilityState={{ expanded: manualOpen }}
        onPress={() => setManualOpen(value => !value)}
        className="min-h-11 flex-row items-center justify-between"
      >
        <Text weight="medium">Configuración manual</Text>
        <Icon as={ChevronDown} size={16} color={tokens.mutedForeground} style={{ transform: [{ rotate: manualOpen ? '180deg' : '0deg' }] }} />
      </PressableScale>
      {manualOpen ? (
        <View className="gap-3">
          <CodeBlock title="URL del servidor MCP" text={url} copyLabel="Copiar URL" onCopy={() => void copy(url, 'URL del servidor MCP', 'URL copiada.')} />
          {commands ? (
            <CodeBlock title="Comandos de terminal" text={commands} copyLabel="Copiar comandos" onCopy={() => void copy(commands, 'Comandos de terminal', 'Comandos copiados.')} />
          ) : (
            <Text variant="small" tone="muted">
              En los ajustes MCP de tu cliente, añade un servidor remoto con transporte Streamable HTTP, pega la URL y elige OAuth. Abre el enlace que te muestre para revisar y autorizar los permisos.
            </Text>
          )}
          {client === 'codex' ? <Text variant="small" tone="muted">Si la conexión sigue pendiente de autorización, ejecuta «codex mcp login bardo» y sigue el enlace de Bardo.</Text> : null}
          {client === 'claude' ? <Text variant="small" tone="muted">Después de ejecutar el comando, abre «/mcp» en Claude Code, selecciona Bardo y sigue el enlace para autorizarlo.</Text> : null}
        </View>
      ) : null}

      {feedback ? <Text variant="small" tone="muted" accessibilityLiveRegion="polite">{feedback.message}</Text> : null}
      {feedback?.fallback ? (
        <View className="gap-1">
          <Text variant="caption" tone="muted">{feedback.fallback.title}</Text>
          <Textarea
            value={feedback.fallback.text}
            editable={false}
            selectTextOnFocus
            className="opacity-100"
          />
        </View>
      ) : null}
    </View>
  );
}

type ListStatus = 'loading' | 'refreshing' | 'ready' | 'error' | 'expired' | 'unavailable';

function AuthorizedTools() {
  const [status, setStatus] = useState<ListStatus>('loading');
  const [connections, setConnections] = useState<AppConnection[]>([]);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const rows = useMemo(() => connectionDetails(connections), [connections]);
  const latest = useRef(0);

  useEffect(() => {
    async function load() {
      const request = ++latest.current;
      try {
        const result = await appApi.connections();
        if (request !== latest.current) return;
        if (result.status === 401) {
          setStatus('expired');
          setConnections([]);
          return;
        }
        if (result.status === 404) {
          setStatus('unavailable');
          return;
        }
        if (result.status !== 200 || !Array.isArray(result.body?.connections)) throw new Error('invalid_connections');
        setConnections(result.body.connections);
        setStatus('ready');
      } catch {
        if (request === latest.current) setStatus('error');
      }
    }
    void load();
    return () => { latest.current += 1; };
  }, [attempt]);

  useEffect(() => {
    // Volver a la app (p. ej. tras autorizar en el navegador) actualiza la lista.
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active' && !revoking) setAttempt(value => value + 1);
    });
    return () => sub.remove();
  }, [revoking]);

  const revoke = async (connection: AppConnection) => {
    if (revoking) return;
    latest.current++;
    setRevoking(connection.id);
    setNotice(null);
    try {
      const result = await appApi.revokeConnection(connection.id);
      if (result.status === 401) {
        setStatus('expired');
        setConnections([]);
        return;
      }
      const body = result.body as { ok?: boolean; error?: string; message?: string } | null;
      const alreadyRevoked = result.status === 404 && body?.error === 'not_found';
      if ((result.status !== 200 || body?.ok !== true) && !alreadyRevoked) {
        setNotice(`No se confirmó la revocación de ${connection.clientName}. ${body?.message || 'Inténtalo de nuevo.'}`);
        return;
      }
      setConnections(current => current.filter(item => item.id !== connection.id));
      setNotice(`Se revocó esta conexión de ${connection.clientName}.`);
    } catch {
      setNotice(`No pudimos revocar ${connection.clientName}. Inténtalo de nuevo.`);
    } finally {
      setRevoking(null);
    }
  };

  const loading = status === 'loading' || status === 'refreshing';
  const refresh = () => {
    setStatus(connections.length ? 'refreshing' : 'loading');
    setNotice(null);
    setAttempt(value => value + 1);
  };

  return (
    <View className="gap-3">
      <View className="flex-row items-center justify-between gap-2">
        <Text variant="title" accessibilityRole="header">Herramientas autorizadas</Text>
        {status !== 'expired' && status !== 'unavailable' ? (
          <Button variant="ghost" size="sm" accessibilityLabel="Actualizar conexiones" onPress={refresh} disabled={loading || Boolean(revoking)}>
            <Icon as={RotateCw} />
            Actualizar
          </Button>
        ) : null}
      </View>
      {notice ? <Text variant="small" tone="muted" accessibilityLiveRegion="polite">{notice}</Text> : null}
      {status === 'loading' ? (
        <View className="gap-2 rounded-2xl border border-border p-4" accessibilityLabel="Cargando conexiones…" accessibilityRole="progressbar">
          <Skeleton width="50%" height={14} />
          <Skeleton width="70%" height={12} />
        </View>
      ) : null}
      {status === 'error' ? (
        <View className="gap-2" accessibilityRole="alert">
          <Text variant="small">No pudimos actualizar tus conexiones.{connections.length > 0 ? ' Se muestra la última lista disponible.' : ''}</Text>
          <Button variant="outline" size="sm" className="self-start" onPress={refresh}>Intentar de nuevo</Button>
        </View>
      ) : null}
      {status === 'expired' ? (
        <Text variant="small" accessibilityRole="alert">Tu sesión venció. Vuelve a entrar para gestionar las conexiones de tu cuenta.</Text>
      ) : null}
      {status === 'unavailable' ? (
        <View className="gap-2">
          <Text variant="small" tone="muted">Por ahora, las herramientas autorizadas se revisan y revocan en Bardo web.</Text>
          <Button variant="outline" size="sm" className="self-start" onPress={() => void WebBrowser.openBrowserAsync(new URL('/', ORIGIN).href)}>
            Abrir Bardo web
          </Button>
        </View>
      ) : null}
      {status === 'ready' && !connections.length ? <Text variant="small" tone="muted">Todavía no has conectado ninguna herramienta.</Text> : null}
      {status !== 'unavailable' && rows.length ? (
        <View className="overflow-hidden rounded-2xl border border-border">
          {rows.map(({ connection, created, reference, detail }, index) => {
            const lastUsed = formatConnectionDate(connection.lastUsedAt);
            return (
              <View key={connection.id} className={cn('flex-row items-center gap-3 p-3', index > 0 && 'border-t border-border')}>
                <View className="min-w-0 flex-1 gap-0.5">
                  <Text weight="medium" numberOfLines={1}>{connection.clientName}</Text>
                  <Text variant="caption" tone="muted">{connection.scopes.map(scope => SCOPE_LABELS[scope] || scope).join(' · ')}</Text>
                  {created ? <Text variant="caption" tone="muted">Autorizada el {created}</Text> : null}
                  {reference ? <Text variant="caption" tone="muted">Referencia {reference}</Text> : null}
                  <Text variant="caption" tone="muted">{lastUsed ? `Último uso el ${lastUsed}` : 'Sin usar todavía'}</Text>
                </View>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={loading || Boolean(revoking)}
                  onPress={() => void revoke(connection)}
                  accessibilityLabel={`Revocar ${connection.clientName}${detail ? ` · ${detail}` : ''}`}
                >
                  {revoking === connection.id ? 'Revocando…' : 'Revocar'}
                </Button>
              </View>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}

export function AiConnectionsSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <SheetDialog open={open} onOpenChange={onOpenChange} title="Conexiones de IA">
      <SheetScrollView contentContainerStyle={{ gap: 32, paddingHorizontal: 20, paddingBottom: 20 }} keyboardShouldPersistTaps="handled">
        <Text tone="muted">Tu agente solo puede trabajar en los canales que ves en Discord.</Text>
        <McpSetupSection />
        {open ? <AuthorizedTools /> : null}
      </SheetScrollView>
    </SheetDialog>
  );
}
