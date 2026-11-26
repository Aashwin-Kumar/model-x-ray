"use client";

import { useEffect, useState } from "react";
import { Check, Clock, RefreshCw, X } from "lucide-react";

interface AnalysisLoadingStateProps {
  modelLabel: string;
  startedAt: number;
  onCancel: () => void;
  onRetry: () => void;
}

export function AnalysisLoadingState({
  modelLabel,
  startedAt,
  onCancel,
  onRetry,
}: AnalysisLoadingStateProps) {
  const [elapsedMs, setElapsedMs] = useState<number>(() =>
    Math.max(0, Date.now() - startedAt)
  );

  useEffect(() => {
    const updateElapsed = () =>
      setElapsedMs(Math.max(0, Date.now() - startedAt));
    updateElapsed();
    const interval = window.setInterval(updateElapsed, 500);
    return () => window.clearInterval(interval);
  }, [startedAt]);

  // Under 900ms: avoid flashing a loading card for fast/cached responses.
  if (elapsedMs < 900) {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label={`Checking ${modelLabel}`}
        className="min-h-[120px]"
      >
        <span className="sr-only">Checking {modelLabel}…</span>
      </div>
    );
  }

  const elapsedSec = Math.floor(elapsedMs / 1000);
  // 0–30s: normal processing without warnings
  // 30–45s: subtle notice that processing is taking longer than usual
  // 45–90s: reassure user the request is still running
  // 90s+: informative waiting state with Retry & Cancel (never auto-cancels)
  const isSubtleSlow = elapsedMs >= 30_000 && elapsedMs < 45_000;
  const isReassuring = elapsedMs >= 45_000 && elapsedMs < 90_000;
  const isExtendedWait = elapsedMs >= 90_000;

  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={`Analyzing ${modelLabel}`}
      className="mxr-fade-in mx-auto max-w-2xl space-y-5"
    >
      <div className="rounded-lg border-2 border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 shadow-[4px_4px_0_0_var(--border-subtle)] sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex items-center gap-2.5">
              <span
                aria-hidden="true"
                className="mxr-breathe inline-block h-2 w-2 shrink-0 rounded-full bg-[var(--accent)]"
              />
              <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--text-muted)]">
                {isExtendedWait
                  ? "Still waiting on upstream"
                  : isReassuring
                    ? "Request still running"
                    : "Inspecting model"}
              </span>
            </div>
            <h2 className="break-words [overflow-wrap:anywhere] text-lg font-extrabold tracking-tight text-[var(--text-primary)] sm:text-xl">
              {modelLabel || "Hugging Face model"}
            </h2>
          </div>

          <button
            type="button"
            onClick={onCancel}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-md border-2 border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] focus:ring-offset-2 focus:ring-offset-[var(--bg-card)]"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            Cancel
          </button>
        </div>

        {/* Truthful step list: never marks in-flight fetch as completed */}
        <ol className="mt-5 space-y-2.5">
          {/* Step 1: Genuinely completed as soon as request is dispatched */}
          <li className="flex items-center gap-3 rounded-lg px-3.5 py-2 text-sm text-[var(--text-secondary)]">
            <span
              aria-hidden="true"
              className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
            >
              <Check className="h-3 w-3 stroke-[2.5]" />
            </span>
            <span className="font-medium">
              Analysis request started
            </span>
          </li>

          {/* Step 2: Active while waiting for /api/analyze response */}
          <li className="flex items-center gap-3 rounded-lg border border-[var(--border-hover)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-sm text-[var(--text-primary)]">
            <span
              aria-hidden="true"
              className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-[var(--border-hover)] bg-[var(--bg-card)] text-[var(--accent-text)]"
            >
              <span className="mxr-breathe h-1.5 w-1.5 rounded-full bg-[var(--accent)]" />
            </span>
            <span className="font-semibold">
              Fetching repository metadata, weight files &amp; model card from
              Hugging Face…
            </span>
          </li>

          {/* Step 3: Pending until metadata arrives */}
          <li className="flex items-center gap-3 rounded-lg px-3.5 py-2 text-sm text-[var(--text-muted)] opacity-65">
            <span
              aria-hidden="true"
              className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--text-muted)]" />
            </span>
            <span className="font-medium">
              Building hardware compatibility &amp; benchmark report
            </span>
          </li>
        </ol>

        {/* 30–45s: Subtle notice without warning styling */}
        {isSubtleSlow && (
          <p className="mxr-fade-in mt-4 px-1 text-xs font-medium text-[var(--text-muted)]">
            This is taking a little longer than usual. Waiting for Hugging Face
            to respond…
          </p>
        )}

        {/* 45–90s: Calm reassurance that the request is still active */}
        {isReassuring && (
          <div className="mxr-fade-in mt-5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
            <div className="flex items-start gap-2.5">
              <Clock
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-text)]"
                aria-hidden="true"
              />
              <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                Your request is still running ({elapsedSec}s). Large repositories
                or busy Hugging Face servers can take extra time, so no action
                needed.
              </p>
            </div>
          </div>
        )}

        {/* Beyond 90s: Informative waiting state with Retry & Cancel (does NOT auto-cancel) */}
        {isExtendedWait && (
          <div className="mxr-fade-in mt-5 rounded-lg border-2 border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
            <div className="flex items-start gap-3">
              <Clock
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-text)]"
                aria-hidden="true"
              />
              <div className="space-y-3">
                <p className="text-xs leading-relaxed text-[var(--text-secondary)] sm:text-sm">
                  Still waiting for a response ({elapsedSec}s). The request is
                  still active in the background. You can keep waiting, retry a
                  fresh request, or cancel and browse other models.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={onRetry}
                    className="inline-flex items-center gap-1.5 rounded-md border-2 border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-1.5 text-xs font-bold text-[var(--text-primary)] transition-colors hover:border-[var(--border-hover)] hover:bg-[var(--bg-elevated)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    Retry request
                  </button>
                  <button
                    type="button"
                    onClick={onCancel}
                    className="inline-flex items-center rounded-md px-2.5 py-1.5 text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
                  >
                    Cancel &amp; return
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
