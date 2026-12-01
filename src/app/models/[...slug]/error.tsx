"use client";

import Link from "next/link";
import { RotateCcw } from "lucide-react";
import { SiteFooter } from "@/components/SiteFooter";
import { SubpageNav } from "@/components/SubpageNav";

interface ModelPageErrorProps {
  readonly error: Error & { digest?: string };
  readonly reset: () => void;
}

export default function ModelPageError({ error, reset }: ModelPageErrorProps) {
  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SubpageNav />
      <main className="mx-auto max-w-2xl px-6 py-20">
        <div className="border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 sm:p-8">
          <p className="font-tech text-[11px] uppercase tracking-[0.14em] text-[var(--accent-text)]">
            Upstream Hugging Face Status
          </p>
          <h1 className="mt-2 text-xl font-bold tracking-tight text-[var(--text-primary)] sm:text-2xl">
            Could not load model metadata right now
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
            {error.message ||
              "Hugging Face Hub may be temporarily rate-limiting or unavailable, or this repository may be private."}
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={reset}
              className="inline-flex items-center gap-2 border border-[var(--accent-border)] bg-[var(--accent-soft)] px-4 py-2 text-xs font-semibold text-[var(--accent-text)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--accent-ink)]"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Try again
            </button>
            <Link
              href="/models"
              className="inline-flex items-center border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2 text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
            >
              Browse Models
            </Link>
          </div>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
