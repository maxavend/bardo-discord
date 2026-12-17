// Acciones de Tareas con efectos fuera del motor: compartir, hilos de Discord,
// mover a otra columna con aviso, reenviar el aviso. Mismos textos que
// KanbanModule.jsx y share-link.js.
import { shareBardoLinkWithFeedback } from '@/shell/share-link';
import { Linking } from 'react-native';

import { channelStore } from '@/core';
import { toast } from '@/lib/toast';
import { cardsInColumn } from '@bardo/shared/kanban/kanban-store.js';
import { discordThreadUrl, THREAD_ERRORS, type KanbanBoard, type KanbanCard } from './model';
import { getKanbanEngine } from './runtime';

function guildIdFor(board: KanbanBoard | null | undefined) {
  return board?.guildId || channelStore.getState().session?.guildId || null;
}

export function threadUrl(card: KanbanCard | null | undefined, board: KanbanBoard | null | undefined) {
  return discordThreadUrl(card, guildIdFor(board));
}

/** Abre un enlace de Discord en la app de Discord si está, si no en el navegador. */
export async function openDiscordUrl(url: string) {
  const native = url.replace(/^https:\/\//, 'discord://');
  try {
    await Linking.openURL(native);
    return true;
  } catch {
    try {
      await Linking.openURL(url);
      return true;
    } catch {
      return false;
    }
  }
}

/** «Ver hilo» o «Crear hilo en Discord» (KanbanModule.jsx:169-184). */
export async function openThread(card: KanbanCard, board: KanbanBoard | null | undefined, url?: string | null) {
  const existing = url || threadUrl(card, board);
  if (existing) {
    const opened = await openDiscordUrl(existing);
    if (!opened) toast('No se pudo abrir el hilo. Búscalo en el canal de Discord.');
    return;
  }
  try {
    const data = await getKanbanEngine().openThread(card.id);
    const link = threadUrl(data?.card, board);
    toast(data?.card?.threadId ? 'Hilo creado en el canal.' : 'Creando el hilo…');
    if (link) void openDiscordUrl(link);
  } catch (error) {
    const failure = error as { code?: string; message?: string } | null;
    toast(THREAD_ERRORS[failure?.code || ''] || failure?.message || 'No se pudo crear el hilo. Inténtalo de nuevo en unos segundos.');
  }
}

export function shareTaskLink(card: Pick<KanbanCard, 'id' | 'title'>) {
  return shareBardoLinkWithFeedback('task', card);
}

/** «Mover a X»: al final de la columna, con aviso (KanbanModule.jsx:156-161). */
export function moveToColumn(id: string, columnId: string) {
  const engine = getKanbanEngine();
  const last = (cardsInColumn(engine.getSnapshot().view.cards, columnId) as KanbanCard[]).filter(card => card.id !== id).at(-1);
  engine.moveCard(id, columnId, { afterId: last?.id ?? null });
  const name = engine.getSnapshot().view.board?.columns.find(column => column.id === columnId)?.name;
  if (name) toast(`Movida a «${name}».`);
}

export async function retryNotice(id: string) {
  try {
    await getKanbanEngine().retryNotice(id);
    toast('Reenviando el aviso…');
  } catch (error) {
    toast((error as { message?: string } | null)?.message || 'No se pudo reenviar el aviso. Inténtalo de nuevo en unos segundos.');
  }
}
