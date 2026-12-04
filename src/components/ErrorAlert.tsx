import {
  AlertCircle,
  ArrowRight,
  Clock,
  Download,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  WifiOff,
} from "lucide-react";
import type { ModelSearchSuggestion } from "@/lib/analyzer/types";

export type ApiErrorKind = "not-found" | "timeout" | "offline" | "error";

export interface ApiErrorState {
  readonly kind?: ApiErrorKind;
  readonly message: string;
  readonly suggestion: string;
  readonly candidates?: readonly ModelSearchSuggestion[];
}

interface ErrorAlertProps {
  error: ApiErrorState;
  onRetry?: () => void;
  onReset?: () => void;
  onSelectSuggestion?: (repoId: string) => void;
}

function formatCompactCount(val: number): string {
  return new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(val);
}

export function ErrorAlert({
  error,
  onRetry,
  onReset,
  onSelectSuggestion,
}: ErrorAlertProps) {
  const kind = error.kind ?? "error";

  const Icon =
    kind === "offline" ? WifiOff : kind === "timeout" ? Clock : AlertCircle;

  const title =
    kind === "offline"
      ? "Connection interrupted"
      : kind === "timeout"
        ? "Request timed out"
        : "We couldn’t find that exact model ID";

  const hasCandidates =
    Boolean(onSelectSuggestion) &&
    Array.isArray(error.candidates) &&
    error.candidates.length > 0;

  return (
    <div
      role="alert"
      className="mxr-fade-in mx-auto max-w-2xl rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6"
    >
      <div className="flex items-start gap-3.5">
        <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--accent-text)]">
          <Icon className="h-4 w-4" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1 space-y-1.5">
          <h2 className="text-base font-bold text-[var(--text-primary)]">
            {title}
          </h2>
          <p className="text-sm font-medium leading-relaxed text-[var(--text-secondary)]">
            {error.message}
          </p>
          <p className="text-xs font-medium text-[var(--text-muted)]">
            {error.suggestion}
          </p>

          {hasCandidates && (
            <div className="pt-3">
              <p className="font-tech mb-2 inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--accent-text)]">
                <Sparkles className="h-3 w-3" aria-hidden="true" />
                <span>Did you mean one of these Hugging Face models?</span>
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {error.candidates!.map((cand) => (
                  <button
                    key={cand.repoId}
                    type="button"
                    onClick={() => onSelectSuggestion?.(cand.repoId)}
                    className="group flex cursor-pointer items-center justify-between gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-left transition-colors hover:border-[var(--accent-border)] hover:bg-[var(--bg-elevated)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1">
                        <span className="truncate text-xs font-bold text-[var(--text-primary)] group-hover:text-[var(--accent-text)]">
                          {cand.repoId}
                        </span>
                        {cand.isVerifiedOrg && (
                          <ShieldCheck
                            className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]"
                            aria-label="Verified publisher"
                          />
                        )}
                      </div>
                      <p className="font-tech mt-0.5 flex items-center gap-1.5 truncate text-[10px] text-[var(--text-muted)]">
                        <span className="truncate">
                          {cand.parameterDisplay !== "Unknown"
                            ? `${cand.parameterDisplay} · `
                            : ""}
                          {cand.taskLabel}
                        </span>
                        {cand.downloads30d > 0 && (
                          <span
                            title="30-day downloads"
                            className="inline-flex shrink-0 items-center gap-1"
                          >
                            <Download className="h-2.5 w-2.5 text-[var(--accent)]" aria-hidden="true" />
                            <span>{formatCompactCount(cand.downloads30d)}</span>
                          </span>
                        )}
                      </p>
                    </div>
                    <ArrowRight
                      className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] transition-transform group-hover:translate-x-0.5 group-hover:text-[var(--accent-text)]"
                      aria-hidden="true"
                    />
                  </button>
                ))}
              </div>
            </div>
          )}

          {(onRetry || onReset) && (
            <div className="flex flex-wrap items-center gap-2 pt-3">
              {onRetry && (
                <button
                  type="button"
                  onClick={onRetry}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--border-hover)] hover:bg-[var(--bg-elevated)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  Try again
                </button>
              )}
              {onReset && (
                <button
                  type="button"
                  onClick={onReset}
                  className="inline-flex items-center rounded-lg px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
                >
                  Back to discovery
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
