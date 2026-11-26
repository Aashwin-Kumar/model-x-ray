import Link from "next/link";
import { ModelXRayLogo } from "./ModelXRayLogo";
import { ThemeToggle } from "./ThemeToggle";

export function SubpageNav() {
  return (
    <nav
      aria-label="Primary"
      className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-6 py-6"
    >
      <Link
        href="/"
        aria-label="MODELXRAY home"
        className="text-[var(--text-primary)] transition-opacity hover:opacity-75 focus:outline-none focus:ring-2 focus:ring-[var(--accent)] focus:ring-offset-4 focus:ring-offset-[var(--bg-canvas)]"
      >
        <ModelXRayLogo className="h-[22px] w-auto sm:h-[26px]" />
      </Link>

      <div className="flex items-center gap-2 sm:gap-3">
        <Link
          href="/advisor"
          className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
        >
          Advisor
        </Link>
        <Link
          href="/models"
          className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
        >
          Models
        </Link>
        <Link
          href="/guides"
          className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
        >
          Guides
        </Link>
        <Link
          href="/"
          className="hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--border-hover)] sm:inline-flex"
        >
          Analyze Model
        </Link>
        <ThemeToggle />
      </div>
    </nav>
  );
}
