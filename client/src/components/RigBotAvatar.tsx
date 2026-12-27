interface RigBotAvatarProps {
  size?: number;
  mood?: 'idle' | 'working' | 'happy';
  className?: string;
}

/**
 * Mascote minimalista do RIG — traço geométrico limpo inspirado em
 * estúdios soft-cartoon (estilo OpenBot sutil), sem excesso visual.
 */
export function RigBotAvatar({
  size = 28,
  mood = 'idle',
  className = '',
}: RigBotAvatarProps) {
  const isWorking = mood === 'working';
  const isHappy = mood === 'happy';

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 36 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={`shrink-0 ${isWorking ? 'rig-bot-bob' : ''} ${className}`}
    >
      {/* Antenna stem + tally dot */}
      <line
        x1="18"
        y1="3.5"
        x2="18"
        y2="8.5"
        stroke="var(--border-strong)"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <circle
        cx="18"
        cy="3.5"
        r="2.4"
        fill="var(--accent)"
        className={isWorking ? 'pulse-dot' : ''}
      />

      {/* Side ear dials (tiny camera/audio hint) */}
      <rect
        x="2"
        y="16.5"
        width="2.8"
        height="7"
        rx="1.4"
        fill="var(--border-strong)"
      />
      <rect
        x="31.2"
        y="16.5"
        width="2.8"
        height="7"
        rx="1.4"
        fill="var(--border-strong)"
      />

      {/* Rounded squircle body */}
      <rect
        x="4.5"
        y="8.5"
        width="27"
        height="23"
        rx="8"
        fill="var(--bg-elevated)"
        stroke="var(--border-strong)"
        strokeWidth="2"
      />

      {/* Subtle bottom lip shading for tactile depth */}
      <path
        d="M8.5 27.5 H27.5"
        stroke="var(--border-subtle)"
        strokeWidth="2"
        strokeLinecap="round"
      />

      {/* Dark viewfinder visor screen */}
      <rect
        x="8.5"
        y="13"
        width="19"
        height="12.5"
        rx="4.2"
        fill="#121418"
      />

      {/* Expressive eyes */}
      {isHappy ? (
        <g strokeLinecap="round" strokeWidth="2.1" fill="none">
          <path d="M12.2 20.2 Q14.3 17.2 16.4 20.2" stroke="#F2F2F0" />
          <path d="M19.6 20.2 Q21.7 17.2 23.8 20.2" stroke="var(--accent)" />
        </g>
      ) : isWorking ? (
        <g>
          {/* Left recording dot */}
          <circle
            cx="14.2"
            cy="19.3"
            r="2.4"
            fill="var(--accent)"
            className="pulse-dot"
          />
          {/* Right warm pill eye */}
          <rect
            x="20.4"
            y="16.7"
            width="3.2"
            height="5.2"
            rx="1.6"
            fill="#F2F2F0"
          />
        </g>
      ) : (
        <g className="rig-bot-eyes">
          <rect
            x="12.6"
            y="16.6"
            width="3.1"
            height="5.4"
            rx="1.55"
            fill="#F2F2F0"
          />
          <rect
            x="20.3"
            y="16.6"
            width="3.1"
            height="5.4"
            rx="1.55"
            fill="var(--accent)"
          />
        </g>
      )}
    </svg>
  );
}
