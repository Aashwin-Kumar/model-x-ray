"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Building2, Compass, Search } from "lucide-react";
import type { HardwareCheckInput } from "@/lib/analyzer/compatibility-engine";
import type {
  ModelSearchSuggestion,
  ModelUnderstanding,
  ModelXRayReport,
} from "@/lib/analyzer/types";
import {
  getCachedReport,
  patchCachedReportUnderstanding,
  setCachedReport,
} from "@/lib/client-cache";
import {
  applyHardwareToUrlSearchParams,
  HARDWARE_QUERY_KEYS,
  parseHardwareFromSearchParams,
  resolveInitialHardwareInput,
  saveHardwareProfile,
  stripModelSpecificFields,
  syncHardwareToBrowserUrl,
} from "@/lib/hardware-persistence";
import { AnalysisLoadingState } from "./AnalysisLoadingState";
import { DiscoverySection } from "./DiscoverySection";
import { ErrorAlert, type ApiErrorState } from "./ErrorAlert";
import { ModelXRayLogo } from "./ModelXRayLogo";
import {
  ReportDashboard,
  type AiUnderstandingStatus,
} from "./ReportDashboard";
import { SearchBar } from "./SearchBar";
import { ShortlistDock } from "./ShortlistDock";
import { ThemeToggle } from "./ThemeToggle";

interface ErrorPayload {
  error?: {
    message?: string;
    suggestion?: string;
    candidates?: readonly ModelSearchSuggestion[];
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
  const hardwareInputRef = useRef<HardwareCheckInput | null>(null);

  currentRepoIdRef.current = report?.repoId ?? null;
  hardwareInputRef.current = hardwareInput;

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
          const isModelSwitch =
            Boolean(prevModel) &&
            prevModel!.toLowerCase() !== cached.repoId.toLowerCase();
          const effectiveHw = isModelSwitch
            ? stripModelSpecificFields(hardwareInputRef.current)
            : hardwareInputRef.current;

          if (isModelSwitch && effectiveHw !== hardwareInputRef.current) {
            hardwareInputRef.current = effectiveHw;
            setHardwareInput(effectiveHw);
          }

          url.searchParams.set("model", cached.repoId);
          if (isModelSwitch) {
            url.searchParams.delete("hw");
          }
          applyHardwareToUrlSearchParams(url.searchParams, effectiveHw, {
            includeQuant: !isModelSwitch,
          });

          const nextStage = effectiveHw ? "results" : "pick-system";
          const nextHref = url.toString();
          if (!options?.skipHistoryPush && nextHref !== window.location.href) {
            window.history.pushState(
              { mxrModel: cached.repoId, mxrHwStage: nextStage },
              "",
              nextHref
            );
            hasInAppHistoryRef.current = true;
          } else {
            window.history.replaceState(
              { mxrModel: cached.repoId, mxrHwStage: nextStage },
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

      // Kick off Hugging Face metadata + AI understanding in parallel at t=0 when `org/model` is explicit;
      // when `org/` was omitted (single segment), let `/api/analyze` resolve the canonical `org/model` first.
      const hasOrgPrefix = modelInput.trim().includes("/");
      const understandingPromise = hasOrgPrefix
        ? fetch(`/api/understanding?model=${encodeURIComponent(modelInput)}`, {
            signal: controller.signal,
          })
        : undefined;
      if (understandingPromise) {
        void understandingPromise.catch(() => undefined);
      }

      try {
        const response = await fetch(
          `/api/analyze?model=${encodeURIComponent(modelInput)}`,
          { signal: controller.signal }
        );

        const data: unknown = await response.json();

        if (!response.ok) {
          const isActiveRequest = abortRef.current === controller;
          controller.abort();
          if (isActiveRequest) {
            const errBody = data as ErrorPayload;
            setReport(null);
            setIsLoading(false);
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
              candidates: errBody.error?.candidates,
            });
          }
          return;
        }

        const typedReport = data as ModelXRayReport;
        setCachedReport(typedReport, modelInput);
        if (typedReport.repoId.toLowerCase() !== modelInput.trim().toLowerCase()) {
          setCachedReport(typedReport, typedReport.repoId);
        }
        setReport(typedReport);
        setInput(typedReport.repoId);
        setIsLoading(false);

        if (typeof window !== "undefined") {
          const url = new URL(window.location.href);
          const prevModel = url.searchParams.get("model");
          const isModelSwitch =
            Boolean(prevModel) &&
            prevModel!.toLowerCase() !== typedReport.repoId.toLowerCase();
          const effectiveHw = isModelSwitch
            ? stripModelSpecificFields(hardwareInputRef.current)
            : hardwareInputRef.current;

          if (isModelSwitch && effectiveHw !== hardwareInputRef.current) {
            hardwareInputRef.current = effectiveHw;
            setHardwareInput(effectiveHw);
          }

          url.searchParams.set("model", typedReport.repoId);
          if (isModelSwitch) {
            url.searchParams.delete("hw");
          }
          applyHardwareToUrlSearchParams(url.searchParams, effectiveHw, {
            includeQuant: !isModelSwitch,
          });

          const nextStage = effectiveHw ? "results" : "pick-system";
          const nextHref = url.toString();
          if (!options?.skipHistoryPush && nextHref !== window.location.href) {
            window.history.pushState(
              { mxrModel: typedReport.repoId, mxrHwStage: nextStage },
              "",
              nextHref
            );
            hasInAppHistoryRef.current = true;
          } else {
            window.history.replaceState(
              { mxrModel: typedReport.repoId, mxrHwStage: nextStage },
              "",
              nextHref
            );
          }
        }

        if (
          typedReport.understanding.generatedBy === "primary-source-synthesis"
        ) {
          const reusePromise =
            understandingPromise &&
            typedReport.repoId.toLowerCase() === modelInput.trim().toLowerCase()
              ? understandingPromise
              : undefined;
          void upgradeUnderstanding(
            typedReport.repoId,
            controller.signal,
            reusePromise
          );
        } else {
          setAiStatus("idle");
        }
      } catch (err: unknown) {
        if (err instanceof Error && err.name === "AbortError") {
          // Only stay silent if superseded/cancelled externally; otherwise clear loading
          if (abortRef.current === controller) {
            setIsLoading(false);
          }
          return;
        }

        const isActiveRequest = abortRef.current === controller;
        controller.abort();
        if (isActiveRequest) {
          setReport(null);
          setIsLoading(false);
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
        }
      } finally {
        window.removeEventListener("offline", handleOffline);
        if (inFlightModelRef.current === normalizedKey) {
          inFlightModelRef.current = null;
        }
        if (abortRef.current === controller) {
          setIsLoading(false);
        }
      }
    },
    [upgradeUnderstanding]
  );

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);

    // Priority: URL query params > localStorage > default 01 state
    const initialHardware = resolveInitialHardwareInput(params);
    if (initialHardware) {
      hardwareInputRef.current = initialHardware;
      setHardwareInput(initialHardware);
    }

    const initialModel = params.get("model");
    if (initialModel && initialModel.trim().length > 0) {
      setInput(initialModel);
      void runAnalysis(initialModel, { skipHistoryPush: true });
    }

    const handlePopState = () => {
      const nextParams = new URLSearchParams(window.location.search);
      const nextUrlHardware = parseHardwareFromSearchParams(nextParams);
      if (nextUrlHardware) {
        hardwareInputRef.current = nextUrlHardware;
        setHardwareInput(nextUrlHardware);
      }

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
        // Same model: let HardwareSelector handle hw step popstate without re-fetching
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

  const handleApplyHardwareInput = useCallback((nextInput: HardwareCheckInput) => {
    saveHardwareProfile(nextInput);
    hardwareInputRef.current = nextInput;
    setHardwareInput(nextInput);
    syncHardwareToBrowserUrl(nextInput);
  }, []);

  const handleClearHardwareInput = useCallback(() => {
    hardwareInputRef.current = null;
    setHardwareInput(null);
    syncHardwareToBrowserUrl(null);
  }, []);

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
    const portableHw = stripModelSpecificFields(hardwareInputRef.current);
    hardwareInputRef.current = portableHw;
    setHardwareInput(portableHw);
    if (typeof window !== "undefined") {
      const url = new URL(window.location.href);
      url.searchParams.delete("model");
      url.searchParams.delete("hw");
      for (const key of HARDWARE_QUERY_KEYS) {
        url.searchParams.delete(key);
      }
      if (url.toString() !== window.location.href) {
        window.history.pushState({ mxrView: "discovery" }, "", url.toString());
        hasInAppHistoryRef.current = true;
      }
    }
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
      {/* Minimal responsive top bar with 3-tool segmented switcher */}
      <nav
        aria-label="Primary"
        className="mx-auto grid max-w-6xl grid-cols-2 items-center gap-x-4 gap-y-9 px-5 pb-4 pt-6 sm:px-6 sm:pb-6 sm:pt-8 lg:grid-cols-[1fr_auto_1fr] lg:gap-x-12 xl:gap-x-16"
      >
        <button
          type="button"
          onClick={handleReset}
          aria-label="MODELXRAY home"
          className="order-1 shrink-0 cursor-pointer select-none justify-self-start text-[var(--text-primary)] outline-none focus:outline-none"
        >
          <ModelXRayLogo className="h-[20px] w-auto sm:h-[26px]" />
        </button>

        <div
          role="group"
          aria-label="Switch tool"
          className="order-3 col-span-2 grid w-full grid-cols-3 items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-1 sm:inline-flex sm:w-auto sm:justify-self-center lg:order-2 lg:col-span-1"
        >
          <button
            type="button"
            onClick={handleReset}
            aria-current="page"
            title="Already have a model? Check if it runs on your device"
            className="inline-flex min-h-[36px] cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-sm bg-[var(--accent)] px-2 py-1.5 text-[11px] font-semibold text-[var(--accent-ink)] transition-colors sm:px-3.5 sm:text-xs"
          >
            <Search className="hidden h-3.5 w-3.5 shrink-0 sm:inline" aria-hidden="true" />
            <span>Inspect Model</span>
          </button>
          <Link
            href="/advisor"
            title="Tell us your hardware and task to get top matching models"
            className="inline-flex min-h-[36px] items-center justify-center gap-1.5 whitespace-nowrap rounded-sm px-2 py-1.5 text-[11px] font-semibold text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] sm:px-3.5 sm:text-xs"
          >
            <Compass className="hidden h-3.5 w-3.5 shrink-0 sm:inline" aria-hidden="true" />
            <span>
              Recommend<span className="hidden sm:inline"> Models</span>
            </span>
          </Link>
          <Link
            href="/companies"
            title="Explore verified AI organizations and company portfolios"
            className="inline-flex min-h-[36px] items-center justify-center gap-1.5 whitespace-nowrap rounded-sm px-2 py-1.5 text-[11px] font-semibold text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] sm:px-3.5 sm:text-xs"
          >
            <Building2 className="hidden h-3.5 w-3.5 shrink-0 sm:inline" aria-hidden="true" />
            <span>Companies</span>
          </Link>
        </div>

        <div className="order-2 flex shrink-0 items-center justify-self-end lg:order-3">
          <ThemeToggle />
        </div>
      </nav>

      <main className="mx-auto max-w-6xl px-5 pb-16 sm:px-6 sm:pb-24">
        {/* Hero */}
        <section
          aria-label="Search any model"
          className={`mx-auto max-w-3xl text-center transition-all duration-300 ${
            hasResultsView ? "pb-5 pt-3 sm:pb-6 sm:pt-2" : "pb-12 pt-12 sm:pb-16 sm:pt-20"
          }`}
        >
          {!hasResultsView && (
            <>
              <h1 className="font-display text-[clamp(2rem,9vw,2.75rem)] uppercase leading-[1.08] tracking-[0.02em] text-balance text-[var(--text-primary)] sm:text-7xl sm:leading-[1.02] sm:tracking-[0.015em]">
                Know Any Model
                <br />
                Before You Run It
              </h1>
              <p className="font-body-alt mx-auto mt-5 max-w-md text-[15px] font-normal leading-[1.6] text-balance text-[var(--text-secondary)] sm:mt-6 sm:max-w-xl sm:text-xl sm:leading-relaxed">
                Paste a model link or search a name to see if it fits your device,
                what it does best, and how you can use it.
              </p>
            </>
          )}

          <div className={hasResultsView ? "" : "mt-9 sm:mt-10"}>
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
              onSelectSuggestion={(repoId) => void runAnalysis(repoId)}
            />
          )}

          {!isLoading && !error && report && (
            <ReportDashboard
              report={report}
              aiStatus={aiStatus}
              onRetryAi={handleRetryAi}
              onDismissAiNotice={() => setAiStatus("idle")}
              hardwareInput={hardwareInput}
              onApplyHardwareInput={handleApplyHardwareInput}
              onClearHardwareInput={handleClearHardwareInput}
              onSelectModel={runAnalysis}
            />
          )}

          {/* Live Homepage Discovery when not viewing a specific model */}
          {!isLoading && !error && !report && (
            <DiscoverySection onSelectModel={runAnalysis} />
          )}
        </div>
      </main>
      <ShortlistDock hardwareInput={hardwareInput} />
    </div>
  );
}
