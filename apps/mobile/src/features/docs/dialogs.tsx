// Diálogos de Documentos (App.jsx:1173-1391, PersonalShareDialog.jsx) con el
// kit de Bardo: misma copia, mismos botones. Los de confirmación usan el
// AlertDialog del sistema.
import { LINK_ACCESS, linkAccessOf } from '@bardo/shared/doc-space.js';
import * as Clipboard from 'expo-clipboard';
import { Copy, Link } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Pressable, View } from 'react-native';
import Animated, { interpolateColor, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { duration, easing } from '@/theme/motion';
import { useTokens } from '@/theme/theme';
import {
  AlertDialog,
  Button,
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Icon,
  SheetDialog, SheetScrollView,
  Text,
  toast,
} from '@/ui';

import { documentPlainText } from './plain-text';
import type { DocDraft, DocSummary, LinkAccess } from './types';

export function DeleteDocDialog({ doc, action, onConfirm, onClose }: {
  doc: DocSummary | null;
  action: 'archive' | 'permanent-delete' | 'remove-failed-import';
  onConfirm: () => Promise<void> | void;
  onClose: () => void;
}) {
  const isArchive = action === 'archive';
  const title = doc?.title || 'Sin título';
  return (
    <AlertDialog
      open={Boolean(doc)}
      onOpenChange={open => !open && onClose()}
      title={isArchive ? '¿Archivar este documento?' : '¿Eliminar este documento?'}
      description={isArchive
        ? `«${title}» dejará de aparecer en Activos para todo el canal. Podrás restaurarlo desde Archivados.`
        : `«${title}» se eliminará para todo el canal. Esta acción no se puede deshacer.`}
      confirmLabel={isArchive ? 'Sí, archivar' : 'Sí, eliminar'}
      confirmVariant={isArchive ? 'default' : 'destructive'}
      onConfirm={onConfirm}
    />
  );
}

export function ShareConfirmDialog({ doc, channel, onConfirm, onClose }: { doc: DocSummary | null; channel: string; onConfirm: () => Promise<void> | void; onClose: () => void }) {
  return (
    <AlertDialog
      open={Boolean(doc)}
      onOpenChange={open => !open && onClose()}
      title={`¿Compartir en ${channel}?`}
      description={`Todos en el canal verán una tarjeta de «${doc?.title || 'Sin título'}».`}
      confirmLabel="Compartir"
      confirmVariant="default"
      onConfirm={onConfirm}
    />
  );
}

export function MoveToChannelDialog({ doc, channel, onConfirm, onClose }: { doc: DocSummary | null; channel: string; onConfirm: () => Promise<void> | void; onClose: () => void }) {
  const shared = linkAccessOf(doc) !== 'none';
  return (
    <AlertDialog
      open={Boolean(doc)}
      onOpenChange={open => !open && onClose()}
      title={`¿Llevar a ${channel}?`}
      description={`«${doc?.title || 'Sin título'}» dejará de ser personal: lo verá y podrá editarlo quien tenga acceso a ${channel}.${shared ? ' Su enlace actual ya no dará acceso a quien no esté en el canal.' : ''}`}
      confirmLabel="Llevar al canal"
      confirmVariant="default"
      onConfirm={onConfirm}
    />
  );
}

/** «Nuevo» con un borrador guardado (NewDocChoiceDialog, App.jsx:1260-1279). */
export function NewDocChoiceDialog({ draft, onContinue, onStartNew, onClose }: { draft: DocDraft | null; onContinue: () => void; onStartNew: () => void; onClose: () => void }) {
  return (
    <Dialog open={Boolean(draft)} onOpenChange={open => !open && onClose()} dismissible accessibilityLabel="Tienes un borrador sin terminar">
      <DialogHeader>
        <DialogTitle>Tienes un borrador sin terminar</DialogTitle>
        <DialogDescription>{`Si empiezas uno nuevo, se descartará «${draft?.title || 'Sin título'}».`}</DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button variant="outline" onPress={onStartNew}>Empezar otro</Button>
        <Button onPress={onContinue}>Continuar</Button>
      </DialogFooter>
    </Dialog>
  );
}

function AccessOption({ label, description, selected, busy, onPress }: { label: string; description: string; selected: boolean; busy: boolean; onPress: () => void }) {
  const tokens = useTokens();
  const on = useSharedValue(selected ? 1 : 0);
  useEffect(() => {
    on.value = withTiming(selected ? 1 : 0, { duration: duration.quick, easing: easing.smoothOut });
  }, [on, selected]);
  // .share-access-option[data-selected]: borde primary y fondo card + 4% primary.
  const box = useAnimatedStyle(() => ({
    borderColor: interpolateColor(on.value, [0, 1], [tokens.border, tokens.primary]),
    backgroundColor: interpolateColor(on.value, [0, 1], [tokens.popover, tokens.cardPrimary4]),
  }));
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected, busy }}
      accessibilityLabel={`${label}. ${description}`}
      onPress={onPress}
      style={{ minHeight: 44 }}
    >
      <Animated.View style={[{ flexDirection: 'row', gap: 12, padding: 12, borderWidth: 1, borderRadius: 14 }, box]}>
        <View
          style={{
            width: 18,
            height: 18,
            marginTop: 1,
            borderRadius: 9,
            borderWidth: selected ? 5 : 1.5,
            borderColor: selected ? tokens.primary : tokens.mutedForeground,
          }}
        />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text weight="semibold">{label}</Text>
          <Text variant="small" tone="muted" className="mt-0.5">{busy ? 'Guardando…' : description}</Text>
        </View>
      </Animated.View>
    </Pressable>
  );
}

/**
 * Compartir un documento personal: quién puede abrir el enlace. El cambio se
 * aplica al elegir (sin «Guardar»); los errores quedan escritos en el diálogo.
 */
export function PersonalShareDialog({ doc, onChangeAccess, onShareLink, onClose }: {
  doc: DocSummary | null;
  onChangeAccess: (id: string, value: LinkAccess) => Promise<void>;
  onShareLink: (doc: DocSummary) => void;
  onClose: () => void;
}) {
  const current = linkAccessOf(doc) as LinkAccess;
  const [saving, setSaving] = useState<LinkAccess | null>(null);
  const [error, setError] = useState('');
  const [source, setSource] = useState(doc?.id);
  if (source !== doc?.id) {
    setSource(doc?.id);
    setSaving(null);
    setError('');
  }

  const choose = async (value: LinkAccess) => {
    if (!doc || value === current || saving) return;
    setSaving(value);
    setError('');
    try {
      await onChangeAccess(doc.id, value);
    } catch (err) {
      setError((err as Error)?.message || 'No se pudo cambiar quién puede abrir el enlace. Inténtalo de nuevo.');
    } finally {
      setSaving(null);
    }
  };

  const selected = saving || current;
  const shareDisabled = current === 'none' || Boolean(saving);

  return (
    <Dialog open={Boolean(doc)} onOpenChange={open => !open && onClose()} accessibilityLabel={`Compartir «${doc?.title || 'Sin título'}»`}>
      <DialogHeader>
        <DialogTitle>{`Compartir «${doc?.title || 'Sin título'}»`}</DialogTitle>
        <DialogDescription>Es un documento personal. Elige quién puede abrirlo con su enlace.</DialogDescription>
      </DialogHeader>
      <View accessibilityRole="radiogroup" accessibilityLabel="Quién puede abrir el enlace" style={{ gap: 8 }}>
        {(LINK_ACCESS as Array<{ value: LinkAccess; label: string; description: string }>).map(option => (
          <AccessOption
            key={option.value}
            label={option.label}
            description={option.description}
            selected={selected === option.value}
            busy={saving === option.value}
            onPress={() => void choose(option.value)}
          />
        ))}
      </View>
      {error ? <Text variant="small" tone="destructive" accessibilityRole="alert">{error}</Text> : null}
      <View style={{ gap: 12 }}>
        <Text variant="small" tone="muted" accessibilityLiveRegion="polite">
          {current === 'none' ? 'Elige quién puede abrirlo para compartir el enlace.' : 'Quien tenga el enlace lo verá en «Compartidos contigo».'}
        </Text>
        <DialogFooter>
          <Button variant="ghost" onPress={onClose}>Listo</Button>
          <Button disabled={shareDisabled} onPress={() => doc && onShareLink(doc)}>
            <Icon as={Link} />
            Compartir enlace
          </Button>
        </DialogFooter>
      </View>
    </Dialog>
  );
}

/** «Ver como texto» (TextPreviewModal): hoja con el texto seleccionable y «Copiar texto». */
export function TextPreviewSheet({ doc, onClose }: { doc: DocSummary | null; onClose: () => void }) {
  const tokens = useTokens();
  const text = doc ? documentPlainText(doc) : '';
  const copy = async () => {
    const copied = await Clipboard.setStringAsync(text).catch(() => false);
    toast(copied === false ? 'No se pudo copiar. Mantén presionado el texto para seleccionarlo y copiarlo.' : 'Texto copiado');
  };
  return (
    <SheetDialog open={Boolean(doc)} onOpenChange={open => !open && onClose()} title="Texto del documento">
      <SheetScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 20, gap: 12 }}>
        <Text tone="muted" numberOfLines={1}>{doc?.title || 'Sin título'}</Text>
        <View className="rounded-xl border border-border bg-muted px-4 py-3">
          <Text selectable variant="small" style={{ lineHeight: 20, color: tokens.foreground }}>
            {text}
          </Text>
        </View>
        <Button className="self-end" onPress={() => void copy()}>
          <Icon as={Copy} />
          Copiar texto
        </Button>
      </SheetScrollView>
    </SheetDialog>
  );
}

