interface ModelXRayLogoProps {
  className?: string;
}

export function ModelXRayLogo({ className = "h-5 w-auto" }: ModelXRayLogoProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 536 68"
      fill="none"
      role="img"
      aria-label="MODELXRAY"
      className={className}
    >
      <g
        stroke="currentColor"
        strokeWidth="7.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {/* M */}
        <path d="M 4 62 V 8 L 26 40 L 48 8 V 62" />
        {/* O */}
        <circle cx="96" cy="35" r="27" />
        {/* D */}
        <path d="M 145 8 H 164 A 27 27 0 0 1 164 62 H 145 Z" />
        {/* E */}
        <path d="M 244 8 H 212 V 62 H 244 M 212 35 H 238" />
        {/* L */}
        <path d="M 266 8 V 62 H 298" />
        {/* X */}
        <path d="M 318 8 L 356 62 M 356 8 L 318 62" />
        {/* R */}
        <path d="M 378 62 V 8 H 398 A 14.5 14.5 0 0 1 398 37 H 378 M 396 37 L 416 62" />
        {/* A (chevron) */}
        <path d="M 432 62 L 454 8 L 476 62" />
        {/* Y */}
        <path d="M 488 8 L 508 37 L 528 8 M 508 37 V 62" />
      </g>
    </svg>
  );
}
