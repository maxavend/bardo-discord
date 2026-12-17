// Los formularios se presentan en la misma hoja que los selectores.
// Para una confirmación sin campos usamos la alerta del sistema.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Alert, View } from 'react-native';

import { cn } from '@/lib/cn';
import { SheetDialog, SheetScrollView } from './sheet-dialog';
import { Button, type ButtonVariant } from './button';
import { Text, type TextProps } from './text';

export interface DialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
  /** false = requiere una acción explícita para cerrar. */
  dismissible?: boolean;
  className?: string;
  accessibilityLabel?: string;
}

export function Dialog({ open, onOpenChange, children, dismissible = true, className, accessibilityLabel }: DialogProps) {
  return (
    <SheetDialog open={open} onOpenChange={onOpenChange} dismissible={dismissible}
      accessibilityLabel={accessibilityLabel} initialHeight={280}>
      <SheetScrollView>
        <View className={cn('gap-4 px-5 pt-7 pb-5', className)}>{children}</View>
      </SheetScrollView>
    </SheetDialog>
  );
}

export function DialogHeader({ children, className }: { children: ReactNode; className?: string }) {
  return <View className={cn('gap-1.5', className)}>{children}</View>;
}
export function DialogTitle(props: TextProps) {
  return <Text accessibilityRole="header" variant="title" {...props} />;
}
export function DialogDescription(props: TextProps) {
  return <Text tone="muted" {...props} />;
}
export function DialogFooter({ children, className }: { children: ReactNode; className?: string }) {
  return <View className={cn('flex-row flex-wrap justify-end gap-2', className)}>{children}</View>;
}

export interface AlertDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string;
  confirmLabel: string;
  cancelLabel?: string;
  confirmVariant?: ButtonVariant;
  onConfirm: () => void | Promise<void>;
  children?: ReactNode;
}

/** Confirmación (alert-dialog.tsx): el velo no cierra; Cancelar siempre visible. */
export function AlertDialog({ open, onOpenChange, title, description, confirmLabel, cancelLabel = 'Cancelar', confirmVariant = 'destructive', onConfirm, children }: AlertDialogProps) {
  const [busy, setBusy] = useState(false);
  const presented = useRef(false);
  useEffect(() => {
    if (!open) {
      presented.current = false;
      return;
    }
    // Los avisos simples usan las acciones y el orden propios de iOS.
    // Los que contienen campos necesitan conservar el formulario.
    if (children || presented.current) return;
    presented.current = true;
    Alert.alert(title, description, [
      { text: cancelLabel, style: 'cancel', onPress: () => onOpenChange(false) },
      {
        text: confirmLabel,
        style: confirmVariant === 'destructive' ? 'destructive' : 'default',
        onPress: async () => {
          try { await onConfirm(); }
          finally { onOpenChange(false); }
        },
      },
    ]);
  }, [open, children, title, description, cancelLabel, confirmLabel, confirmVariant, onConfirm, onOpenChange]);
  if (!children) return null;
  return (
    <Dialog open={open} onOpenChange={onOpenChange} dismissible={!busy} accessibilityLabel={title}>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        {description ? <DialogDescription>{description}</DialogDescription> : null}
      </DialogHeader>
      {children}
      <DialogFooter>
        <Button variant="outline" disabled={busy} onPress={() => onOpenChange(false)}>{cancelLabel}</Button>
        <Button
          variant={confirmVariant}
          loading={busy}
          haptic
          onPress={async () => {
            setBusy(true);
            try {
              await onConfirm();
              onOpenChange(false);
            } finally {
              setBusy(false);
            }
          }}
        >
          {confirmLabel}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
