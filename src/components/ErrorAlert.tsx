import { AlertCircle, Clock, RefreshCw, WifiOff } from "lucide-react";

export type ApiErrorKind = "not-found" | "timeout" | "offline" | "error";

export interface ApiErrorState {
  readonly kind?: ApiErrorKind;
  readonly message: string;
  readonly suggestion: string;
}

interface ErrorAlertProps {
  error: ApiErrorState;
  onRetry?: () => void;
  onReset?: () => void;
}

export function ErrorAlert({ error, onRetry, onReset }: ErrorAlertProps) {
  const kind = error.kind ?? "error";

  const Icon =
    kind === "offline" ? WifiOff : kind === "timeout" ? Clock : AlertCircle;

  const title =
    kind === "offline"
      ? "Connection interrupted"
      : kind === "timeout"
        ? "Request timed out"
        : "We couldn’t load that model";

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
