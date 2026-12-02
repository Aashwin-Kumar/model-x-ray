"use client";

import { Fragment, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronDown,
  Columns2,
  LayoutGrid,
  Table2,
} from "lucide-react";
import type {
  AdvisorComputeMode,
  AdvisorRecommendation,
  AdvisorResponse,
} from "@/lib/advisor/advisor-engine";
import { getModelPagePath } from "@/lib/seo/site-config";
import { buildComparePath } from "@/lib/shortlist-store";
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

const GENERIC_LIMITATION =
  "Validate accuracy and latency on your own domain prompts before production.";

function getDistinctLimitations(limitations: readonly string[]): readonly string[] {
  const specific = limitations.filter((l) => l.trim() !== GENERIC_LIMITATION);
  return specific.length > 0 ? specific : limitations;
}

interface AdvisorResultsPanelProps {
  readonly result: AdvisorResponse;
  readonly computeMode: AdvisorComputeMode;
}

export function AdvisorResultsPanel({
  result,
  computeMode,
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

  const activePick: AdvisorRecommendation | null =
    recommendations.find((r) => r.repoId === selectedRepoId) ??
    recommendations[0] ??
    null;
  const activeIndex = activePick
    ? recommendations.findIndex((r) => r.repoId === activePick.repoId)
    : -1;

  const compareAllHref =
    recommendations.length >= 2
      ? buildComparePath(recommendations.map((r) => r.repoId))
      : null;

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

      {/* Soft Validation Advisories (if any) */}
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
        <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 sm:p-8">
          <p className="font-tech text-[11px] font-medium uppercase tracking-[0.12em] text-[#f5b72a]">
            Zero Qualified Candidates
          </p>
          <h2 className="mt-2 text-xl font-semibold tracking-tight text-[var(--text-primary)] sm:text-2xl">
            No verified compatible models matched these constraints
          </h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[var(--text-secondary)]">
            {result.emptyReason}
          </p>
        </div>
      ) : viewMode === "deck" ? (
        /* ==============================================================
           UNIFIED WORKSPACE: 3-CARD CANDIDATE DECK + ATTACHED LIVE INSPECTOR
           ============================================================== */
        <div className="overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)]">
          {/* Layer 1: Equal-Footprint Candidate Selector Deck */}
          <div
            role="listbox"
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
              const speed =
                rec.estTokPerSec !== null
                  ? `est. ${rec.estTokPerSec} tok/s`
                  : extractSpeedNote(rec.hardwareSummary);

              return (
                <button
                  key={rec.repoId}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  onClick={() => {
                    setSelectedRepoId(rec.repoId);
                    setMobileDetailsOpen(false);
                  }}
                  className={`group flex flex-col justify-between p-4 text-left transition-colors focus:z-10 focus:outline-none focus:ring-1 focus:ring-inset focus:ring-[var(--accent)] sm:p-5 ${
                    isSelected
                      ? "bg-[var(--bg-surface)] ring-1 ring-inset ring-[var(--accent-border)]"
                      : "bg-[var(--bg-card)] hover:bg-[var(--bg-surface)]/70"
                  }`}
                >
                  <div className="space-y-3">
                    {/* Rank + Size */}
                    <div className="flex items-center justify-between gap-2">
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
                      <span className="font-tech text-[11px] font-medium tabular-nums text-[var(--text-muted)]">
                        {rec.parameterDisplay}
                      </span>
                    </div>

                    {/* Model Identity */}
                    <div className="min-w-0">
                      <h3 className="truncate text-base font-semibold tracking-tight text-[var(--text-primary)] sm:text-lg">
                        {rec.modelName}
                      </h3>
                      <p className="font-tech mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
                        {rec.author}
                        <span className="ml-2 opacity-75">
                          {formatCompactCount(rec.downloads30d)} dl/30d
                        </span>
                      </p>
                    </div>

                    {/* Mini Memory Bar + Throughput */}
                    {rec.requiredMemoryGb !== null &&
                    rec.usableMemoryGb !== null ? (
                      <div className="space-y-1.5 pt-1">
                        <div className="flex items-baseline justify-between gap-2 font-tech text-xs tabular-nums">
                          <span className="font-semibold text-[var(--text-primary)]">
                            ~{rec.requiredMemoryGb} GB{" "}
                            <span className="font-normal text-[var(--text-muted)]">
                              / {rec.usableMemoryGb} GB
                            </span>
                          </span>
                          {speed && (
                            <span className="text-[11px] font-medium text-[var(--accent-text)]">
                              {speed}
                            </span>
                          )}
                        </div>
                        <XRayMemoryBar
                          installedTotal={
                            rec.totalSystemMemoryGb ?? rec.usableMemoryGb
                          }
                          osReserved={Math.max(
                            0,
                            (rec.totalSystemMemoryGb ?? rec.usableMemoryGb) -
                              rec.usableMemoryGb
                          )}
                          weights={
                            rec.weightsMemoryGb ?? rec.requiredMemoryGb * 0.85
                          }
                          kvCache={
                            rec.kvAndOverheadGb ?? rec.requiredMemoryGb * 0.15
                          }
                          unit="GB"
                          compact
                        />
                      </div>
                    ) : (
                      <div className="pt-1 font-tech text-xs text-[var(--text-secondary)]">
                        Remote Serverless API
                      </div>
                    )}
                  </div>

                  {/* Aligned Micro-Spec Footer (flush left & flush right edges matching card header) */}
                  <dl className="mt-4 flex items-end justify-between gap-3 border-t border-[var(--border-subtle)] pt-3 font-tech text-[11px]">
                    <div className="min-w-0 text-left">
                      <dt className="text-[9px] uppercase tracking-wider text-[var(--text-muted)]">
                        Format
                      </dt>
                      <dd className="mt-0.5 truncate font-medium text-[var(--text-primary)]">
                        {shortFormat(rec.modelFormat)}
                      </dd>
                    </div>
                    <div className="min-w-0 shrink-0 text-right">
                      <dt className="text-[9px] uppercase tracking-wider text-[var(--text-muted)]">
                        Licence
                      </dt>
                      <dd className="mt-0.5 truncate font-medium text-[var(--text-primary)]">
                        {shortLicense(rec.licenseDisplayName)}
                      </dd>
                    </div>
                  </dl>
                </button>
              );
            })}
          </div>

          {/* Layer 2: Live Deep-Dive Inspector (Synced to Active Candidate) */}
          <article
            aria-label={`Deep-dive details for ${activePick.modelName}`}
            className="divide-y divide-[var(--border-subtle)]"
          >
            {/* Inspector Header + Primary Actions */}
            <div className="flex flex-col justify-between gap-4 p-5 sm:flex-row sm:items-start sm:p-6">
              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2 font-tech text-[10px] uppercase tracking-[0.12em]">
                  <span className="text-[var(--accent-text)]">
                    Inspecting {getRankTag(activeIndex)}
                  </span>
                  <span className="rounded-xs bg-[var(--accent-soft)] px-1.5 py-0.5 font-medium text-[var(--accent-text)]">
                    {activePick.licenseBadge}
                  </span>
                  <span className="rounded-xs bg-[var(--bg-surface)] px-1.5 py-0.5 text-[var(--text-secondary)]">
                    {activePick.deploymentMethod}
                  </span>
                </div>
                <h2 className="break-words [overflow-wrap:anywhere] text-xl font-semibold tracking-tight text-[var(--text-primary)] sm:text-2xl">
                  {activePick.modelName}
                </h2>
                <p className="max-w-3xl text-sm leading-relaxed text-[var(--text-secondary)]">
                  {activePick.whySelected}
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
                              : "bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                          }`}
                        >
                          {item.task} ({item.fit === "ideal" ? "Ideal" : "Capable"})
                        </span>
                      ))}
                    </div>
                  )}
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-2">
                <Link
                  href={getModelPagePath(activePick.repoId)}
                  className="font-tech inline-flex items-center gap-1.5 whitespace-nowrap rounded-sm bg-[var(--accent)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
                >
                  <span>Open Full X-Ray</span>
                  <ArrowUpRight
                    className="h-3.5 w-3.5 shrink-0 stroke-[2.25]"
                    aria-hidden="true"
                  />
                </Link>
                <a
                  href={activePick.hubUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-tech inline-flex items-center gap-1 whitespace-nowrap rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-hover)]"
                >
                  <span>Model Card</span>
                  <ArrowUpRight
                    className="h-3.5 w-3.5 shrink-0"
                    aria-hidden="true"
                  />
                </a>
              </div>
            </div>

            {/* Full X-Ray Memory Allocation Map (Updates Live for #1, #2, #3) */}
            {activePick.requiredMemoryGb !== null &&
              activePick.usableMemoryGb !== null &&
              activePick.totalSystemMemoryGb !== null && (
                <div className="bg-[var(--bg-surface)]/45 p-5 sm:p-6">
                  <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-2 text-xs">
                    <span className="font-tech text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--text-muted)]">
                      Memory Allocation Map
                    </span>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-tech text-xs tabular-nums text-[var(--text-secondary)]">
                      <span>
                        <strong className="font-semibold text-[var(--text-primary)]">
                          ~{activePick.requiredMemoryGb} GB
                        </strong>{" "}
                        of {activePick.usableMemoryGb} GB usable
                      </span>
                      {activePick.estTokPerSec !== null && (
                        <span
                          title={`Bandwidth-bound decode estimate: memory bus bandwidth ÷ ~${activePick.weightsMemoryGb ?? activePick.requiredMemoryGb} GB active weights ≈ ${activePick.estTokPerSec} tok/s`}
                          className="cursor-help border-b border-dotted border-[var(--accent-border)] text-[var(--accent-text)]"
                        >
                          est. {activePick.estTokPerSec} tok/s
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
                          10
                      ) / 10
                    )}
                    weights={
                      activePick.weightsMemoryGb ??
                      Math.max(0.1, activePick.requiredMemoryGb * 0.85)
                    }
                    kvCache={
                      activePick.kvAndOverheadGb ??
                      Math.max(0.1, activePick.requiredMemoryGb * 0.15)
                    }
                    unit="GB"
                    osLabel={
                      computeMode === "apple-silicon"
                        ? "macOS & apps"
                        : "OS/driver reserve"
                    }
                    kvLabel="KV & runtime"
                  />
                </div>
              )}

            {/* Mobile Accordion Trigger for Privacy & Guardrails */}
            <div className="md:hidden">
              <button
                type="button"
                onClick={() => setMobileDetailsOpen((o) => !o)}
                aria-expanded={mobileDetailsOpen}
                className="flex w-full items-center justify-between px-5 py-3.5 font-tech text-[11px] font-semibold uppercase tracking-[0.1em] text-[var(--accent-text)]"
              >
                <span>
                  {mobileDetailsOpen
                    ? "Hide runtime, privacy & guardrails"
                    : "Show runtime, privacy & guardrails"}
                </span>
                <ChevronDown
                  className={`h-4 w-4 transition-transform ${
                    mobileDetailsOpen ? "rotate-180" : ""
                  }`}
                  aria-hidden="true"
                />
              </button>
            </div>

            {/* 2-Column Technical Ledger (Always visible on md+, collapsible on mobile) */}
            <div
              className={`grid-cols-1 divide-y divide-[var(--border-subtle)] md:grid md:grid-cols-2 md:divide-x md:divide-y-0 ${
                mobileDetailsOpen ? "grid" : "hidden"
              }`}
            >
              {/* Left: Runtime & Privacy Posture */}
              <div className="space-y-3 p-5 sm:p-6">
                <p className="font-tech text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--accent-text)]">
                  Runtime &amp; Privacy Posture
                </p>
                <dl className="space-y-2 text-xs leading-relaxed">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <dt className="font-semibold text-[var(--text-primary)]">
                      Backends:
                    </dt>
                    <dd className="font-tech text-[var(--text-secondary)]">
                      {activePick.compatibleBackends.length > 0
                        ? activePick.compatibleBackends.join(", ")
                        : "Hosted Inference API"}
                    </dd>
                  </div>
                  <div>
                    <dt className="inline font-semibold text-[var(--text-primary)]">
                      Offline execution:{" "}
                    </dt>
                    <dd className="inline text-[var(--text-secondary)]">
                      {activePick.privacy.localOfflineAvailability}
                    </dd>
                  </div>
                  <div>
                    <dt className="inline font-semibold text-[var(--text-primary)]">
                      Hosted policy:{" "}
                    </dt>
                    <dd className="inline text-[var(--text-secondary)]">
                      {activePick.privacy.hostedProviderPolicy}
                    </dd>
                  </div>
                </dl>
              </div>

              {/* Right: Guardrails & Unverified Specs */}
              <div className="space-y-3 p-5 sm:p-6">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-tech text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--accent-text)]">
                    Guardrails &amp; Unverified Specs
                  </p>
                  <a
                    href={activePick.filesUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-tech text-[11px] text-[var(--text-secondary)] hover:text-[var(--accent-text)]"
                  >
                    Verify repo files ↗
                  </a>
                </div>
                <ul className="space-y-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                  {activePick.privacy.runtimeSecurityNotes.map((note) => (
                    <li key={note}>• {note}</li>
                  ))}
                  {getDistinctLimitations(activePick.limitations).map((lim) => (
                    <li key={lim} className="text-[var(--text-primary)]">
                      • {lim}
                    </li>
                  ))}
                </ul>
                {activePick.privacy.unknownOrUnverified.length > 0 && (
                  <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
                    <span className="font-medium">Unverified: </span>
                    {activePick.privacy.unknownOrUnverified.join(" ")}
                  </p>
                )}
              </div>
            </div>
          </article>
        </div>
      ) : (
        /* ==============================================================
           COMPACT SPEC TABLE MODE (Pure Comparison View, Zero Duplication)
           ============================================================== */
        <div className="overflow-x-auto rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)]">
          <table className="w-full min-w-[720px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] font-tech text-[10px] uppercase tracking-[0.1em] text-[var(--text-muted)]">
                <th className="py-3 pl-5 pr-4 font-medium">Model</th>
                <th className="px-4 py-3 font-medium">Memory &amp; Speed</th>
                <th className="px-4 py-3 font-medium">Format &amp; Runtimes</th>
                <th className="px-4 py-3 font-medium">Deployment &amp; Licence</th>
                <th className="whitespace-nowrap py-3 pl-4 pr-5 text-right font-medium">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {recommendations.map((rec, idx) => {
                const isWinner = idx === 0;
                const isExpanded = expandedTableRepo === rec.repoId;
                const speed =
                  rec.estTokPerSec !== null
                    ? `est. ${rec.estTokPerSec} tok/s`
                    : extractSpeedNote(rec.hardwareSummary);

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
                              ? "Hide privacy & rationale"
                              : "Privacy & rationale"}
                          </span>
                          <ChevronDown
                            className={`h-3 w-3 transition-transform ${
                              isExpanded ? "rotate-180" : ""
                            }`}
                            aria-hidden="true"
                          />
                        </button>
                      </td>

                      <td className="px-4 py-4 align-top">
                        {rec.requiredMemoryGb !== null &&
                        rec.usableMemoryGb !== null ? (
                          <div className="w-44 space-y-1.5">
                            <p className="font-tech font-medium tabular-nums text-[var(--text-primary)]">
                              ~{rec.requiredMemoryGb} GB{" "}
                              <span className="font-normal text-[var(--text-muted)]">
                                / {rec.usableMemoryGb} GB
                              </span>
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
                                rec.weightsMemoryGb ??
                                rec.requiredMemoryGb * 0.85
                              }
                              kvCache={
                                rec.kvAndOverheadGb ??
                                rec.requiredMemoryGb * 0.15
                              }
                              unit="GB"
                              compact
                            />
                            {speed && (
                              <p className="font-tech text-[11px] tabular-nums text-[var(--accent-text)]">
                                {speed}
                              </p>
                            )}
                          </div>
                        ) : (
                          <span className="font-tech text-[var(--text-secondary)]">
                            Remote API
                          </span>
                        )}
                      </td>

                      <td className="px-4 py-4 align-top">
                        <p className="font-tech font-semibold text-[var(--text-primary)]">
                          {rec.modelFormat}
                        </p>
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
                            href={getModelPagePath(rec.repoId)}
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
                        <td colSpan={5} className="px-5 py-4">
                          <div className="grid grid-cols-1 gap-5 text-xs leading-relaxed md:grid-cols-3">
                            <div>
                              <p className="font-tech text-[10px] font-semibold uppercase tracking-wider text-[var(--accent-text)]">
                                Why Selected
                              </p>
                              <p className="mt-1 text-[var(--text-secondary)]">
                                {rec.whySelected}
                              </p>
                            </div>
                            <div>
                              <p className="font-tech text-[10px] font-semibold uppercase tracking-wider text-[var(--accent-text)]">
                                Offline &amp; Hosted Policy
                              </p>
                              <p className="mt-1 text-[var(--text-secondary)]">
                                {rec.privacy.localOfflineAvailability}{" "}
                                {rec.privacy.hostedProviderPolicy}
                              </p>
                            </div>
                            <div>
                              <p className="font-tech text-[10px] font-semibold uppercase tracking-wider text-[var(--accent-text)]">
                                Guardrails &amp; Unverified
                              </p>
                              <p className="mt-1 text-[var(--text-secondary)]">
                                {rec.privacy.runtimeSecurityNotes.join(" ")}
                              </p>
                              <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                                Unverified:{" "}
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
    </section>
  );
}
