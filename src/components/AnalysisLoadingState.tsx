"use client";

import { useEffect, useState } from "react";
import { Check, Clock, RefreshCw, X } from "lucide-react";

interface AnalysisLoadingStateProps {
  modelLabel: string;
  startedAt: number;
  onCancel: () => void;
  onRetry: () => void;
}

interface StageItem {
  readonly id: string;
  readonly label: string;
  readonly startsAtMs: number;
}

const ANALYSIS_STAGES: readonly StageItem[] = [
  {
    id: "metadata",
    label: "Fetching repository metadata & model card from Hugging Face",
    startsAtMs: 900,
  },
  {
    id: "weights",
    label: "Inspecting weight files, tensor formats & memory requirements",
    startsAtMs: 3200,
  },
  {
    id: "report",
    label: "Preparing hardware compatibility, licence & setup details",
    startsAtMs: 6200,
  },
];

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
    setElapsedMs(Math.max(0, Date.now() - startedAt));
    const interval = window.setInterval(() => {
      setElapsedMs(Math.max(0, Date.now() - startedAt));
    }, 250);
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

  const isDetailedStage = elapsedMs >= 2000;
  const isSlow = elapsedMs >= 10000;

  return (
    <div
      role="status"
      aria-busy="true"
      aria-label={`Analyzing ${modelLabel}`}
      className="mxr-fade-in mx-auto max-w-2xl space-y-5"
    >
      {/* Calm primary status card */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 sm:p-7">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-1.5">
            <div className="flex items-center gap-2.5">
              <span
                aria-hidden="true"
                className="mxr-breathe inline-block h-2 w-2 shrink-0 rounded-full bg-[var(--accent)]"
              />
              <span className="text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--text-muted)]">
                {isSlow ? "Still working" : "Inspecting model"}
              </span>
            </div>
            <h2 className="break-words [overflow-wrap:anywhere] text-lg font-bold tracking-tight text-[var(--text-primary)] sm:text-xl">
              {modelLabel || "Hugging Face model"}
            </h2>
          </div>

          <button
            type="button"
            onClick={onCancel}
            className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] focus:ring-offset-2 focus:ring-offset-[var(--bg-card)]"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            Cancel
          </button>
        </div>

        {/* 1–2s: Subtle quiet shimmer bar without overwhelming stage text */}
        {!isDetailedStage && (
          <div className="mt-5 space-y-3">
            <p className="text-sm text-[var(--text-secondary)]">
              Connecting to Hugging Face to verify files and configuration…
            </p>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-surface)]">
              <div className="mxr-shimmer h-full w-full rounded-full" />
            </div>
          </div>
        )}

        {/* 2–10s+: Meaningful, honest contextual stages (no fake percentages) */}
        {isDetailedStage && (
          <ol className="mt-5 space-y-2.5">
            {ANALYSIS_STAGES.map((stage, index) => {
              const nextStage = ANALYSIS_STAGES[index + 1];
              const isCompleted = nextStage
                ? elapsedMs >= nextStage.startsAtMs
                : isSlow;
              const isActive =
                elapsedMs >= stage.startsAtMs && !isCompleted;

              return (
                <li
                  key={stage.id}
                  className={`flex items-center gap-3 rounded-lg border px-3.5 py-2.5 text-sm transition-colors ${
                    isActive
                      ? "border-[var(--border-hover)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                      : isCompleted
                        ? "border-transparent bg-transparent text-[var(--text-secondary)]"
                        : "border-transparent bg-transparent text-[var(--text-muted)] opacity-60"
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${
                      isCompleted
                        ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                        : isActive
                          ? "border-[var(--border-hover)] bg-[var(--bg-card)] text-[var(--accent-text)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]"
                    }`}
                  >
                    {isCompleted ? (
                      <Check className="h-3 w-3 stroke-[2.5]" />
                    ) : (
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          isActive
                            ? "mxr-breathe bg-[var(--accent)]"
                            : "bg-[var(--text-muted)]"
                        }`}
                      />
                    )}
                  </span>
                  <span className={isActive ? "font-semibold" : "font-medium"}>
                    {stage.label}
                  </span>
                </li>
              );
            })}
          </ol>
        )}

        {/* Beyond 10s: Honest reassurance + user agency */}
        {isSlow && (
          <div className="mxr-fade-in mt-5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
            <div className="flex items-start gap-3">
              <Clock
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-text)]"
                aria-hidden="true"
              />
              <div className="space-y-3">
                <p className="text-xs leading-relaxed text-[var(--text-secondary)] sm:text-sm">
                  This is taking a little longer than expected. Large
                  repositories or Hugging Face rate limits can slow down initial
                  metadata checks.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={onRetry}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--border-hover)] hover:bg-[var(--bg-elevated)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
                  >
                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                    Retry request
                  </button>
                  <button
                    type="button"
                    onClick={onCancel}
                    className="inline-flex items-center rounded-lg px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
                  >
                    Browse trending models instead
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
