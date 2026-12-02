"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, Lock, X } from "lucide-react";
import {
  evaluateHardwareCompatibility,
  type CompatibilityReport,
  type HardwareCheckInput,
} from "@/lib/analyzer/compatibility-engine";
import type {
  ModelXRayReport,
  RecommendedAlternative,
} from "@/lib/analyzer/types";
import { getCachedReport, setCachedReport } from "@/lib/client-cache";

interface ModelCompareModalProps {
  readonly currentReport: ModelXRayReport;
  readonly currentCompatibility: CompatibilityReport | null;
  readonly hardwareInput: HardwareCheckInput | null;
  readonly alternative: RecommendedAlternative;
  readonly onClose: () => void;
  readonly onSelectModel: (repoId: string) => void;
}

function fmtGb(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return val < 1 ? `~${val.toFixed(2)} GB` : `~${val.toFixed(1).replace(/\.0$/, "")} GB`;
}

function formatOutcomePill(outcome: CompatibilityReport["outcome"]): string {
  switch (outcome) {
    case "compatible":
      return "bg-[var(--accent-soft)] text-[var(--accent-text)]";
    case "limited":
      return "bg-[var(--bg-surface)] text-[var(--text-primary)]";
    case "not-recommended":
      return "bg-[var(--oom-soft)] text-[var(--oom-text)]";
    case "insufficient-metadata":
      return "bg-[var(--bg-surface)] text-[var(--text-muted)]";
  }
}

export function ModelCompareModal({
  currentReport,
  currentCompatibility,
  hardwareInput,
  alternative,
  onClose,
  onSelectModel,
}: ModelCompareModalProps) {
  const [altReport, setAltReport] = useState<ModelXRayReport | null>(() =>
    getCachedReport(alternative.repoId)
  );
  const [isLoadingDetails, setIsLoadingDetails] = useState<boolean>(
    () => !getCachedReport(alternative.repoId)
  );

  // Close on Escape key
  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [onClose]);

  // Hydrate full alternative report for exact context length, gated status, and hardware verdict
  useEffect(() => {
    const cached = getCachedReport(alternative.repoId);
    if (cached) {
      setAltReport(cached);
      setIsLoadingDetails(false);
      return;
    }

    const controller = new AbortController();
    setIsLoadingDetails(true);
    fetch(`/api/analyze?model=${encodeURIComponent(alternative.repoId)}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as ModelXRayReport;
        if (!controller.signal.aborted) {
          setCachedReport(data, alternative.repoId);
          setAltReport(data);
        }
      })
      .catch(() => {
        // Fallback cleanly to summary fields already on `alternative`
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoadingDetails(false);
        }
      });

    return () => controller.abort();
  }, [alternative.repoId]);

  const altCompatibility = useMemo(() => {
    if (!hardwareInput || !altReport?.hardware.verifiedMetadata) return null;
    return evaluateHardwareCompatibility(
      altReport.hardware.verifiedMetadata,
      altReport.hardware.workloadFamily,
      { ...hardwareInput, variantId: undefined },
      altReport.gated
    );
  }, [hardwareInput, altReport]);

  const currentFp16Label = currentReport.hardware.nativePrecision?.includes("BF16")
    ? "BF16"
    : "FP16";
  const altPrecision =
    altReport?.hardware.nativePrecision ?? alternative.nativePrecision ?? null;
  const altFp16Label = altPrecision?.includes("BF16") ? "BF16" : "FP16";

  const altFp16Gb =
    altReport?.hardware.memory?.fp16Gb ?? alternative.fp16MemoryGb ?? null;
  const altUsableMemGb =
    alternative.usableMemGb ??
    alternative.requiredMemoryGb ??
    altReport?.hardware.memory?.int4Gb ??
    alternative.int4MemoryGb ??
    null;
  const altPrecisionTag = alternative.memoryPrecisionLabel ?? "Q4";
  const altContextTokens =
    altReport?.taxonomy.contextWindow?.tokens ?? alternative.maxContextTokens ?? null;
  const altLicenseName =
    altReport?.license.displayName ?? alternative.licenseName ?? "Unknown";
  const altGated = altReport?.gated ?? alternative.gated ?? false;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="compare-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="mxr-fade-in w-full max-w-2xl overflow-hidden rounded-xl border border-[var(--border-hover)] bg-[var(--bg-card)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-4 sm:px-6">
          <div>
            <span className="font-tech inline-block rounded-xs bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--accent-text)]">
              Side-by-Side Comparison
            </span>
            <h3
              id="compare-modal-title"
              className="mt-1.5 text-base font-bold tracking-tight text-[var(--text-primary)] sm:text-lg"
            >
              {currentReport.modelName} vs. {alternative.modelName}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close comparison"
            className="cursor-pointer rounded-md p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-card)] hover:text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Comparison Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-card)]">
                <th className="font-tech w-[28%] px-5 py-3 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Metric
                </th>
                <th className="w-[36%] px-4 py-3 font-bold text-[var(--text-primary)]">
                  <span className="block truncate">{currentReport.modelName}</span>
                  <span className="font-tech text-[10px] font-normal text-[var(--text-muted)]">
                    Active · {currentReport.author}
                  </span>
                </th>
                <th className="w-[36%] px-4 py-3 font-bold text-[var(--accent-text)]">
                  <span className="block truncate">{alternative.modelName}</span>
                  <span className="font-tech text-[10px] font-normal text-[var(--text-muted)]">
                    Alternative · {alternative.author}
                  </span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)] font-tech tabular-nums">
              {/* Parameters & Precision */}
              <tr className="bg-[var(--bg-card)]">
                <td className="px-5 py-3 text-xs font-medium text-[var(--text-secondary)]">
                  Parameters &amp; Precision
                </td>
                <td className="px-4 py-3 font-semibold text-[var(--text-primary)]">
                  {currentReport.hardware.parameterDisplay}
                  {currentReport.hardware.nativePrecision
                    ? ` · ${currentReport.hardware.nativePrecision}`
                    : ""}
                </td>
                <td className="px-4 py-3 font-semibold text-[var(--text-primary)]">
                  {altReport?.hardware.parameterDisplay ?? alternative.parameterDisplay}
                  {altPrecision ? ` · ${altPrecision}` : ""}
                </td>
              </tr>

              {/* Est. Memory (BF16 & Q4) */}
              <tr className="bg-[var(--bg-surface)]/45">
                <td className="px-5 py-3 text-xs font-medium text-[var(--text-secondary)]">
                  Est. Memory
                </td>
                <td className="px-4 py-3 text-[var(--text-primary)]">
                  <div>
                    <span className="font-semibold">
                      {fmtGb(currentReport.hardware.memory?.fp16Gb)}
                    </span>{" "}
                    <span className="text-[var(--text-muted)]">({currentFp16Label})</span>
                  </div>
                  {currentReport.hardware.memory?.int4Gb ? (
                    <div className="mt-0.5 text-xs">
                      <span className="font-semibold text-[var(--accent-text)]">
                        {fmtGb(currentReport.hardware.memory.int4Gb)}
                      </span>{" "}
                      <span className="text-[var(--text-muted)]">(Q4)</span>
                    </div>
                  ) : null}
                </td>
                <td className="px-4 py-3 text-[var(--text-primary)]">
                  <div>
                    <span className="font-semibold">{fmtGb(altFp16Gb)}</span>{" "}
                    <span className="text-[var(--text-muted)]">({altFp16Label})</span>
                  </div>
                  {altUsableMemGb ? (
                    <div className="mt-0.5 text-xs">
                      <span className="font-semibold text-[var(--accent-text)]">
                        {fmtGb(altUsableMemGb)}
                      </span>{" "}
                      <span className="text-[var(--text-muted)]">({altPrecisionTag})</span>
                    </div>
                  ) : null}
                </td>
              </tr>

              {/* Max Context Length */}
              <tr className="bg-[var(--bg-card)]">
                <td className="px-5 py-3 text-xs font-medium text-[var(--text-secondary)]">
                  Max Context
                </td>
                <td className="px-4 py-3 font-semibold text-[var(--text-primary)]">
                  {currentReport.taxonomy.contextWindow
                    ? `${currentReport.taxonomy.contextWindow.tokens.toLocaleString()} tokens`
                    : "Not specified"}
                </td>
                <td className="px-4 py-3 font-semibold text-[var(--text-primary)]">
                  {altContextTokens
                    ? `${altContextTokens.toLocaleString()} tokens`
                    : isLoadingDetails
                      ? "Checking…"
                      : "Not specified"}
                </td>
              </tr>

              {/* License & Gated */}
              <tr className="bg-[var(--bg-surface)]/45">
                <td className="px-5 py-3 text-xs font-medium text-[var(--text-secondary)]">
                  License &amp; Access
                </td>
                <td className="px-4 py-3">
                  <div className="font-semibold text-[var(--text-primary)]">
                    {currentReport.license.displayName}
                  </div>
                  {currentReport.gated ? (
                    <span className="mt-1 inline-flex items-center gap-1 rounded-xs bg-[var(--warn-soft)] px-1.5 py-0.5 text-[10px] font-semibold uppercase text-[var(--warn-text)]">
                      <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                      Gated · HF_TOKEN
                    </span>
                  ) : (
                    <span className="text-[11px] text-[var(--text-muted)]">
                      Open download
                    </span>
                  )}
                </td>
                <td className="px-4 py-3">
                  <div className="font-semibold text-[var(--text-primary)]">
                    {altLicenseName}
                  </div>
                  {altGated ? (
                    <span className="mt-1 inline-flex items-center gap-1 rounded-xs bg-[var(--warn-soft)] px-1.5 py-0.5 text-[10px] font-semibold uppercase text-[var(--warn-text)]">
                      <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                      Gated · HF_TOKEN
                    </span>
                  ) : (
                    <span className="text-[11px] text-[var(--text-muted)]">
                      Open download
                    </span>
                  )}
                </td>
              </tr>

              {/* Hardware Verdict (when user has configured hardware) */}
              {currentCompatibility && (
                <tr className="bg-[var(--bg-card)]">
                  <td className="px-5 py-3 text-xs font-medium text-[var(--text-secondary)]">
                    Your Hardware
                    <span className="mt-0.5 block text-[10px] text-[var(--text-muted)]">
                      {currentCompatibility.deviceName}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-block rounded-xs px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${formatOutcomePill(currentCompatibility.outcome)}`}
                    >
                      {currentCompatibility.outcomeLabel}
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    {altCompatibility ? (
                      <span
                        className={`inline-block rounded-xs px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${formatOutcomePill(altCompatibility.outcome)}`}
                      >
                        {altCompatibility.outcomeLabel}
                      </span>
                    ) : isLoadingDetails ? (
                      <span className="text-xs text-[var(--text-muted)]">
                        Evaluating…
                      </span>
                    ) : (
                      <span className="text-xs text-[var(--text-muted)]">
                        {alternative.laptopLabel}
                      </span>
                    )}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-3.5 sm:px-6">
          <button
            type="button"
            onClick={onClose}
            className="cursor-pointer rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3.5 py-1.5 text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
          >
            Close
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onSelectModel(alternative.repoId);
            }}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-md bg-[var(--accent)] px-4 py-1.5 text-xs font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
          >
            <span>Inspect {alternative.modelName}</span>
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
