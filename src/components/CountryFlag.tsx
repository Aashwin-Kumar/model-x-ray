import { Globe } from "lucide-react";

interface CountryFlagProps {
  readonly code: string | null | undefined;
  readonly className?: string;
}

/**
 * Crisp 4:3 inline SVG country flags so flags render consistently across
 * Windows, macOS, Linux, and mobile browsers without broken regional-indicator glyphs.
 */
export function CountryFlag({
  code,
  className = "h-3 w-4 shrink-0 rounded-[2px] border border-[var(--border-subtle)] object-cover",
}: CountryFlagProps) {
  const upper = (code ?? "").trim().toUpperCase();

  switch (upper) {
    case "US":
      return (
        <svg viewBox="0 0 24 18" className={className} aria-hidden="true">
          <rect width="24" height="18" fill="#B22234" />
          <path
            d="M0 2.77h24M0 5.54h24M0 8.31h24M0 11.08h24M0 13.85h24M0 16.62h24"
            stroke="#FFFFFF"
            strokeWidth="1.38"
          />
          <rect width="10.5" height="9.7" fill="#3C3B6E" />
          <g fill="#FFFFFF">
            <circle cx="2" cy="2" r="0.6" />
            <circle cx="4.5" cy="2" r="0.6" />
            <circle cx="7" cy="2" r="0.6" />
            <circle cx="9" cy="2" r="0.6" />
            <circle cx="3.2" cy="4" r="0.6" />
            <circle cx="5.8" cy="4" r="0.6" />
            <circle cx="8.2" cy="4" r="0.6" />
            <circle cx="2" cy="6" r="0.6" />
            <circle cx="4.5" cy="6" r="0.6" />
            <circle cx="7" cy="6" r="0.6" />
            <circle cx="9" cy="6" r="0.6" />
            <circle cx="3.2" cy="8" r="0.6" />
            <circle cx="5.8" cy="8" r="0.6" />
            <circle cx="8.2" cy="8" r="0.6" />
          </g>
        </svg>
      );
    case "CN":
      return (
        <svg viewBox="0 0 24 18" className={className} aria-hidden="true">
          <rect width="24" height="18" fill="#DE2910" />
          <polygon points="4.5,2.2 5.2,4.4 7.5,4.4 5.6,5.7 6.3,7.9 4.5,6.6 2.7,7.9 3.4,5.7 1.5,4.4 3.8,4.4" fill="#FFDE00" />
          <circle cx="8.8" cy="2.5" r="0.7" fill="#FFDE00" />
          <circle cx="10.2" cy="4.2" r="0.7" fill="#FFDE00" />
          <circle cx="10.2" cy="6.4" r="0.7" fill="#FFDE00" />
          <circle cx="8.8" cy="8.1" r="0.7" fill="#FFDE00" />
        </svg>
      );
    case "HK":
      return (
        <svg viewBox="0 0 24 18" className={className} aria-hidden="true">
          <rect width="24" height="18" fill="#DE2910" />
          <g fill="#FFFFFF" transform="translate(12,9)">
            <ellipse cx="0" cy="-3.5" rx="1.2" ry="2.6" />
            <ellipse cx="3.3" cy="-1.1" rx="1.2" ry="2.6" transform="rotate(72 3.3 -1.1)" />
            <ellipse cx="2.1" cy="2.8" rx="1.2" ry="2.6" transform="rotate(144 2.1 2.8)" />
            <ellipse cx="-2.1" cy="2.8" rx="1.2" ry="2.6" transform="rotate(-144 -2.1 2.8)" />
            <ellipse cx="-3.3" cy="-1.1" rx="1.2" ry="2.6" transform="rotate(-72 -3.3 -1.1)" />
          </g>
        </svg>
      );
    case "TW":
      return (
        <svg viewBox="0 0 24 18" className={className} aria-hidden="true">
          <rect width="24" height="18" fill="#FE0000" />
          <rect width="12" height="9" fill="#000095" />
          <circle cx="6" cy="4.5" r="2.2" fill="#FFFFFF" />
        </svg>
      );
    case "FR":
      return (
        <svg viewBox="0 0 24 18" className={className} aria-hidden="true">
          <rect width="8" height="18" fill="#002395" />
          <rect x="8" width="8" height="18" fill="#FFFFFF" />
          <rect x="16" width="8" height="18" fill="#ED2939" />
        </svg>
      );
    case "GB":
      return (
        <svg viewBox="0 0 24 18" className={className} aria-hidden="true">
          <rect width="24" height="18" fill="#012169" />
          <path d="M0 0L24 18M24 0L0 18" stroke="#FFFFFF" strokeWidth="3.2" />
          <path d="M0 0L24 18M24 0L0 18" stroke="#C8102E" strokeWidth="1.6" />
          <path d="M12 0V18M0 9H24" stroke="#FFFFFF" strokeWidth="5" />
          <path d="M12 0V18M0 9H24" stroke="#C8102E" strokeWidth="3" />
        </svg>
      );
    case "DE":
      return (
        <svg viewBox="0 0 24 18" className={className} aria-hidden="true">
          <rect width="24" height="6" fill="#000000" />
          <rect y="6" width="24" height="6" fill="#DD0000" />
          <rect y="12" width="24" height="6" fill="#FFCE00" />
        </svg>
      );
    case "CA":
      return (
        <svg viewBox="0 0 24 18" className={className} aria-hidden="true">
          <rect width="24" height="18" fill="#FFFFFF" />
          <rect width="6" height="18" fill="#FF0000" />
          <rect x="18" width="6" height="18" fill="#FF0000" />
          <polygon
            points="12,3.5 13,6.8 15.6,6.1 14.3,9 16,10.2 12.8,10.8 12.8,14 11.2,14 11.2,10.8 8,10.2 9.7,9 8.4,6.1 11,6.8"
            fill="#FF0000"
          />
        </svg>
      );
    case "IN":
      return (
        <svg viewBox="0 0 24 18" className={className} aria-hidden="true">
          <rect width="24" height="6" fill="#FF9933" />
          <rect y="6" width="24" height="6" fill="#FFFFFF" />
          <rect y="12" width="24" height="6" fill="#138808" />
          <circle cx="12" cy="9" r="2.2" fill="none" stroke="#000080" strokeWidth="0.8" />
          <circle cx="12" cy="9" r="0.6" fill="#000080" />
        </svg>
      );
    case "SG":
      return (
        <svg viewBox="0 0 24 18" className={className} aria-hidden="true">
          <rect width="24" height="9" fill="#EF3340" />
          <rect y="9" width="24" height="9" fill="#FFFFFF" />
          <circle cx="5.2" cy="4.5" r="2.7" fill="#FFFFFF" />
          <circle cx="6.2" cy="4.5" r="2.3" fill="#EF3340" />
          <circle cx="7.4" cy="3.4" r="0.45" fill="#FFFFFF" />
          <circle cx="8.4" cy="4.7" r="0.45" fill="#FFFFFF" />
          <circle cx="7.2" cy="5.8" r="0.45" fill="#FFFFFF" />
        </svg>
      );
    case "JP":
      return (
        <svg viewBox="0 0 24 18" className={className} aria-hidden="true">
          <rect width="24" height="18" fill="#FFFFFF" />
          <circle cx="12" cy="9" r="4.6" fill="#BC002D" />
        </svg>
      );
    case "KR":
      return (
        <svg viewBox="0 0 24 18" className={className} aria-hidden="true">
          <rect width="24" height="18" fill="#FFFFFF" />
          <path d="M12 5a4 4 0 0 1 0 8 2 2 0 0 1 0-4 2 2 0 0 0 0-4Z" fill="#CD2E3A" />
          <path d="M12 13a4 4 0 0 1 0-8 2 2 0 0 0 0 4 2 2 0 0 1 0 4Z" fill="#0047A0" />
          <path d="M4.2 4.5l2.2-1.8M5 5.4l2.2-1.8M17.6 2.7l2.2 1.8M16.8 3.6l2.2 1.8M4.2 13.5l2.2 1.8M5 12.6l2.2 1.8M17.6 15.3l2.2-1.8M16.8 14.4l2.2-1.8" stroke="#111111" strokeWidth="0.9" />
        </svg>
      );
    case "AE":
      return (
        <svg viewBox="0 0 24 18" className={className} aria-hidden="true">
          <rect x="6" width="18" height="6" fill="#00732F" />
          <rect x="6" y="6" width="18" height="6" fill="#FFFFFF" />
          <rect x="6" y="12" width="18" height="6" fill="#000000" />
          <rect width="6.5" height="18" fill="#FF0000" />
        </svg>
      );
    case "CH":
      return (
        <svg viewBox="0 0 24 18" className={className} aria-hidden="true">
          <rect width="24" height="18" fill="#D52B1E" />
          <rect x="10" y="3.5" width="4" height="11" fill="#FFFFFF" />
          <rect x="6.5" y="7" width="11" height="4" fill="#FFFFFF" />
        </svg>
      );
    case "IL":
      return (
        <svg viewBox="0 0 24 18" className={className} aria-hidden="true">
          <rect width="24" height="18" fill="#FFFFFF" />
          <rect y="2" width="24" height="2.4" fill="#0038B8" />
          <rect y="13.6" width="24" height="2.4" fill="#0038B8" />
          <polygon points="12,5.4 14.9,10.5 9.1,10.5" fill="none" stroke="#0038B8" strokeWidth="1" />
          <polygon points="12,12.6 14.9,7.5 9.1,7.5" fill="none" stroke="#0038B8" strokeWidth="1" />
        </svg>
      );
    case "SE":
      return (
        <svg viewBox="0 0 24 18" className={className} aria-hidden="true">
          <rect width="24" height="18" fill="#006AA7" />
          <rect x="7" width="3.2" height="18" fill="#FECC00" />
          <rect y="7.4" width="24" height="3.2" fill="#FECC00" />
        </svg>
      );
    case "NO":
      return (
        <svg viewBox="0 0 24 18" className={className} aria-hidden="true">
          <rect width="24" height="18" fill="#BA0C2F" />
          <rect x="6.5" width="4.4" height="18" fill="#FFFFFF" />
          <rect y="6.8" width="24" height="4.4" fill="#FFFFFF" />
          <rect x="7.5" width="2.4" height="18" fill="#00205B" />
          <rect y="7.8" width="24" height="2.4" fill="#00205B" />
        </svg>
      );
    case "FI":
      return (
        <svg viewBox="0 0 24 18" className={className} aria-hidden="true">
          <rect width="24" height="18" fill="#FFFFFF" />
          <rect x="7" width="3.6" height="18" fill="#003580" />
          <rect y="7.2" width="24" height="3.6" fill="#003580" />
        </svg>
      );
    case "ES":
      return (
        <svg viewBox="0 0 24 18" className={className} aria-hidden="true">
          <rect width="24" height="4.5" fill="#AA151B" />
          <rect y="4.5" width="24" height="9" fill="#F1BF00" />
          <rect y="13.5" width="24" height="4.5" fill="#AA151B" />
          <rect x="4.5" y="6.8" width="2.6" height="4.4" rx="0.5" fill="#AA151B" />
        </svg>
      );
    case "IT":
      return (
        <svg viewBox="0 0 24 18" className={className} aria-hidden="true">
          <rect width="8" height="18" fill="#009246" />
          <rect x="8" width="8" height="18" fill="#FFFFFF" />
          <rect x="16" width="8" height="18" fill="#CE2B37" />
        </svg>
      );
    case "NL":
      return (
        <svg viewBox="0 0 24 18" className={className} aria-hidden="true">
          <rect width="24" height="6" fill="#AE1C28" />
          <rect y="6" width="24" height="6" fill="#FFFFFF" />
          <rect y="12" width="24" height="6" fill="#21468B" />
        </svg>
      );
    case "PL":
      return (
        <svg viewBox="0 0 24 18" className={className} aria-hidden="true">
          <rect width="24" height="9" fill="#FFFFFF" />
          <rect y="9" width="24" height="9" fill="#DC143C" />
        </svg>
      );
    case "AU":
      return (
        <svg viewBox="0 0 24 18" className={className} aria-hidden="true">
          <rect width="24" height="18" fill="#00008B" />
          <rect width="10" height="8" fill="#012169" />
          <path d="M5 0V8M0 4H10" stroke="#FFFFFF" strokeWidth="2" />
          <path d="M5 0V8M0 4H10" stroke="#C8102E" strokeWidth="1" />
          <circle cx="17" cy="5" r="1" fill="#FFFFFF" />
          <circle cx="20" cy="8" r="0.9" fill="#FFFFFF" />
          <circle cx="17" cy="13" r="1" fill="#FFFFFF" />
          <circle cx="5" cy="13" r="1.4" fill="#FFFFFF" />
        </svg>
      );
    case "BR":
      return (
        <svg viewBox="0 0 24 18" className={className} aria-hidden="true">
          <rect width="24" height="18" fill="#009C3B" />
          <polygon points="12,2.5 21,9 12,15.5 3,9" fill="#FFDF00" />
          <circle cx="12" cy="9" r="3.4" fill="#002776" />
        </svg>
      );
    case "IE":
      return (
        <svg viewBox="0 0 24 18" className={className} aria-hidden="true">
          <rect width="8" height="18" fill="#169B62" />
          <rect x="8" width="8" height="18" fill="#FFFFFF" />
          <rect x="16" width="8" height="18" fill="#FF883E" />
        </svg>
      );
    case "BE":
      return (
        <svg viewBox="0 0 24 18" className={className} aria-hidden="true">
          <rect width="8" height="18" fill="#000000" />
          <rect x="8" width="8" height="18" fill="#FAE042" />
          <rect x="16" width="8" height="18" fill="#ED2939" />
        </svg>
      );
    case "AT":
      return (
        <svg viewBox="0 0 24 18" className={className} aria-hidden="true">
          <rect width="24" height="6" fill="#ED2939" />
          <rect y="6" width="24" height="6" fill="#FFFFFF" />
          <rect y="12" width="24" height="6" fill="#ED2939" />
        </svg>
      );
    default:
      return (
        <Globe
          className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]"
          aria-hidden="true"
        />
      );
  }
}
