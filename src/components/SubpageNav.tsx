"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Building2, Compass, Search } from "lucide-react";
import { ModelXRayLogo } from "./ModelXRayLogo";
import { ThemeToggle } from "./ThemeToggle";

export function SubpageNav() {
  const pathname = usePathname() ?? "";
  const isAdvisor = pathname.startsWith("/advisor");
  const isCompanies = pathname.startsWith("/companies");
  const isInspect = pathname === "/" || pathname.startsWith("/models");

  return (
    <nav
      aria-label="Primary"
      className="mx-auto grid max-w-6xl grid-cols-2 items-center gap-x-4 gap-y-5 px-5 pb-3 pt-5 sm:px-6 sm:pb-5 sm:pt-7 md:grid-cols-[1fr_auto_1fr] md:gap-x-8"
    >
      <Link
        href="/"
        aria-label="MODELXRAY home"
        className="order-1 shrink-0 cursor-pointer select-none justify-self-start text-[var(--text-primary)] outline-none focus:outline-none"
      >
        <ModelXRayLogo className="h-[20px] w-auto sm:h-[26px]" />
      </Link>

      {/* Clean Responsive 3-Tool Segmented Switcher */}
      <div
        role="group"
        aria-label="Switch tool"
        className="order-3 col-span-2 grid w-full grid-cols-3 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 md:order-2 md:col-span-1 md:inline-flex md:w-auto md:justify-self-center"
      >
        <Link
          href="/"
          aria-current={isInspect ? "page" : undefined}
          title="Already have a model? Check if it runs on your device"
          className={`inline-flex min-h-[36px] items-center justify-center gap-1.5 whitespace-nowrap rounded-sm px-2 py-1.5 text-[11px] font-semibold transition-colors sm:px-3.5 sm:text-xs ${
            isInspect
              ? "bg-[var(--accent)] text-[var(--accent-ink)]"
              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          }`}
        >
          <Search className="hidden h-3.5 w-3.5 shrink-0 sm:inline" aria-hidden="true" />
          <span>Inspect Model</span>
        </Link>
        <Link
          href="/advisor"
          aria-current={isAdvisor ? "page" : undefined}
          title="Tell us your hardware and task to get top matching models"
          className={`inline-flex min-h-[36px] items-center justify-center gap-1.5 whitespace-nowrap rounded-sm px-2 py-1.5 text-[11px] font-semibold transition-colors sm:px-3.5 sm:text-xs ${
            isAdvisor
              ? "bg-[var(--accent)] text-[var(--accent-ink)]"
              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          }`}
        >
          <Compass className="hidden h-3.5 w-3.5 shrink-0 sm:inline" aria-hidden="true" />
          <span>
            Recommend<span className="hidden sm:inline"> Models</span>
          </span>
        </Link>
        <Link
          href="/companies"
          aria-current={isCompanies ? "page" : undefined}
          title="Explore verified AI organizations and company portfolios"
          className={`inline-flex min-h-[36px] items-center justify-center gap-1.5 whitespace-nowrap rounded-sm px-2 py-1.5 text-[11px] font-semibold transition-colors sm:px-3.5 sm:text-xs ${
            isCompanies
              ? "bg-[var(--accent)] text-[var(--accent-ink)]"
              : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          }`}
        >
          <Building2 className="hidden h-3.5 w-3.5 shrink-0 sm:inline" aria-hidden="true" />
          <span>Companies</span>
        </Link>
      </div>

      <div className="order-2 flex shrink-0 items-center justify-self-end md:order-3">
        <ThemeToggle />
      </div>
    </nav>
  );
}
