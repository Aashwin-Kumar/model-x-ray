interface ModelXRayLogoProps {
  className?: string;
}

export function ModelXRayLogo({
  className = "h-6 w-auto",
}: ModelXRayLogoProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 826 116"
      fill="none"
      role="img"
      aria-label="MODELXRAY"
      className={className}
    >
      {/* MODEL — ultra-thin geometric sans-serif */}
      <g
        stroke="currentColor"
        strokeWidth="4.6"
        strokeLinecap="square"
        strokeLinejoin="miter"
        strokeMiterlimit="10"
      >
        {/* M */}
        <path d="M 4 112 V 6 L 49 78 L 94 6 V 112" />
        {/* O */}
        <ellipse cx="158.5" cy="58" rx="46.5" ry="54" />
        {/* D */}
        <path d="M 222 4 H 250 C 282 4 297 26 297 58 C 297 90 282 112 250 112 H 222 Z" />
        {/* E */}
        <path d="M 374 4 H 315 V 112 H 374 M 315 56 H 366" />
        {/* L */}
        <path d="M 392 4 V 112 H 451" />
      </g>

      {/* X — exact bold geometric neon green (#76FD00) */}
      <path
        d="M 451 2 H 480 L 499.5 34 L 519 2 H 548 L 514 57 L 548 114 H 519 L 499.5 81 L 480 114 H 451 L 485 57 Z"
        fill="#76FD00"
      />

      {/* RAY — bold solid geometric sans-serif */}
      <g fill="currentColor">
        {/* R */}
        <path
          fillRule="evenodd"
          d="M 556 2 H 604 C 626 2 640 15 640 36 C 640 52 631 63 617 68 L 642 114 H 613 L 591 72 H 582 V 114 H 556 Z M 582 24 V 50 H 601 C 610 50 615 45 615 37 C 615 29 610 24 601 24 Z"
        />
        {/* A */}
        <path
          fillRule="evenodd"
          d="M 678 2 H 706 L 745 114 H 717 L 709 89 H 674 L 666 114 H 639 Z M 691.5 32 L 680 68 H 703 Z"
        />
        {/* Y */}
        <path d="M 731 2 H 760 L 778 46 L 796 2 H 825 L 791 72 V 114 H 765 V 72 Z" />
      </g>
    </svg>
  );
}
