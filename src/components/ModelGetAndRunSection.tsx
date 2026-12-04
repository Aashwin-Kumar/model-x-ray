"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  AppWindow,
  ArrowUpRight,
  Check,
  Copy,
  Download,
  ExternalLink,
  HardDrive,
  Info,
  Lock,
  Scale,
  ShieldCheck,
  Smartphone,
  Terminal,
} from "lucide-react";
import type { CompatibilityReport, HardwareCheckInput } from "@/lib/analyzer/compatibility-engine";
import type { ModelDownloadSummary } from "@/lib/analyzer/download-catalog";
import {
  CLIENT_OS_OPTIONS,
  detectClientOsFromNavigator,
  inferOsFromPresetId,
  type ClientOsFamily,
} from "@/lib/analyzer/platform-detection";
import { buildPlatformRunGuide } from "@/lib/analyzer/platform-run-guide";
import type { InstallationSnippet, ModelXRayReport } from "@/lib/analyzer/types";

interface DownloadEtaRow {
  readonly label: string;
  readonly eta: string;
}

interface ModelGetAndRunSectionProps {
  readonly report: ModelXRayReport;
  readonly compatibility: CompatibilityReport | null;
  readonly hardwareInput: HardwareCheckInput | null;
  readonly activeSnippet: InstallationSnippet | null;
  readonly liveSnippetCode: string;
  readonly activeDownloadLabel: string | null;
  readonly activeDownloadEtaRows: readonly DownloadEtaRow[];
  readonly copiedInstall: boolean;
  readonly onSelectInstallId: (id: string) => void;
  readonly onCopySnippet: (code: string) => void;
}

export function ModelGetAndRunSection({
  report,
  compatibility,
  hardwareInput,
  activeSnippet,
  liveSnippetCode,
  activeDownloadLabel,
  activeDownloadEtaRows,
  copiedInstall,
  onSelectInstallId,
  onCopySnippet,
}: ModelGetAndRunSectionProps) {
  const [osOverride, setOsOverride] = useState<ClientOsFamily | null>(null);
  const [detectedOs, setDetectedOs] = useState<ClientOsFamily>("unknown");
  const [runPathTab, setRunPathTab] = useState<"gui" | "cli">("gui");
  const [showAllFiles, setShowAllFiles] = useState(false);

  useEffect(() => {
    if (typeof navigator === "undefined") return;
    const os = detectClientOsFromNavigator(
      navigator.userAgent || "",
      navigator.platform || "",
      "",
      navigator.maxTouchPoints ?? 0
    );
    setDetectedOs(os);
  }, []);

  const effectiveOs: ClientOsFamily =
    osOverride ??
    hardwareInput?.osFamily ??
    inferOsFromPresetId(hardwareInput?.devicePresetId) ??
    "unknown";
  const resolvedOs: ClientOsFamily =
    effectiveOs === "unknown" ? detectedOs : effectiveOs;

  const runGuide = useMemo(
    () =>
      buildPlatformRunGuide({
        repoId: report.repoId,
        gated: report.gated,
        taxonomy: report.taxonomy,
        hardware: report.hardware,
        hostedInference: report.hostedInference,
        installation: report.installation,
        downloads: report.downloadCatalog,
        osFamily: resolvedOs,
        compatibility,
      }),
    [report, resolvedOs, compatibility]
  );

  // Default to Easy GUI on mobile or when GUI apps exist, else Developer CLI
  useEffect(() => {
    if (runGuide.guiApps.length === 0) {
      setRunPathTab("cli");
    }
  }, [runGuide.guiApps.length]);

  const downloads: ModelDownloadSummary | undefined = report.downloadCatalog;
  const visibleFiles = downloads
    ? showAllFiles
      ? downloads.files
      : downloads.files.slice(0, 4)
    : [];

  const activeCliOption =
    runGuide.cliOptions.find((c) => c.snippet.id === activeSnippet?.id) ??
    runGuide.cliOptions[0] ??
    null;

  const verdictBadgeClass =
    runGuide.executionVerdict === "run-locally"
      ? "bg-[var(--accent-soft)] text-[var(--accent-text)] border-[var(--accent-border)]/40"
      : runGuide.executionVerdict === "needs-smaller-quant"
        ? "bg-[var(--warn-soft)] text-[var(--warn-text)] border-[var(--warn-text)]/30"
        : "bg-[var(--badge-negative-bg)] text-[var(--badge-negative-text)] border-[var(--border-subtle)]";

  return (
    <section aria-label="Get and run this model">
      <article className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]">
        {/* Connected 4-Step Journey Header: "Your model, your device." */}
        <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 px-6 py-5 sm:px-7">
          <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
            <div className="space-y-1">
              <span className="font-tech inline-flex items-center gap-1.5 rounded-xs bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[var(--accent-text)]">
                <Terminal className="h-3 w-3" aria-hidden="true" />
                <span>Your model, your device</span>
              </span>
              <h3 className="text-xl font-bold tracking-tight text-[var(--text-primary)]">
                Get &amp; run {report.modelName}
              </h3>
            </div>

            {/* OS Override Switcher */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-tech mr-1 text-[10px] uppercase tracking-[0.1em] text-[var(--text-muted)]">
                Target OS:
              </span>
              {CLIENT_OS_OPTIONS.map((opt) => {
                const active = resolvedOs === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setOsOverride(opt.id)}
                    className={`font-tech rounded-xs border px-2 py-1 text-[11px] font-medium transition-colors ${
                      active
                        ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {opt.shortLabel}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 4-Step Progress Map */}
          <ol className="mt-4 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
            <li className="rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-2">
              <p className="font-tech text-[10px] uppercase tracking-wider text-[var(--accent-text)]">
                1. Find a model
              </p>
              <p className="mt-0.5 truncate font-semibold text-[var(--text-primary)]">
                {report.modelName}
              </p>
            </li>
            <li className="rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-2">
              <p className="font-tech text-[10px] uppercase tracking-wider text-[var(--accent-text)]">
                2. Compatibility
              </p>
              <p className="mt-0.5 truncate font-semibold text-[var(--text-primary)]">
                {compatibility
                  ? `${compatibility.deviceName} · ${runGuide.osInfo.label}`
                  : runGuide.osInfo.label}
              </p>
            </li>
            <li className="rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-2">
              <p className="font-tech text-[10px] uppercase tracking-wider text-[var(--accent-text)]">
                3. Get the model
              </p>
              <p className="mt-0.5 truncate font-semibold text-[var(--text-primary)]">
                {downloads?.downloadPermission === "public"
                  ? `${downloads.files.length} weight file${downloads.files.length === 1 ? "" : "s"}`
                  : downloads?.downloadPermission === "gated-approval-required"
                    ? "Approval required"
                    : "Official repository"}
              </p>
            </li>
            <li className="rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-2">
              <p className="font-tech text-[10px] uppercase tracking-wider text-[var(--accent-text)]">
                4. Run it
              </p>
              <p className="mt-0.5 truncate font-semibold text-[var(--text-primary)]">
                {runGuide.guiApps.length > 0 ? "App or CLI" : "Developer / Remote"}
              </p>
            </li>
          </ol>
        </div>

        <div className="divide-y divide-[var(--border-subtle)]">
          {/* Platform Verdict & Genuine Limitations */}
          <div className="space-y-3 p-6 sm:px-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span
                className={`font-tech inline-flex items-center gap-1.5 rounded-xs border px-2.5 py-1 text-[11px] font-semibold ${verdictBadgeClass}`}
              >
                {runGuide.osInfo.isMobile ? (
                  <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Info className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>{runGuide.verdictLabel}</span>
              </span>

              {runGuide.storageRequiredLabel && (
                <span className="font-tech inline-flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                  <HardDrive className="h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden="true" />
                  <span>{runGuide.storageRequiredLabel}</span>
                </span>
              )}
            </div>

            <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
              {runGuide.verdictSummary}
            </p>

            {/* OS Acceleration & Honest Limitations */}
            <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 p-3.5 text-xs">
              <p className="font-tech text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--text-primary)]">
                {runGuide.osInfo.label} Platform Notes &amp; Limitations
              </p>
              <p className="mt-1 text-[var(--text-secondary)]">
                <span className="font-semibold text-[var(--text-primary)]">
                  Hardware acceleration:{" "}
                </span>
                {runGuide.osInfo.accelerationSummary}
              </p>
              <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[var(--text-muted)]">
                {runGuide.osInfo.limitations.map((lim) => (
                  <li key={lim}>{lim}</li>
                ))}
              </ul>
            </div>
          </div>

          {/* Step 03: Verified Weight Downloads (with separate Permission, License & Redistribution) */}
          {downloads && (
            <div className="space-y-4 p-6 sm:px-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="inline-flex items-center gap-2 text-base font-semibold text-[var(--text-primary)]">
                    <Download className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                    <span>Step 3 · Get the model</span>
                  </h4>
                  <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                    Download permission, model license, and redistribution rights are verified separately.
                  </p>
                </div>
              </div>

              {/* Separate Permission / License / Redistribution Strip */}
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)]/60 p-3">
                  <p className="font-tech text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                    Download Permission
                  </p>
                  <p className="mt-1 inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                    {downloads.downloadPermission === "public" ? (
                      <>
                        <ShieldCheck className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                        <span>Public Access</span>
                      </>
                    ) : downloads.downloadPermission === "gated-approval-required" ? (
                      <>
                        <Lock className="h-3.5 w-3.5 text-[var(--warn-text)]" aria-hidden="true" />
                        <span>Approval Required (Gated)</span>
                      </>
                    ) : (
                      <span>Check Upstream Repository</span>
                    )}
                  </p>
                </div>

                <div className="rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)]/60 p-3">
                  <p className="font-tech text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                    Model License
                  </p>
                  <p className="mt-1 inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                    <Scale className="h-3.5 w-3.5 text-[var(--text-secondary)]" aria-hidden="true" />
                    <span className="truncate">{downloads.licenseDisplayName}</span>
                  </p>
                </div>

                <div className="rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)]/60 p-3">
                  <p className="font-tech text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                    Commercial &amp; Redistribution
                  </p>
                  <p className="mt-1 text-xs font-semibold text-[var(--text-primary)]">
                    {downloads.commercialUseAllowed === true
                      ? "Commercial & redistribution allowed"
                      : downloads.commercialUseAllowed === false
                        ? "Non-commercial / restricted"
                        : "Conditional — verify LICENSE file"}
                  </p>
                </div>
              </div>

              <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                {downloads.redistributionNote}
              </p>

              {/* Direct Download List (ONLY when publicly accessible) */}
              {downloads.downloadPermission === "public" && visibleFiles.length > 0 ? (
                <div className="space-y-2.5">
                  {runGuide.osInfo.isMobile &&
                    runGuide.executionVerdict !== "run-locally" && (
                      <div className="flex items-start gap-2 rounded-sm border border-[var(--warn-text)]/30 bg-[var(--warn-soft)] px-3 py-2 text-xs text-[var(--warn-text)]">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          These files are not recommended for direct local execution on {runGuide.osInfo.label}. Download on a compatible desktop/server or choose a smaller quantization.
                        </span>
                      </div>
                    )}

                  <div className="overflow-hidden rounded-md border border-[var(--border-subtle)] divide-y divide-[var(--border-subtle)]">
                    {visibleFiles.map((file) => (
                      <div
                        key={file.filename}
                        className="flex flex-col justify-between gap-2 bg-[var(--bg-surface)]/40 px-4 py-3 sm:flex-row sm:items-center"
                      >
                        <div className="min-w-0 space-y-1">
                          <p className="font-tech truncate text-xs font-semibold text-[var(--text-primary)]">
                            {file.filename}
                          </p>
                          <div className="font-tech flex flex-wrap items-center gap-2 text-[11px] text-[var(--text-muted)]">
                            <span className="rounded-xs border border-[var(--border-subtle)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)]">
                              {file.format}
                            </span>
                            {file.quantTag && (
                              <span className="rounded-xs bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-text)]">
                                {file.quantTag}
                              </span>
                            )}
                            <span className="tabular-nums">{file.sizeLabel}</span>
                            <span>·</span>
                            <span>{file.sourceLabel}</span>
                          </div>
                        </div>

                        <a
                          href={file.downloadUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-tech inline-flex min-h-[32px] shrink-0 items-center justify-center gap-1.5 rounded-sm border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-text)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--accent-ink)]"
                        >
                          <Download className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Download</span>
                        </a>
                      </div>
                    ))}
                  </div>

                  {downloads.files.length > 4 && (
                    <button
                      type="button"
                      onClick={() => setShowAllFiles((prev) => !prev)}
                      className="font-tech text-xs font-medium text-[var(--accent-text)] hover:underline"
                    >
                      {showAllFiles
                        ? "Show fewer files"
                        : `Show all ${downloads.files.length} weight files`}
                    </button>
                  )}

                  <p className="text-[11px] text-[var(--text-muted)]">
                    {downloads.runnabilityCaveat}
                  </p>
                </div>
              ) : downloads.downloadPermission === "gated-approval-required" ? (
                <div className="flex flex-col justify-between gap-3 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)]/60 p-4 sm:flex-row sm:items-center">
                  <div className="space-y-1 text-xs">
                    <p className="font-semibold text-[var(--text-primary)]">
                      License approval required before downloading weights
                    </p>
                    <p className="text-[var(--text-secondary)]">
                      Accept the publisher&apos;s access terms on the official repository, then authenticate with your token to download.
                    </p>
                  </div>
                  <a
                    href={report.hubUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-tech inline-flex shrink-0 items-center gap-1.5 rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent-border)] hover:text-[var(--accent-text)]"
                  >
                    <span>Request Access</span>
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                </div>
              ) : (
                <div className="flex flex-col justify-between gap-3 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)]/60 p-4 sm:flex-row sm:items-center">
                  <p className="text-xs text-[var(--text-secondary)]">
                    No standalone weight files were listed in the metadata. Visit the official repository for installation files.
                  </p>
                  <a
                    href={report.hubUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-tech inline-flex shrink-0 items-center gap-1.5 rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent-border)] hover:text-[var(--accent-text)]"
                  >
                    <span>Open Repository</span>
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                </div>
              )}
            </div>
          )}

          {/* Step 04: Run It — Easy GUI App vs Developer / CLI */}
          <div className="space-y-4 p-6 sm:px-7">
            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div>
                <h4 className="inline-flex items-center gap-2 text-base font-semibold text-[var(--text-primary)]">
                  <Terminal className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                  <span>Step 4 · Run it on {runGuide.osInfo.label}</span>
                </h4>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  Choose between a beginner-friendly GUI app or developer CLI/code setup.
                </p>
              </div>

              <div
                role="group"
                aria-label="Choose installation path"
                className="inline-flex rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 font-tech text-xs"
              >
                <button
                  type="button"
                  onClick={() => setRunPathTab("gui")}
                  className={`inline-flex items-center gap-1.5 rounded-xs px-3 py-1.5 font-semibold transition-colors ${
                    runPathTab === "gui"
                      ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <AppWindow className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Easy GUI App</span>
                </button>
                <button
                  type="button"
                  onClick={() => setRunPathTab("cli")}
                  className={`inline-flex items-center gap-1.5 rounded-xs px-3 py-1.5 font-semibold transition-colors ${
                    runPathTab === "cli"
                      ? "bg-[var(--accent)] text-[var(--accent-ink)]"
                      : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Developer / CLI</span>
                </button>
              </div>
            </div>

            {runPathTab === "gui" ? (
              runGuide.guiApps.length > 0 ? (
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                  {runGuide.guiApps.map((app) => (
                    <div
                      key={app.id}
                      className="flex flex-col justify-between rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 p-4"
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <h5 className="text-sm font-bold text-[var(--text-primary)]">
                              {app.name}
                            </h5>
                            <p className="font-tech text-[10px] uppercase tracking-wider text-[var(--accent-text)]">
                              {app.platformsLabel}
                            </p>
                          </div>
                          <a
                            href={app.linkUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-tech inline-flex items-center gap-1 rounded-xs border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:border-[var(--accent-border)] hover:text-[var(--accent-text)]"
                          >
                            <span>Get App</span>
                            <ExternalLink className="h-3 w-3" aria-hidden="true" />
                          </a>
                        </div>

                        <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                          {app.summary}
                        </p>

                        <ol className="list-decimal space-y-1 pl-4 text-xs text-[var(--text-primary)]">
                          {app.steps.map((step) => (
                            <li key={step}>{step}</li>
                          ))}
                        </ol>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 p-4 text-xs leading-relaxed text-[var(--text-secondary)]">
                  <p className="font-semibold text-[var(--text-primary)]">
                    No standalone local GUI app recommended for this configuration
                  </p>
                  <p className="mt-1">
                    {runGuide.osInfo.isMobile
                      ? "This model is not suitable for direct local mobile GUI execution. Switch to the Developer / CLI tab for remote server/API options, or test against a desktop hardware preset."
                      : "This workload is best run via the Python / Developer setup in the Developer / CLI tab."}
                  </p>
                </div>
              )
            ) : (
              activeSnippet && (
                <div className="space-y-3">
                  <div className="flex flex-wrap gap-2">
                    {runGuide.cliOptions.map((opt) => {
                      const isActive = opt.snippet.id === activeSnippet.id;
                      return (
                        <button
                          key={opt.snippet.id}
                          type="button"
                          onClick={() => onSelectInstallId(opt.snippet.id)}
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-1.5 text-xs font-bold transition-colors ${
                            isActive
                              ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                              : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
                          }`}
                        >
                          <span>{opt.snippet.label}</span>
                          {opt.osSupportMode === "requires-wsl2" && (
                            <span className="font-tech rounded-xs bg-[var(--warn-soft)] px-1.5 py-0.5 text-[9px] font-semibold text-[var(--warn-text)]">
                              WSL2
                            </span>
                          )}
                          {opt.osSupportMode === "unsupported" && (
                            <span className="font-tech rounded-xs bg-[var(--badge-negative-bg)] px-1.5 py-0.5 text-[9px] font-semibold text-[var(--badge-negative-text)]">
                              Server/Desktop
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  {activeCliOption && (
                    <p className="text-xs font-medium text-[var(--text-secondary)]">
                      {activeCliOption.osNote}
                    </p>
                  )}

                  <div className="relative rounded-xl border border-[var(--code-border)] bg-[var(--code-bg)] p-5 text-[#F2F4EF]">
                    <div className="mb-3 flex flex-wrap items-center justify-end gap-2 sm:absolute sm:right-3.5 sm:top-3.5 sm:mb-0">
                      {activeDownloadLabel && (
                        <span className="group/dl relative inline-flex items-center">
                          <span
                            tabIndex={activeDownloadEtaRows.length > 0 ? 0 : undefined}
                            className={`font-tech tabular-nums rounded-md bg-[#151A17] px-2.5 py-1 text-[11px] font-medium text-[#9AA59C] ${
                              activeDownloadEtaRows.length > 0
                                ? "cursor-help underline decoration-dotted decoration-[#6c776e] underline-offset-2 focus:outline-none focus-visible:ring-1 focus-visible:ring-[#B7F52A]"
                                : ""
                            }`}
                          >
                            {activeDownloadLabel}
                          </span>
                          {activeDownloadEtaRows.length > 0 && (
                            <span
                              role="tooltip"
                              className="pointer-events-none absolute bottom-full right-0 z-30 mb-2 w-56 rounded-md border border-[#2c362e] bg-[#121714] p-2.5 font-mono text-[10px] leading-snug text-[#d4ddd6] opacity-0 shadow-2xl transition-opacity duration-150 group-hover/dl:opacity-100 group-focus-within/dl:opacity-100"
                            >
                              <span className="mb-1.5 block text-[9px] font-semibold uppercase tracking-wider text-[#9AA59C]">
                                Est. download time
                              </span>
                              <span className="block space-y-1 tabular-nums">
                                {activeDownloadEtaRows.map((row) => (
                                  <span
                                    key={row.label}
                                    className="flex items-center justify-between gap-3"
                                  >
                                    <span className="text-[#9AA59C]">{row.label}</span>
                                    <span className="font-semibold text-[#f2f5f0]">
                                      {row.eta}
                                    </span>
                                  </span>
                                ))}
                              </span>
                            </span>
                          )}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => onCopySnippet(liveSnippetCode)}
                        className="inline-flex min-w-[78px] cursor-pointer items-center justify-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[#151A17] px-3 py-1 text-xs font-semibold text-[#B7F52A] transition-colors hover:border-[#B7F52A] focus:outline-none focus:ring-2 focus:ring-[#B7F52A]"
                      >
                        {copiedInstall ? (
                          <>
                            <Check className="h-3.5 w-3.5 stroke-[2.5]" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </div>
                    <pre className="overflow-x-auto font-mono text-xs leading-relaxed sm:pr-56 sm:text-[13px]">
                      <code>{liveSnippetCode}</code>
                    </pre>
                  </div>
                </div>
              )
            )}
          </div>
        </div>
      </article>
    </section>
  );
}
