"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ArrowLeft } from "lucide-react";
import type { HardwareCheckInput } from "@/lib/analyzer/compatibility-engine";
import type { ModelUnderstanding, ModelXRayReport } from "@/lib/analyzer/types";
import {
  getCachedReport,
  patchCachedReportUnderstanding,
  setCachedReport,
} from "@/lib/client-cache";
import { AnalysisLoadingState } from "./AnalysisLoadingState";
import { DiscoverySection } from "./DiscoverySection";
import { ErrorAlert, type ApiErrorState } from "./ErrorAlert";
import { ModelXRayLogo } from "./ModelXRayLogo";
import {
  ReportDashboard,
  type AiUnderstandingStatus,
} from "./ReportDashboard";
import { SearchBar } from "./SearchBar";
import { ThemeToggle } from "./ThemeToggle";

interface ErrorPayload {
  error?: {
    message?: string;
    suggestion?: string;
  };
}

const AI_SLOW_NOTICE_MS = 30_000;
const AI_BACKGROUND_NOTICE_MS = 45_000;

function isNetworkOfflineError(err: unknown): boolean {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return true;
  }
  return err instanceof TypeError;
}

export function ModelXRayApp() {
  const [input, setInput] = useState("");
  const [hardwareInput, setHardwareInput] = useState<HardwareCheckInput | null>(
    null
  );
  const [report, setReport] = useState<ModelXRayReport | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [loadingStartedAt, setLoadingStartedAt] = useState<number>(0);
  const [loadingModelLabel, setLoadingModelLabel] = useState<string>("");
  const [aiStatus, setAiStatus] = useState<AiUnderstandingStatus>("idle");
  const [error, setError] = useState<ApiErrorState | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const aiAbortRef = useRef<AbortController | null>(null);
  const inFlightModelRef = useRef<string | null>(null);
  const inFlightUnderstandingRef = useRef<string | null>(null);
  const lastAttemptedModelRef = useRef<string>("");
  const currentRepoIdRef = useRef<string | null>(null);
  const hasInAppHistoryRef = useRef<boolean>(false);

  currentRepoIdRef.current = report?.repoId ?? null;

  const clearAiTimers = useRef<(() => void) | null>(null);

  const upgradeUnderstanding = useCallback(
    async (
      repoId: string,
      signal: AbortSignal,
      inFlightPromise?: Promise<Response>,
      options?: { force?: boolean }
    ) => {
      const normalizedKey = repoId.trim().toLowerCase();
      if (
        !options?.force &&
        inFlightUnderstandingRef.current === normalizedKey
      ) {
        return;
      }

      aiAbortRef.current?.abort();
      clearAiTimers.current?.();

      const aiController = new AbortController();
      aiAbortRef.current = aiController;
      inFlightUnderstandingRef.current = normalizedKey;

      const onParentAbort = () => aiController.abort();
      signal.addEventListener("abort", onParentAbort, { once: true });

      const slowTimer = window.setTimeout(() => {
        if (!aiController.signal.aborted) {
          setAiStatus((prev) => (prev === "pending" ? "slow" : prev));
        }
      }, AI_SLOW_NOTICE_MS);

      const backgroundTimer = window.setTimeout(() => {
        if (!aiController.signal.aborted) {
          setAiStatus((prev) => (prev === "slow" ? "background" : prev));
        }
      }, AI_BACKGROUND_NOTICE_MS);

      const handleOffline = () => {
        if (!aiController.signal.aborted) {
          setAiStatus("offline");
          aiController.abort();
        }
      };
      window.addEventListener("offline", handleOffline);

      clearAiTimers.current = () => {
        window.clearTimeout(slowTimer);
        window.clearTimeout(backgroundTimer);
        window.removeEventListener("offline", handleOffline);
        signal.removeEventListener("abort", onParentAbort);
      };

      setAiStatus("pending");

      try {
        const res = inFlightPromise
          ? await inFlightPromise
          : await fetch(
              `/api/understanding?model=${encodeURIComponent(repoId)}`,
              { signal: aiController.signal }
            );

        if (signal.aborted || aiController.signal.aborted) return;

        if (!res.ok) {
          setAiStatus("failed");
          return;
        }

        const payload = (await res.json()) as {
          understanding?: ModelUnderstanding;
        };

        if (signal.aborted || aiController.signal.aborted) return;

        if (!payload.understanding) {
          setAiStatus("failed");
          return;
        }

        patchCachedReportUnderstanding(repoId, payload.understanding);
        setReport((prev) =>
          prev && prev.repoId === repoId
            ? { ...prev, understanding: payload.understanding! }
            : prev
        );
        setAiStatus("idle");
      } catch (err: unknown) {
        if (signal.aborted) return;
        if (isNetworkOfflineError(err)) {
          setAiStatus("offline");
          return;
        }
        if (err instanceof Error && err.name === "AbortError") {
          return;
        }
        setAiStatus("failed");
      } finally {
        clearAiTimers.current?.();
        clearAiTimers.current = null;
        if (inFlightUnderstandingRef.current === normalizedKey) {
          inFlightUnderstandingRef.current = null;
        }
      }
    },
    []
  );

  const runAnalysis = useCallback(
    async (
      modelInput: string,
      options?: { force?: boolean; skipHistoryPush?: boolean }
    ) => {
      const normalizedKey = modelInput.trim().toLowerCase();
      if (!normalizedKey) return;

      // Prevent duplicate concurrent requests for the same model
      if (!options?.force && inFlightModelRef.current === normalizedKey) {
        return;
      }

      abortRef.current?.abort();
      aiAbortRef.current?.abort();
      clearAiTimers.current?.();

      const controller = new AbortController();
      abortRef.current = controller;
      inFlightModelRef.current = normalizedKey;
      lastAttemptedModelRef.current = modelInput;

      setError(null);
      setInput(modelInput);

      if (typeof window !== "undefined") {
        window.scrollTo({ top: 0, behavior: "smooth" });
      }

      const cached = getCachedReport(modelInput);
      if (cached) {
        inFlightModelRef.current = null;
        setReport(cached);
        setInput(cached.repoId);
        setIsLoading(false);

        if (typeof window !== "undefined") {
          const url = new URL(window.location.href);
          const prevModel = url.searchParams.get("model");
          url.searchParams.set("model", cached.repoId);
          if (prevModel?.toLowerCase() !== cached.repoId.toLowerCase()) {
            url.searchParams.delete("hw");
          }
          const nextHref = url.toString();
          if (!options?.skipHistoryPush && nextHref !== window.location.href) {
            window.history.pushState(
              { mxrModel: cached.repoId, mxrHwStage: "pick-system" },
              "",
              nextHref
            );
            hasInAppHistoryRef.current = true;
          } else {
            window.history.replaceState(
              { mxrModel: cached.repoId, mxrHwStage: "pick-system" },
              "",
              nextHref
            );
          }
        }

        if (cached.understanding.generatedBy === "primary-source-synthesis") {
          void upgradeUnderstanding(cached.repoId, controller.signal);
        } else {
          setAiStatus("idle");
        }
        return;
      }

      if (typeof navigator !== "undefined" && !navigator.onLine) {
        inFlightModelRef.current = null;
        setReport(null);
        setIsLoading(false);
        setError({
          kind: "offline",
          message:
            "Connection interrupted. Check your internet connection and try again.",
          suggestion:
            "Once you’re back online, click Try again to load this model.",
        });
        return;
      }

      setIsLoading(true);
      setLoadingStartedAt(Date.now());
      setLoadingModelLabel(modelInput.trim());
      setAiStatus("idle");

      const handleOffline = () => {
        if (!controller.signal.aborted) {
          controller.abort();
          setReport(null);
          setIsLoading(false);
          setError({
            kind: "offline",
            message:
              "Connection interrupted while checking this model. Check your connection and try again.",
            suggestion: "Your previous session state is safe.",
          });
        }
      };
      window.addEventListener("offline", handleOffline);

      // Kick off Hugging Face metadata + AI understanding in parallel at t=0;
      // server-side in-flight coalescing shares one HF Hub fetch across both requests.
      const understandingPromise = fetch(
        `/api/understanding?model=${encodeURIComponent(modelInput)}`,
        { signal: controller.signal }
      );
      // Prevent unhandled rejection if analyze fails or cancels early
      void understandingPromise.catch(() => undefined);

      try {
        const response = await fetch(
          `/api/analyze?model=${encodeURIComponent(modelInput)}`,
          { signal: controller.signal }
        );

        const data: unknown = await response.json();

        if (!response.ok) {
          controller.abort();
          const errBody = data as ErrorPayload;
          setReport(null);
          setError({
            kind:
              response.status === 404
                ? "not-found"
                : response.status === 504
                  ? "timeout"
                  : "error",
            message:
              errBody.error?.message ??
              "That model could not be found or loaded.",
            suggestion:
              errBody.error?.suggestion ??
              "Check the spelling or make sure the model is publicly available on Hugging Face.",
          });
          return;
        }

        const typedReport = data as ModelXRayReport;
        setCachedReport(typedReport, modelInput);
        setReport(typedReport);
        setInput(typedReport.repoId);
        setIsLoading(false);

        if (typeof window !== "undefined") {
          const url = new URL(window.location.href);
          const prevModel = url.searchParams.get("model");
          url.searchParams.set("model", typedReport.repoId);
          if (prevModel?.toLowerCase() !== typedReport.repoId.toLowerCase()) {
            url.searchParams.delete("hw");
          }
          const nextHref = url.toString();
          if (!options?.skipHistoryPush && nextHref !== window.location.href) {
            window.history.pushState(
              { mxrModel: typedReport.repoId, mxrHwStage: "pick-system" },
              "",
              nextHref
            );
            hasInAppHistoryRef.current = true;
          } else {
            window.history.replaceState(
              { mxrModel: typedReport.repoId, mxrHwStage: "pick-system" },
              "",
              nextHref
            );
          }
        }

        if (
          typedReport.understanding.generatedBy === "primary-source-synthesis"
        ) {
          void upgradeUnderstanding(
            typedReport.repoId,
            controller.signal,
            understandingPromise
          );
        } else {
          setAiStatus("idle");
        }
      } catch (err: unknown) {
        if (err instanceof Error && err.name === "AbortError") {
          return;
        }

        controller.abort();
        setReport(null);
        if (isNetworkOfflineError(err)) {
          setError({
            kind: "offline",
            message:
              "Connection interrupted while checking this model. Check your connection and try again.",
            suggestion: "Once your connection is restored, retry below.",
          });
        } else {
          setError({
            kind: "error",
            message: "We couldn’t reach the analysis service right now.",
            suggestion: "Please try again in a moment.",
          });
        }
      } finally {
        window.removeEventListener("offline", handleOffline);
        if (inFlightModelRef.current === normalizedKey) {
          inFlightModelRef.current = null;
        }
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    },
    [upgradeUnderstanding]
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const initialModel = params.get("model");
    if (initialModel && initialModel.trim().length > 0) {
      setInput(initialModel);
      void runAnalysis(initialModel, { skipHistoryPush: true });
    }

    const handlePopState = () => {
      const nextParams = new URLSearchParams(window.location.search);
      const nextModel = nextParams.get("model")?.trim() ?? "";
      if (!nextModel) {
        abortRef.current?.abort();
        aiAbortRef.current?.abort();
        clearAiTimers.current?.();
        inFlightModelRef.current = null;
        inFlightUnderstandingRef.current = null;
        setInput("");
        setReport(null);
        setError(null);
        setIsLoading(false);
        setAiStatus("idle");
        return;
      }

      if (
        currentRepoIdRef.current &&
        currentRepoIdRef.current.toLowerCase() === nextModel.toLowerCase()
      ) {
        // Same model — let HardwareSelector handle hw step popstate without re-fetching
        return;
      }

      setInput(nextModel);
      void runAnalysis(nextModel, { skipHistoryPush: true });
    };

    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("popstate", handlePopState);
      abortRef.current?.abort();
      aiAbortRef.current?.abort();
      clearAiTimers.current?.();
    };
  }, [runAnalysis]);

  const handleReset = () => {
    abortRef.current?.abort();
    aiAbortRef.current?.abort();
    clearAiTimers.current?.();
    inFlightModelRef.current = null;
    inFlightUnderstandingRef.current = null;
    setInput("");
    setReport(null);
    setError(null);
    setIsLoading(false);
    setAiStatus("idle");
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.delete("model");
      url.searchParams.delete("hw");
      if (url.toString() !== window.location.href) {
        window.history.pushState({ mxrView: "discovery" }, "", url.toString());
        hasInAppHistoryRef.current = true;
      }
    }
  };

  const handleSmartBack = () => {
    if (typeof window !== "undefined" && hasInAppHistoryRef.current) {
      window.history.back();
      return;
    }
    handleReset();
  };

  const handleRetryAi = useCallback(() => {
    if (!report) return;
    const controller = abortRef.current ?? new AbortController();
    abortRef.current = controller;
    void upgradeUnderstanding(report.repoId, controller.signal, undefined, {
      force: true,
    });
  }, [report, upgradeUnderstanding]);

  const handleRetryModel = useCallback(() => {
    const target = lastAttemptedModelRef.current || input;
    if (!target.trim()) return;
    void runAnalysis(target, { force: true });
  }, [input, runAnalysis]);

  const hasResultsView = Boolean(report || isLoading || error);

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)] selection:bg-[var(--accent)] selection:text-[var(--accent-ink)]">
      {/* Minimal top bar */}
      <nav
        aria-label="Primary"
        className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-5 sm:px-6 sm:py-6"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          {hasResultsView && (
            <button
              type="button"
              onClick={handleSmartBack}
              aria-label="Go back"
              className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border-2 border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-primary)] shadow-[2px_2px_0_0_var(--border-subtle)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--accent-text)] active:translate-y-[1px] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] focus:ring-offset-2 focus:ring-offset-[var(--bg-canvas)] sm:hidden"
            >
              <ArrowLeft className="h-4 w-4 stroke-[2.5]" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={handleReset}
            aria-label="MODELXRAY home"
            className="shrink-0 text-[var(--text-primary)] transition-opacity hover:opacity-75 focus:outline-none focus:ring-2 focus:ring-[var(--accent)] focus:ring-offset-4 focus:ring-offset-[var(--bg-canvas)]"
          >
            <ModelXRayLogo className="h-[22px] w-auto sm:h-[26px]" />
          </button>
        </div>

        <div className="flex shrink-0 items-center gap-2.5">
          {hasResultsView && (
            <button
              type="button"
              onClick={handleReset}
              className="hidden h-8 items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] focus:ring-offset-2 focus:ring-offset-[var(--bg-canvas)] sm:inline-flex"
            >
              ← Back to discovery
            </button>
          )}
          <ThemeToggle />
        </div>
      </nav>

      <main className="mx-auto max-w-6xl px-6 pb-24">
        {/* Hero */}
        <section
          aria-label="Search any model"
          className={`mx-auto max-w-3xl text-center transition-all duration-300 ${
            hasResultsView ? "pb-10 pt-2" : "pb-14 pt-12 sm:pt-20"
          }`}
        >
          {!hasResultsView && (
            <>
              <h1 className="font-display text-5xl uppercase leading-[1.02] tracking-[0.015em] text-[var(--text-primary)] sm:text-7xl">
                Know Any Model
                <br />
                Before You Run It
              </h1>
              <p className="font-body-alt mx-auto mt-5 max-w-xl text-base font-normal leading-relaxed text-[var(--text-secondary)] sm:text-xl">
                Paste a Hugging Face link or name to see if it fits your device,
                what it does best, and how you can use it.
              </p>
            </>
          )}

          <div className={hasResultsView ? "" : "mt-9"}>
            <SearchBar
              value={input}
              onChange={setInput}
              onAnalyze={runAnalysis}
              isLoading={isLoading}
              compact={hasResultsView}
            />
          </div>
        </section>

        {/* Results / Loading / Error states */}
        <div className="space-y-10">
          {isLoading && (
            <AnalysisLoadingState
              modelLabel={loadingModelLabel}
              startedAt={loadingStartedAt}
              onCancel={handleReset}
              onRetry={handleRetryModel}
            />
          )}

          {!isLoading && error && (
            <ErrorAlert
              error={error}
              onRetry={handleRetryModel}
              onReset={handleReset}
            />
          )}

          {!isLoading && !error && report && (
            <ReportDashboard
              report={report}
              aiStatus={aiStatus}
              onRetryAi={handleRetryAi}
              onDismissAiNotice={() => setAiStatus("idle")}
              hardwareInput={hardwareInput}
              onApplyHardwareInput={setHardwareInput}
              onClearHardwareInput={() => setHardwareInput(null)}
              onSelectModel={runAnalysis}
            />
          )}

          {/* Live Homepage Discovery when not viewing a specific model */}
          {!isLoading && !error && !report && (
            <DiscoverySection onSelectModel={runAnalysis} />
          )}
        </div>
      </main>
    </div>
  );
}
