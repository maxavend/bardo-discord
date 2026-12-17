import { router } from 'expo-router';

import { ErrorShell } from '@/shell';

export default function NotFound() {
  return (
    <ErrorShell
      title="No encontramos esta pantalla"
      description="El enlace puede estar incompleto o ya no existir."
      primaryLabel="Ir al inicio"
      onPrimary={() => router.replace('/')}
    />
  );
}
