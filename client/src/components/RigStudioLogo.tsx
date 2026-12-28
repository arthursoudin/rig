interface RigStudioLogoProps {
  size?: number;
  withWordmark?: boolean;
  subtitle?: string;
  className?: string;
}

/**
 * Logo oficial RIG Studio: cantos do visor de câmera (viewfinder crop) em Azul Studio
 * com ponto REC complementar Âmbar/Laranja centralizado.
 */
export function RigStudioLogo({
  size = 32,
  withWordmark = false,
  subtitle,
  className = '',
}: RigStudioLogoProps) {
  const iconSize = Math.round(size * 0.56);
  const radiusClass = size >= 44 ? 'rounded-2xl' : 'rounded-xl';

  return (
    <span className={`inline-flex items-center gap-2.5 shrink-0 ${className}`}>
      <span
        className={`${radiusClass} bg-panel border border-subtle studio-card flex items-center justify-center shrink-0 transition-colors`}
        style={{ width: size, height: size }}
      >
        <svg
          width={iconSize}
          height={iconSize}
          viewBox="0 0 20 20"
          fill="none"
          aria-hidden="true"
          className="text-accent"
        >
          <path
            d="M3.5 7V4.75C3.5 4.06 4.06 3.5 4.75 3.5H7"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <path
            d="M13 3.5H15.25C15.94 3.5 16.5 4.06 16.5 4.75V7"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <path
            d="M16.5 13V15.25C16.5 15.94 15.94 16.5 15.25 16.5H13"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <path
            d="M7 16.5H4.75C4.06 16.5 3.5 15.94 3.5 15.25V13"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
          />
          <circle cx="10" cy="10" r="2.4" fill="var(--comp)" />
        </svg>
      </span>
      {withWordmark && (
        <span className="flex flex-col leading-none text-left">
          <span className="font-bold tracking-tight text-[16px] text-main">RIG</span>
          {subtitle && (
            <span className="text-[10px] font-medium text-mut mt-0.5">{subtitle}</span>
          )}
        </span>
      )}
    </span>
  );
}
