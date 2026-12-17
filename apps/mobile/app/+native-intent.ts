// Expo Router recibe el esquema completo tanto en frío como con la app abierta.
// Los dos formatos de enlace pasan por el mismo arranque y control de acceso.
import { privatePath } from '@/features/private/model';

export function redirectSystemPath({ path }: { path: string; initial: boolean }) {
  const destination = privatePath(path);
  if (destination) return destination;
  const match = /^bardo:\/\/(?:open)?\/?(\?[^#]*)?(?:#.*)?$/i.exec(path);
  return match ? '/' + (match[1] ?? '') : path;
}
