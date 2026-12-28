import type { ReactNode } from 'react';

interface MobileDrawerProps {
  side: 'left' | 'right';
  open: boolean;
  desktopHidden?: boolean;
  compact?: boolean;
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
      className="fixed inset-0 bg-black/55 z-30 lg:hidden"
    />
  );
}

export function MobileDrawer({
  side,
  open,
  desktopHidden = false,
  compact = false,
  children,
}: MobileDrawerProps) {
  const leftWidth = compact ? 'w-[268px]' : 'w-72 lg:w-[268px] xl:w-[280px]';
  const rightWidth = compact
    ? 'w-full sm:w-[392px] xl:w-[432px] max-w-[100vw]'
    : 'w-80 max-w-[92vw] lg:w-[348px] xl:w-[400px] 2xl:w-[432px]';
  const bgClass = side === 'left' ? 'bg-sidebar' : 'bg-panel';

  const positionClasses =
    side === 'left'
      ? `left-0 border-r ${open ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'} ${leftWidth}`
      : `right-0 border-l ${open ? 'translate-x-0' : 'translate-x-full lg:translate-x-0'} ${rightWidth}`;

  const desktopVisibility = desktopHidden ? 'lg:hidden' : '';

  return (
    <aside
      className={`fixed lg:static inset-y-0 border-subtle ${bgClass} flex flex-col shrink-0 z-40 lg:z-auto transform transition-transform duration-200 ease-out ${positionClasses} ${desktopVisibility}`}
    >
      {children}
    </aside>
  );
}
