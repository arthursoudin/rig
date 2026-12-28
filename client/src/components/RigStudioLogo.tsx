interface RigStudioLogoProps {
  size?: number;
  withWordmark?: boolean;
  subtitle?: string;
  className?: string;
}

/**
 * Logo oficial RIG Studio.
 */
export function RigStudioLogo({
  size = 32,
  withWordmark = false,
  subtitle,
  className = '',
}: RigStudioLogoProps) {
  return (
    <span className={`inline-flex items-center gap-2.5 shrink-0 ${className}`}>
      <img
        src="/rig-logo.png"
        alt="RIG"
        width={size}
        height={size}
        className="shrink-0 object-cover select-none block"
        style={{
          width: size,
          height: size,
          borderRadius: Math.max(4, Math.round(size * 0.22)),
        }}
        draggable={false}
      />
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
