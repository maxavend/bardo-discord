// «Compartir enlace» (share-link.js de la web) para documentos, reuniones y
// tareas. En el iPhone se abre la hoja de compartir del sistema con el mensaje
// de la web y la dirección del canal (?guild=&channel=&document=<destino>).
// Quien lo abre solo llega si puede verlo en Discord.
import * as Clipboard from 'expo-clipboard';
import { Share } from 'react-native';

import { channelStore, webChannelUrl } from '@/core';
import { toast } from '@/lib/toast';
import { SHARE_MESSAGES, SHARE_TARGETS, shortTitle, type ShareKind } from './model';

export { SHARE_TARGETS, shortTitle, type ShareKind } from './model';

export type ShareOutcome = 'sent' | 'copied' | 'cancelled' | 'unavailable' | 'error';

/** Dirección para compartir, o null sin canal abierto. */
export function shareUrl(kind: ShareKind, id: string) {
  const session = channelStore.getState().session;
  const target = SHARE_TARGETS[kind]?.(id);
  if (!session || !target || !id) return null;
  return webChannelUrl(session.guildId, session.channelId, target);
}

export async function shareBardoLink(kind: ShareKind, { id, title }: { id: string; title?: string | null }): Promise<ShareOutcome> {
  const url = shareUrl(kind, id);
  if (!url) return 'unavailable';
  const message = SHARE_MESSAGES[kind](shortTitle(title));
  try {
    const result = await Share.share({ message, url }, { subject: message });
    if (result.action !== Share.sharedAction) return 'cancelled';
    return /copy|pasteboard/i.test(result.activityType || '') ? 'copied' : 'sent';
  } catch {
    // Sin hoja de compartir: se copia la dirección, como la web.
    try {
      await Clipboard.setStringAsync(url);
      return 'copied';
    } catch {
      return 'error';
    }
  }
}

/** Igual que shareBardoLink, y avisa del resultado con los mismos textos de la web. */
export async function shareBardoLinkWithFeedback(kind: ShareKind, item: { id: string; title?: string | null }) {
  const outcome = await shareBardoLink(kind, item);
  if (outcome === 'sent') toast('Enlace enviado.');
  else if (outcome === 'copied') toast('Enlace copiado.');
  else if (outcome === 'unavailable') toast('Para compartir un enlace, abre Bardo en Discord.');
  else if (outcome === 'error') toast('No se pudo compartir el enlace. Inténtalo de nuevo.');
  return outcome;
}
