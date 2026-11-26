"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import {
  ArrowRight,
  ArrowUpRight,
  Cpu,
  ExternalLink,
  Lock,
  RefreshCw,
  Shield,
  SlidersHorizontal,
} from "lucide-react";
import type {
  AdvisorComputeMode,
  AdvisorDataSensitivity,
  AdvisorDeploymentMode,
  AdvisorPriority,
  AdvisorResponse,
  AdvisorTaskId,
} from "@/lib/advisor/advisor-engine";
import { getModelPagePath } from "@/lib/seo/site-config";

const TASKS: ReadonlyArray<{ readonly id: AdvisorTaskId; readonly label: string }> = [
  { id: "chat", label: "Chat & Assistant" },
  { id: "coding", label: "Coding & Dev" },
  { id: "speech", label: "Speech-to-Text (ASR)" },
  { id: "embeddings", label: "Search / RAG Embeddings" },
  { id: "image", label: "Image Generation" },
];

const COMPUTE_MODES: ReadonlyArray<{
  readonly id: AdvisorComputeMode;
  readonly label: string;
}> = [
  { id: "cpu-only", label: "CPU only (RAM)" },
  { id: "apple-silicon", label: "Apple Silicon (Unified)" },
  { id: "dedicated-gpu", label: "Dedicated GPU (VRAM)" },
  { id: "cloud-gpu", label: "Private Cloud GPU" },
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
  { id: "speed", label: "Fast / Low Latency" },
  { id: "quality", label: "Highest Quality" },
  { id: "low-cost", label: "Lowest Cost" },
];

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

  const needsVram =
    computeMode === "dedicated-gpu" || computeMode === "cloud-gpu";

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError(null);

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

  return (
    <div className="space-y-10">
      {/* Requirements Form */}
      <form
        onSubmit={handleSubmit}
        className="space-y-6 rounded-lg border-2 border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 shadow-[4px_4px_0_0_var(--border-subtle)] sm:p-8"
      >
        <div className="flex items-center gap-2">
          <SlidersHorizontal
            className="h-4 w-4 text-[var(--accent-text)]"
            aria-hidden="true"
          />
          <h2 className="text-sm font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
            Your Requirements &amp; Constraints
          </h2>
        </div>

        {/* 1. Task */}
        <div className="space-y-2">
          <label className="block text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
            1. Intended AI Task
          </label>
          <div className="flex flex-wrap gap-2">
            {TASKS.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTask(t.id)}
                className={`rounded-md border-2 px-3.5 py-2 text-xs font-bold transition-colors ${
                  task === t.id
                    ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* 2. Compute & Memory */}
        <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
          <div className="space-y-2">
            <label className="block text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
              2. Hardware / Compute
            </label>
            <div className="grid grid-cols-2 gap-2">
              {COMPUTE_MODES.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setComputeMode(c.id)}
                  className={`rounded-md border-2 px-3 py-2 text-left text-xs font-bold transition-colors ${
                    computeMode === c.id
                      ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-hover)]"
                  }`}
                >
                  {c.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <label
                htmlFor="advisor-ram"
                className="block text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]"
              >
                System RAM (GB)
              </label>
              <select
                id="advisor-ram"
                value={ramGb}
                onChange={(e) => setRamGb(Number(e.target.value))}
                className="font-tech w-full rounded-md border-2 border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm font-semibold text-[var(--text-primary)] focus:border-[var(--accent-border)] focus:outline-none"
              >
                {[8, 12, 16, 24, 32, 64, 128, 256].map((n) => (
                  <option key={n} value={n}>
                    {n} GB
                  </option>
                ))}
              </select>
            </div>

            {needsVram && (
              <div className="space-y-2">
                <label
                  htmlFor="advisor-vram"
                  className="block text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]"
                >
                  GPU VRAM (GB)
                </label>
                <select
                  id="advisor-vram"
                  value={vramGb}
                  onChange={(e) => setVramGb(Number(e.target.value))}
                  className="font-tech w-full rounded-md border-2 border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-sm font-semibold text-[var(--text-primary)] focus:border-[var(--accent-border)] focus:outline-none"
                >
                  {[4, 6, 8, 12, 16, 24, 48, 80].map((n) => (
                    <option key={n} value={n}>
                      {n} GB
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </div>

        {/* 3. Deployment, Privacy & Priority */}
        <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
          <div className="space-y-2">
            <label className="block text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
              3. Deployment Mode
            </label>
            <div className="flex flex-wrap gap-1.5">
              {DEPLOYMENT_MODES.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => setDeploymentMode(d.id)}
                  className={`rounded-md border px-3 py-1.5 text-xs font-bold transition-colors ${
                    deploymentMode === d.id
                      ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                  }`}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
              4. Data Sensitivity
            </label>
            <div className="flex flex-wrap gap-1.5">
              {SENSITIVITY_OPTIONS.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setDataSensitivity(s.id)}
                  className={`rounded-md border px-3 py-1.5 text-xs font-bold transition-colors ${
                    dataSensitivity === s.id
                      ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <label className="block text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
              5. Priority
            </label>
            <div className="flex flex-wrap gap-1.5">
              {PRIORITY_OPTIONS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPriority(p.id)}
                  className={`rounded-md border px-3 py-1.5 text-xs font-bold transition-colors ${
                    priority === p.id
                      ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]"
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* 4. Optional plain-language description */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-1.5">
            <label
              htmlFor="advisor-usecase"
              className="block text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]"
            >
              What are you building? (optional)
            </label>
            <input
              id="advisor-usecase"
              type="text"
              value={useCase}
              onChange={(e) => setUseCase(e.target.value)}
              placeholder="e.g. Offline internal doc search or local code helper"
              className="w-full rounded-md border-2 border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-border)] focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="advisor-notes"
              className="block text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]"
            >
              Extra constraints (optional)
            </label>
            <input
              id="advisor-notes"
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. commercial Apache/MIT licence, air-gapped, fast"
              className="w-full rounded-md border-2 border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-border)] focus:outline-none"
            />
          </div>
        </div>

        <button
          type="submit"
          disabled={isLoading}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-6 py-3 text-sm font-bold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] disabled:opacity-50"
        >
          <span>
            {isLoading ? "Checking Hugging Face models…" : "Find suitable models"}
          </span>
          {!isLoading && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
        </button>
      </form>

      {/* Error State */}
      {error && (
        <div
          role="alert"
          className="flex flex-col items-start justify-between gap-3 rounded-lg border-2 border-[var(--border-subtle)] bg-[var(--bg-card)] p-5 sm:flex-row sm:items-center"
        >
          <p className="text-sm font-medium text-[var(--text-secondary)]">
            {error}
          </p>
          <button
            type="button"
            onClick={(e) => void handleSubmit(e)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border-2 border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-bold text-[var(--text-primary)]"
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </button>
        </div>
      )}

      {/* Results */}
      {result && (
        <section aria-label="Advisor recommendations" className="space-y-6">
          {/* Applied Constraints Strip */}
          <div className="flex flex-wrap items-center gap-2">
            {result.appliedConstraints.map((c) => (
              <span
                key={c}
                className="font-tech rounded border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)]"
              >
                {c}
              </span>
            ))}
          </div>

          {result.recommendations.length === 0 ? (
            <div className="rounded-lg border-2 border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 shadow-[4px_4px_0_0_var(--border-subtle)]">
              <h3 className="text-lg font-extrabold text-[var(--text-primary)]">
                No verified compatible models found
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
                {result.emptyReason}
              </p>
            </div>
          ) : (
            <div className="space-y-6">
              {result.recommendations.map((rec, index) => (
                <article
                  key={rec.repoId}
                  className="space-y-5 rounded-lg border-2 border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 shadow-[4px_4px_0_0_var(--border-subtle)]"
                >
                  <div className="flex flex-col justify-between gap-4 border-b border-[var(--border-subtle)] pb-4 sm:flex-row sm:items-start">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-tech rounded border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-bold text-[var(--accent-text)]">
                          #{index + 1} MATCH
                        </span>
                        <span className="text-xs font-semibold text-[var(--text-secondary)]">
                          {rec.author}
                        </span>
                        <span className="font-tech text-xs font-bold text-[var(--text-primary)]">
                          · {rec.parameterDisplay}
                        </span>
                      </div>
                      <h3 className="break-words text-xl font-extrabold tracking-tight text-[var(--text-primary)] sm:text-2xl">
                        {rec.modelName}
                      </h3>
                      <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
                        {rec.whySelected}
                      </p>
                    </div>

                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      <Link
                        href={getModelPagePath(rec.repoId)}
                        className="inline-flex items-center gap-1 rounded-md bg-[var(--accent)] px-3.5 py-2 text-xs font-bold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
                      >
                        Full X-Ray Report
                        <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </Link>
                      <a
                        href={rec.hubUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-md border-2 border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-bold text-[var(--text-primary)] hover:border-[var(--border-hover)]"
                      >
                        HF Source
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </a>
                    </div>
                  </div>

                  {/* Specs Grid */}
                  <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
                      <dt className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                        <Cpu className="h-3 w-3" aria-hidden="true" />
                        Hardware Fit
                      </dt>
                      <dd className="mt-1 text-xs font-semibold leading-snug text-[var(--text-primary)]">
                        {rec.hardwareSummary}
                      </dd>
                    </div>

                    <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
                      <dt className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                        Deployment &amp; Format
                      </dt>
                      <dd className="mt-1 text-xs font-semibold text-[var(--text-primary)]">
                        {rec.deploymentMethod} · {rec.modelFormat}
                      </dd>
                    </div>

                    <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
                      <dt className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                        Compatible Backends
                      </dt>
                      <dd className="font-tech mt-1 text-xs font-semibold text-[var(--text-primary)]">
                        {rec.compatibleBackends.length > 0
                          ? rec.compatibleBackends.join(", ")
                          : "Hosted API"}
                      </dd>
                    </div>

                    <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
                      <dt className="text-[10px] font-bold uppercase tracking-wider text-[var(--text-muted)]">
                        Licence
                      </dt>
                      <dd className="mt-1 text-xs font-semibold text-[var(--text-primary)]">
                        {rec.licenseDisplayName} ({rec.licenseBadge})
                      </dd>
                    </div>
                  </dl>

                  {/* Transparent Privacy & Security Assessment (No fabricated numeric score) */}
                  <div className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                    <div className="flex items-center gap-2">
                      <Shield
                        className="h-4 w-4 text-[var(--accent-text)]"
                        aria-hidden="true"
                      />
                      <h4 className="text-xs font-extrabold uppercase tracking-wider text-[var(--text-primary)]">
                        Privacy, Provenance &amp; Runtime Considerations
                      </h4>
                    </div>

                    <div className="grid grid-cols-1 gap-3 text-xs leading-relaxed md:grid-cols-2">
                      <div>
                        <p className="font-bold text-[var(--text-primary)]">
                          Licence &amp; Provenance
                        </p>
                        <p className="text-[var(--text-secondary)]">
                          {rec.privacy.licenseAndProvenance}
                        </p>
                      </div>
                      <div>
                        <p className="flex items-center gap-1 font-bold text-[var(--text-primary)]">
                          <Lock className="h-3 w-3" aria-hidden="true" />
                          Local &amp; Offline Availability
                        </p>
                        <p className="text-[var(--text-secondary)]">
                          {rec.privacy.localOfflineAvailability}
                        </p>
                      </div>
                      <div>
                        <p className="font-bold text-[var(--text-primary)]">
                          Hosted Provider Policy
                        </p>
                        <p className="text-[var(--text-secondary)]">
                          {rec.privacy.hostedProviderPolicy}
                        </p>
                      </div>
                      <div>
                        <p className="font-bold text-[var(--text-primary)]">
                          Runtime Security Notes
                        </p>
                        <ul className="space-y-0.5 text-[var(--text-secondary)]">
                          {rec.privacy.runtimeSecurityNotes.map((n) => (
                            <li key={n}>• {n}</li>
                          ))}
                        </ul>
                      </div>
                    </div>

                    <div className="border-t border-[var(--border-subtle)] pt-2.5 text-[11px] text-[var(--text-muted)]">
                      <span className="font-bold text-[var(--text-secondary)]">
                        Unknown / unverified:{" "}
                      </span>
                      {rec.privacy.unknownOrUnverified.join(" · ")}
                    </div>
                  </div>

                  {/* Limitations & Source References */}
                  <div className="flex flex-col justify-between gap-2 text-xs text-[var(--text-muted)] sm:flex-row sm:items-center">
                    <p>
                      <span className="font-bold text-[var(--text-secondary)]">
                        Limitations:{" "}
                      </span>
                      {rec.limitations.join(" ")}
                    </p>
                    <a
                      href={rec.filesUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-tech shrink-0 underline underline-offset-2 hover:text-[var(--accent-text)]"
                    >
                      Inspect repository files →
                    </a>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
