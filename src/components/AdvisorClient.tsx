"use client";

import { Fragment, useState, type FormEvent } from "react";
import Link from "next/link";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import type {
  AdvisorComputeMode,
  AdvisorDataSensitivity,
  AdvisorDeploymentMode,
  AdvisorPriority,
  AdvisorRecommendation,
  AdvisorResponse,
  AdvisorTaskId,
} from "@/lib/advisor/advisor-engine";
import { getModelPagePath } from "@/lib/seo/site-config";

const TASKS: ReadonlyArray<{
  readonly id: AdvisorTaskId;
  readonly label: string;
  readonly tag: string;
}> = [
  { id: "chat", label: "Chat & Assistant", tag: "LLM" },
  { id: "coding", label: "Coding & Debug", tag: "CODE" },
  { id: "speech", label: "Speech-to-Text", tag: "ASR" },
  { id: "embeddings", label: "Embeddings & RAG", tag: "VEC" },
  { id: "image", label: "Image Generation", tag: "IMG" },
];

const COMPUTE_MODES: ReadonlyArray<{
  readonly id: AdvisorComputeMode;
  readonly label: string;
}> = [
  { id: "cpu-only", label: "CPU Only" },
  { id: "apple-silicon", label: "Apple Silicon" },
  { id: "dedicated-gpu", label: "Dedicated GPU" },
  { id: "cloud-gpu", label: "Cloud GPU" },
];

const DEPLOYMENT_MODES: ReadonlyArray<{
  readonly id: AdvisorDeploymentMode;
  readonly label: string;
}> = [
  { id: "local-offline", label: "Local / Offline" },
  { id: "private-cloud", label: "Private Cloud" },
  { id: "hosted-api", label: "Hosted API" },
];

const SENSITIVITY_OPTIONS: ReadonlyArray<{
  readonly id: AdvisorDataSensitivity;
  readonly label: string;
}> = [
  { id: "public", label: "Public" },
  { id: "internal", label: "Internal" },
  { id: "confidential", label: "Confidential" },
];

const PRIORITY_OPTIONS: ReadonlyArray<{
  readonly id: AdvisorPriority;
  readonly label: string;
}> = [
  { id: "balanced", label: "Balanced" },
  { id: "speed", label: "Low Latency" },
  { id: "quality", label: "Max Quality" },
  { id: "low-cost", label: "Low Cost" },
];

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

function getMemoryPercent(rec: AdvisorRecommendation): number | null {
  if (
    rec.requiredMemoryGb === null ||
    rec.usableMemoryGb === null ||
    rec.usableMemoryGb <= 0
  ) {
    return null;
  }
  return Math.max(
    6,
    Math.min(100, Math.round((rec.requiredMemoryGb / rec.usableMemoryGb) * 100))
  );
}

export function AdvisorClient() {
  const [task, setTask] = useState<AdvisorTaskId>("chat");
  const [useCase, setUseCase] = useState("");
  const [notes, setNotes] = useState("");
  const [computeMode, setComputeMode] = useState<AdvisorComputeMode>("cpu-only");
  const [ramGb, setRamGb] = useState<number>(16);
  const [vramGb, setVramGb] = useState<number>(8);
  const [deploymentMode, setDeploymentMode] =
    useState<AdvisorDeploymentMode>("local-offline");
  const [dataSensitivity, setDataSensitivity] =
    useState<AdvisorDataSensitivity>("internal");
  const [priority, setPriority] = useState<AdvisorPriority>("balanced");

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AdvisorResponse | null>(null);
  const [expandedPrivacyRepo, setExpandedPrivacyRepo] = useState<string | null>(
    null
  );

  const needsVram =
    computeMode === "dedicated-gpu" || computeMode === "cloud-gpu";

  const runQuery = async () => {
    setIsLoading(true);
    setError(null);
    setExpandedPrivacyRepo(null);

    try {
      const res = await fetch("/api/advisor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          task,
          useCase: useCase.trim() || undefined,
          notes: notes.trim() || undefined,
          deploymentMode,
          computeMode,
          ramGb,
          vramGb: needsVram ? vramGb : null,
          dataSensitivity,
          priority,
        }),
      });

      const data = (await res.json()) as AdvisorResponse & {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(
          data.error?.message ?? "Could not fetch model recommendations."
        );
        setResult(null);
        return;
      }

      setResult(data);
    } catch {
      setError("Network error while querying Hugging Face Hub. Please retry.");
      setResult(null);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runQuery();
  };

  const topPick = result?.recommendations[0] ?? null;
  const alternatives = result?.recommendations.slice(1) ?? [];

  return (
    <div className="space-y-10">
      {/* Neo-Brutalist Specification Sheet Form */}
      <form
        onSubmit={handleSubmit}
        className="border-2 border-[var(--border-subtle)] bg-[var(--bg-card)] shadow-[5px_5px_0_0_var(--border-subtle)]"
      >
        {/* Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b-2 border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-3 sm:px-6">
          <span className="font-tech text-xs font-bold uppercase tracking-[0.1em] text-[var(--text-primary)]">
            System &amp; Workload Specification
          </span>
          <span className="font-tech text-[11px] text-[var(--text-muted)]">
            100% Rule-Based · Live Hub Metadata
          </span>
        </div>

        <div className="divide-y-2 divide-[var(--border-subtle)]">
          {/* Row 1: Task */}
          <div className="p-5 sm:p-6">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="lg:w-48 lg:shrink-0">
                <p className="font-tech text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--accent-text)]">
                  01 / Workload
                </p>
                <p className="mt-0.5 text-sm font-bold text-[var(--text-primary)]">
                  Intended AI task
                </p>
              </div>

              <div className="grid flex-1 grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
                {TASKS.map((t) => {
                  const active = task === t.id;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTask(t.id)}
                      className={`flex flex-col justify-between border-2 px-3 py-2.5 text-left transition-colors focus:outline-none focus:ring-2 focus:ring-[var(--accent)] ${
                        active
                          ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--border-hover)]"
                      }`}
                    >
                      <span
                        className={`font-tech text-[10px] font-bold uppercase tracking-wider ${
                          active
                            ? "text-[var(--accent-ink)]/75"
                            : "text-[var(--text-muted)]"
                        }`}
                      >
                        {t.tag}
                      </span>
                      <span className="mt-1 text-xs font-extrabold leading-tight">
                        {t.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Row 2: Compute & Memory */}
          <div className="grid grid-cols-1 divide-y-2 divide-[var(--border-subtle)] lg:grid-cols-12 lg:divide-x-2 lg:divide-y-0">
            <div className="p-5 sm:p-6 lg:col-span-7">
              <p className="font-tech text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--accent-text)]">
                02 / Hardware Target
              </p>
              <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                {COMPUTE_MODES.map((c) => {
                  const active = computeMode === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setComputeMode(c.id)}
                      className={`border-2 px-3 py-2 text-xs font-bold transition-colors focus:outline-none focus:ring-2 focus:ring-[var(--accent)] ${
                        active
                          ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {c.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 p-5 sm:p-6 lg:col-span-5">
              <div>
                <label
                  htmlFor="advisor-ram"
                  className="font-tech block text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--text-secondary)]"
                >
                  System RAM
                </label>
                <select
                  id="advisor-ram"
                  value={ramGb}
                  onChange={(e) => setRamGb(Number(e.target.value))}
                  className="font-tech mt-2 w-full border-2 border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm font-bold text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                >
                  {[8, 12, 16, 24, 32, 64, 128, 256].map((n) => (
                    <option key={n} value={n}>
                      {n} GB
                    </option>
                  ))}
                </select>
              </div>

              <div className={needsVram ? "" : "opacity-45"}>
                <label
                  htmlFor="advisor-vram"
                  className="font-tech block text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--text-secondary)]"
                >
                  GPU VRAM
                </label>
                <select
                  id="advisor-vram"
                  disabled={!needsVram}
                  value={vramGb}
                  onChange={(e) => setVramGb(Number(e.target.value))}
                  className="font-tech mt-2 w-full border-2 border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm font-bold text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none disabled:cursor-not-allowed"
                >
                  {needsVram ? (
                    [4, 6, 8, 12, 16, 24, 48, 80].map((n) => (
                      <option key={n} value={n}>
                        {n} GB
                      </option>
                    ))
                  ) : (
                    <option value={vramGb}>N/A (No dGPU)</option>
                  )}
                </select>
              </div>
            </div>
          </div>

          {/* Row 3: Deployment, Sensitivity, Priority */}
          <div className="grid grid-cols-1 divide-y-2 divide-[var(--border-subtle)] md:grid-cols-3 md:divide-x-2 md:divide-y-0">
            <div className="p-5 sm:p-6">
              <p className="font-tech text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--accent-text)]">
                03 / Deployment
              </p>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {DEPLOYMENT_MODES.map((d) => {
                  const active = deploymentMode === d.id;
                  return (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => setDeploymentMode(d.id)}
                      className={`border-2 px-2.5 py-1.5 text-xs font-bold transition-colors ${
                        active
                          ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {d.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="p-5 sm:p-6">
              <p className="font-tech text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--accent-text)]">
                04 / Data Sensitivity
              </p>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {SENSITIVITY_OPTIONS.map((s) => {
                  const active = dataSensitivity === s.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setDataSensitivity(s.id)}
                      className={`border-2 px-2.5 py-1.5 text-xs font-bold transition-colors ${
                        active
                          ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {s.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="p-5 sm:p-6">
              <p className="font-tech text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--accent-text)]">
                05 / Optimization
              </p>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {PRIORITY_OPTIONS.map((p) => {
                  const active = priority === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setPriority(p.id)}
                      className={`border-2 px-2.5 py-1.5 text-xs font-bold transition-colors ${
                        active
                          ? "border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Row 4: Optional Context + Action Bar */}
          <div className="grid grid-cols-1 gap-4 bg-[var(--bg-surface)]/55 p-5 sm:p-6 lg:grid-cols-12 lg:items-end">
            <div className="lg:col-span-4">
              <label
                htmlFor="advisor-usecase"
                className="font-tech block text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--text-secondary)]"
              >
                What are you building? (optional)
              </label>
              <input
                id="advisor-usecase"
                type="text"
                value={useCase}
                onChange={(e) => setUseCase(e.target.value)}
                placeholder="e.g. Internal codebase Q&A tool"
                className="mt-1.5 w-full border-2 border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>

            <div className="lg:col-span-5">
              <label
                htmlFor="advisor-notes"
                className="font-tech block text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--text-secondary)]"
              >
                Extra rules (optional)
              </label>
              <input
                id="advisor-notes"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. commercial Apache/MIT licence, air-gapped, low latency"
                className="mt-1.5 w-full border-2 border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>

            <div className="lg:col-span-3">
              <button
                type="submit"
                disabled={isLoading}
                className="w-full border-2 border-[var(--accent)] bg-[var(--accent)] px-5 py-2.5 text-xs font-extrabold uppercase tracking-[0.08em] text-[var(--accent-ink)] shadow-[3px_3px_0_0_var(--border-subtle)] transition-all hover:bg-[var(--accent-hover)] active:translate-y-[1px] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-55"
              >
                {isLoading ? "Evaluating Hub…" : "Run Match →"}
              </button>
            </div>
          </div>
        </div>
      </form>

      {/* Error State */}
      {error && (
        <div
          role="alert"
          className="flex flex-col items-start justify-between gap-3 border-2 border-[#f5b72a] bg-[var(--bg-card)] p-5 shadow-[4px_4px_0_0_var(--border-subtle)] sm:flex-row sm:items-center"
        >
          <p className="text-sm font-semibold text-[var(--text-primary)]">
            {error}
          </p>
          <button
            type="button"
            onClick={() => void runQuery()}
            className="shrink-0 border-2 border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-1.5 text-xs font-bold uppercase tracking-wider text-[var(--text-primary)] hover:border-[var(--border-hover)]"
          >
            Retry
          </button>
        </div>
      )}

      {/* Recommendation Results */}
      {result && (
        <section aria-label="Advisor recommendations" className="space-y-8">
          {/* Applied Rules Ledger */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-y-2 border-[var(--border-subtle)] py-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-tech text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--accent-text)]">
                Active Filters:
              </span>
              {result.appliedConstraints.map((c) => (
                <span
                  key={c}
                  className="font-tech border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2 py-0.5 text-[11px] text-[var(--text-secondary)]"
                >
                  {c}
                </span>
              ))}
            </div>
            <span className="font-tech text-xs font-bold text-[var(--text-primary)]">
              {result.recommendations.length}{" "}
              {result.recommendations.length === 1
                ? "verified match"
                : "verified matches"}
            </span>
          </div>

          {!topPick ? (
            <div className="border-2 border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 shadow-[5px_5px_0_0_var(--border-subtle)] sm:p-8">
              <p className="font-tech text-xs font-bold uppercase tracking-[0.1em] text-[#f5b72a]">
                Zero Qualified Candidates
              </p>
              <h2 className="mt-2 text-xl font-extrabold tracking-tight text-[var(--text-primary)] sm:text-2xl">
                No verified compatible models matched these constraints
              </h2>
              <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[var(--text-secondary)]">
                {result.emptyReason}
              </p>
            </div>
          ) : (
            <div className="space-y-8">
              {/* ZONE A: PRIMARY WINNER DOSSIER */}
              <article
                aria-label="Best match recommendation"
                className="border-2 border-[var(--accent-border)] bg-[var(--bg-card)] shadow-[6px_6px_0_0_var(--border-subtle)]"
              >
                {/* Top Strip */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b-2 border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-3 sm:px-6">
                  <div className="flex flex-wrap items-center gap-3">
                    <span className="font-tech bg-[var(--accent)] px-2.5 py-1 text-xs font-extrabold uppercase tracking-[0.08em] text-[var(--accent-ink)]">
                      Best Match
                    </span>
                    <span className="font-tech text-xs font-semibold text-[var(--text-secondary)]">
                      {topPick.author} /{" "}
                      <span className="text-[var(--text-primary)]">
                        {topPick.parameterDisplay}
                      </span>
                    </span>
                    <span className="font-tech hidden text-xs text-[var(--text-muted)] sm:inline">
                      · {formatCompactCount(topPick.downloads30d)} 30d downloads
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <Link
                      href={getModelPagePath(topPick.repoId)}
                      className="inline-flex items-center gap-1.5 border-2 border-[var(--accent)] bg-[var(--accent)] px-3.5 py-1.5 text-xs font-extrabold uppercase tracking-wider text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
                    >
                      <span>Open X-Ray</span>
                      <ArrowUpRight className="h-3.5 w-3.5 stroke-[2.5]" aria-hidden="true" />
                    </Link>
                    <a
                      href={topPick.hubUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 border-2 border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-1.5 text-xs font-bold uppercase tracking-wider text-[var(--text-primary)] transition-colors hover:border-[var(--border-hover)]"
                    >
                      <span>HF Card</span>
                      <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  </div>
                </div>

                {/* Main Identity & Decision Rationale */}
                <div className="p-5 sm:p-6">
                  <h2 className="break-words [overflow-wrap:anywhere] text-2xl font-extrabold tracking-tight text-[var(--text-primary)] sm:text-4xl">
                    {topPick.modelName}
                  </h2>
                  <p className="mt-2 max-w-3xl text-sm leading-relaxed text-[var(--text-secondary)] sm:text-[15px]">
                    {topPick.whySelected}
                  </p>
                </div>

                {/* 4-Cell Architectural Spec Grid (No nested boxes) */}
                <dl className="grid grid-cols-1 divide-y-2 divide-[var(--border-subtle)] border-y-2 border-[var(--border-subtle)] sm:grid-cols-2 sm:divide-y-0 lg:grid-cols-4 lg:divide-x-2">
                  {/* Cell 1: Memory */}
                  <div className="p-4 sm:border-b-2 sm:border-r-2 sm:border-[var(--border-subtle)] sm:p-5 lg:border-b-0 lg:border-r-0">
                    <dt className="font-tech text-[10px] font-bold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                      Memory Footprint
                    </dt>
                    {topPick.requiredMemoryGb !== null &&
                    topPick.usableMemoryGb !== null ? (
                      <dd className="mt-1.5 space-y-2">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="font-tech text-lg font-extrabold text-[var(--text-primary)]">
                            ~{topPick.requiredMemoryGb} GB
                          </span>
                          <span className="font-tech text-xs text-[var(--text-secondary)]">
                            of {topPick.usableMemoryGb} GB budget
                          </span>
                        </div>
                        <div
                          aria-hidden="true"
                          className="h-2 w-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
                        >
                          <div
                            className="h-full bg-[var(--accent)]"
                            style={{
                              width: `${getMemoryPercent(topPick) ?? 20}%`,
                            }}
                          />
                        </div>
                        {extractSpeedNote(topPick.hardwareSummary) && (
                          <p className="font-tech text-[11px] text-[var(--accent-text)]">
                            {extractSpeedNote(topPick.hardwareSummary)}
                          </p>
                        )}
                      </dd>
                    ) : (
                      <dd className="mt-1.5 text-sm font-bold text-[var(--text-primary)]">
                        Remote Serverless Execution
                      </dd>
                    )}
                  </div>

                  {/* Cell 2: Format */}
                  <div className="p-4 sm:border-b-2 sm:border-[var(--border-subtle)] sm:p-5 lg:border-b-0">
                    <dt className="font-tech text-[10px] font-bold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                      Weight Format
                    </dt>
                    <dd className="font-tech mt-1.5 text-sm font-bold text-[var(--text-primary)]">
                      {topPick.modelFormat}
                    </dd>
                    <dd className="mt-1 text-xs text-[var(--text-secondary)]">
                      {topPick.taskLabel}
                    </dd>
                  </div>

                  {/* Cell 3: Runtime & Deployment */}
                  <div className="p-4 sm:border-r-2 sm:border-[var(--border-subtle)] sm:p-5 lg:border-r-0">
                    <dt className="font-tech text-[10px] font-bold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                      Runtime &amp; Deployment
                    </dt>
                    <dd className="font-tech mt-1.5 text-sm font-bold text-[var(--text-primary)]">
                      {topPick.compatibleBackends.length > 0
                        ? topPick.compatibleBackends.join(", ")
                        : "Hosted API"}
                    </dd>
                    <dd className="mt-1 text-xs text-[var(--text-secondary)]">
                      {topPick.deploymentMethod}
                    </dd>
                  </div>

                  {/* Cell 4: Licence */}
                  <div className="p-4 sm:p-5">
                    <dt className="font-tech text-[10px] font-bold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                      Licence Terms
                    </dt>
                    <dd className="mt-1.5 text-sm font-bold text-[var(--text-primary)]">
                      {topPick.licenseDisplayName}
                    </dd>
                    <dd className="font-tech mt-1 inline-block border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[var(--accent-text)]">
                      {topPick.licenseBadge}
                    </dd>
                  </div>
                </dl>

                {/* Compact Privacy, Guardrails & Limitations Split Ledger */}
                <div className="grid grid-cols-1 divide-y-2 divide-[var(--border-subtle)] lg:grid-cols-2 lg:divide-x-2 lg:divide-y-0">
                  <div className="space-y-2.5 p-5 sm:p-6">
                    <p className="font-tech text-[10px] font-bold uppercase tracking-[0.1em] text-[var(--accent-text)]">
                      Privacy &amp; Data Posture
                    </p>
                    <p className="text-xs leading-relaxed text-[var(--text-primary)]">
                      <span className="font-bold">Offline execution: </span>
                      <span className="text-[var(--text-secondary)]">
                        {topPick.privacy.localOfflineAvailability}
                      </span>
                    </p>
                    <p className="text-xs leading-relaxed text-[var(--text-primary)]">
                      <span className="font-bold">Hosted policy: </span>
                      <span className="text-[var(--text-secondary)]">
                        {topPick.privacy.hostedProviderPolicy}
                      </span>
                    </p>
                  </div>

                  <div className="space-y-2.5 p-5 sm:p-6">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-tech text-[10px] font-bold uppercase tracking-[0.1em] text-[var(--accent-text)]">
                        Guardrails &amp; Limitations
                      </p>
                      <a
                        href={topPick.filesUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-tech text-[11px] font-semibold text-[var(--text-secondary)] underline underline-offset-2 hover:text-[var(--accent-text)]"
                      >
                        Verify repo files ↗
                      </a>
                    </div>
                    <ul className="space-y-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                      {topPick.privacy.runtimeSecurityNotes.map((note) => (
                        <li key={note}>• {note}</li>
                      ))}
                      {topPick.limitations.map((lim) => (
                        <li key={lim} className="text-[var(--text-primary)]">
                          • {lim}
                        </li>
                      ))}
                    </ul>
                    <p className="pt-1 text-[11px] leading-relaxed text-[var(--text-muted)]">
                      <span className="font-semibold">Unverified: </span>
                      {topPick.privacy.unknownOrUnverified.join(" ")}
                    </p>
                  </div>
                </div>
              </article>

              {/* ZONE B: COMPACT SIDE-BY-SIDE COMPARISON MATRIX (When Runner-Ups Exist) */}
              {alternatives.length > 0 && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="font-tech text-sm font-extrabold uppercase tracking-[0.08em] text-[var(--text-primary)]">
                      Side-by-Side Comparison ({result.recommendations.length}{" "}
                      Models)
                    </h3>
                    <p className="text-xs text-[var(--text-muted)]">
                      Compare memory, runtime format, licence, and privacy
                      posture across all qualified options
                    </p>
                  </div>

                  {/* Desktop Comparison Matrix Table */}
                  <div className="hidden overflow-x-auto border-2 border-[var(--border-subtle)] bg-[var(--bg-card)] shadow-[5px_5px_0_0_var(--border-subtle)] lg:block">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b-2 border-[var(--border-subtle)] bg-[var(--bg-surface)] font-tech text-[10px] uppercase tracking-[0.1em] text-[var(--text-muted)]">
                          <th className="py-3 pl-5 pr-4 font-bold">Model</th>
                          <th className="px-4 py-3 font-bold">Memory &amp; Speed</th>
                          <th className="px-4 py-3 font-bold">
                            Format &amp; Backend
                          </th>
                          <th className="px-4 py-3 font-bold">
                            Deployment &amp; Licence
                          </th>
                          <th className="px-4 py-3 font-bold">
                            Key Caveat / Details
                          </th>
                          <th className="py-3 pl-4 pr-5 text-right font-bold">
                            Inspect
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y-2 divide-[var(--border-subtle)]">
                        {result.recommendations.map((rec, idx) => {
                          const isWinner = idx === 0;
                          const isExpanded = expandedPrivacyRepo === rec.repoId;
                          const pct = getMemoryPercent(rec);
                          const speed = extractSpeedNote(rec.hardwareSummary);

                          return (
                            <Fragment key={rec.repoId}>
                              <tr
                                className={
                                  isWinner
                                    ? "bg-[var(--accent-soft)]/35"
                                    : "hover:bg-[var(--bg-surface)]/60"
                                }
                              >
                                <td className="py-4 pl-5 pr-4 align-top">
                                  <div className="flex items-center gap-2">
                                    <span
                                      className={`font-tech px-1.5 py-0.5 text-[10px] font-extrabold uppercase ${
                                        isWinner
                                          ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                                          : "border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                                      }`}
                                    >
                                      #{idx + 1}
                                    </span>
                                    <span className="font-tech text-[11px] text-[var(--text-muted)]">
                                      {rec.author} · {rec.parameterDisplay}
                                    </span>
                                  </div>
                                  <p className="mt-1.5 text-sm font-extrabold text-[var(--text-primary)]">
                                    {rec.modelName}
                                  </p>
                                </td>

                                <td className="px-4 py-4 align-top">
                                  {rec.requiredMemoryGb !== null &&
                                  rec.usableMemoryGb !== null ? (
                                    <div className="w-36 space-y-1.5">
                                      <p className="font-tech font-bold text-[var(--text-primary)]">
                                        ~{rec.requiredMemoryGb} GB{" "}
                                        <span className="font-normal text-[var(--text-muted)]">
                                          / {rec.usableMemoryGb} GB
                                        </span>
                                      </p>
                                      <div
                                        aria-hidden="true"
                                        className="h-1.5 w-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
                                      >
                                        <div
                                          className="h-full bg-[var(--accent)]"
                                          style={{ width: `${pct ?? 20}%` }}
                                        />
                                      </div>
                                      {speed && (
                                        <p className="font-tech text-[11px] text-[var(--accent-text)]">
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
                                  <p className="font-tech font-bold text-[var(--text-primary)]">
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
                                    {rec.licenseDisplayName} ({rec.licenseBadge})
                                  </p>
                                </td>

                                <td className="max-w-xs px-4 py-4 align-top">
                                  <p className="leading-snug text-[var(--text-secondary)]">
                                    {rec.limitations[0]}
                                  </p>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setExpandedPrivacyRepo(
                                        isExpanded ? null : rec.repoId
                                      )
                                    }
                                    aria-expanded={isExpanded}
                                    className="font-tech mt-1.5 inline-flex items-center gap-1 text-[11px] font-bold text-[var(--accent-text)] hover:underline"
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

                                <td className="py-4 pl-4 pr-5 text-right align-top">
                                  <div className="inline-flex items-center gap-1.5">
                                    <Link
                                      href={getModelPagePath(rec.repoId)}
                                      className="border-2 border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 font-tech text-[11px] font-bold text-[var(--text-primary)] transition-colors hover:border-[var(--accent)] hover:text-[var(--accent-text)]"
                                    >
                                      X-Ray ↗
                                    </Link>
                                    <a
                                      href={rec.hubUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="border border-[var(--border-subtle)] px-2 py-1 font-tech text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                                    >
                                      HF ↗
                                    </a>
                                  </div>
                                </td>
                              </tr>

                              {isExpanded && (
                                <tr className="bg-[var(--bg-surface)]/75">
                                  <td colSpan={6} className="px-5 py-4">
                                    <div className="grid grid-cols-3 gap-6 text-xs leading-relaxed">
                                      <div>
                                        <p className="font-tech text-[10px] font-bold uppercase tracking-wider text-[var(--accent-text)]">
                                          Why Selected
                                        </p>
                                        <p className="mt-1 text-[var(--text-secondary)]">
                                          {rec.whySelected}
                                        </p>
                                      </div>
                                      <div>
                                        <p className="font-tech text-[10px] font-bold uppercase tracking-wider text-[var(--accent-text)]">
                                          Offline &amp; Hosted Policy
                                        </p>
                                        <p className="mt-1 text-[var(--text-secondary)]">
                                          {rec.privacy.localOfflineAvailability}{" "}
                                          {rec.privacy.hostedProviderPolicy}
                                        </p>
                                      </div>
                                      <div>
                                        <p className="font-tech text-[10px] font-bold uppercase tracking-wider text-[var(--accent-text)]">
                                          Guardrails &amp; Unverified Info
                                        </p>
                                        <p className="mt-1 text-[var(--text-secondary)]">
                                          {rec.privacy.runtimeSecurityNotes.join(
                                            " "
                                          )}
                                        </p>
                                        <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                                          Unverified:{" "}
                                          {rec.privacy.unknownOrUnverified.join(
                                            " "
                                          )}
                                        </p>
                                        <a
                                          href={rec.filesUrl}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="font-tech mt-1 inline-block text-[11px] text-[var(--accent-text)] underline"
                                        >
                                          Inspect repository files ↗
                                        </a>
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

                  {/* Mobile Compact Comparison Cards (Runner-ups only, since #1 is directly above) */}
                  <div className="space-y-3 lg:hidden">
                    {alternatives.map((rec, idx) => {
                      const isExpanded = expandedPrivacyRepo === rec.repoId;
                      return (
                        <article
                          key={rec.repoId}
                          className="border-2 border-[var(--border-subtle)] bg-[var(--bg-card)] shadow-[4px_4px_0_0_var(--border-subtle)]"
                        >
                          <div className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-tech border border-[var(--border-subtle)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--text-secondary)]">
                                  #{idx + 2} ALTERNATIVE
                                </span>
                                <span className="font-tech text-[11px] text-[var(--text-muted)]">
                                  {rec.author} · {rec.parameterDisplay}
                                </span>
                              </div>
                              <h4 className="mt-1 break-words [overflow-wrap:anywhere] text-base font-extrabold text-[var(--text-primary)]">
                                {rec.modelName}
                              </h4>
                            </div>

                            <Link
                              href={getModelPagePath(rec.repoId)}
                              className="shrink-0 border-2 border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 py-1 font-tech text-[11px] font-bold text-[var(--accent-text)]"
                            >
                              X-Ray ↗
                            </Link>
                          </div>

                          <div className="grid grid-cols-2 divide-x divide-y divide-[var(--border-subtle)] text-xs">
                            <div className="p-3">
                              <p className="font-tech text-[10px] uppercase text-[var(--text-muted)]">
                                Memory
                              </p>
                              <p className="font-tech mt-0.5 font-bold text-[var(--text-primary)]">
                                {rec.requiredMemoryGb !== null
                                  ? `~${rec.requiredMemoryGb} / ${rec.usableMemoryGb} GB`
                                  : "Remote API"}
                              </p>
                            </div>
                            <div className="p-3">
                              <p className="font-tech text-[10px] uppercase text-[var(--text-muted)]">
                                Format
                              </p>
                              <p className="font-tech mt-0.5 font-bold text-[var(--text-primary)]">
                                {rec.modelFormat}
                              </p>
                            </div>
                            <div className="p-3">
                              <p className="font-tech text-[10px] uppercase text-[var(--text-muted)]">
                                Backends
                              </p>
                              <p className="font-tech mt-0.5 font-semibold text-[var(--text-secondary)]">
                                {rec.compatibleBackends.join(", ") || "API"}
                              </p>
                            </div>
                            <div className="p-3">
                              <p className="font-tech text-[10px] uppercase text-[var(--text-muted)]">
                                Licence
                              </p>
                              <p className="mt-0.5 font-semibold text-[var(--text-primary)]">
                                {rec.licenseDisplayName}
                              </p>
                            </div>
                          </div>

                          <div className="border-t border-[var(--border-subtle)] px-4 py-2.5">
                            <button
                              type="button"
                              onClick={() =>
                                setExpandedPrivacyRepo(
                                  isExpanded ? null : rec.repoId
                                )
                              }
                              aria-expanded={isExpanded}
                              className="flex w-full items-center justify-between font-tech text-[11px] font-bold text-[var(--accent-text)]"
                            >
                              <span>
                                {isExpanded
                                  ? "Hide rationale, privacy & limitations"
                                  : "View rationale, privacy & limitations"}
                              </span>
                              <ChevronDown
                                className={`h-3.5 w-3.5 transition-transform ${
                                  isExpanded ? "rotate-180" : ""
                                }`}
                                aria-hidden="true"
                              />
                            </button>

                            {isExpanded && (
                              <div className="mt-3 space-y-2 border-t border-[var(--border-subtle)] pt-3 text-xs leading-relaxed text-[var(--text-secondary)]">
                                <p>{rec.whySelected}</p>
                                <p>
                                  <span className="font-bold text-[var(--text-primary)]">
                                    Offline:{" "}
                                  </span>
                                  {rec.privacy.localOfflineAvailability}
                                </p>
                                <p>
                                  <span className="font-bold text-[var(--text-primary)]">
                                    Hosted:{" "}
                                  </span>
                                  {rec.privacy.hostedProviderPolicy}
                                </p>
                                <p>
                                  <span className="font-bold text-[var(--text-primary)]">
                                    Caveats:{" "}
                                  </span>
                                  {rec.limitations.join(" ")}
                                </p>
                                <p className="text-[11px] text-[var(--text-muted)]">
                                  Unverified:{" "}
                                  {rec.privacy.unknownOrUnverified.join(" ")}
                                </p>
                                <div className="flex items-center gap-4 pt-1 font-tech text-[11px]">
                                  <a
                                    href={rec.hubUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-[var(--accent-text)] underline"
                                  >
                                    HF Model Card ↗
                                  </a>
                                  <a
                                    href={rec.filesUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="text-[var(--text-secondary)] underline"
                                  >
                                    Repo Files ↗
                                  </a>
                                </div>
                              </div>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
