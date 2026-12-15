import { useEffect } from 'react';
import { Toast } from '@animate-ui/react/primitives/base-ui/toast';
import { subscribeToast } from '@/lib/toast';

export function Toaster() {
  return (
    <Toast.Provider timeout={4000} progressBar={false}>
      <ToastList />
    </Toast.Provider>
  );
}

function ToastList() {
  const { add, toasts } = Toast.useToastManager();

  useEffect(() => subscribeToast((message, options) => {
    add({ description: message, type: options.type });
  }), [add]);

  return (
    <Toast.Portal>
      <Toast.Viewport aria-label="Notificaciones" className="bardo-toaster pointer-events-none fixed inset-x-4 bottom-4 z-50 mx-auto max-w-sm sm:mx-0 sm:right-8 sm:left-auto sm:w-full">
        {toasts.map((item) => (
          <Toast.Root
            key={item.id}
            toast={item}
            className="pointer-events-none absolute right-0 bottom-0 z-[calc(1000-var(--toast-index))] h-(--toast-frontmost-height) w-full origin-bottom rounded-lg border bg-popover text-sm text-popover-foreground shadow-lg data-expanded:h-(--toast-height)"
          >
            <Toast.Content className="overflow-hidden px-4 py-3 data-behind:opacity-0 data-expanded:opacity-100">
              <Toast.Description />
            </Toast.Content>
          </Toast.Root>
        ))}
      </Toast.Viewport>
    </Toast.Portal>
  );
}
