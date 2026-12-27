import type { ReactNode } from 'react';

interface MobileDrawerProps {
  side: 'left' | 'right';
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}

export function MobileDrawerBackdrop({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  if (!open) return null;
  return (
    <div
      aria-hidden="true"
      onClick={onClose}
      className="fixed inset-0 bg-black/60 z-30 lg:hidden"
    />
  );
}

export function MobileDrawer({ side, open, children }: MobileDrawerProps) {
  const positionClasses =
    side === 'left'
      ? `left-0 border-r ${open ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'} w-72 lg:w-64 xl:w-72`
      : `right-0 border-l ${open ? 'translate-x-0' : 'translate-x-full lg:translate-x-0'} w-80 max-w-[92vw] lg:w-80 xl:w-[380px] 2xl:w-[410px]`;

  return (
    <aside
      className={`fixed lg:static inset-y-0 border-subtle bg-panel flex flex-col shrink-0 z-40 lg:z-auto transform transition-transform duration-200 ${positionClasses}`}
    >
      {children}
    </aside>
  );
}
