import {CircleAlert} from '@keyline-icons/react';
import {Alert, AlertDescription} from '@/components/ui/alert';
import {Button} from '@/components/ui/button';

export function CalendarError({children, retry}) {
  return (
    <Alert variant="destructive">
      <CircleAlert aria-hidden="true" />
      <AlertDescription className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <span className="wrap-anywhere">{children}</span>
        {retry && <Button type="button" size="sm" variant="secondary" onClick={retry}>Reintentar</Button>}
      </AlertDescription>
    </Alert>
  );
}
