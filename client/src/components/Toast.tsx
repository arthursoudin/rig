import { X } from 'lucide-react';

export interface ToastItem {
  id: string;
  message: string;
  kind: 'info' | 'success' | 'error';
}

interface ToastStackProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}

export function ToastStack({ toasts, onDismiss }: ToastStackProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      className="fixed bottom-4 right-4 z-[80] flex flex-col gap-2 max-w-sm w-full pointer-events-none px-3 sm:px-0"
      aria-live="polite"
    >
      {toasts.map((toast) => {
        const stripeColor =
          toast.kind === 'success'
            ? 'var(--status-ok)'
            : toast.kind === 'error'
              ? 'var(--status-err)'
              : 'var(--accent)';

        return (
          <div
            key={toast.id}
            role={toast.kind === 'error' ? 'alert' : 'status'}
            className="toast-enter pointer-events-auto rounded-[5px] border border-strong bg-panel flex items-center justify-between gap-3 px-3 py-2.5 text-xs"
            style={{
              boxShadow: 'var(--shadow-popover)',
              borderLeftWidth: 3,
              borderLeftColor: stripeColor,
            }}
          >
            <span className="text-main leading-snug">{toast.message}</span>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              className="text-mut hover:text-main cursor-pointer shrink-0 p-0.5"
              aria-label="Fechar notificação"
            >
              <X size={13} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
