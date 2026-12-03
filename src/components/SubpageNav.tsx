"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Compass, Search } from "lucide-react";
import { ModelXRayLogo } from "./ModelXRayLogo";
import { ThemeToggle } from "./ThemeToggle";

export function SubpageNav() {
  const pathname = usePathname() ?? "";
  const isAdvisor = pathname.startsWith("/advisor");
  const isInspect = pathname === "/" || pathname.startsWith("/models");

  return (
    <nav
      aria-label="Primary"
      className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-4 sm:px-6 sm:py-5"
    >
      <Link
        href="/"
        aria-label="MODELXRAY home"
        className="shrink-0 cursor-pointer select-none text-[var(--text-primary)] outline-none focus:outline-none"
      >
        <ModelXRayLogo className="h-[22px] w-auto sm:h-[26px]" />
      </Link>

      {/* Clean 2-Tool Segmented Switcher */}
      <div
        role="group"
        aria-label="Switch tool"
        className="inline-flex items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5"
      >
        <Link
          href="/"
          aria-current={isInspect ? "page" : undefined}
          title="Already have a model? Check if it runs on your device"
          className={`inline-flex items-center gap-1.5 rounded-sm px-2.5 py-1.5 text-xs font-semibold transition-colors sm:px-3.5 ${
            isInspect
              ? "bg-[var(--accent)] text-[var(--accent-ink)]"
              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          }`}
        >
          <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Inspect Model</span>
        </Link>
        <Link
          href="/advisor"
          aria-current={isAdvisor ? "page" : undefined}
          title="Tell us your hardware and task to get top matching models"
          className={`inline-flex items-center gap-1.5 rounded-sm px-2.5 py-1.5 text-xs font-semibold transition-colors sm:px-3.5 ${
            isAdvisor
              ? "bg-[var(--accent)] text-[var(--accent-ink)]"
              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          }`}
        >
          <Compass className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Recommend Models</span>
        </Link>
      </div>

      <div className="flex shrink-0 items-center">
        <ThemeToggle />
      </div>
    </nav>
  );
}
