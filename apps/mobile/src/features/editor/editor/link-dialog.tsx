// InsertLinkModal de la web (App.jsx:1318-1364): agregar, editar, abrir o
// quitar un enlace. El editor guarda la selección y la restaura al aplicar.
import { ExternalLink, Unlink } from 'lucide-react-native';
import { useState } from 'react';
import { Linking } from 'react-native';

import { Button, Dialog, DialogFooter, DialogHeader, DialogTitle, Icon, Input, toast } from '@/ui';
import { normalizeLinkUrl } from '../model/doc';
import type { LinkRequest } from '../dom/protocol';

export interface LinkDialogProps {
  request: LinkRequest | null;
  onApply: (url: string) => void;
  onRemove: () => void;
  onCancel: () => void;
}

export function LinkDialog({ request, onApply, onRemove, onCancel }: LinkDialogProps) {
  const [source, setSource] = useState(request);
  const [value, setValue] = useState(request?.initialUrl ?? '');
  if (request !== source) {
    setSource(request);
    if (request) setValue(request.initialUrl || '');
  }
  const isEditing = Boolean(request?.isEditing);

  const apply = () => {
    if (!value.trim()) return;
    onApply(value);
  };

  return (
    <Dialog open={Boolean(request)} onOpenChange={open => !open && onCancel()} accessibilityLabel={isEditing ? 'Editar enlace' : 'Agregar enlace'}>
      <DialogHeader>
        <DialogTitle>{isEditing ? 'Editar enlace' : 'Agregar enlace'}</DialogTitle>
      </DialogHeader>
      <Input
        autoFocus
        accessibilityLabel="Dirección del enlace"
        placeholder="https://ejemplo.com"
        value={value}
        onChangeText={setValue}
        keyboardType="url"
        textContentType="URL"
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="done"
        onSubmitEditing={apply}
      />
      <DialogFooter className="flex-row flex-wrap justify-end gap-2">
        {isEditing ? (
          <>
            <Button
              variant="ghost"
              size="sm"
              disabled={!value.trim()}
              onPress={() => {
                Linking.openURL(normalizeLinkUrl(value)).catch(() => toast('No se pudo abrir el enlace. Inténtalo de nuevo.'));
              }}
            >
              <Icon as={ExternalLink} />
              Abrir
            </Button>
            <Button variant="ghost" size="sm" onPress={onRemove}>
              <Icon as={Unlink} />
              Quitar enlace
            </Button>
          </>
        ) : null}
        <Button variant="ghost" size="sm" onPress={onCancel}>
          Cancelar
        </Button>
        <Button size="sm" disabled={!value.trim()} onPress={apply}>
          {isEditing ? 'Guardar' : 'Agregar'}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
