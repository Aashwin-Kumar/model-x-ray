"use client";

import { Fragment, useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import { ArrowUpRight, ChevronDown, ScanLine } from "lucide-react";
import type {
  AdvisorComputeMode,
  AdvisorDataSensitivity,
  AdvisorDeploymentMode,
  AdvisorPriority,
  AdvisorResponse,
  AdvisorTaskId,
} from "@/lib/advisor/advisor-engine";
import { findDevicePreset } from "@/lib/analyzer/hardware-catalog";
import { getModelPagePath } from "@/lib/seo/site-config";
import {
  AppleSiliconChipIcon,
  CpuProcessorIcon,
  EthernetPortIcon,
  GraphicsCardIcon,
  type HardwareIconProps,
  MicrochipCircuitIcon,
  PcCaseIcon,
  RamModuleIcon,
  ServerRackIcon,
} from "./HardwareIcons";
import { detectLocalHardwareInBrowser } from "./XRayHardwareSchematics";
import { XRayMemoryBar } from "./XRayMemoryBar";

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
  readonly Icon: (props: HardwareIconProps) => ReactNode;
}> = [
  { id: "cpu-only", label: "CPU Only", Icon: CpuProcessorIcon },
  { id: "apple-silicon", label: "Apple Silicon", Icon: AppleSiliconChipIcon },
  { id: "dedicated-gpu", label: "Dedicated GPU", Icon: GraphicsCardIcon },
  { id: "cloud-gpu", label: "Cloud GPU", Icon: ServerRackIcon },
];

const DEPLOYMENT_MODES: ReadonlyArray<{
  readonly id: AdvisorDeploymentMode;
  readonly label: string;
  readonly Icon: (props: HardwareIconProps) => ReactNode;
}> = [
  { id: "local-offline", label: "Local / Offline", Icon: PcCaseIcon },
  { id: "private-cloud", label: "Private Cloud", Icon: ServerRackIcon },
  { id: "hosted-api", label: "Hosted API", Icon: EthernetPortIcon },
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
  const [gpuHintNote, setGpuHintNote] = useState<string | null>(null);

  const needsVram =
    computeMode === "dedicated-gpu" || computeMode === "cloud-gpu";

  const handleScanAdvisorGpu = () => {
    const hint = detectLocalHardwareInBrowser();
    if (!hint) {
      setGpuHintNote("Browser masked GPU hardware strings — choose manually.");
      return;
    }
    const preset = findDevicePreset(hint.suggestedPresetId);
    if (hint.platformId === "apple-silicon") {
      setComputeMode("apple-silicon");
      if (hint.approximateRamGb && [8, 12, 16, 24, 32, 64, 128, 256].includes(hint.approximateRamGb)) {
        setRamGb(hint.approximateRamGb);
      } else if (preset) {
        setRamGb(preset.defaultMemoryGiB);
      }
    } else if (hint.platformId === "workstation-cloud") {
      setComputeMode("cloud-gpu");
      if (preset && [4, 6, 8, 12, 16, 24, 48, 80].includes(preset.defaultMemoryGiB)) {
        setVramGb(preset.defaultMemoryGiB);
      }
    } else if (hint.platformId === "gaming-gpu") {
      setComputeMode("dedicated-gpu");
      if (preset && [4, 6, 8, 12, 16, 24, 48, 80].includes(preset.defaultMemoryGiB)) {
        setVramGb(preset.defaultMemoryGiB);
      }
      if (hint.approximateRamGb && [8, 12, 16, 24, 32, 64, 128, 256].includes(hint.approximateRamGb)) {
        setRamGb(hint.approximateRamGb);
      }
    } else {
      setComputeMode("cpu-only");
      if (hint.approximateRamGb && [8, 12, 16, 24, 32, 64, 128, 256].includes(hint.approximateRamGb)) {
        setRamGb(hint.approximateRamGb);
      }
    }
    setGpuHintNote(`Detected ${hint.rendererSummary} · verify exact memory dropdowns.`);
  };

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
      {/* Precision 1px Hairline Specification Sheet Form */}
      <form
        onSubmit={handleSubmit}
        className="overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)]"
      >
        {/* Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-3 sm:px-6">
          <span className="font-tech text-[11px] font-medium uppercase tracking-[0.12em] text-[var(--text-primary)]">
            System &amp; Workload Specification
          </span>
          <span className="font-tech text-[11px] text-[var(--text-muted)]">
            100% Rule-Based · Live Hub Metadata
          </span>
        </div>

        <div className="divide-y divide-[var(--border-subtle)]">
          {/* Row 1: Task */}
          <div className="p-5 sm:p-6">
            <div className="flex flex-col gap-3.5 lg:flex-row lg:items-center lg:justify-between">
              <div className="lg:w-48 lg:shrink-0">
                <p className="font-tech text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--accent-text)]">
                  01 · Workload
                </p>
                <p className="mt-1 text-sm font-semibold text-[var(--text-primary)]">
                  Intended AI task
                </p>
              </div>

              <div className="grid flex-1 grid-cols-2 gap-px overflow-hidden rounded-sm border border-[var(--border-subtle)] bg-[var(--border-subtle)] sm:grid-cols-6 lg:grid-cols-5">
                {TASKS.map((t, idx) => {
                  const active = task === t.id;
                  const taskSpan =
                    idx === 4
                      ? "col-span-2 sm:col-span-3 lg:col-span-1"
                      : idx === 3
                        ? "col-span-1 sm:col-span-3 lg:col-span-1"
                        : "col-span-1 sm:col-span-2 lg:col-span-1";
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setTask(t.id)}
                      className={`${taskSpan} flex flex-col justify-between px-3.5 py-3 text-left transition-colors focus:z-10 focus:outline-none focus:ring-1 focus:ring-inset focus:ring-[var(--accent)] ${
                        active
                          ? "bg-[var(--bg-surface)] text-[var(--text-primary)] ring-1 ring-inset ring-[var(--accent-border)]"
                          : "bg-[var(--bg-card)] text-[var(--text-primary)] hover:bg-[var(--bg-surface)]"
                      }`}
                    >
                      <span
                        className={`font-tech text-[10px] font-medium uppercase tracking-wider ${
                          active
                            ? "text-[var(--accent-text)]"
                            : "text-[var(--text-muted)]"
                        }`}
                      >
                        {t.tag}
                      </span>
                      <span className="mt-1.5 text-xs font-semibold leading-tight">
                        {t.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Row 2: Compute & Memory */}
          <div className="grid grid-cols-1 divide-y divide-[var(--border-subtle)] lg:grid-cols-12 lg:divide-x lg:divide-y-0">
            <div className="p-5 sm:p-6 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-tech text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--accent-text)]">
                  02 · Hardware Target
                </p>
                <button
                  type="button"
                  onClick={handleScanAdvisorGpu}
                  className="font-tech inline-flex items-center gap-1.5 text-[11px] text-[var(--accent-text)] hover:underline"
                >
                  <ScanLine className="h-3 w-3" aria-hidden="true" />
                  <span>Scan browser GPU</span>
                </button>
              </div>
              <div className="mt-3 grid grid-cols-2 gap-px overflow-hidden rounded-sm border border-[var(--border-subtle)] bg-[var(--border-subtle)] sm:grid-cols-4">
                {COMPUTE_MODES.map((c) => {
                  const active = computeMode === c.id;
                  const ComputeIcon = c.Icon;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setComputeMode(c.id)}
                      className={`group flex flex-col items-start justify-between gap-2 px-3 py-3 text-left text-xs font-semibold transition-colors focus:z-10 focus:outline-none focus:ring-1 focus:ring-inset focus:ring-[var(--accent)] ${
                        active
                          ? "bg-[var(--bg-surface)] text-[var(--accent-text)] ring-1 ring-inset ring-[var(--accent-border)]"
                          : "bg-[var(--bg-card)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <ComputeIcon
                        className={`h-6 w-6 transition-colors ${
                          active
                            ? "text-[var(--accent-text)]"
                            : "text-[var(--text-muted)] group-hover:text-[var(--text-primary)]"
                        }`}
                      />
                      <span>{c.label}</span>
                    </button>
                  );
                })}
              </div>
              {gpuHintNote && (
                <p className="font-tech mt-2 text-[11px] text-[var(--text-muted)]">
                  {gpuHintNote}
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3 p-5 sm:p-6 lg:col-span-5 lg:items-center">
              <div>
                <label
                  htmlFor="advisor-ram"
                  className="font-tech inline-flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--text-muted)]"
                >
                  <RamModuleIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
                  <span>System RAM</span>
                </label>
                <select
                  id="advisor-ram"
                  value={ramGb}
                  onChange={(e) => setRamGb(Number(e.target.value))}
                  className="font-tech mt-2 w-full rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm font-medium text-[var(--text-primary)] focus:border-[var(--accent-border)] focus:outline-none"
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
                  className="font-tech inline-flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--text-muted)]"
                >
                  <GraphicsCardIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
                  <span>GPU VRAM</span>
                </label>
                <select
                  id="advisor-vram"
                  disabled={!needsVram}
                  value={vramGb}
                  onChange={(e) => setVramGb(Number(e.target.value))}
                  className="font-tech mt-2 w-full rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm font-medium text-[var(--text-primary)] focus:border-[var(--accent-border)] focus:outline-none disabled:cursor-not-allowed"
                >
                  {needsVram ? (
                    [4, 6, 8, 12, 16, 24, 48, 80].map((n) => (
                      <option key={n} value={n}>
                        {n} GB
                      </option>
                    ))
                  ) : (
                    <option value={vramGb}>N/A (Unified / CPU)</option>
                  )}
                </select>
              </div>
            </div>
          </div>

          {/* Row 3: Deployment, Sensitivity, Priority */}
          <div className="grid grid-cols-1 divide-y divide-[var(--border-subtle)] md:grid-cols-3 md:divide-x md:divide-y-0">
            <div className="p-5 sm:p-6">
              <p className="font-tech text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--accent-text)]">
                03 · Deployment
              </p>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {DEPLOYMENT_MODES.map((d) => {
                  const active = deploymentMode === d.id;
                  const DeployIcon = d.Icon;
                  return (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => setDeploymentMode(d.id)}
                      className={`inline-flex items-center gap-1.5 rounded-sm border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                        active
                          ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <DeployIcon className="h-3.5 w-3.5 shrink-0" />
                      <span>{d.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="p-5 sm:p-6">
              <p className="font-tech text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--accent-text)]">
                04 · Data Sensitivity
              </p>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {SENSITIVITY_OPTIONS.map((s) => {
                  const active = dataSensitivity === s.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setDataSensitivity(s.id)}
                      className={`rounded-sm border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                        active
                          ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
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
              <p className="font-tech text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--accent-text)]">
                05 · Optimization
              </p>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {PRIORITY_OPTIONS.map((p) => {
                  const active = priority === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setPriority(p.id)}
                      className={`rounded-sm border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                        active
                          ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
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
                className="font-tech block text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--text-muted)]"
              >
                What are you building? (optional)
              </label>
              <input
                id="advisor-usecase"
                type="text"
                value={useCase}
                onChange={(e) => setUseCase(e.target.value)}
                placeholder="e.g. Internal codebase Q&A tool"
                className="mt-1.5 w-full rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-border)] focus:outline-none"
              />
            </div>

            <div className="lg:col-span-5">
              <label
                htmlFor="advisor-notes"
                className="font-tech block text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--text-muted)]"
              >
                Extra rules (optional)
              </label>
              <input
                id="advisor-notes"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. commercial Apache/MIT licence, air-gapped, low latency"
                className="mt-1.5 w-full rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-border)] focus:outline-none"
              />
            </div>

            <div className="lg:col-span-3">
              <button
                type="submit"
                disabled={isLoading}
                className="font-tech w-full rounded-sm bg-[var(--accent)] px-5 py-2.5 text-xs font-semibold uppercase tracking-[0.08em] text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-55"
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
          className="flex flex-col items-start justify-between gap-3 rounded-md border border-[#f5b72a]/60 bg-[var(--bg-card)] p-5 sm:flex-row sm:items-center"
        >
          <p className="text-sm font-medium text-[var(--text-primary)]">
            {error}
          </p>
          <button
            type="button"
            onClick={() => void runQuery()}
            className="font-tech shrink-0 rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-1.5 text-xs font-medium uppercase tracking-wider text-[var(--text-primary)] hover:border-[var(--border-hover)]"
          >
            Retry
          </button>
        </div>
      )}

      {/* Recommendation Results */}
      {result && (
        <section aria-label="Advisor recommendations" className="space-y-8">
          {/* Applied Rules Ledger */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-y border-[var(--border-subtle)] py-3">
            <div className="font-tech flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-xs text-[var(--text-secondary)]">
              <span className="text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--accent-text)]">
                Active Constraints:
              </span>
              <span>{result.appliedConstraints.join(" · ")}</span>
            </div>
            <span className="font-tech shrink-0 text-xs font-semibold text-[var(--text-primary)]">
              {result.recommendations.length}{" "}
              {result.recommendations.length === 1
                ? "verified match"
                : "verified matches"}
            </span>
          </div>

          {!topPick ? (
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
          ) : (
            <div className="space-y-8">
              {/* ZONE A: PRIMARY WINNER DOSSIER */}
              <article
                aria-label="Best match recommendation"
                className="overflow-hidden rounded-md border border-[var(--accent-border)] bg-[var(--bg-card)]"
              >
                {/* Top Strip */}
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-3 sm:px-6">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-tech rounded-xs bg-[var(--accent)] px-2 py-0.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--accent-ink)]">
                      Best Match
                    </span>
                    <span className="font-tech text-xs text-[var(--text-secondary)]">
                      {topPick.author} ·{" "}
                      <span className="font-medium text-[var(--text-primary)]">
                        {topPick.parameterDisplay}
                      </span>
                      <span className="hidden text-[var(--text-muted)] sm:inline">
                        {" "}
                        · {formatCompactCount(topPick.downloads30d)} 30d dl
                      </span>
                    </span>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <Link
                      href={getModelPagePath(topPick.repoId)}
                      className="font-tech inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-sm bg-[var(--accent)] px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
                    >
                      <span>Open X-Ray</span>
                      <ArrowUpRight className="h-3.5 w-3.5 shrink-0 stroke-[2.25]" aria-hidden="true" />
                    </Link>
                    <a
                      href={topPick.hubUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-tech inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-hover)]"
                    >
                      <span>HF Card</span>
                      <ArrowUpRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    </a>
                  </div>
                </div>

                {/* Main Identity, Rationale & Full-RAM X-Ray Ruler */}
                <div className="space-y-5 p-5 sm:p-6">
                  <div>
                    <h2 className="break-words [overflow-wrap:anywhere] text-2xl font-semibold tracking-tight text-[var(--text-primary)] sm:text-4xl">
                      {topPick.modelName}
                    </h2>
                    <p className="mt-2 max-w-3xl text-sm leading-relaxed text-[var(--text-secondary)] sm:text-[15px]">
                      {topPick.whySelected}
                    </p>
                  </div>

                  {topPick.requiredMemoryGb !== null &&
                    topPick.usableMemoryGb !== null &&
                    topPick.totalSystemMemoryGb !== null && (
                      <div className="rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)]/65 p-4">
                        <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-2 text-xs">
                          <span className="font-tech text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--text-muted)]">
                            Memory Allocation Map
                          </span>
                          <span className="font-tech text-xs text-[var(--text-secondary)]">
                            <span className="font-medium text-[var(--text-primary)]">
                              ~{topPick.requiredMemoryGb} GB
                            </span>{" "}
                            of {topPick.usableMemoryGb} GB usable
                            {topPick.estTokPerSec ? (
                              <>
                                {" "}
                                ·{" "}
                                <span
                                  title={`Bandwidth-bound decode estimate: memory bus bandwidth ÷ ~${topPick.weightsMemoryGb ?? topPick.requiredMemoryGb} GB active weights ≈ ${topPick.estTokPerSec} tok/s`}
                                  className="cursor-help border-b border-dotted border-[var(--text-muted)] tabular-nums"
                                >
                                  est. {topPick.estTokPerSec} tok/s
                                </span>
                              </>
                            ) : null}
                            {topPick.safeContextTokens
                              ? ` · ~${Math.round(topPick.safeContextTokens / 1000)}k max ctx`
                              : ""}
                          </span>
                        </div>
                        <XRayMemoryBar
                          installedTotal={topPick.totalSystemMemoryGb}
                          osReserved={Math.max(
                            0,
                            Math.round(
                              (topPick.totalSystemMemoryGb -
                                topPick.usableMemoryGb) *
                                10
                            ) / 10
                          )}
                          weights={
                            topPick.weightsMemoryGb ??
                            Math.max(0.1, topPick.requiredMemoryGb * 0.85)
                          }
                          kvCache={
                            topPick.kvAndOverheadGb ??
                            Math.max(0.1, topPick.requiredMemoryGb * 0.15)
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
                </div>

                {/* 4-Cell Architectural Spec Grid (Collapsed 1px Hairline) */}
                <dl className="grid grid-cols-1 gap-px border-y border-[var(--border-subtle)] bg-[var(--border-subtle)] sm:grid-cols-2 lg:grid-cols-4">
                  {/* Cell 1: Memory & Speed */}
                  <div className="bg-[var(--bg-card)] p-4 sm:p-5">
                    <dt className="font-tech inline-flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--text-muted)]">
                      <RamModuleIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
                      <span>Memory &amp; Throughput</span>
                    </dt>
                    {topPick.requiredMemoryGb !== null &&
                    topPick.usableMemoryGb !== null ? (
                      <dd className="font-tech mt-1.5 space-y-1">
                        <p className="text-sm font-semibold text-[var(--text-primary)]">
                          ~{topPick.requiredMemoryGb} GB{" "}
                          <span className="font-normal text-[var(--text-muted)]">
                            / {topPick.usableMemoryGb} GB
                          </span>
                        </p>
                        <p className="text-xs text-[var(--accent-text)]">
                          {topPick.estTokPerSec ? (
                            <span
                              title={`Bandwidth-bound decode estimate: memory bus bandwidth ÷ ~${topPick.weightsMemoryGb ?? topPick.requiredMemoryGb} GB active weights ≈ ${topPick.estTokPerSec} tok/s`}
                              className="cursor-help border-b border-dotted border-[var(--accent-border)] tabular-nums"
                            >
                              est. {topPick.estTokPerSec} tok/s
                            </span>
                          ) : (
                            extractSpeedNote(topPick.hardwareSummary) ??
                            "Verified memory fit"
                          )}
                        </p>
                      </dd>
                    ) : (
                      <dd className="font-tech mt-1.5 text-sm font-semibold text-[var(--text-primary)]">
                        Remote Serverless API
                      </dd>
                    )}
                  </div>

                  {/* Cell 2: Format */}
                  <div className="bg-[var(--bg-card)] p-4 sm:p-5">
                    <dt className="font-tech inline-flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--text-muted)]">
                      <MicrochipCircuitIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
                      <span>Weight Format</span>
                    </dt>
                    <dd className="font-tech mt-1.5 text-sm font-semibold text-[var(--text-primary)]">
                      {topPick.modelFormat}
                    </dd>
                    <dd className="mt-1 text-xs text-[var(--text-secondary)]">
                      {topPick.taskLabel}
                    </dd>
                  </div>

                  {/* Cell 3: Runtime & Deployment */}
                  <div className="bg-[var(--bg-card)] p-4 sm:p-5">
                    <dt className="font-tech inline-flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--text-muted)]">
                      <ServerRackIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
                      <span>Runtime &amp; Deployment</span>
                    </dt>
                    <dd className="font-tech mt-1.5 text-sm font-semibold text-[var(--text-primary)]">
                      {topPick.compatibleBackends.length > 0
                        ? topPick.compatibleBackends.join(" · ")
                        : "Hosted API"}
                    </dd>
                    <dd className="mt-1 text-xs text-[var(--text-secondary)]">
                      {topPick.deploymentMethod}
                    </dd>
                  </div>

                  {/* Cell 4: Licence */}
                  <div className="bg-[var(--bg-card)] p-4 sm:p-5">
                    <dt className="font-tech text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--text-muted)]">
                      Licence Terms
                    </dt>
                    <dd className="mt-1.5 text-sm font-semibold text-[var(--text-primary)]">
                      {topPick.licenseDisplayName}
                    </dd>
                    <dd className="font-tech mt-1 inline-block rounded-xs border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-medium uppercase tracking-wider text-[var(--accent-text)]">
                      {topPick.licenseBadge}
                    </dd>
                  </div>
                </dl>

                {/* Compact Privacy, Guardrails & Limitations Split Ledger */}
                <div className="grid grid-cols-1 divide-y divide-[var(--border-subtle)] lg:grid-cols-2 lg:divide-x lg:divide-y-0">
                  <div className="space-y-2.5 p-5 sm:p-6">
                    <p className="font-tech text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--accent-text)]">
                      Privacy &amp; Data Posture
                    </p>
                    <p className="text-xs leading-relaxed text-[var(--text-primary)]">
                      <span className="font-semibold">Offline execution: </span>
                      <span className="text-[var(--text-secondary)]">
                        {topPick.privacy.localOfflineAvailability}
                      </span>
                    </p>
                    <p className="text-xs leading-relaxed text-[var(--text-primary)]">
                      <span className="font-semibold">Hosted policy: </span>
                      <span className="text-[var(--text-secondary)]">
                        {topPick.privacy.hostedProviderPolicy}
                      </span>
                    </p>
                  </div>

                  <div className="space-y-2.5 p-5 sm:p-6">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-tech text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--accent-text)]">
                        Guardrails &amp; Limitations
                      </p>
                      <a
                        href={topPick.filesUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-tech text-[11px] text-[var(--text-secondary)] hover:text-[var(--accent-text)]"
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
                      <span className="font-medium">Unverified: </span>
                      {topPick.privacy.unknownOrUnverified.join(" ")}
                    </p>
                  </div>
                </div>
              </article>

              {/* ZONE B: COMPACT SIDE-BY-SIDE COMPARISON MATRIX (When Runner-Ups Exist) */}
              {alternatives.length > 0 && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h3 className="font-tech text-xs font-semibold uppercase tracking-[0.1em] text-[var(--text-primary)]">
                      Side-by-Side Comparison ({result.recommendations.length}{" "}
                      Models)
                    </h3>
                    <p className="text-xs text-[var(--text-muted)]">
                      Compare memory footprint, runtime format, licence, and
                      privacy posture
                    </p>
                  </div>

                  {/* Desktop Comparison Matrix Table */}
                  <div className="hidden overflow-x-auto rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] lg:block">
                    <table className="w-full border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] font-tech text-[10px] uppercase tracking-[0.1em] text-[var(--text-muted)]">
                          <th className="py-3 pl-5 pr-4 font-medium">Model</th>
                          <th className="px-4 py-3 font-medium">Memory &amp; Speed</th>
                          <th className="px-4 py-3 font-medium">
                            Format &amp; Backend
                          </th>
                          <th className="px-4 py-3 font-medium">
                            Deployment &amp; Licence
                          </th>
                          <th className="px-4 py-3 font-medium">
                            Key Caveat / Details
                          </th>
                          <th className="whitespace-nowrap py-3 pl-4 pr-5 text-right font-medium">
                            Inspect
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[var(--border-subtle)]">
                        {result.recommendations.map((rec, idx) => {
                          const isWinner = idx === 0;
                          const isExpanded = expandedPrivacyRepo === rec.repoId;
                          const speed =
                            rec.estTokPerSec !== null
                              ? `est. ${rec.estTokPerSec} tok/s`
                              : extractSpeedNote(rec.hardwareSummary);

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
                                      className={`font-tech rounded-xs px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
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
                                  <p className="mt-1.5 text-sm font-semibold text-[var(--text-primary)]">
                                    {rec.modelName}
                                  </p>
                                </td>

                                <td className="px-4 py-4 align-top">
                                  {rec.requiredMemoryGb !== null &&
                                  rec.usableMemoryGb !== null ? (
                                    <div className="w-40 space-y-1.5">
                                      <p className="font-tech font-medium text-[var(--text-primary)]">
                                        ~{rec.requiredMemoryGb} GB{" "}
                                        <span className="font-normal text-[var(--text-muted)]">
                                          / {rec.usableMemoryGb} GB
                                        </span>
                                      </p>
                                      <XRayMemoryBar
                                        installedTotal={
                                          rec.totalSystemMemoryGb ??
                                          rec.usableMemoryGb
                                        }
                                        osReserved={Math.max(
                                          0,
                                          (rec.totalSystemMemoryGb ??
                                            rec.usableMemoryGb) -
                                            rec.usableMemoryGb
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

                                <td className="whitespace-nowrap py-4 pl-4 pr-5 text-right align-top">
                                  <div className="inline-flex items-center gap-1.5 whitespace-nowrap">
                                    <Link
                                      href={getModelPagePath(rec.repoId)}
                                      className="font-tech inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--accent-text)]"
                                    >
                                      <span>X-Ray</span>
                                      <ArrowUpRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                                    </Link>
                                    <a
                                      href={rec.hubUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="font-tech inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-sm border border-[var(--border-subtle)] px-2 py-1 text-[11px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
                                    >
                                      <span>HF</span>
                                      <ArrowUpRight className="h-3 w-3 shrink-0" aria-hidden="true" />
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
                          className="overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)]"
                        >
                          <div className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3">
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <span className="font-tech rounded-xs border border-[var(--border-subtle)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">
                                  #{idx + 2} ALTERNATIVE
                                </span>
                                <span className="font-tech text-[11px] text-[var(--text-muted)]">
                                  {rec.author} · {rec.parameterDisplay}
                                </span>
                              </div>
                              <h4 className="mt-1 break-words [overflow-wrap:anywhere] text-base font-semibold text-[var(--text-primary)]">
                                {rec.modelName}
                              </h4>
                            </div>

                            <Link
                              href={getModelPagePath(rec.repoId)}
                              className="font-tech inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 py-1 text-[11px] font-medium text-[var(--accent-text)] transition-colors hover:border-[var(--accent-border)]"
                            >
                              <span>X-Ray</span>
                              <ArrowUpRight className="h-3 w-3 shrink-0" aria-hidden="true" />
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
