"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  AppWindow,
  ArrowUpRight,
  Check,
  ChevronDown,
  Copy,
  Download,
  ExternalLink,
  Globe,
  HardDrive,
  Info,
  Laptop,
  Lock,
  Scale,
  ShieldCheck,
  Smartphone,
  Terminal,
} from "lucide-react";
import type { CompatibilityReport, HardwareCheckInput } from "@/lib/analyzer/compatibility-engine";
import {
  summarizeDownloadOptionsForUser,
  type ModelDownloadSummary,
} from "@/lib/analyzer/download-catalog";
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
  const [showSplitShards, setShowSplitShards] = useState(false);
  const [showDesktopDetails, setShowDesktopDetails] = useState(false);
  const [copiedPageUrl, setCopiedPageUrl] = useState(false);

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

  // Default to Easy App when GUI apps exist, otherwise Terminal / Code
  useEffect(() => {
    if (runGuide.guiApps.length === 0) {
      setRunPathTab("cli");
    } else {
      setRunPathTab("gui");
    }
  }, [runGuide.guiApps.length]);

  const downloads: ModelDownloadSummary | undefined = report.downloadCatalog;
  const downloadGuide = useMemo(
    () =>
      downloads
        ? summarizeDownloadOptionsForUser(downloads, compatibility)
        : null,
    [downloads, compatibility]
  );
  const visibleEntries = downloadGuide
    ? showAllFiles
      ? downloadGuide.entries
      : downloadGuide.entries.slice(0, 4)
    : [];

  const activeCliOption =
    runGuide.cliOptions.find((c) => c.snippet.id === activeSnippet?.id) ??
    runGuide.cliOptions[0] ??
    null;

  const isBlockedOnCurrentOs =
    runGuide.executionVerdict === "needs-remote-or-desktop";
  const hideDownloadsAndCliByDefault =
    isBlockedOnCurrentOs ||
    (runGuide.osInfo.isMobile && runGuide.executionVerdict !== "run-locally");

  const verdictBadgeClass =
    runGuide.executionVerdict === "run-locally"
      ? "bg-[var(--accent-soft)] text-[var(--accent-text)] border-[var(--accent-border)]/40"
      : runGuide.executionVerdict === "needs-smaller-quant"
        ? "bg-[var(--warn-soft)] text-[var(--warn-text)] border-[var(--warn-text)]/30"
        : "bg-[var(--badge-negative-bg)] text-[var(--badge-negative-text)] border-[var(--border-subtle)]";

  const handleCopyLinkForDesktop = async () => {
    if (typeof window === "undefined") return;
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedPageUrl(true);
      window.setTimeout(() => setCopiedPageUrl(false), 1800);
    } catch {
      setCopiedPageUrl(false);
    }
  };

  return (
    <section aria-label="Can you run it and what to do next">
      <article className="overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)]">
        {/* Clean Header + OS Selector */}
        <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 px-5 py-5 sm:px-7">
          <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
            <div className="space-y-1">
              <span className="font-tech inline-flex items-center gap-1.5 rounded-xs bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] text-[var(--accent-text)]">
                {runGuide.osInfo.isMobile ? (
                  <Smartphone className="h-3 w-3" aria-hidden="true" />
                ) : (
                  <Terminal className="h-3 w-3" aria-hidden="true" />
                )}
                <span>Can it run on {runGuide.osInfo.label}?</span>
              </span>
              <h3 className="text-xl font-bold tracking-tight text-[var(--text-primary)]">
                Get &amp; use {report.modelName}
              </h3>
            </div>

            {/* OS Override Switcher */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-tech mr-1 text-[10px] uppercase tracking-[0.1em] text-[var(--text-muted)]">
                Checking for:
              </span>
              {CLIENT_OS_OPTIONS.map((opt) => {
                const active = resolvedOs === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setOsOverride(opt.id);
                      setShowDesktopDetails(false);
                    }}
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
        </div>

        <div className="divide-y divide-[var(--border-subtle)]">
          {/* Plain-English Verdict + Single Clear Next Action */}
          <div className="space-y-4 p-5 sm:px-7 sm:py-6">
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

              {runGuide.storageRequiredLabel && !isBlockedOnCurrentOs && (
                <span className="font-tech inline-flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                  <HardDrive className="h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden="true" />
                  <span>{runGuide.storageRequiredLabel}</span>
                </span>
              )}
            </div>

            <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
              {runGuide.verdictSummary}
            </p>

            {/* Clear "What to do next" Box */}
            <div className="rounded-md border border-[var(--accent-border)]/45 bg-[var(--accent-soft)]/60 p-4">
              <p className="font-tech text-[10px] font-bold uppercase tracking-[0.1em] text-[var(--accent-text)]">
                What to do next
              </p>
              <p className="mt-1 text-sm font-medium leading-snug text-[var(--text-primary)]">
                {runGuide.headlineAction}
              </p>

              {/* Actionable paths when blocked or mobile needs remote/desktop */}
              {hideDownloadsAndCliByDefault && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {report.hostedInference.available && (
                    <a
                      href={report.hubUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-tech inline-flex items-center gap-1.5 rounded-sm bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
                    >
                      <Globe className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Use Online (Hosted API)</span>
                      <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleCopyLinkForDesktop()}
                    className="font-tech inline-flex items-center gap-1.5 rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--accent-text)]"
                  >
                    {copiedPageUrl ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                        <span>Link copied for computer</span>
                      </>
                    ) : (
                      <>
                        <Laptop className="h-3.5 w-3.5 text-[var(--text-secondary)]" aria-hidden="true" />
                        <span>Save link for PC / Mac</span>
                      </>
                    )}
                  </button>
                  {runGuide.osInfo.isMobile && (
                    <button
                      type="button"
                      onClick={() => {
                        setOsOverride("windows");
                        setShowDesktopDetails(true);
                      }}
                      className="font-tech inline-flex items-center gap-1 rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      <span>Check PC / Mac setup instead</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Concise OS Reality Notes */}
            <details className="group rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)]/45 px-3.5 py-2.5 text-xs">
              <summary className="font-tech flex cursor-pointer list-none items-center justify-between text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--text-secondary)]">
                <span>Why &amp; {runGuide.osInfo.label} limits</span>
                <ChevronDown className="h-3.5 w-3.5 transition-transform group-open:rotate-180" aria-hidden="true" />
              </summary>
              <div className="mt-2.5 space-y-1.5 border-t border-[var(--border-subtle)] pt-2.5">
                <p className="text-[var(--text-secondary)]">
                  <span className="font-semibold text-[var(--text-primary)]">
                    Acceleration:{" "}
                  </span>
                  {runGuide.osInfo.accelerationSummary}
                </p>
                <ul className="list-disc space-y-1 pl-4 text-[var(--text-muted)]">
                  {runGuide.osInfo.limitations.map((lim) => (
                    <li key={lim}>{lim}</li>
                  ))}
                </ul>
              </div>
            </details>
          </div>

          {/* Toggle when model can't run on selected device (stops fake download/run flows!) */}
          {hideDownloadsAndCliByDefault && !showDesktopDetails && (
            <div className="flex flex-wrap items-center justify-between gap-3 bg-[var(--bg-surface)]/30 px-5 py-4 sm:px-7">
              <p className="text-xs text-[var(--text-muted)]">
                Raw weight files and server commands are hidden because this model won&apos;t run as-is on {runGuide.osInfo.label}.
              </p>
              <button
                type="button"
                onClick={() => setShowDesktopDetails(true)}
                className="font-tech inline-flex shrink-0 items-center gap-1.5 rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-1.5 text-[11px] font-medium text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
              >
                <span>Show raw files &amp; server commands anyway</span>
                <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          )}

          {/* Downloads & Rights (shown directly ONLY when actually usable on target OS/device) */}
          {(!hideDownloadsAndCliByDefault || showDesktopDetails) && downloads && (
            <div className="space-y-4 p-5 sm:px-7 sm:py-6">
              <div>
                <h4 className="inline-flex items-center gap-2 text-base font-semibold text-[var(--text-primary)]">
                  <Download className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                  <span>Download files &amp; license rights</span>
                </h4>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  Access permission, license, and commercial rights are checked separately before downloading.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div className="rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)]/60 p-3">
                  <p className="font-tech text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                    Download Access
                  </p>
                  <p className="mt-1 inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                    {downloads.downloadPermission === "public" ? (
                      <>
                        <ShieldCheck className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                        <span>Public (No login needed)</span>
                      </>
                    ) : downloads.downloadPermission === "gated-approval-required" ? (
                      <>
                        <Lock className="h-3.5 w-3.5 text-[var(--warn-text)]" aria-hidden="true" />
                        <span>Approval Required</span>
                      </>
                    ) : (
                      <span>Check Official Page</span>
                    )}
                  </p>
                </div>

                <div className="rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)]/60 p-3">
                  <p className="font-tech text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                    License
                  </p>
                  <p className="mt-1 inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                    <Scale className="h-3.5 w-3.5 text-[var(--text-secondary)]" aria-hidden="true" />
                    <span className="truncate">{downloads.licenseDisplayName}</span>
                  </p>
                </div>

                <div className="rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)]/60 p-3">
                  <p className="font-tech text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                    Commercial &amp; Sharing
                  </p>
                  <p className="mt-1 text-xs font-semibold text-[var(--text-primary)]">
                    {downloads.commercialUseAllowed === true
                      ? "Allowed (commercial & sharing)"
                      : downloads.commercialUseAllowed === false
                        ? "Non-commercial / restricted"
                        : "Check LICENSE file first"}
                  </p>
                </div>
              </div>

              <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                {downloads.redistributionNote}
              </p>

              {downloads.downloadPermission === "public" &&
              downloadGuide &&
              visibleEntries.length > 0 ? (
                <div className="space-y-3">
                  {runGuide.osInfo.isMobile &&
                    runGuide.executionVerdict !== "run-locally" && (
                      <div className="flex items-start gap-2 rounded-sm border border-[var(--warn-text)]/30 bg-[var(--warn-soft)] px-3 py-2 text-xs text-[var(--warn-text)]">
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          These are desktop/server files—do not download them onto your {runGuide.osInfo.label} phone unless you plan to move them to a computer.
                        </span>
                      </div>
                    )}

                  {/* Subtle Layman File Guidance Card */}
                  <div className="rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)]/55 px-4 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-semibold text-[var(--text-primary)]">
                        {downloadGuide.headline}
                      </p>
                      {downloadGuide.collapseFilesByDefault && (
                        <button
                          type="button"
                          onClick={() => setShowSplitShards((prev) => !prev)}
                          className="font-tech inline-flex items-center gap-1 rounded-xs border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 py-1 text-[10px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--accent-text)]"
                        >
                          <span>
                            {showSplitShards
                              ? "Hide individual parts"
                              : `Manual download (${downloads.files.length} files)`}
                          </span>
                          <ChevronDown
                            className={`h-3 w-3 transition-transform ${
                              showSplitShards ? "rotate-180" : ""
                            }`}
                            aria-hidden="true"
                          />
                        </button>
                      )}
                    </div>
                    <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                      {downloadGuide.explanation}
                    </p>
                  </div>

                  {(!downloadGuide.collapseFilesByDefault || showSplitShards) && (
                    <>
                      <div className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-sm border border-[var(--border-subtle)]">
                        {visibleEntries.map(({ file, plainBadge, isRecommended, fitsDeviceBudget }) => (
                          <div
                            key={file.filename}
                            className={`flex flex-col justify-between gap-2 px-4 py-3 sm:flex-row sm:items-center ${
                              isRecommended
                                ? "bg-[var(--accent-soft)]/35"
                                : "bg-[var(--bg-surface)]/35"
                            }`}
                          >
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="font-tech truncate text-xs font-semibold text-[var(--text-primary)]">
                                  {file.filename}
                                </p>
                                {isRecommended && (
                                  <span className="font-tech rounded-xs bg-[var(--accent)] px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-[var(--accent-ink)]">
                                    Recommended
                                  </span>
                                )}
                              </div>
                              <div className="font-tech flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[var(--text-muted)]">
                                <span className="rounded-xs border border-[var(--border-subtle)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)]">
                                  {file.format}
                                </span>
                                {file.quantTag && (
                                  <span className="rounded-xs bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-text)]">
                                    {file.quantTag}
                                  </span>
                                )}
                                <span className="tabular-nums text-[var(--text-secondary)]">
                                  {file.sizeLabel}
                                </span>
                                <span aria-hidden="true">·</span>
                                <span className="font-sans text-[11px] text-[var(--text-secondary)]">
                                  {plainBadge}
                                </span>
                                {fitsDeviceBudget === false && (
                                  <span className="text-[10px] text-[var(--warn-text)]">
                                    · Exceeds your device RAM
                                  </span>
                                )}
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
                            : `Show all ${downloads.files.length} files`}
                        </button>
                      )}
                    </>
                  )}

                  <p className="text-[11px] text-[var(--text-muted)]">
                    {downloads.runnabilityCaveat}
                  </p>
                </div>
              ) : downloads.downloadPermission === "gated-approval-required" ? (
                <div className="flex flex-col justify-between gap-3 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)]/60 p-4 sm:flex-row sm:items-center">
                  <div className="space-y-1 text-xs">
                    <p className="font-semibold text-[var(--text-primary)]">
                      Creator approval needed before download
                    </p>
                    <p className="text-[var(--text-secondary)]">
                      Request access on Hugging Face first, then log in with your token or use an approved app.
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
                    No standalone weight files listed. Visit the official repository for installation files.
                  </p>
                  <a
                    href={report.hubUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-tech inline-flex shrink-0 items-center gap-1.5 rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent-border)] hover:text-[var(--accent-text)]"
                  >
                    <span>Open Model Page</span>
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                </div>
              )}
            </div>
          )}

          {/* How to Run It (Easy App vs Developer CLI — only shown when runnable OR expanded) */}
          {(!hideDownloadsAndCliByDefault || showDesktopDetails) && (
            <div className="space-y-4 p-5 sm:px-7 sm:py-6">
              <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                <div>
                  <h4 className="inline-flex items-center gap-2 text-base font-semibold text-[var(--text-primary)]">
                    <Terminal className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                    <span>How to run on {runGuide.osInfo.label}</span>
                  </h4>
                  <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                    {runGuide.guiApps.length > 0
                      ? "Pick either a simple app or a command-line setup."
                      : "CLI / custom runtime path — no verified one-click GUI app for this model."}
                  </p>
                </div>

                {runGuide.guiApps.length > 0 && activeSnippet && (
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
                      <span>Easy App</span>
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
                      <span>Terminal / Code</span>
                    </button>
                  </div>
                )}
              </div>

              {runPathTab === "gui" && runGuide.guiApps.length > 0 ? (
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
                activeSnippet && (
                  <div className="space-y-3">
                    {runGuide.guiApps.length === 0 && runGuide.cliRequiredNotice && (
                      <div className="space-y-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)]/70 p-3.5 text-xs">
                        <p className="font-tech text-[10px] font-semibold uppercase tracking-wider text-[var(--warn-text)]">
                          {runGuide.cliRequiredNotice.title}
                        </p>
                        <p className="font-medium text-[var(--text-primary)]">
                          {runGuide.cliRequiredNotice.summary}
                        </p>
                        {runGuide.cliRequiredNotice.detail && (
                          <p className="text-[var(--text-secondary)]">
                            {runGuide.cliRequiredNotice.detail}
                          </p>
                        )}
                      </div>
                    )}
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
          )}
        </div>
      </article>
    </section>
  );
}
