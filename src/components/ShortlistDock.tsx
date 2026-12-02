"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, Layers, X } from "lucide-react";
import type { HardwareCheckInput } from "@/lib/analyzer/compatibility-engine";
import {
  buildComparePath,
  clearShortlist,
  getShortlist,
  MAX_SHORTLIST_ITEMS,
  removeFromShortlist,
  subscribeShortlist,
  type ShortlistEntry,
} from "@/lib/shortlist-store";

interface ShortlistDockProps {
  readonly hardwareInput?: HardwareCheckInput | null;
}

/**
 * Minimal floating bottom dock that renders zero DOM nodes when empty.
 * Surfaces shortlisted models (max 4) with 1-click removal and a direct link
 * to the shareable `/compare` matrix.
 */
export function ShortlistDock({ hardwareInput = null }: ShortlistDockProps) {
  const [entries, setEntries] = useState<readonly ShortlistEntry[]>([]);

  useEffect(() => {
    setEntries(getShortlist());
    return subscribeShortlist(setEntries);
  }, []);

  if (entries.length === 0) return null;

  const canCompare = entries.length >= 2;
  const compareHref = buildComparePath(
    entries.map((e) => e.repoId),
    hardwareInput
  );

  return (
    <aside
      aria-label="Model comparison shortlist"
      className="fixed bottom-4 left-1/2 z-40 w-[calc(100vw-2rem)] max-w-3xl -translate-x-1/2"
    >
      <div className="mxr-fade-in flex flex-col gap-2.5 rounded-lg border border-[var(--border-hover)] bg-[var(--bg-elevated)]/95 px-4 py-3 shadow-2xl backdrop-blur-md sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
          <span className="font-tech tabular-nums inline-flex shrink-0 items-center gap-1.5 rounded-xs bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--accent-text)]">
            <Layers className="h-3 w-3" aria-hidden="true" />
            <span>
              Shortlist {entries.length}/{MAX_SHORTLIST_ITEMS}
            </span>
          </span>

          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            {entries.map((entry) => (
              <span
                key={entry.repoId}
                className="inline-flex max-w-[180px] items-center gap-1 rounded-xs border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2 py-0.5 text-xs font-medium text-[var(--text-primary)]"
              >
                <span className="truncate">{entry.modelName}</span>
                <button
                  type="button"
                  onClick={() => removeFromShortlist(entry.repoId)}
                  aria-label={`Remove ${entry.modelName} from shortlist`}
                  className="shrink-0 cursor-pointer text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                </button>
              </span>
            ))}
          </div>
        </div>

        <div className="flex shrink-0 items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => clearShortlist()}
            className="font-tech cursor-pointer px-2 py-1 text-[11px] font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
          >
            Clear
          </button>
          {canCompare ? (
            <Link
              href={compareHref}
              className="inline-flex items-center gap-1.5 rounded-sm bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
            >
              <span>Compare ({entries.length})</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          ) : (
            <button
              type="button"
              disabled
              title="Shortlist at least 2 models to compare side by side"
              className="font-tech inline-flex cursor-not-allowed items-center gap-1.5 rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-[11px] font-medium text-[var(--text-muted)]"
            >
              <span>Add 1 more to compare</span>
            </button>
          )}
        </div>
      </div>
    </aside>
  );
}
