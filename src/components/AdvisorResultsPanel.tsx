"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  ClipboardCheck,
  Columns2,
  Download,
  FileText,
  Heart,
  LayoutGrid,
  Lock,
  ShieldCheck,
  Table2,
  Terminal,
} from "lucide-react";
import {
  PERFORMANCE_UNAVAILABLE_TEXT,
  type MemoryCompatibilityClass,
  type VerificationStatus,
} from "@/core/sizing-engine";
import type {
  AdvisorComputeMode,
  AdvisorDataSensitivity,
  AdvisorDeploymentMode,
  AdvisorOriginFilter,
  AdvisorPriority,
  AdvisorRecommendation,
  AdvisorResponse,
  AdvisorTaskId,
} from "@/lib/advisor/advisor-engine";
import {
  buildItApprovalHtml,
  buildItApprovalMarkdown,
  buildSafeOfflineCommand,
  openPrintableReportHtml,
} from "@/lib/export-dossier";
import {
  MOBILE_ONE_BIT_POSSIBILITY,
  resolveMobileRuntimeRecommendation,
} from "@/lib/advisor/mobile-tiers";
import { buildHardwareInputFromAdvisor } from "@/lib/hardware-persistence";
import { buildComparePath, buildModelXRayPath } from "@/lib/shortlist-store";
import { XRayMemoryBar } from "./XRayMemoryBar";

function extractSpeedNote(summary: string): string | null {
  const match = /\((est\.\s*[^)]+)\)/i.exec(summary);
  return match ? match[1]! : null;
}

function formatCompactCount(value: number): string {
  return new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);
}

function getRankTag(idx: number): string {
  if (idx === 0) return "#1 Best Match";
  if (idx === 1) return "#2 Runner-Up";
  return `#${idx + 1} Alternative`;
}

function shortFormat(format: string): string {
  return format.replace(/^Safetensors\s*·\s*/i, "").trim();
}

function shortLicense(name: string): string {
  return name.replace(/\s+License\s*/i, " ").replace(/\s+/g, " ").trim();
}

function getHardwareCompatBadgeClass(cls: MemoryCompatibilityClass): string {
  switch (cls) {
    case "Comfortable":
      return "bg-[var(--accent-soft)] text-[var(--accent-text)]";
    case "Tight fit":
      return "bg-[#f5b72a]/15 text-[#f5b72a]";
    case "High risk":
      return "border border-[#f5b72a]/50 bg-[#f5b72a]/15 text-[#f5b72a]";
    case "Incompatible":
      return "bg-red-500/15 text-red-400";
    case "Unverified":
      return "bg-[var(--bg-surface)] text-[var(--text-muted)]";
  }
}

function getVerificationStatusBadgeClass(status: VerificationStatus): string {
  switch (status) {
    case "Verified":
      return "bg-[var(--accent-soft)] text-[var(--accent-text)]";
    case "Estimated":
      return "bg-sky-500/15 text-sky-400";
    case "Unverified":
    case "Unknown":
      return "bg-[#f5b72a]/15 text-[#f5b72a]";
    case "Incompatible":
      return "bg-red-500/15 text-red-400";
  }
}

function formatTaskFitBadgeLabel(
  fit: "ideal" | "capable" | "limited" | "unverified"
): string {
  switch (fit) {
    case "ideal":
      return "Ideal";
    case "capable":
      return "Capable";
    case "limited":
      return "Limited";
    case "unverified":
      return "Insufficient evidence";
  }
}

export interface AdvisorExplainContext {
  readonly task: AdvisorTaskId;
  readonly deploymentMode: AdvisorDeploymentMode;
  readonly computeMode: AdvisorComputeMode;
  readonly ramGb: number;
  readonly vramGb?: number | null;
  readonly mobileOs?: "ios" | "android";
  readonly dataSensitivity: AdvisorDataSensitivity;
  readonly priority: AdvisorPriority;
  readonly useCase?: string;
}

interface AdvisorResultsPanelProps {
  readonly result: AdvisorResponse;
  readonly computeMode: AdvisorComputeMode;
  readonly originFilter?: AdvisorOriginFilter;
  readonly onSwapToUsEu?: () => void;
  readonly advisorContext?: AdvisorExplainContext;
}

const EXPLAIN_SESSION_PREFIX = "mxr_advisor_explain_v1:";

export function AdvisorResultsPanel({
  result,
  computeMode,
  originFilter = "any",
  onSwapToUsEu,
  advisorContext,
}: AdvisorResultsPanelProps) {
  const recommendations = result.recommendations;
  const [selectedRepoId, setSelectedRepoId] = useState<string>(
    recommendations[0]?.repoId ?? ""
  );
  const [viewMode, setViewMode] = useState<"deck" | "table">("deck");
  const [mobileDetailsOpen, setMobileDetailsOpen] = useState(false);
  const [expandedTableRepo, setExpandedTableRepo] = useState<string | null>(
    null
  );
  const [copiedAction, setCopiedAction] = useState<
    "cmd" | "it" | "mobile-search" | null
  >(null);
  const [aiExplanations, setAiExplanations] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!advisorContext || recommendations.length === 0) return;

    const payload = {
      ...advisorContext,
      candidates: recommendations.slice(0, 3).map((rec, idx) => ({
        rank: idx + 1,
        repoId: rec.repoId,
        modelName: rec.modelName,
        author: rec.author,
        parameterDisplay: rec.parameterDisplay,
        requiredMemoryGb: rec.requiredMemoryGb,
        usableMemoryGb: rec.usableMemoryGb,
        totalMemoryGb: rec.totalSystemMemoryGb ?? null,
        estTokPerSec: rec.estTokPerSec,
        estTokPerSecRange: rec.estTokPerSecRange ?? null,
        speedDisplayText: rec.speedDisplayText ?? null,
        cpuPrefillWarning: rec.cpuPrefillWarning?.detail ?? null,
        precisionLabel: rec.evaluatedFormat.precisionLabel,
        licenseDisplayName: rec.licenseDisplayName,
        originLabel: rec.origin.label,
        compatibleBackends: [...rec.compatibleBackends],
        concurrencyWarning: rec.concurrencyWarning ?? null,
      })),
    };

    const storageKey = `${EXPLAIN_SESSION_PREFIX}${JSON.stringify([
      payload.task,
      payload.deploymentMode,
      payload.computeMode,
      payload.ramGb,
      payload.vramGb ?? null,
      payload.priority,
      payload.useCase ?? "",
      payload.candidates.map((c) => c.repoId),
    ])}`;

    try {
      const cached = window.sessionStorage.getItem(storageKey);
      if (cached) {
        const parsed = JSON.parse(cached) as Record<string, string>;
        if (parsed && Object.keys(parsed).length > 0) {
          setAiExplanations(parsed);
          return;
        }
      }
    } catch {
      // Ignore sessionStorage access issues
    }

    const controller = new AbortController();
    void (async () => {
      try {
        const res = await fetch("/api/advisor/explain", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify(payload),
        });
        if (!res.ok) return;
        const data = (await res.json()) as {
          explanations?: Record<string, string>;
        };
        if (
          data.explanations &&
          Object.keys(data.explanations).length > 0 &&
          !controller.signal.aborted
        ) {
          setAiExplanations(data.explanations);
          try {
            window.sessionStorage.setItem(
              storageKey,
              JSON.stringify(data.explanations)
            );
          } catch {
            // Ignore storage quota errors
          }
        }
      } catch {
        // Keep deterministic comparative fallback silently
      }
    })();

    return () => controller.abort();
  }, [advisorContext, recommendations]);

  const activePick: AdvisorRecommendation | null =
    recommendations.find((r) => r.repoId === selectedRepoId) ??
    recommendations[0] ??
    null;
  const activeIndex = activePick
    ? recommendations.findIndex((r) => r.repoId === activePick.repoId)
    : -1;

  const advisorHardwareInput = useMemo(
    () => buildHardwareInputFromAdvisor(advisorContext),
    [advisorContext]
  );

  const compareAllHref =
    recommendations.length >= 2
      ? buildComparePath(
          recommendations.map((r) => r.repoId),
          advisorHardwareInput
        )
      : null;

  const handleCopy = async (
    kind: "cmd" | "it" | "mobile-search",
    text: string
  ) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedAction(kind);
      window.setTimeout(() => {
        setCopiedAction((prev) => (prev === kind ? null : prev));
      }, 2200);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  return (
    <section
      aria-label="Advisor recommendations"
      className="mxr-fade-in space-y-5"
    >
      {/* Unified Results Toolbar: Active Spec Pills + View Switcher + /compare Bridge */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-y border-[var(--border-subtle)] py-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-tech mr-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--accent-text)]">
            {recommendations.length}{" "}
            {recommendations.length === 1 ? "Match" : "Matches"}
          </span>
          {result.appliedConstraints.map((constraint) => (
            <span
              key={constraint}
              className="font-tech rounded-xs bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]"
            >
              {constraint}
            </span>
          ))}
        </div>

        {recommendations.length > 1 && (
          <div className="flex shrink-0 items-center gap-2">
            <div
              role="tablist"
              aria-label="Results view mode"
              className="inline-flex rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "deck"}
                onClick={() => setViewMode("deck")}
                className={`font-tech inline-flex items-center gap-1.5 rounded-xs px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  viewMode === "deck"
                    ? "bg-[var(--bg-card)] text-[var(--accent-text)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                <LayoutGrid className="h-3 w-3" aria-hidden="true" />
                <span>Cards</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={viewMode === "table"}
                onClick={() => setViewMode("table")}
                className={`font-tech inline-flex items-center gap-1.5 rounded-xs px-2.5 py-1 text-[11px] font-medium transition-colors ${
                  viewMode === "table"
                    ? "bg-[var(--bg-card)] text-[var(--accent-text)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Table2 className="h-3 w-3" aria-hidden="true" />
                <span>Table</span>
              </button>
            </div>

            {compareAllHref && (
              <Link
                href={compareAllHref}
                className="font-tech inline-flex items-center gap-1.5 whitespace-nowrap rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--accent-text)]"
              >
                <Columns2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">
                  Compare all {recommendations.length}
                </span>
                <span className="sm:hidden">Compare</span>
                <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
              </Link>
            )}
          </div>
        )}
      </div>

      {/* Soft Validation Advisories */}
      {result.validationWarnings && result.validationWarnings.length > 0 && (
        <div className="space-y-1.5 rounded-sm border border-[#f5b72a]/35 bg-[#f5b72a]/8 px-4 py-3">
          {result.validationWarnings.map((warn) => (
            <p
              key={warn}
              className="flex items-start gap-2 text-xs text-[#f5b72a]"
            >
              <AlertTriangle
                className="mt-0.5 h-3.5 w-3.5 shrink-0"
                aria-hidden="true"
              />
              <span>{warn}</span>
            </p>
          ))}
        </div>
      )}

      {/* Empty State */}
      {!activePick ? (
        <div className="space-y-4 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 sm:p-8">
          <p className="font-tech text-[11px] font-medium uppercase tracking-[0.12em] text-[#f5b72a]">
            Zero Qualified Candidates
          </p>
          <h2 className="mt-2 text-xl font-semibold tracking-tight text-[var(--text-primary)] sm:text-2xl">
            No verified compatible models matched these constraints
          </h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[var(--text-secondary)]">
            {result.emptyReason}
          </p>
          {result.rejectedCandidates && result.rejectedCandidates.length > 0 && (
            <div className="mt-4 space-y-2 border-t border-[var(--border-subtle)] pt-4">
              <p className="font-tech text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-muted)]">
                Evaluated &amp; Disqualified Candidates ({result.rejectedCandidates.length})
              </p>
              <ul className="space-y-2 text-xs text-[var(--text-secondary)]">
                {result.rejectedCandidates.slice(0, 8).map((rej) => (
                  <li
                    key={rej.repoId}
                    className="rounded-xs border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2"
                  >
                    <span className="font-semibold text-[var(--text-primary)]">
                      {rej.repoId}
                    </span>{" "}
                    <span className="font-tech text-[10px] uppercase text-[#f5b72a]">
                      [{rej.stage}]
                    </span>
                    <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                      {rej.reasons.join(" · ")}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : viewMode === "deck" ? (
        /* ==============================================================
           UNIFIED WORKSPACE: 3-CARD CANDIDATE DECK + ATTACHED LIVE INSPECTOR
           ============================================================== */
        <div className="overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)]">
          {/* Layer 1: Equal-Footprint Full-Card Clickable Recommendations (Opens Hugging Face Model Page) */}
          <div
            aria-label="Matched model candidates"
            className={`grid grid-cols-1 gap-px border-b border-[var(--border-subtle)] bg-[var(--border-subtle)] ${
              recommendations.length === 2
                ? "md:grid-cols-2"
                : recommendations.length >= 3
                  ? "md:grid-cols-3"
                  : ""
            }`}
          >
            {recommendations.map((rec, idx) => {
              const isSelected = rec.repoId === activePick.repoId;
              const isWinner = idx === 0;
              const stage4 = rec.compatibility?.stage4Memory ?? null;
              const stage5 = rec.compatibility?.stage5Performance ?? null;
              const stage2 = rec.compatibility?.stage2Runtime ?? null;
              const memClass: MemoryCompatibilityClass | null =
                stage4?.classification ?? null;
              const perfAvailable =
                stage5 !== null
                  ? stage5.kind !== "unknown"
                  : rec.estTokPerSecRange != null;
              const perfDisplay =
                stage5?.displayText ??
                (rec.speedDisplayText ??
                  (perfAvailable ? extractSpeedNote(rec.hardwareSummary) : PERFORMANCE_UNAVAILABLE_TEXT));
              const perfBadge =
                stage5?.badgeLabel ?? (perfAvailable ? "Estimated" : "Not available");
              const primaryBackend =
                stage2?.recommendedBackend ??
                rec.compatibleBackends[0] ??
                "Hosted API";

              return (
                <a
                  key={rec.repoId}
                  href={rec.hubUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={`Open ${rec.repoId} model page (${getRankTag(idx)})`}
                  className={`group flex min-w-0 cursor-pointer flex-col justify-between p-4 text-left touch-manipulation transition-all duration-150 hover:bg-[var(--bg-surface)] hover:ring-1 hover:ring-inset hover:ring-[var(--accent-border)] focus:z-10 focus:outline-none focus:ring-2 focus:ring-inset focus:ring-[var(--accent)] active:scale-[0.988] active:bg-[var(--bg-surface)] sm:p-5 ${
                    isSelected
                      ? "bg-[var(--bg-surface)] ring-1 ring-inset ring-[var(--accent-border)]"
                      : "bg-[var(--bg-card)]"
                  }`}
                >
                  <div className="min-w-0 space-y-3">
                    {/* Rank + Hardware Compatibility Badge + Origin + Size + HF Arrow */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span
                          className={`font-tech rounded-xs px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                            isWinner
                              ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                              : isSelected
                                ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                                : "bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                          }`}
                        >
                          {getRankTag(idx)}
                        </span>
                        {memClass && (
                          <span
                            className={`font-tech rounded-xs px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${getHardwareCompatBadgeClass(memClass)}`}
                          >
                            {memClass === "Comfortable" ? "Compatible" : memClass}
                          </span>
                        )}
                        {rec.slotRole && (
                          <span className="font-tech hidden truncate rounded-xs bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)] sm:inline-block">
                            {rec.slotRole}
                          </span>
                        )}
                        {rec.origin.code !== "UNKNOWN" && (
                          <span className="font-tech rounded-xs bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-muted)]">
                            {rec.origin.code}
                          </span>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <span className="font-tech text-[11px] font-medium tabular-nums text-[var(--text-muted)]">
                          {rec.parameterDisplay}
                        </span>
                        <ArrowUpRight
                          className="h-3.5 w-3.5 text-[var(--text-muted)] transition-transform duration-150 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[var(--accent-text)]"
                          aria-hidden="true"
                        />
                      </div>
                    </div>

                    {/* Model Identity */}
                    <div className="min-w-0">
                      <h3 className="truncate text-base font-semibold tracking-tight text-[var(--text-primary)] transition-colors group-hover:text-[var(--accent-text)] sm:text-lg">
                        {rec.modelName}
                      </h3>
                      <p className="font-tech mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 truncate text-[11px] text-[var(--text-muted)]">
                        <span className="truncate">{rec.author}</span>
                        <span className="inline-flex items-center gap-1 opacity-85">
                          <Download className="h-3 w-3 text-[var(--accent)]" aria-hidden="true" />
                          <span>{formatCompactCount(rec.downloads30d)}</span>
                        </span>
                        {rec.likes > 0 && (
                          <span className="inline-flex items-center gap-1 opacity-85">
                            <Heart className="h-3 w-3 fill-[var(--accent)] text-[var(--accent)]" aria-hidden="true" />
                            <span>{formatCompactCount(rec.likes)}</span>
                          </span>
                        )}
                      </p>
                    </div>

                    {/* Performance Evidence + Transparent Memory Allocation */}
                    <div className="space-y-1.5 pt-0.5">
                      {rec.deploymentMethod !== "Hosted Inference API" && (
                        <div className="flex flex-wrap items-baseline justify-between gap-1.5">
                          <span className="font-tech rounded-xs bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">
                            Speed: {perfBadge}
                          </span>
                          <span
                            className={`font-tech text-[10px] tabular-nums ${
                              perfAvailable
                                ? "text-[var(--accent-text)]"
                                : "text-[var(--text-muted)]"
                            }`}
                          >
                            {perfDisplay}
                          </span>
                        </div>
                      )}

                      {rec.requiredMemoryGb !== null &&
                      rec.usableMemoryGb !== null ? (
                        <>
                          <XRayMemoryBar
                            installedTotal={
                              rec.totalSystemMemoryGb ?? rec.usableMemoryGb
                            }
                            osReserved={Math.max(
                              0,
                              Math.round(
                                ((rec.totalSystemMemoryGb ??
                                  rec.usableMemoryGb) -
                                  rec.usableMemoryGb) *
                                  100
                              ) / 100
                            )}
                            weights={
                              stage4?.weightMemoryGb.value ??
                              rec.weightsMemoryGb ??
                              rec.evaluatedFormat.weightsGb
                            }
                            kvCache={
                              rec.kvAndOverheadGb ??
                              Math.max(
                                0,
                                Math.round(
                                  (rec.requiredMemoryGb -
                                    rec.evaluatedFormat.weightsGb) *
                                    100
                                ) / 100
                              )
                            }
                            unit="GB"
                            compact
                          />
                          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-[11px]">
                            <span
                              className={`truncate ${
                                rec.concurrencyWarning ||
                                rec.cpuPrefillWarning ||
                                memClass === "High risk"
                                  ? "text-[#f5b72a]"
                                  : "text-[var(--text-secondary)]"
                              }`}
                            >
                              {rec.cpuPrefillWarning
                                ? rec.cpuPrefillWarning.badgeLabel
                                : rec.plainEnglish.headroomLabel ??
                                  memClass ??
                                  "Evaluated"}
                            </span>
                            <span className="font-tech shrink-0 tabular-nums text-[var(--text-muted)]">
                              Runtime RAM: {rec.requiredMemoryGb} GB / {rec.usableMemoryGb} GB usable (
                              {rec.totalSystemMemoryGb ?? rec.usableMemoryGb} GB total)
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-x-2 text-[10px] font-tech text-[var(--text-muted)]">
                            <span>
                              File size: {rec.diskSpaceGb !== null ? `~${rec.diskSpaceGb} GB` : "Unknown"}
                            </span>
                            <span>
                              Ctx assumed: {(stage4?.contextTokensAssumed ?? 4096).toLocaleString("en-US")} tok
                            </span>
                          </div>
                        </>
                      ) : (
                        <p className="font-tech text-xs text-[var(--text-secondary)]">
                          Remote Serverless API
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Aligned Micro-Spec Footer: Runtime + Format + License */}
                  <dl className="mt-4 flex items-end justify-between gap-3 border-t border-[var(--border-subtle)] pt-3 font-tech text-[11px]">
                    <div className="min-w-0 text-left">
                      <dt className="text-[9px] uppercase tracking-wider text-[var(--text-muted)]">
                        Runtime &amp; Format
                      </dt>
                      <dd
                        title={
                          rec.evaluatedFormat.requiresQuantization
                            ? `Evaluated at ${rec.evaluatedFormat.precisionLabel} from ${rec.evaluatedFormat.repoNativeFormat} repo`
                            : rec.evaluatedFormat.precisionLabel
                        }
                        className="mt-0.5 font-medium text-[var(--text-primary)]"
                      >
                        <span className="block truncate">
                          {primaryBackend} · {rec.evaluatedFormat.precisionLabel}
                        </span>
                        <span className="block truncate text-[10px] font-normal text-[var(--text-muted)]">
                          {stage2?.overallStatus ?? "Evaluated"} ·{" "}
                          {rec.zeroInternetReady ? "Offline ready" : rec.deploymentMethod}
                        </span>
                      </dd>
                    </div>
                    <div className="min-w-0 text-right">
                      <dt className="text-[9px] uppercase tracking-wider text-[var(--text-muted)]">
                        License
                      </dt>
                      <dd className="mt-0.5 truncate font-medium text-[var(--text-primary)]">
                        {shortLicense(rec.licenseDisplayName)}
                      </dd>
                    </div>
                  </dl>

                  <div className="mt-3 flex items-center justify-between gap-2 border-t border-[var(--border-subtle)]/70 pt-2.5 font-tech text-[10px]">
                    <span className="text-[var(--text-muted)] group-hover:text-[var(--accent-text)]">
                      Open Model Page
                    </span>
                    <span className="inline-flex items-center gap-1 font-semibold text-[var(--accent-text)]">
                      <span>Model Card</span>
                      <ArrowUpRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                    </span>
                  </div>
                </a>
              );
            })}
          </div>

          {/* Layer 2: Live Deep-Dive Inspector (With Dedicated Candidate Tabs + Responsive Actions) */}
          <article
            aria-label={`Deep-dive details for ${activePick.modelName}`}
            className="divide-y divide-[var(--border-subtle)]"
          >
            {recommendations.length > 1 && (
              <div className="flex flex-wrap items-center justify-between gap-2 bg-[var(--bg-surface)]/50 px-4 py-2.5 sm:px-6">
                <span className="font-tech text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--text-muted)]">
                  Hardware Deep-Dive Inspector
                </span>
                <div
                  role="tablist"
                  aria-label="Inspect recommended candidate"
                  className="flex flex-wrap items-center gap-1.5"
                >
                  {recommendations.map((rec, idx) => {
                    const activeTab = rec.repoId === activePick.repoId;
                    return (
                      <button
                        key={rec.repoId}
                        type="button"
                        role="tab"
                        aria-selected={activeTab}
                        onClick={() => {
                          setSelectedRepoId(rec.repoId);
                          setMobileDetailsOpen(false);
                          setCopiedAction(null);
                        }}
                        className={`font-tech min-h-[32px] rounded-xs border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                          activeTab
                            ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        #{idx + 1} {rec.modelName}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Inspector Header + Responsive Action Buttons */}
            <div className="flex flex-col justify-between gap-4 p-4 lg:flex-row lg:items-start sm:p-6">
              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-1.5 font-tech text-[10px] uppercase tracking-[0.12em]">
                  <span className="text-[var(--accent-text)]">
                    Inspecting {getRankTag(activeIndex)}
                  </span>
                  {activePick.zeroInternetReady &&
                  !/offline/i.test(activePick.deploymentMethod) ? (
                    <span
                      title="Works completely offline after download (no internet connection required)"
                      className="inline-flex items-center gap-1 rounded-xs bg-[var(--accent-soft)] px-1.5 py-0.5 font-medium text-[var(--accent-text)]"
                    >
                      <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                      Runs Offline
                    </span>
                  ) : null}
                  <span className="inline-flex items-center gap-1 rounded-xs bg-[var(--accent-soft)] px-1.5 py-0.5 font-medium text-[var(--accent-text)]">
                    {activePick.zeroInternetReady && (
                      <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                    )}
                    {activePick.deploymentMethod}
                  </span>
                  {activePick.cpuPrefillWarning && (
                    <span className="inline-flex items-center gap-1 rounded-xs border border-[#f5b72a]/45 bg-[#f5b72a]/12 px-1.5 py-0.5 font-semibold text-[#f5b72a]">
                      <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                      {activePick.cpuPrefillWarning.badgeLabel}
                    </span>
                  )}
                </div>
                <h2 className="break-words [overflow-wrap:anywhere] text-xl font-semibold tracking-tight text-[var(--text-primary)] sm:text-2xl">
                  {activePick.modelName}
                </h2>
                {activePick.cpuPrefillWarning && (
                  <p className="flex items-start gap-2 rounded-xs border border-[#f5b72a]/35 bg-[#f5b72a]/10 px-3 py-1.5 text-xs text-[#f5b72a]">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{activePick.cpuPrefillWarning.detail}</span>
                  </p>
                )}
                {activePick.concurrencyWarning && (
                  <p className="flex items-start gap-2 rounded-xs border border-[#f5b72a]/35 bg-[#f5b72a]/10 px-3 py-1.5 text-xs text-[#f5b72a]">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{activePick.concurrencyWarning}</span>
                  </p>
                )}
                <p className="max-w-3xl text-sm leading-relaxed text-[var(--text-secondary)]">
                  {aiExplanations[activePick.repoId] ?? activePick.whySelected}
                </p>
                {activePick.taskSuitability &&
                  activePick.taskSuitability.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-1 font-tech text-[10px]">
                      {activePick.taskSuitability.map((item) => (
                        <span
                          key={item.task}
                          className={`rounded-xs px-2 py-0.5 font-medium ${
                            item.fit === "ideal"
                              ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                              : item.fit === "unverified"
                                ? "bg-[#f5b72a]/15 text-[#f5b72a]"
                                : "bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                          }`}
                        >
                          {item.task} ({formatTaskFitBadgeLabel(item.fit)})
                        </span>
                      ))}
                    </div>
                  )}
              </div>

              {/* Action Bar: Responsive 2-Col Grid on Mobile, Flex Row on Desktop */}
              <div className="grid w-full grid-cols-1 gap-2 sm:flex sm:w-auto sm:shrink-0 sm:flex-wrap sm:items-center">
                <Link
                  href={buildModelXRayPath(activePick.repoId, advisorHardwareInput)}
                  className="font-tech inline-flex min-h-[40px] items-center justify-center gap-1.5 whitespace-nowrap rounded-sm bg-[var(--accent)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
                >
                  <span>Open X-Ray</span>
                  <ArrowUpRight
                    className="h-3.5 w-3.5 shrink-0 stroke-[2.25]"
                    aria-hidden="true"
                  />
                </Link>

                {computeMode !== "mobile-edge" &&
                  activePick.deploymentMethod !== "Hosted Inference API" && (
                  <button
                    type="button"
                    onClick={() =>
                      void handleCopy(
                        "cmd",
                        buildSafeOfflineCommand(activePick)
                      )
                    }
                    className="font-tech inline-flex items-center gap-1.5 whitespace-nowrap rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--accent-text)]"
                  >
                    {copiedAction === "cmd" ? (
                      <Check
                        className="h-3.5 w-3.5 text-[var(--accent-text)]"
                        aria-hidden="true"
                      />
                    ) : (
                      <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>
                      {copiedAction === "cmd"
                        ? "Offline Cmd Copied"
                        : "Copy Safe Offline Cmd"}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    const xrayUrl =
                      typeof window !== "undefined"
                        ? new URL(
                            buildModelXRayPath(activePick.repoId, advisorHardwareInput),
                            window.location.origin
                          ).toString()
                        : undefined;
                    void handleCopy(
                      "it",
                      buildItApprovalMarkdown(activePick, {
                        appliedConstraints: result.appliedConstraints,
                        rankLabel: getRankTag(activeIndex),
                        xrayUrl,
                      })
                    );
                  }}
                  title="Copy structured Markdown Engineering & IT Approval Brief (with memory budget, security audit, trade-offs & offline runbook)"
                  className="font-tech inline-flex items-center gap-1.5 whitespace-nowrap rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--accent-text)]"
                >
                  {copiedAction === "it" ? (
                    <Check
                      className="h-3.5 w-3.5 text-[var(--accent-text)]"
                      aria-hidden="true"
                    />
                  ) : (
                    <ClipboardCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>
                    {copiedAction === "it"
                      ? "IT Brief Copied"
                      : "Copy IT Brief (MD)"}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const xrayUrl =
                      typeof window !== "undefined"
                        ? new URL(
                            buildModelXRayPath(activePick.repoId, advisorHardwareInput),
                            window.location.origin
                          ).toString()
                        : undefined;
                    openPrintableReportHtml(
                      buildItApprovalHtml(activePick, {
                        result,
                        computeMode,
                        rankLabel: getRankTag(activeIndex),
                        xrayUrl,
                      })
                    );
                  }}
                  title="Open formatted Engineering & IT Approval Dossier (Print or Save as PDF)"
                  className="font-tech inline-flex items-center gap-1.5 whitespace-nowrap rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--accent-text)]"
                >
                  <FileText className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                  <span>Export PDF Brief</span>
                </button>
              </div>
            </div>

            {/* Full X-Ray Memory Allocation Map + Plain-English Impact Strip */}
            {activePick.requiredMemoryGb !== null &&
              activePick.usableMemoryGb !== null &&
              activePick.totalSystemMemoryGb !== null && (
                <div className="space-y-4 bg-[var(--bg-surface)]/45 p-5 sm:p-6">
                  <div>
                    <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-2 text-xs">
                      <span className="font-tech text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--text-muted)]">
                        Memory Allocation Map
                      </span>
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-tech text-xs tabular-nums text-[var(--text-secondary)]">
                        <span>
                          <strong className="font-semibold text-[var(--text-primary)]">
                            {activePick.requiredMemoryGb} GB est. runtime RAM
                          </strong>{" "}
                          of {activePick.usableMemoryGb} GB usable (
                          {activePick.totalSystemMemoryGb} GB total ·{" "}
                          {activePick.evaluatedFormat.precisionLabel})
                        </span>
                        {activePick.compatibility?.stage5Performance.kind !==
                          "unknown" &&
                          activePick.speedDisplayText && (
                            <span
                              title={
                                activePick.speedFormulaText ??
                                activePick.compatibility?.stage5Performance
                                  .methodNote ??
                                "Documented performance evidence"
                              }
                              className="cursor-help border-b border-dotted border-[var(--accent-border)] text-[var(--accent-text)]"
                            >
                              {activePick.speedDisplayText}
                            </span>
                          )}
                        {activePick.compatibility?.stage5Performance.kind ===
                          "unknown" && (
                          <span className="text-[var(--text-muted)]">
                            {PERFORMANCE_UNAVAILABLE_TEXT}
                          </span>
                        )}
                        {activePick.safeContextTokens !== null && (
                          <span>
                            ~{Math.round(activePick.safeContextTokens / 1000)}k
                            max ctx
                          </span>
                        )}
                      </div>
                    </div>
                    <XRayMemoryBar
                      installedTotal={activePick.totalSystemMemoryGb}
                      osReserved={Math.max(
                        0,
                        Math.round(
                          (activePick.totalSystemMemoryGb -
                            activePick.usableMemoryGb) *
                            100
                        ) / 100
                      )}
                      weights={
                        activePick.compatibility?.stage4Memory.weightMemoryGb
                          .value ??
                        activePick.weightsMemoryGb ??
                        activePick.evaluatedFormat.weightsGb
                      }
                      kvCache={
                        activePick.kvAndOverheadGb ??
                        Math.max(
                          0,
                          Math.round(
                            (activePick.requiredMemoryGb -
                              (activePick.weightsMemoryGb ??
                                activePick.evaluatedFormat.weightsGb)) *
                              100
                          ) / 100
                        )
                      }
                      unit="GB"
                      osLabel={
                        computeMode === "mobile-edge"
                          ? "Phone OS & safety reserve"
                          : computeMode === "apple-silicon"
                            ? "macOS & apps"
                            : computeMode === "cpu-only" &&
                                activePick.deploymentMethod ===
                                  "Private Cloud Self-Hosted"
                              ? "Headless Linux"
                              : "OS/driver reserve"
                      }
                      kvLabel="KV, compute & runtime"
                    />
                  </div>

                  {computeMode === "mobile-edge" &&
                    activePick.deploymentMethod !== "Hosted Inference API" && (() => {
                      const mRec = resolveMobileRuntimeRecommendation(
                        activePick.repoId,
                        activePick.evaluatedFormat.precisionLabel,
                        advisorContext?.mobileOs
                      );
                      return (
                        <div className="space-y-3 text-xs">
                          {/* Primary Hairline 3-Step Phone Guide */}
                          <div className="overflow-hidden rounded-sm border border-[var(--accent-border)]/45 bg-[var(--bg-card)]">
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--accent-soft)]/45 px-3.5 py-2">
                              <span className="font-tech text-[10px] font-bold uppercase tracking-[0.1em] text-[var(--accent-text)]">
                                Phone Setup · {mRec.formatTag}
                              </span>
                              <span className="font-tech text-[10px] text-[var(--text-secondary)]">
                                ~{activePick.diskSpaceGb ?? activePick.evaluatedFormat.weightsGb} GB · Offline Ready
                              </span>
                            </div>

                            <ol className="grid grid-cols-1 gap-px bg-[var(--border-subtle)] sm:grid-cols-3">
                              <li className="bg-[var(--bg-card)] p-3.5">
                                <p className="font-tech text-[10px] font-semibold text-[var(--accent-text)]">
                                  1. Install App
                                </p>
                                <p className="mt-1 font-semibold text-[var(--text-primary)]">
                                  {mRec.appLabel}
                                </p>
                                <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                                  {mRec.storeHint}
                                </p>
                                <div className="mt-2 flex flex-wrap gap-2.5">
                                  <a
                                    href={mRec.appUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="font-tech inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-text)] hover:underline"
                                  >
                                    <span>GitHub / Releases</span>
                                    <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                                  </a>
                                  {mRec.secondaryAppLabel && mRec.secondaryAppUrl && (
                                    <a
                                      href={mRec.secondaryAppUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="font-tech inline-flex items-center gap-1 text-[11px] text-[var(--text-secondary)] hover:underline"
                                    >
                                      <span>or {mRec.secondaryAppLabel}</span>
                                      <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                                    </a>
                                  )}
                                </div>
                              </li>

                              <li className="bg-[var(--bg-card)] p-3.5">
                                <p className="font-tech text-[10px] font-semibold text-[var(--accent-text)]">
                                  2. Pick Exact Version ({mRec.exactQuantTag})
                                </p>
                                <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
                                  Search inside the app, or grab the <code className="font-tech text-[var(--text-primary)]">.gguf</code> file directly:
                                </p>
                                <div className="mt-2 flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void handleCopy("mobile-search", mRec.searchHint)
                                    }
                                    className="font-tech inline-flex items-center gap-1 rounded-xs border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-primary)] hover:border-[var(--accent-border)] hover:text-[var(--accent-text)]"
                                  >
                                    {copiedAction === "mobile-search" ? (
                                      <>
                                        <Check className="h-3 w-3 text-[var(--accent-text)]" aria-hidden="true" />
                                        <span>Copied</span>
                                      </>
                                    ) : (
                                      <span>Copy &ldquo;{mRec.searchHint}&rdquo;</span>
                                    )}
                                  </button>
                                  <a
                                    href={activePick.filesUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="font-tech inline-flex items-center gap-1 text-[11px] text-[var(--accent-text)] hover:underline"
                                  >
                                    <span>Model Files</span>
                                    <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                                  </a>
                                </div>
                              </li>

                              <li className="bg-[var(--bg-card)] p-3.5">
                                <p className="font-tech text-[10px] font-semibold text-[var(--accent-text)]">
                                  3. Download &amp; Run Offline
                                </p>
                                <p className="mt-1 font-semibold text-[var(--text-primary)]">
                                  ~{activePick.diskSpaceGb ?? activePick.evaluatedFormat.weightsGb} GB on Wi-Fi
                                </p>
                                <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                                  {mRec.downloadTip}
                                </p>
                              </li>
                            </ol>
                          </div>

                          {/* UI-Guideline Hairline Card: Optional 1-Bit Android Setup */}
                          {!mRec.formatTag.includes("1.58-bit") && (
                            <details className="group overflow-hidden rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-card)]">
                              <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 transition-colors hover:bg-[var(--bg-surface)]/70">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-tech rounded-xs bg-[var(--accent-soft)] px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[var(--accent-text)]">
                                    1-Bit / Advanced
                                  </span>
                                  <span className="font-semibold text-[var(--text-primary)]">
                                    {MOBILE_ONE_BIT_POSSIBILITY.title}
                                  </span>
                                </div>
                                <div className="flex items-center gap-2">
                                  <span className="font-tech text-[10px] text-[var(--text-muted)]">
                                    {MOBILE_ONE_BIT_POSSIBILITY.subtitle}
                                  </span>
                                  <ChevronDown
                                    className="h-3.5 w-3.5 text-[var(--text-muted)] transition-transform group-open:rotate-180"
                                    aria-hidden="true"
                                  />
                                </div>
                              </summary>

                              <div className="space-y-3 border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/40 p-3.5">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <p className="text-[11px] text-[var(--text-secondary)]">
                                    {MOBILE_ONE_BIT_POSSIBILITY.note}
                                  </p>
                                  <a
                                    href={MOBILE_ONE_BIT_POSSIBILITY.repoUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="font-tech inline-flex shrink-0 items-center gap-1 text-[11px] font-medium text-[var(--accent-text)] hover:underline"
                                  >
                                    <span>{MOBILE_ONE_BIT_POSSIBILITY.repoLabel}</span>
                                    <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                                  </a>
                                </div>

                                <ol className="grid grid-cols-1 gap-px overflow-hidden rounded-sm border border-[var(--border-subtle)] bg-[var(--border-subtle)] sm:grid-cols-3">
                                  {MOBILE_ONE_BIT_POSSIBILITY.steps.map((s) => (
                                    <li key={s.step} className="bg-[var(--bg-card)] p-3">
                                      <p className="font-tech text-[10px] font-semibold text-[var(--accent-text)]">
                                        {s.step} · {s.title}
                                      </p>
                                      <p className="mt-1 text-[11px] leading-snug text-[var(--text-secondary)]">
                                        {s.detail}
                                      </p>
                                    </li>
                                  ))}
                                </ol>
                              </div>
                            </details>
                          )}
                        </div>
                      );
                    })()}

                  {/* Plain-English Translation Strip (Evidence-First, Zero Fabricated tok/s) */}
                  <dl className="grid grid-cols-1 gap-px overflow-hidden rounded-sm border border-[var(--border-subtle)] bg-[var(--border-subtle)] sm:grid-cols-3">
                    <div className="bg-[var(--bg-card)] px-4 py-3">
                      <dt className="font-tech text-[9px] uppercase tracking-wider text-[var(--text-muted)]">
                        Performance Evidence
                      </dt>
                      <dd className="mt-1 text-xs font-semibold text-[var(--text-primary)]">
                        {activePick.compatibility?.stage5Performance
                          .badgeLabel ??
                          activePick.plainEnglish.speedLabel ??
                          "Not available"}
                      </dd>
                      <dd className="font-tech mt-0.5 text-[10px] text-[var(--text-muted)]">
                        {activePick.compatibility?.stage5Performance
                          .displayText ??
                          activePick.speedDisplayText ??
                          PERFORMANCE_UNAVAILABLE_TEXT}
                      </dd>
                    </div>
                    <div className="bg-[var(--bg-card)] px-4 py-3">
                      <dt className="font-tech text-[9px] uppercase tracking-wider text-[var(--text-muted)]">
                        Context Assumed
                      </dt>
                      <dd className="mt-1 text-xs font-semibold text-[var(--text-primary)]">
                        {(
                          activePick.compatibility?.stage4Memory
                            .contextTokensAssumed ?? 4096
                        ).toLocaleString("en-US")}{" "}
                        tokens (
                        {(
                          activePick.compatibility?.stage4Memory
                            .kvPrecisionAssumed ?? "fp16"
                        ).toUpperCase()}{" "}
                        KV)
                      </dd>
                      {activePick.plainEnglish.contextLabel && (
                        <dd className="font-tech mt-0.5 text-[10px] text-[var(--text-muted)]">
                          {activePick.plainEnglish.contextLabel}
                        </dd>
                      )}
                    </div>
                    <div className="bg-[var(--bg-card)] px-4 py-3">
                      <dt className="font-tech text-[9px] uppercase tracking-wider text-[var(--text-muted)]">
                        Hardware Compatibility
                      </dt>
                      <dd className="mt-1 text-xs font-semibold text-[var(--text-primary)]">
                        {activePick.compatibility?.stage4Memory
                          .classification ??
                          activePick.plainEnglish.headroomLabel ??
                          "Evaluated"}
                      </dd>
                      <dd className="font-tech mt-0.5 text-[10px] tabular-nums text-[var(--text-muted)]">
                        {activePick.compatibility?.stage4Memory
                          .remainingHeadroomGb !== null &&
                        activePick.compatibility?.stage4Memory
                          .remainingHeadroomGb !== undefined
                          ? `${activePick.compatibility.stage4Memory.remainingHeadroomGb} GB free of ${activePick.usableMemoryGb} GB usable`
                          : `${Math.max(
                              0,
                              Math.round(
                                (activePick.usableMemoryGb -
                                  activePick.requiredMemoryGb) *
                                  100
                              ) / 100
                            )} GB free after load`}
                      </dd>
                    </div>
                  </dl>

                  {/* Traceable Hardware Deep-Dive Technical Breakdown (SSOT from compatibility pipeline) */}
                  {activePick.compatibility && (
                    <div className="overflow-hidden rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-card)]">
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 px-4 py-2">
                        <span className="font-tech text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--accent-text)]">
                          Technical Compatibility &amp; Memory Breakdown (Single Source of Truth)
                        </span>
                        <span className="font-tech text-[10px] text-[var(--text-muted)]">
                          File size vs. Runtime RAM separated · Every value traceable
                        </span>
                      </div>
                      <dl className="grid grid-cols-1 gap-px bg-[var(--border-subtle)] sm:grid-cols-2 lg:grid-cols-4">
                        <div className="bg-[var(--bg-card)] p-3">
                          <dt className="font-tech text-[9px] uppercase tracking-wider text-[var(--text-muted)]">
                            Architecture &amp; Params
                          </dt>
                          <dd className="mt-1 text-xs font-semibold text-[var(--text-primary)]">
                            {activePick.compatibility.stage2Runtime.architecture ??
                              "Unlisted in metadata"}
                          </dd>
                          <dd className="font-tech mt-0.5 text-[10px] text-[var(--text-muted)]">
                            {activePick.parameterDisplay} ·{" "}
                            {activePick.compatibility.stage2Runtime.modelFormat}
                          </dd>
                        </div>

                        <div className="bg-[var(--bg-card)] p-3">
                          <dt className="font-tech text-[9px] uppercase tracking-wider text-[var(--text-muted)]">
                            Format &amp; Quantization
                          </dt>
                          <dd className="mt-1 text-xs font-semibold text-[var(--text-primary)]">
                            {activePick.compatibility.stage2Runtime.quantizationFormat}
                          </dd>
                          <dd className="font-tech mt-0.5 text-[10px] text-[var(--text-muted)]">
                            Backend:{" "}
                            {activePick.compatibility.stage2Runtime
                              .recommendedBackend ?? "None"}
                            {" ("}
                            {activePick.compatibility.stage2Runtime.overallStatus}
                            {")"}
                          </dd>
                        </div>

                        <div className="bg-[var(--bg-card)] p-3">
                          <dt className="flex items-center justify-between gap-1 font-tech text-[9px] uppercase tracking-wider text-[var(--text-muted)]">
                            <span>Download / File Size</span>
                            <span
                              className={`rounded-xs px-1 py-0.5 text-[8px] ${getVerificationStatusBadgeClass(
                                activePick.compatibility.stage4Memory
                                  .modelFileSizeGb.status
                              )}`}
                            >
                              {
                                activePick.compatibility.stage4Memory
                                  .modelFileSizeGb.status
                              }
                            </span>
                          </dt>
                          <dd className="mt-1 font-tech text-xs font-semibold tabular-nums text-[var(--text-primary)]">
                            {activePick.compatibility.stage4Memory
                              .modelFileSizeGb.value !== null
                              ? `${activePick.compatibility.stage4Memory.modelFileSizeGb.value} GB`
                              : "Unknown"}
                          </dd>
                          <dd className="mt-0.5 text-[10px] text-[var(--text-muted)]">
                            {
                              activePick.compatibility.stage4Memory
                                .modelFileSizeGb.source
                            }
                          </dd>
                        </div>

                        <div className="bg-[var(--bg-card)] p-3">
                          <dt className="flex items-center justify-between gap-1 font-tech text-[9px] uppercase tracking-wider text-[var(--text-muted)]">
                            <span>Total Inference RAM</span>
                            <span
                              className={`rounded-xs px-1 py-0.5 text-[8px] ${getHardwareCompatBadgeClass(
                                activePick.compatibility.stage4Memory
                                  .classification
                              )}`}
                            >
                              {
                                activePick.compatibility.stage4Memory
                                  .classification
                              }
                            </span>
                          </dt>
                          <dd className="mt-1 font-tech text-xs font-semibold tabular-nums text-[var(--text-primary)]">
                            {activePick.compatibility.stage4Memory
                              .totalInferenceMemoryGb.value !== null
                              ? `${activePick.compatibility.stage4Memory.totalInferenceMemoryGb.value} GB`
                              : "Unverified"}
                          </dd>
                          <dd className="font-tech mt-0.5 text-[10px] text-[var(--text-muted)]">
                            {activePick.compatibility.stage4Memory
                              .totalInferenceMemoryGb.estimationMethod ??
                              "Weights + KV + buffers + runtime"}
                          </dd>
                        </div>

                        <div className="bg-[var(--bg-card)] p-3">
                          <dt className="font-tech text-[9px] uppercase tracking-wider text-[var(--text-muted)]">
                            Est. Weight Memory
                          </dt>
                          <dd className="mt-1 font-tech text-xs font-semibold tabular-nums text-[var(--text-primary)]">
                            {activePick.compatibility.stage4Memory
                              .weightMemoryGb.value !== null
                              ? `${activePick.compatibility.stage4Memory.weightMemoryGb.value} GB`
                              : "Unknown"}
                          </dd>
                          <dd className="mt-0.5 text-[10px] text-[var(--text-muted)]">
                            {activePick.compatibility.stage4Memory
                              .weightMemoryGb.estimationMethod ??
                              activePick.compatibility.stage4Memory
                                .weightMemoryGb.source}
                          </dd>
                        </div>

                        <div className="bg-[var(--bg-card)] p-3">
                          <dt className="flex items-center justify-between gap-1 font-tech text-[9px] uppercase tracking-wider text-[var(--text-muted)]">
                            <span>Est. KV Cache</span>
                            <span
                              className={`rounded-xs px-1 py-0.5 text-[8px] ${getVerificationStatusBadgeClass(
                                activePick.compatibility.stage4Memory.kvCacheGb
                                  .status
                              )}`}
                            >
                              {
                                activePick.compatibility.stage4Memory.kvCacheGb
                                  .status
                              }
                            </span>
                          </dt>
                          <dd className="mt-1 font-tech text-xs font-semibold tabular-nums text-[var(--text-primary)]">
                            {activePick.compatibility.stage4Memory.kvCacheGb
                              .value !== null
                              ? `${activePick.compatibility.stage4Memory.kvCacheGb.value} GB`
                              : "Unknown"}
                          </dd>
                          <dd className="mt-0.5 text-[10px] text-[var(--text-muted)]">
                            {activePick.compatibility.stage4Memory.kvCacheGb
                              .estimationMethod ??
                              activePick.compatibility.stage4Memory.kvCacheGb
                                .source}
                          </dd>
                        </div>

                        <div className="bg-[var(--bg-card)] p-3">
                          <dt className="font-tech text-[9px] uppercase tracking-wider text-[var(--text-muted)]">
                            Compute &amp; Runtime Overhead
                          </dt>
                          <dd className="mt-1 font-tech text-xs font-semibold tabular-nums text-[var(--text-primary)]">
                            {activePick.compatibility.stage4Memory
                              .computeBuffersGb.value ?? "—"} GB buf +{" "}
                            {activePick.compatibility.stage4Memory
                              .runtimeOverheadGb.value ?? "—"} GB runtime
                          </dd>
                          <dd className="mt-0.5 text-[10px] text-[var(--text-muted)]">
                            {
                              activePick.compatibility.stage4Memory
                                .runtimeOverheadGb.source
                            }
                          </dd>
                        </div>

                        <div className="bg-[var(--bg-card)] p-3">
                          <dt className="flex items-center justify-between gap-1 font-tech text-[9px] uppercase tracking-wider text-[var(--text-muted)]">
                            <span>License &amp; Task Fit</span>
                            <span
                              className={`rounded-xs px-1 py-0.5 text-[8px] ${getVerificationStatusBadgeClass(
                                activePick.compatibility.stage3Task
                                  .verificationStatus
                              )}`}
                            >
                              {
                                activePick.compatibility.stage3Task
                                  .verificationStatus
                              }
                            </span>
                          </dt>
                          <dd className="mt-1 text-xs font-semibold text-[var(--text-primary)]">
                            {activePick.compatibility.stage1License.displayName}{" "}
                            ({activePick.compatibility.stage1License.status})
                          </dd>
                          <dd className="mt-0.5 text-[10px] text-[var(--text-muted)]">
                            {activePick.compatibility.stage3Task.summary}
                          </dd>
                        </div>
                      </dl>
                      {activePick.compatibility.stage4Memory.missingInformation
                        .length > 0 && (
                        <div className="border-t border-[var(--border-subtle)] bg-[#f5b72a]/8 px-4 py-2 text-[11px] text-[#f5b72a]">
                          <strong className="font-semibold">
                            Missing / Unverified Metadata:{" "}
                          </strong>
                          {activePick.compatibility.stage4Memory.missingInformation.join(
                            " "
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {activePick.diskSpaceGb !== null && (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                      <span className="font-tech tabular-nums text-[var(--text-secondary)]">
                        ~{activePick.diskSpaceGb} GB model download / disk size
                        (separate from {activePick.requiredMemoryGb} GB runtime RAM)
                      </span>
                      {activePick.diskSpaceGb >= 4 && (
                        <span>
                          Low on main drive space? Point{" "}
                          <code className="font-tech text-[var(--text-primary)]">
                            HF_HOME
                          </code>{" "}
                          or{" "}
                          <code className="font-tech text-[var(--text-primary)]">
                            OLLAMA_MODELS
                          </code>{" "}
                          to an external NVMe.
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}

            {/* A. "What You Gain vs. What You Lose" (2-Column Mini Box) */}
            <div className="grid grid-cols-1 divide-y divide-[var(--border-subtle)] md:grid-cols-2 md:divide-x md:divide-y-0">
              <div className="space-y-2 p-5 sm:p-6">
                <p className="font-tech text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--accent-text)]">
                  What You Gain
                </p>
                <ul className="space-y-1.5 text-xs leading-relaxed text-[var(--text-primary)]">
                  {activePick.tradeoffs.gains.map((gain) => (
                    <li key={gain} className="flex items-start gap-2">
                      <span
                        className="mt-0.5 font-tech text-[var(--accent-text)]"
                        aria-hidden="true"
                      >
                        +
                      </span>
                      <span>{gain}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="space-y-2 p-5 sm:p-6">
                <p className="font-tech text-[10px] font-semibold uppercase tracking-[0.12em] text-[#f5b72a]">
                  What You Lose (Honest Trade-Offs)
                </p>
                <ul className="space-y-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                  {activePick.tradeoffs.losses.map((loss) => (
                    <li key={loss} className="flex items-start gap-2">
                      <span
                        className="mt-0.5 font-tech text-[#f5b72a]"
                        aria-hidden="true"
                      >
                        −
                      </span>
                      <span>{loss}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>

            {/* Mobile Accordion Trigger for Origin, Trust & Privacy */}
            <div className="md:hidden">
              <button
                type="button"
                onClick={() => setMobileDetailsOpen((o) => !o)}
                aria-expanded={mobileDetailsOpen}
                className="flex w-full items-center justify-between px-5 py-3.5 font-tech text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--accent-text)]"
              >
                <span>
                  {mobileDetailsOpen
                    ? "Hide origin, trust & privacy"
                    : "Show origin, trust & privacy"}
                </span>
                <ChevronDown
                  className={`h-4 w-4 transition-transform ${
                    mobileDetailsOpen ? "rotate-180" : ""
                  }`}
                  aria-hidden="true"
                />
              </button>
            </div>

            {/* B. "Origin, Trust & Privacy" Strip (Verified vs. Unknown) */}
            <div
              className={`space-y-4 p-5 sm:p-6 md:block ${
                mobileDetailsOpen ? "block" : "hidden"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-tech text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--accent-text)]">
                  Origin, Trust &amp; Privacy (Verified vs. Unknown)
                </p>
                <div className="flex items-center gap-3 font-tech text-[11px]">
                  <a
                    href={activePick.hubUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[var(--text-secondary)] hover:text-[var(--accent-text)]"
                  >
                    Model Card ↗
                  </a>
                  <a
                    href={activePick.filesUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[var(--text-secondary)] hover:text-[var(--accent-text)]"
                  >
                    Verify Repo Files ↗
                  </a>
                </div>
              </div>

              {/* Weights vs. API Clarity Banner + Provenance Badges */}
              <div className="flex flex-wrap items-center gap-2">
                {activePick.deploymentMethod === "Hosted Inference API" ? (
                  <span className="inline-flex items-center gap-1.5 rounded-xs bg-[#f5b72a]/12 px-2.5 py-1 text-xs font-medium text-[#f5b72a]">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Data leaves your network (Jurisdiction: {activePick.origin.label})
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 rounded-xs bg-[var(--accent-soft)] px-2.5 py-1 text-xs font-medium text-[var(--accent-text)]">
                    <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    Runs locally: static model weights only, no data leaves your device.
                  </span>
                )}

                <span className="font-tech rounded-xs bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-primary)]">
                  {activePick.author} · {activePick.origin.label}
                </span>

                <span className="font-tech rounded-xs bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)]">
                  {activePick.origin.isOfficial
                    ? "Official Release"
                    : "Community Re-upload"}
                </span>

                <span className="font-tech rounded-xs bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--text-secondary)]">
                  {shortLicense(activePick.licenseDisplayName)} ({activePick.licenseBadge})
                </span>
              </div>

              {/* Quick Swap Link when a commonly restricted origin ranks in Any Origin mode */}
              {activePick.origin.isCommonlyRestricted &&
                originFilter === "any" &&
                onSwapToUsEu && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 px-3.5 py-2.5 text-xs">
                    <span className="text-[var(--text-secondary)]">
                      Company or IT policy restricts models from{" "}
                      <strong className="font-semibold text-[var(--text-primary)]">
                        {activePick.origin.label}
                      </strong>
                      ?
                    </span>
                    <button
                      type="button"
                      onClick={onSwapToUsEu}
                      className="font-tech inline-flex items-center gap-1.5 font-semibold text-[var(--accent-text)] hover:underline"
                    >
                      <span>Swap for closest US &amp; EU equivalent</span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                )}

              {/* Compact Technical Footer: Backends + Unverified Unknowns */}
              <div className="grid grid-cols-1 gap-3 border-t border-[var(--border-subtle)] pt-3 text-xs md:grid-cols-2">
                <p className="text-[var(--text-secondary)]">
                  <span className="font-semibold text-[var(--text-primary)]">
                    Verified runtimes:{" "}
                  </span>
                  <span className="font-tech">
                    {activePick.compatibleBackends.length > 0
                      ? activePick.compatibleBackends.join(", ")
                      : "Hosted Inference API"}
                  </span>
                </p>
                <p className="text-[var(--text-muted)]">
                  <span className="font-medium text-[var(--text-secondary)]">
                    Unverified:{" "}
                  </span>
                  {activePick.privacy.unknownOrUnverified.join(" ")}
                </p>
              </div>
            </div>
          </article>
        </div>
      ) : (
        /* ==============================================================
           COMPACT SPEC TABLE MODE (With Origin & Trust Column)
           ============================================================== */
        <div className="overflow-x-auto rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)]">
          <table className="w-full min-w-[820px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] font-tech text-[10px] uppercase tracking-[0.1em] text-[var(--text-muted)]">
                <th className="py-3 pl-5 pr-4 font-medium">Model</th>
                <th className="px-4 py-3 font-medium">Origin &amp; Trust</th>
                <th className="px-4 py-3 font-medium">Memory &amp; Speed</th>
                <th className="px-4 py-3 font-medium">Format &amp; Runtimes</th>
                <th className="px-4 py-3 font-medium">Deployment &amp; License</th>
                <th className="whitespace-nowrap py-3 pl-4 pr-5 text-right font-medium">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {recommendations.map((rec, idx) => {
                const isWinner = idx === 0;
                const isExpanded = expandedTableRepo === rec.repoId;
                const perfUnknown =
                  rec.compatibility?.stage5Performance.kind === "unknown";
                const speed = perfUnknown
                  ? PERFORMANCE_UNAVAILABLE_TEXT
                  : rec.compatibility?.stage5Performance.displayText ??
                    rec.speedDisplayText ??
                    extractSpeedNote(rec.hardwareSummary);

                return (
                  <Fragment key={rec.repoId}>
                    <tr
                      className={
                        isWinner
                          ? "bg-[var(--accent-soft)]/25"
                          : "hover:bg-[var(--bg-surface)]/60"
                      }
                    >
                      <td className="py-4 pl-5 pr-4 align-top">
                        <div className="flex items-center gap-2">
                          <span
                            className={`font-tech rounded-xs px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                              isWinner
                                ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                                : "bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                            }`}
                          >
                            #{idx + 1}
                          </span>
                          <span className="font-tech text-[11px] text-[var(--text-muted)]">
                            {rec.author} ({rec.parameterDisplay})
                          </span>
                        </div>
                        <p className="mt-1.5 text-sm font-semibold text-[var(--text-primary)]">
                          {rec.modelName}
                        </p>
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedTableRepo(isExpanded ? null : rec.repoId)
                          }
                          aria-expanded={isExpanded}
                          className="font-tech mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-text)] hover:underline"
                        >
                          <span>
                            {isExpanded
                              ? "Hide trade-offs & privacy"
                              : "Trade-offs & privacy"}
                          </span>
                          <ChevronDown
                            className={`h-3 w-3 transition-transform ${
                              isExpanded ? "rotate-180" : ""
                            }`}
                            aria-hidden="true"
                          />
                        </button>
                      </td>

                      {/* Origin & Trust Column */}
                      <td className="px-4 py-4 align-top">
                        <div className="flex flex-wrap items-center gap-1.5 font-tech">
                          <span className="font-semibold text-[var(--text-primary)]">
                            {rec.origin.code === "UNKNOWN"
                              ? "Unverified"
                              : rec.origin.code}
                          </span>
                          <span className="rounded-xs bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] text-[var(--text-secondary)]">
                            {rec.origin.isOfficial ? "Official" : "Derivative"}
                          </span>
                        </div>
                        {rec.zeroInternetReady ? (
                          <span
                            title="Works completely offline after download (no internet connection required)"
                            className="font-tech mt-1.5 inline-flex items-center gap-1 rounded-xs bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent-text)]"
                          >
                            <ShieldCheck className="h-3 w-3" aria-hidden="true" />
                            Runs Offline
                          </span>
                        ) : (
                          <span className="font-tech mt-1.5 inline-block text-[10px] text-[var(--text-muted)]">
                            {rec.requiresCustomCode
                              ? "Requires custom code"
                              : "External API"}
                          </span>
                        )}
                      </td>

                      <td className="px-4 py-4 align-top">
                        {rec.requiredMemoryGb !== null &&
                        rec.usableMemoryGb !== null ? (
                          <div className="w-44 space-y-1.5">
                            <p className="text-xs font-medium text-[var(--text-primary)]">
                              {rec.plainEnglish.speedLabel ?? "Verified fit"}
                            </p>
                            <XRayMemoryBar
                              installedTotal={
                                rec.totalSystemMemoryGb ?? rec.usableMemoryGb
                              }
                              osReserved={Math.max(
                                0,
                                (rec.totalSystemMemoryGb ??
                                  rec.usableMemoryGb) - rec.usableMemoryGb
                              )}
                              weights={
                                rec.compatibility?.stage4Memory.weightMemoryGb
                                  .value ??
                                rec.weightsMemoryGb ??
                                rec.evaluatedFormat.weightsGb
                              }
                              kvCache={
                                rec.kvAndOverheadGb ??
                                Math.max(
                                  0,
                                  Math.round(
                                    (rec.requiredMemoryGb -
                                      (rec.weightsMemoryGb ??
                                        rec.evaluatedFormat.weightsGb)) *
                                      100
                                  ) / 100
                                )
                              }
                              unit="GB"
                              compact
                            />
                            <p className="font-tech text-[10px] tabular-nums text-[var(--text-muted)]">
                              {rec.requiredMemoryGb} GB used of {rec.usableMemoryGb} GB usable (
                              {rec.totalSystemMemoryGb ?? rec.usableMemoryGb} GB total)
                              {speed ? ` · ${speed}` : ""}
                            </p>
                          </div>
                        ) : (
                          <span className="font-tech text-[var(--text-secondary)]">
                            Remote API
                          </span>
                        )}
                      </td>

                      <td className="px-4 py-4 align-top">
                        <p className="font-tech font-semibold text-[var(--text-primary)]">
                          {rec.evaluatedFormat.precisionLabel}
                        </p>
                        {rec.evaluatedFormat.requiresQuantization && (
                          <p className="font-tech text-[10px] text-[var(--text-muted)]">
                            from {rec.evaluatedFormat.repoNativeFormat}
                          </p>
                        )}
                        <p className="font-tech mt-1 text-[11px] text-[var(--text-secondary)]">
                          {rec.compatibleBackends.length > 0
                            ? rec.compatibleBackends.join(", ")
                            : "Hosted API"}
                        </p>
                      </td>

                      <td className="px-4 py-4 align-top">
                        <p className="font-semibold text-[var(--text-primary)]">
                          {rec.deploymentMethod}
                        </p>
                        <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
                          {shortLicense(rec.licenseDisplayName)}
                        </p>
                        <span className="font-tech mt-1 inline-block rounded-xs bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent-text)]">
                          {rec.licenseBadge}
                        </span>
                      </td>

                      <td className="whitespace-nowrap py-4 pl-4 pr-5 text-right align-top">
                        <div className="inline-flex items-center gap-1.5">
                          <Link
                            href={buildModelXRayPath(rec.repoId, advisorHardwareInput)}
                            className="font-tech inline-flex items-center gap-1 rounded-sm bg-[var(--accent)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
                          >
                            <span>X-Ray</span>
                            <ArrowUpRight
                              className="h-3 w-3 shrink-0"
                              aria-hidden="true"
                            />
                          </Link>
                          <a
                            href={rec.hubUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-tech inline-flex items-center gap-1 rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
                          >
                            <span>Card</span>
                            <ArrowUpRight
                              className="h-3 w-3 shrink-0"
                              aria-hidden="true"
                            />
                          </a>
                        </div>
                      </td>
                    </tr>

                    {isExpanded && (
                      <tr className="bg-[var(--bg-surface)]/75">
                        <td colSpan={6} className="px-5 py-4">
                          <div className="grid grid-cols-1 gap-5 text-xs leading-relaxed md:grid-cols-3">
                            <div>
                              <p className="font-tech text-[10px] font-semibold uppercase tracking-wider text-[var(--accent-text)]">
                                What You Gain
                              </p>
                              <ul className="mt-1 space-y-1 text-[var(--text-secondary)]">
                                {rec.tradeoffs.gains.map((g) => (
                                  <li key={g}>+ {g}</li>
                                ))}
                              </ul>
                            </div>
                            <div>
                              <p className="font-tech text-[10px] font-semibold uppercase tracking-wider text-[#f5b72a]">
                                What You Lose
                              </p>
                              <ul className="mt-1 space-y-1 text-[var(--text-secondary)]">
                                {rec.tradeoffs.losses.map((l) => (
                                  <li key={l}>− {l}</li>
                                ))}
                              </ul>
                            </div>
                            <div>
                              <p className="font-tech text-[10px] font-semibold uppercase tracking-wider text-[var(--accent-text)]">
                                Unverified Unknowns
                              </p>
                              <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                                {rec.privacy.unknownOrUnverified.join(" ")}
                              </p>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Collapsible Excluded / Unverified Candidates Audit Drawer */}
      {activePick &&
        result.rejectedCandidates &&
        result.rejectedCandidates.length > 0 && (
          <details className="overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)]">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-4 py-3 font-tech text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface)]/70">
              <span>
                Why other evaluated models were excluded ({result.rejectedCandidates.length})
              </span>
              <ChevronDown className="h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden="true" />
            </summary>
            <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)] text-xs">
              {result.rejectedCandidates.slice(0, 10).map((rej) => (
                <div
                  key={rej.repoId}
                  className="flex flex-col gap-1 px-4 py-2.5 sm:flex-row sm:items-baseline sm:justify-between"
                >
                  <div className="min-w-0">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {rej.repoId}
                    </span>{" "}
                    <span className="font-tech rounded-xs bg-[#f5b72a]/15 px-1.5 py-0.5 text-[10px] uppercase text-[#f5b72a]">
                      {rej.stage}
                    </span>
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)] sm:max-w-xl sm:text-right">
                    {rej.reasons.join(" · ")}
                  </p>
                </div>
              ))}
            </div>
          </details>
        )}
    </section>
  );
}
