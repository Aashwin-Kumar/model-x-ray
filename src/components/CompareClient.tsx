"use client";

import { useEffect, useMemo, useState, type ClipboardEvent, type FormEvent } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  Copy,
  Download,
  FileText,
  Heart,
  Info,
  Link2,
  Lock,
  Plus,
  Sparkles,
  X,
} from "lucide-react";
import type { CompareSuggestionItem } from "@/lib/analyzer/compare-suggestions";
import {
  evaluateHardwareCompatibility,
  normalizeHardwareInputForModel,
  type CompatibilityReport,
  type HardwareCheckInput,
} from "@/lib/analyzer/compatibility-engine";
import { normalizeModelInput } from "@/lib/analyzer/normalize";
import type { ModelXRayReport } from "@/lib/analyzer/types";
import { formatGBDecimal, formatGiB } from "@/lib/analyzer/units";
import { getCachedReport, setCachedReport } from "@/lib/client-cache";
import {
  resolveInitialHardwareInput,
  saveHardwareProfile,
} from "@/lib/hardware-persistence";
import { resolveModelOrigin } from "@/lib/origin-engine";
import {
  addToShortlist,
  buildComparePath,
  buildModelXRayPath,
  estimateQuickHardwareBudget,
  formatShortlistAsMarkdown,
  getShortlist,
  MAX_SHORTLIST_ITEMS,
  parseCompareModelsParam,
  removeFromShortlist,
  reportToShortlistEntry,
  type CompareMarkdownColumn,
  type ShortlistEntry,
} from "@/lib/shortlist-store";
import {
  buildCompareReportHtml,
  openPrintableReportHtml,
} from "@/lib/export-dossier";
import { extractSlugFromPastedText } from "./SearchBar";

function fmtGb(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return "—";
  return val < 1 ? `~${val.toFixed(2)} GB` : `~${val.toFixed(1).replace(/\.0$/, "")} GB`;
}

function fmtCompact(val: number): string {
  return new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(val);
}

function fmtShortDate(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

function outcomeBadgeClass(outcome: CompatibilityReport["outcome"]): string {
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

function shortLicense(name: string): string {
  return name
    .replace(/\s+License\s*/i, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function SuggestionCardsGrid({
  suggestions,
  isLoading,
  onAdd,
  primaryButton = false,
}: {
  readonly suggestions: readonly CompareSuggestionItem[];
  readonly isLoading: boolean;
  readonly onAdd: (item: CompareSuggestionItem) => void;
  readonly primaryButton?: boolean;
}) {
  if (isLoading) {
    return (
      <div className="grid grid-cols-1 gap-px overflow-hidden rounded-sm border border-[var(--border-subtle)] bg-[var(--border-subtle)] sm:grid-cols-2 lg:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div
            key={i}
            className="h-36 animate-pulse bg-[var(--bg-surface)]"
          />
        ))}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-px overflow-hidden rounded-sm border border-[var(--border-subtle)] bg-[var(--border-subtle)] sm:grid-cols-2 lg:grid-cols-4">
      {suggestions.map((item) => (
        <div
          key={item.repoId}
          className="flex flex-col justify-between bg-[var(--bg-card)] p-4 transition-colors hover:bg-[var(--bg-surface)]/70"
        >
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="font-tech rounded-xs bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-text)]">
                {item.matchAngle}
              </span>
              {item.originBadge && (
                <span className="font-tech text-[10px] font-medium text-[var(--text-muted)]">
                  {item.originBadge.split(" · ")[0]}
                </span>
              )}
            </div>

            <div className="min-w-0">
              <p className="truncate text-sm font-bold leading-snug text-[var(--text-primary)]">
                {item.modelName}
              </p>
              <p className="truncate text-xs text-[var(--text-muted)]">
                {item.author}
              </p>
            </div>

            {/* Clean 2-col micro-spec strip (zero middot prose clutter) */}
            <dl className="grid grid-cols-2 gap-2 border-t border-[var(--border-subtle)] pt-2.5 font-tech tabular-nums">
              <div className="min-w-0">
                <dt className="text-[9px] uppercase tracking-wider text-[var(--text-muted)]">
                  Size
                </dt>
                <dd className="mt-0.5 truncate text-xs font-semibold text-[var(--text-primary)]">
                  {item.parameterDisplay !== "Unknown"
                    ? item.parameterDisplay
                    : "Unverified"}
                </dd>
              </div>
              <div className="min-w-0">
                <dt className="text-[9px] uppercase tracking-wider text-[var(--text-muted)]">
                  Est. Mem
                </dt>
                <dd
                  className={`mt-0.5 truncate text-xs font-semibold ${
                    item.fitsUserHardware
                      ? "text-[var(--accent-text)]"
                      : "text-[var(--text-primary)]"
                  }`}
                >
                  {item.estimatedMemoryGb !== null
                    ? `~${item.estimatedMemoryGb} GB ${item.memoryPrecisionLabel}`
                    : "—"}
                </dd>
              </div>
            </dl>
          </div>

          <div className="mt-3.5 space-y-2">
            <div className="font-tech flex items-center justify-between gap-2 text-[10px] text-[var(--text-muted)]">
              <span className="truncate">{shortLicense(item.licenseName)}</span>
              {item.fitsUserHardware === true && (
                <span className="shrink-0 font-medium text-[var(--accent-text)]">
                  Fits device
                </span>
              )}
              {item.fitsUserHardware !== true && item.unverifiedNote && (
                <span className="shrink-0 text-[var(--warn-text)]">
                  Unverified
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => onAdd(item)}
              className={`font-tech inline-flex w-full cursor-pointer items-center justify-center gap-1 rounded-xs border px-2.5 py-1.5 text-[11px] font-semibold transition-colors ${
                primaryButton
                  ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)] hover:bg-[var(--accent)] hover:text-[var(--accent-ink)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--accent-border)] hover:text-[var(--accent-text)]"
              }`}
            >
              <Plus className="h-3 w-3" aria-hidden="true" />
              <span>Add</span>
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

export function CompareClient() {
  const [modelIds, setModelIds] = useState<readonly string[]>([]);
  const [hardwareInput, setHardwareInput] = useState<HardwareCheckInput | null>(
    null
  );
  const [reportsByKey, setReportsByKey] = useState<
    Readonly<Record<string, ModelXRayReport>>
  >({});
  const [loadingKeys, setLoadingKeys] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const [failedKeys, setFailedKeys] = useState<ReadonlySet<string>>(
    () => new Set()
  );
  const [shortlistSnapshots, setShortlistSnapshots] = useState<
    Readonly<Record<string, ShortlistEntry>>
  >({});
  const [addInput, setAddInput] = useState("");
  const [addError, setAddError] = useState<string | null>(null);
  const [copiedMarkdown, setCopiedMarkdown] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [differencesOnly, setDifferencesOnly] = useState(false);
  const [suggestions, setSuggestions] = useState<readonly CompareSuggestionItem[]>([]);
  const [isLoadingSuggestions, setIsLoadingSuggestions] = useState(false);

  // Hydrate initial model IDs (URL ?models=... > localStorage shortlist) and hardware (URL > localStorage)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const storedShortlist = getShortlist();
    const snapMap: Record<string, ShortlistEntry> = {};
    for (const entry of storedShortlist) {
      snapMap[entry.repoId.toLowerCase()] = entry;
    }
    setShortlistSnapshots(snapMap);

    const fromUrl = parseCompareModelsParam(params);
    const initialIds =
      fromUrl.length > 0 ? fromUrl : storedShortlist.map((e) => e.repoId);
    setModelIds(initialIds);

    const resolvedHw = resolveInitialHardwareInput(params);
    if (resolvedHw) {
      setHardwareInput(resolvedHw);
    }
  }, []);

  // Sync active modelIds + hardware to browser URL cleanly via replaceState
  useEffect(() => {
    if (typeof window === "undefined" || modelIds.length === 0) return;
    const nextPath = buildComparePath(modelIds, hardwareInput);
    const nextUrl = new URL(nextPath, window.location.origin).toString();
    if (nextUrl !== window.location.href) {
      window.history.replaceState(window.history.state, "", nextUrl);
    }
  }, [modelIds, hardwareInput]);

  // Parallel + O(1) cache-coalesced hydration of full ModelXRayReports
  useEffect(() => {
    if (modelIds.length === 0) return;
    const controller = new AbortController();

    const immediateHits: Record<string, ModelXRayReport> = {};
    const toFetch: string[] = [];

    for (const id of modelIds) {
      const key = id.toLowerCase();
      if (reportsByKey[key]) continue;
      const cached = getCachedReport(id);
      if (cached) {
        immediateHits[key] = cached;
      } else {
        toFetch.push(id);
      }
    }

    if (Object.keys(immediateHits).length > 0) {
      setReportsByKey((prev) => ({ ...prev, ...immediateHits }));
    }

    if (toFetch.length === 0) return;

    setLoadingKeys((prev) => {
      const next = new Set(prev);
      for (const id of toFetch) next.add(id.toLowerCase());
      return next;
    });

    void Promise.allSettled(
      toFetch.map(async (id) => {
        const key = id.toLowerCase();
        try {
          const res = await fetch(
            `/api/analyze?model=${encodeURIComponent(id)}`,
            { signal: controller.signal }
          );
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const data = (await res.json()) as ModelXRayReport;
          if (!controller.signal.aborted) {
            setCachedReport(data, id);
            setReportsByKey((prev) => ({ ...prev, [key]: data }));
          }
        } catch (err: unknown) {
          if (err instanceof Error && err.name === "AbortError") return;
          if (!controller.signal.aborted) {
            setFailedKeys((prev) => {
              const next = new Set(prev);
              next.add(key);
              return next;
            });
          }
        } finally {
          if (!controller.signal.aborted) {
            setLoadingKeys((prev) => {
              const next = new Set(prev);
              next.delete(key);
              return next;
            });
          }
        }
      })
    );

    return () => controller.abort();
  }, [modelIds, reportsByKey]);

  // Fetch smart comparison suggestions anchored on the first shortlisted model when slots remain (< 4)
  const anchorRepoId = modelIds[0] ?? null;
  const anchorReport = anchorRepoId
    ? (reportsByKey[anchorRepoId.toLowerCase()] ?? null)
    : null;
  const quickBudget = useMemo(
    () => (hardwareInput ? estimateQuickHardwareBudget(hardwareInput) : null),
    [hardwareInput]
  );

  useEffect(() => {
    if (
      !anchorReport ||
      modelIds.length === 0 ||
      modelIds.length >= MAX_SHORTLIST_ITEMS
    ) {
      setSuggestions([]);
      setIsLoadingSuggestions(false);
      return;
    }

    const controller = new AbortController();
    setIsLoadingSuggestions(true);

    fetch("/api/compare-suggestions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        anchorRepoId: anchorReport.repoId,
        anchorAuthor: anchorReport.author,
        pipelineTag: anchorReport.taxonomy.pipelineTag,
        workloadFamily: anchorReport.hardware.workloadFamily,
        parameterBillions: anchorReport.hardware.parameterBillions,
        tuningStatus: anchorReport.taxonomy.tuningStatus,
        specializations: anchorReport.taxonomy.specializations,
        licenseStatus: anchorReport.license.status,
        createdAt: anchorReport.createdAt,
        excludeRepoIds: modelIds,
        usableMemoryGiB: quickBudget?.usableGiB ?? null,
        deviceLabel: quickBudget?.shortDeviceLabel ?? null,
      }),
    })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as {
          suggestions?: readonly CompareSuggestionItem[];
        };
        if (!controller.signal.aborted) {
          setSuggestions(data.suggestions ?? []);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setSuggestions([]);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoadingSuggestions(false);
        }
      });

    return () => controller.abort();
  }, [anchorReport, modelIds, quickBudget]);

  // Single-pass memoized column assembly + hardware compatibility evaluation
  const columns = useMemo(() => {
    return modelIds.map((id) => {
      const key = id.toLowerCase();
      const report = reportsByKey[key] ?? null;
      const snap = shortlistSnapshots[key] ?? null;
      const isLoading = loadingKeys.has(key);
      const isFailed = failedKeys.has(key);

      const compatibility: CompatibilityReport | null =
        hardwareInput && report?.hardware.verifiedMetadata
          ? evaluateHardwareCompatibility(
              report.hardware.verifiedMetadata,
              report.hardware.workloadFamily,
              normalizeHardwareInputForModel(
                report.hardware.verifiedMetadata,
                report.hardware.workloadFamily,
                { ...hardwareInput, variantId: undefined }
              ),
              report.gated
            )
          : null;

      const origin = report
        ? report.origin ?? resolveModelOrigin(report.repoId, report.taxonomy.baseModel)
        : null;

      const caps: string[] = [];
      const capObj = report?.chatCapabilities ?? snap?.chatCapabilities;
      if (capObj?.toolCalling) caps.push("Tool Calling");
      if (capObj?.reasoning) caps.push("Reasoning (<think>)");
      if (capObj?.systemPrompt) caps.push("System Prompt");

      const modelName =
        report?.modelName ??
        snap?.modelName ??
        (id.includes("/") ? id.split("/")[1]! : id);
      const author =
        report?.author ?? snap?.author ?? (id.includes("/") ? id.split("/")[0]! : "Hugging Face");

      const diskBytes =
        compatibility?.memory.checkpointStorageBytes ??
        report?.hardware.verifiedMetadata?.primaryWeightBytes ??
        null;
      const diskSizeLabel = diskBytes ? formatGBDecimal(diskBytes) : null;

      const prefersFp16 =
        report?.hardware.memory?.defaultEvalPrecision === "FP16";

      const hostedApiLabel = report
        ? report.hostedInference.available
          ? report.hostedInference.providers.length > 0
            ? `Live (${report.hostedInference.providers[0]!.provider})`
            : "Live Serverless API"
          : "Local / self-hosted"
        : null;

      const updatedLabel = fmtShortDate(report?.lastModified ?? null);

      const markdownCol: CompareMarkdownColumn = {
        repoId: report?.repoId ?? id,
        modelName,
        taskLabel: report?.taxonomy.taskLabel ?? snap?.taskLabel,
        libraryName: report?.libraryName ?? null,
        architecture: report?.taxonomy.architecture ?? null,
        parameterDisplay:
          report?.hardware.parameterDisplay ?? snap?.parameterDisplay ?? "—",
        isMoE: report?.hardware.isMoE ?? false,
        activeParameterBillions:
          report?.hardware.activeParameterBillions ?? null,
        nativePrecision:
          report?.hardware.nativePrecision ?? snap?.nativePrecision ?? null,
        fp16Gb: report?.hardware.memory?.fp16Gb ?? snap?.fp16Gb ?? null,
        int4Gb: report?.hardware.memory?.int4Gb ?? snap?.int4Gb ?? null,
        diskSizeLabel,
        maxContextTokens:
          report?.taxonomy.contextWindow?.tokens ?? snap?.maxContextTokens ?? null,
        licenseName: report?.license.displayName ?? snap?.licenseName ?? "—",
        gated: report?.gated ?? snap?.gated ?? false,
        originBadge: origin?.displayBadge ?? snap?.originBadge ?? null,
        capabilities: caps,
        downloads30d: report?.downloads ?? null,
        likes: report?.likes ?? null,
        updatedLabel,
        hostedApiLabel,
        compatibility,
      };

      return {
        id,
        key,
        report,
        snap,
        author,
        authorAvatarUrl: report?.authorAvatarUrl ?? snap?.authorAvatarUrl ?? null,
        architecture: report?.taxonomy.architecture ?? null,
        languages: report?.taxonomy.languages ?? [],
        updatedLabel,
        prefersFp16,
        isLoading,
        isFailed,
        markdownCol,
      };
    });
  }, [modelIds, reportsByKey, shortlistSnapshots, loadingKeys, failedKeys, hardwareInput]);

  // Dynamic row visibility so non-LLM comparisons (e.g., TTS / Audio / Vision) never show empty "—" clutter
  const hasAnyContext = columns.some((c) => c.markdownCol.maxContextTokens !== null);
  const hasAnyCapabilities = columns.some((c) => c.markdownCol.capabilities.length > 0);
  const hasAnyLanguages = columns.some((c) => c.languages.length > 0);
  const hasAnyDiskSize = columns.some((c) => c.markdownCol.diskSizeLabel !== null);
  const canCompare = columns.length >= 2;

  // O(M) row-diff helper for "Differences only" mode
  const rowHasDiff = (values: readonly (string | number | boolean | null | undefined)[]): boolean => {
    if (!differencesOnly || columns.length < 2) return true;
    const distinct = new Set(values.map((v) => String(v ?? "")));
    return distinct.size > 1;
  };

  // Best-value highlights (lowest Q4 memory, longest context) when comparing 2+ models
  const minQ4Gb = useMemo(() => {
    if (columns.length < 2) return null;
    const vals = columns
      .map((c) => c.markdownCol.int4Gb)
      .filter((v): v is number => v !== null && v > 0);
    if (vals.length < 2) return null;
    const min = Math.min(...vals);
    return vals.some((v) => v > min) ? min : null;
  }, [columns]);

  const maxCtxTokens = useMemo(() => {
    if (columns.length < 2) return null;
    const vals = columns
      .map((c) => c.markdownCol.maxContextTokens)
      .filter((v): v is number => v !== null && v > 0);
    if (vals.length < 2) return null;
    const max = Math.max(...vals);
    return vals.some((v) => v < max) ? max : null;
  }, [columns]);

  const hardwareBannerLabel = useMemo(() => {
    const firstVerdict = columns.find((c) => c.markdownCol.compatibility !== null)
      ?.markdownCol.compatibility;
    if (!firstVerdict) return null;
    return `${firstVerdict.deviceName} · ${firstVerdict.backend} · ${firstVerdict.contextTokensUsed.toLocaleString()} ctx${
      firstVerdict.kvPrecisionUsed !== "fp16"
        ? ` · KV ${firstVerdict.kvPrecisionUsed.toUpperCase()}`
        : ""
    }`;
  }, [columns]);

  const handleQuickAddSuggestion = (item: CompareSuggestionItem) => {
    if (modelIds.length >= MAX_SHORTLIST_ITEMS) return;
    const key = item.repoId.toLowerCase();
    if (modelIds.some((m) => m.toLowerCase() === key)) return;
    setAddError(null);
    setModelIds((prev) => [...prev, item.repoId]);
    setSuggestions((prev) => prev.filter((s) => s.repoId.toLowerCase() !== key));
    addToShortlist({
      repoId: item.repoId,
      modelName: item.modelName,
      author: item.author,
      taskLabel: item.taskLabel,
      parameterDisplay: item.parameterDisplay,
      parameterBillions: item.parameterBillions,
      nativePrecision: null,
      fp16Gb:
        item.memoryPrecisionLabel === "Q4" ? null : item.estimatedMemoryGb,
      int4Gb:
        item.memoryPrecisionLabel === "Q4" ? item.estimatedMemoryGb : null,
      maxContextTokens: null,
      licenseName: item.licenseName,
      licenseStatus: item.licenseStatus,
      gated: item.gated,
      originBadge: item.originBadge,
      addedAt: Date.now(),
    });
  };

  const handleAddPaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = event.clipboardData.getData("text");
    const slug = extractSlugFromPastedText(pasted);
    if (slug) {
      event.preventDefault();
      setAddInput(slug);
      if (addError) setAddError(null);
    }
  };

  const handleAddModel = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!addInput.trim()) return;
    if (modelIds.length >= MAX_SHORTLIST_ITEMS) {
      setAddError(`Maximum ${MAX_SHORTLIST_ITEMS} models can be compared at once.`);
      return;
    }
    try {
      const slug = normalizeModelInput(addInput);
      const key = slug.toLowerCase();
      if (modelIds.some((m) => m.toLowerCase() === key)) {
        setAddError("That model is already in the comparison.");
        return;
      }
      setAddError(null);
      setAddInput("");
      setModelIds((prev) => [...prev, slug]);
      const cached = getCachedReport(slug);
      if (cached) {
        addToShortlist(reportToShortlistEntry(cached));
      }
    } catch {
      setAddError("Enter a valid Hugging Face org/model slug or URL.");
    }
  };

  const handleRemoveModel = (repoId: string) => {
    removeFromShortlist(repoId);
    setModelIds((prev) =>
      prev.filter((id) => id.toLowerCase() !== repoId.toLowerCase())
    );
  };

  const handleCopyMarkdown = async () => {
    if (!canCompare) return;
    try {
      const shareUrl =
        typeof window !== "undefined" ? window.location.href : undefined;
      const md = formatShortlistAsMarkdown(
        columns.map((c) => c.markdownCol),
        hardwareBannerLabel,
        shareUrl
      );
      await navigator.clipboard.writeText(md);
      setCopiedMarkdown(true);
      setTimeout(() => setCopiedMarkdown(false), 1500);
    } catch {
      setCopiedMarkdown(false);
    }
  };

  const handleOpenPrintableReport = () => {
    if (!canCompare) return;
    const shareUrl =
      typeof window !== "undefined" ? window.location.href : undefined;
    const html = buildCompareReportHtml(
      columns.map((c) => c.markdownCol),
      {
        hardwareLabel: hardwareBannerLabel,
        shareUrl,
      }
    );
    openPrintableReportHtml(html);
  };

  const handleCopyShareLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 1500);
    } catch {
      setCopiedLink(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header + Actions */}
      <div className="flex flex-col gap-4 border-b border-[var(--border-subtle)] pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <Link
            href="/"
            className="font-tech inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)] transition-colors hover:text-[var(--accent-text)]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to Analyzer</span>
          </Link>
          <h1 className="mt-2 text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-3xl">
            Side-by-Side Model Comparison
          </h1>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            {hardwareBannerLabel
              ? `Evaluated on ${hardwareBannerLabel}`
              : "Compare verified specs, memory footprints, disk size, publisher regions, and licenses side by side."}
          </p>
        </div>

        {columns.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!canCompare}
              title={
                canCompare
                  ? "Open a formatted, print-ready / Save-as-PDF comparison brief for your team"
                  : "Add at least 2 models to export a comparison report"
              }
              onClick={handleOpenPrintableReport}
              className="font-tech inline-flex cursor-pointer items-center justify-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--accent-text)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <FileText className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
              <span>Export PDF Brief</span>
            </button>
            <button
              type="button"
              disabled={!canCompare}
              title={
                canCompare
                  ? "Copy structured GitHub-Flavored Markdown brief & matrix (for PRs, Notion, Jira, Slack)"
                  : "Add at least 2 models to export a comparison table"
              }
              onClick={handleCopyMarkdown}
              className="font-tech inline-flex min-w-[152px] cursor-pointer items-center justify-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--border-hover)] hover:bg-[var(--bg-elevated)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {copiedMarkdown ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                  <span>Copied brief</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-[var(--text-secondary)]" aria-hidden="true" />
                  <span>Copy Markdown</span>
                </>
              )}
            </button>
            <button
              type="button"
              disabled={!canCompare}
              title={
                canCompare
                  ? "Copy shareable comparison URL"
                  : "Add at least 2 models to share a comparison"
              }
              onClick={handleCopyShareLink}
              className="font-tech inline-flex min-w-[116px] cursor-pointer items-center justify-center gap-1.5 rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-text)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--accent-ink)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              {copiedLink ? (
                <>
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copied</span>
                </>
              ) : (
                <>
                  <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Share link</span>
                </>
              )}
            </button>
          </div>
        )}
      </div>

      {/* Clear 1-Model Guidance Banner */}
      {columns.length === 1 && (
        <div className="flex items-start gap-2.5 rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] px-4 py-3 text-xs text-[var(--accent-text)]">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p className="leading-relaxed">
            <span className="font-semibold">Add at least 1 more model</span>{" "}
            using the field below (or shortlist another model from the Analyzer)
            to start a side-by-side comparison.
          </p>
        </div>
      )}

      {/* Quick Add Model Bar + Differences-Only Toggle */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        {modelIds.length < MAX_SHORTLIST_ITEMS ? (
          <form
            onSubmit={handleAddModel}
            className="flex flex-1 flex-col gap-2 sm:flex-row sm:items-center"
          >
            <input
              type="text"
              value={addInput}
              onPaste={handleAddPaste}
              onChange={(e) => {
                setAddInput(e.target.value);
                if (addError) setAddError(null);
              }}
              placeholder={
                columns.length === 1
                  ? "Paste a 2nd Hugging Face URL or org/model slug…"
                  : "Paste another Hugging Face URL or org/model slug…"
              }
              className="w-full max-w-md rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3.5 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-border)] focus:outline-none"
            />
            <button
              type="submit"
              disabled={!addInput.trim()}
              className="inline-flex w-fit cursor-pointer items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--accent-text)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Add to compare ({modelIds.length}/{MAX_SHORTLIST_ITEMS})</span>
            </button>
            {addError && (
              <span className="text-xs font-medium text-[var(--oom-text)]">
                {addError}
              </span>
            )}
          </form>
        ) : (
          <div />
        )}

        {canCompare && (
          <div
            role="group"
            aria-label="Row filter"
            className="font-tech inline-flex w-fit shrink-0 items-center overflow-hidden rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-card)] text-[11px]"
          >
            <button
              type="button"
              onClick={() => setDifferencesOnly(false)}
              className={`cursor-pointer px-2.5 py-1.5 font-medium transition-colors ${
                !differencesOnly
                  ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              All specs
            </button>
            <button
              type="button"
              onClick={() => setDifferencesOnly(true)}
              className={`cursor-pointer border-l border-[var(--border-subtle)] px-2.5 py-1.5 font-medium transition-colors ${
                differencesOnly
                  ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                  : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              Differences only
            </button>
          </div>
        )}
      </div>

      {/* Smart Comparison Suggestions (shown prominently when 1 model is shortlisted, or below table when 2-3) */}
      {columns.length === 1 && (isLoadingSuggestions || suggestions.length > 0) && (
        <section
          aria-label="Suggested models to compare"
          className="space-y-3 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4 sm:p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
              <h2 className="text-sm font-bold text-[var(--text-primary)]">
                Suggested peers for {columns[0]!.markdownCol.modelName}
              </h2>
            </div>
            <span className="font-tech text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
              Matched by task, size class &amp; hardware fit
            </span>
          </div>

          <SuggestionCardsGrid
            suggestions={suggestions}
            isLoading={isLoadingSuggestions}
            onAdd={handleQuickAddSuggestion}
            primaryButton
          />
        </section>
      )}

      {/* Empty State */}
      {columns.length === 0 ? (
        <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] p-8 text-center">
          <p className="text-base font-semibold text-[var(--text-primary)]">
            No models shortlisted yet
          </p>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Add at least 2 models above or click{" "}
            <span className="font-tech text-[var(--accent-text)]">+ Shortlist</span>{" "}
            on any model report to compare up to {MAX_SHORTLIST_ITEMS} models side by side.
          </p>
          <Link
            href="/"
            className="mt-4 inline-flex items-center gap-1.5 rounded-sm bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
          >
            <span>Browse &amp; Analyze Models</span>
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      ) : (
        /* Comparison Matrix */
        <div className="overflow-x-auto rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)]">
          <table className="w-full min-w-[640px] border-collapse text-left text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                <th className="font-tech w-44 px-5 py-4 align-bottom text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                  Metric
                </th>
                {columns.map((col) => (
                  <th
                    key={col.key}
                    className="min-w-[220px] border-l border-[var(--border-subtle)] px-4 py-4 align-top"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        {col.authorAvatarUrl && (
                          <img
                            src={col.authorAvatarUrl}
                            alt={`${col.author} logo`}
                            width={24}
                            height={24}
                            loading="lazy"
                            className="h-6 w-6 shrink-0 rounded-sm border border-[var(--border-subtle)] bg-white p-0.5 object-contain"
                          />
                        )}
                        <span className="truncate text-xs font-medium text-[var(--text-muted)]">
                          {col.author}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveModel(col.id)}
                        aria-label={`Remove ${col.markdownCol.modelName}`}
                        className="shrink-0 cursor-pointer rounded-xs p-0.5 text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
                      >
                        <X className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>

                    <p className="mt-1.5 break-words text-base font-bold leading-snug text-[var(--text-primary)]">
                      {col.markdownCol.modelName}
                    </p>

                    <div className="mt-2 flex items-center gap-2">
                      <Link
                        href={buildModelXRayPath(col.markdownCol.repoId, hardwareInput)}
                        className="font-tech inline-flex items-center gap-1 text-[11px] font-medium text-[var(--accent-text)] hover:underline"
                      >
                        <span>Full X-Ray</span>
                        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                      </Link>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>

            <tbody className="divide-y divide-[var(--border-subtle)] font-tech tabular-nums">
              {/* Task & Runtime */}
              {rowHasDiff(
                columns.map((c) => `${c.markdownCol.taskLabel ?? ""}|${c.markdownCol.libraryName ?? ""}`)
              ) && (
              <tr className="bg-[var(--bg-card)]">
                <td className="px-5 py-3.5 text-xs font-medium text-[var(--text-secondary)]">
                  Task &amp; Runtime
                </td>
                {columns.map((col) => (
                  <td
                    key={`${col.key}-task`}
                    className="border-l border-[var(--border-subtle)] px-4 py-3.5"
                  >
                    <span className="inline-block rounded-xs bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent-text)]">
                      {col.markdownCol.taskLabel ?? "—"}
                    </span>
                    {(col.markdownCol.libraryName || col.architecture) && (
                      <p className="mt-1 text-[11px] text-[var(--text-muted)]">
                        {[col.markdownCol.libraryName, col.architecture]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    )}
                  </td>
                ))}
              </tr>
              )}

              {/* Hardware Verdict (with explicit 1-line reason + runtime footprint) */}
              {hardwareInput &&
                rowHasDiff(
                  columns.map((c) => c.markdownCol.compatibility?.headline ?? "")
                ) && (
                <tr className="bg-[var(--bg-surface)]/40">
                  <td className="px-5 py-3.5 text-xs font-medium text-[var(--text-secondary)]">
                    Hardware Verdict
                  </td>
                  {columns.map((col) => {
                    const c = col.markdownCol.compatibility;
                    return (
                      <td
                        key={`${col.key}-hw`}
                        className="border-l border-[var(--border-subtle)] px-4 py-3.5"
                      >
                        {c ? (
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`inline-block rounded-xs px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${outcomeBadgeClass(c.outcome)}`}
                              >
                                {c.outcomeLabel}
                              </span>
                              {c.bandwidthEstimate && (
                                <span className="text-xs font-semibold text-[var(--accent-text)]">
                                  ~{c.bandwidthEstimate.estimatedTokPerSec} tok/s
                                </span>
                              )}
                            </div>
                            <p className="font-sans text-xs leading-snug text-[var(--text-secondary)]">
                              {c.headline}
                            </p>
                            {c.memory.totalInferenceBytes !== null && (
                              <p className="text-[11px] text-[var(--text-muted)]">
                                {formatGiB(c.memory.totalInferenceBytes)} runtime
                                {c.headroomBytes !== null
                                  ? c.headroomBytes >= 0
                                    ? ` · +${formatGiB(c.headroomBytes)} free`
                                    : ` · -${formatGiB(Math.abs(c.headroomBytes))} short`
                                  : ""}
                              </p>
                            )}
                            {c.diagnosticStatus !== "COMPATIBLE" &&
                              c.recommendations.length > 0 &&
                              hardwareInput && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const rec = c.recommendations[0]!;
                                    const next: HardwareCheckInput = {
                                      ...hardwareInput,
                                      backend: rec.backend,
                                      variantId: undefined,
                                    };
                                    saveHardwareProfile(next);
                                    setHardwareInput(next);
                                  }}
                                  className="font-tech mt-1 inline-flex cursor-pointer items-center gap-1 rounded-xs border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent-text)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--accent-ink)]"
                                >
                                  <span>
                                    Switch to {c.recommendations[0]!.backend} (
                                    {c.recommendations[0]!.quantLabel})
                                  </span>
                                </button>
                              )}
                          </div>
                        ) : col.isLoading ? (
                          <span className="text-xs text-[var(--text-muted)]">
                            Evaluating…
                          </span>
                        ) : col.isFailed ? (
                          <span className="text-xs text-[var(--oom-text)]">
                            Failed to load
                          </span>
                        ) : (
                          <span className="text-xs text-[var(--text-muted)]">—</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              )}

              {/* Size & Precision */}
              <tr className="bg-[var(--bg-card)]">
                <td className="px-5 py-3.5 text-xs font-medium text-[var(--text-secondary)]">
                  Size &amp; Precision
                </td>
                {columns.map((col) => (
                  <td
                    key={`${col.key}-size`}
                    className="border-l border-[var(--border-subtle)] px-4 py-3.5"
                  >
                    <p className="font-semibold text-[var(--text-primary)]">
                      {col.markdownCol.parameterDisplay}
                      {col.report?.hardware.isMoE &&
                      col.report.hardware.activeParameterBillions
                        ? ` (${col.report.hardware.activeParameterBillions}B active)`
                        : ""}
                    </p>
                    {col.markdownCol.nativePrecision && (
                      <p className="text-xs text-[var(--text-muted)]">
                        {col.markdownCol.nativePrecision}
                      </p>
                    )}
                  </td>
                ))}
              </tr>

              {/* Est. Memory */}
              <tr className="bg-[var(--bg-surface)]/40">
                <td className="px-5 py-3.5 text-xs font-medium text-[var(--text-secondary)]">
                  Est. Memory
                </td>
                {columns.map((col) => (
                  <td
                    key={`${col.key}-mem`}
                    className="border-l border-[var(--border-subtle)] px-4 py-3.5"
                  >
                    {col.prefersFp16 ? (
                      <>
                        <p className="font-semibold text-[var(--accent-text)]">
                          {fmtGb(col.markdownCol.fp16Gb)}{" "}
                          <span className="font-normal text-[var(--text-muted)]">
                            FP16 / Native
                          </span>
                        </p>
                        {col.markdownCol.int4Gb !== null && (
                          <p className="text-xs text-[var(--text-muted)]">
                            {fmtGb(col.markdownCol.int4Gb)} Q4 (est.)
                          </p>
                        )}
                      </>
                    ) : (
                      <>
                        <p className="flex items-center gap-1.5 font-semibold text-[var(--accent-text)]">
                          <span>
                            {fmtGb(col.markdownCol.int4Gb)}{" "}
                            <span className="font-normal text-[var(--text-muted)]">Q4</span>
                          </span>
                          {minQ4Gb !== null && col.markdownCol.int4Gb === minQ4Gb && (
                            <span className="rounded-xs bg-[var(--accent-soft)] px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[var(--accent-text)]">
                              Lightest
                            </span>
                          )}
                        </p>
                        <p className="text-xs text-[var(--text-secondary)]">
                          {fmtGb(col.markdownCol.fp16Gb)}{" "}
                          <span className="text-[var(--text-muted)]">BF16/FP16</span>
                        </p>
                      </>
                    )}
                  </td>
                ))}
              </tr>

              {/* Disk Download Size */}
              {hasAnyDiskSize && (
                <tr className="bg-[var(--bg-card)]">
                  <td className="px-5 py-3.5 text-xs font-medium text-[var(--text-secondary)]">
                    Disk Download
                  </td>
                  {columns.map((col) => (
                    <td
                      key={`${col.key}-disk`}
                      className="border-l border-[var(--border-subtle)] px-4 py-3.5 font-semibold text-[var(--text-primary)]"
                    >
                      {col.markdownCol.diskSizeLabel ?? "—"}
                    </td>
                  ))}
                </tr>
              )}

              {/* Max Context (only shown if at least 1 compared model publishes context length) */}
              {hasAnyContext &&
                rowHasDiff(columns.map((c) => c.markdownCol.maxContextTokens)) && (
                <tr className="bg-[var(--bg-surface)]/40">
                  <td className="px-5 py-3.5 text-xs font-medium text-[var(--text-secondary)]">
                    Max Context
                  </td>
                  {columns.map((col) => (
                    <td
                      key={`${col.key}-ctx`}
                      className="border-l border-[var(--border-subtle)] px-4 py-3.5 font-semibold text-[var(--text-primary)]"
                    >
                      {col.markdownCol.maxContextTokens ? (
                        <span className="inline-flex flex-wrap items-center gap-1.5">
                          <span>
                            {col.markdownCol.maxContextTokens.toLocaleString()} tokens
                          </span>
                          {maxCtxTokens !== null &&
                            col.markdownCol.maxContextTokens === maxCtxTokens && (
                              <span className="rounded-xs bg-[var(--accent-soft)] px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[var(--accent-text)]">
                                Longest
                              </span>
                            )}
                        </span>
                      ) : col.isLoading ? (
                        "Checking…"
                      ) : (
                        "—"
                      )}
                    </td>
                  ))}
                </tr>
              )}

              {/* Community & Recency */}
              <tr className="bg-[var(--bg-card)]">
                <td className="px-5 py-3.5 text-xs font-medium text-[var(--text-secondary)]">
                  Community &amp; Recency
                </td>
                {columns.map((col) => (
                  <td
                    key={`${col.key}-comm`}
                    className="border-l border-[var(--border-subtle)] px-4 py-3.5"
                  >
                    {col.markdownCol.downloads30d !== null &&
                    col.markdownCol.downloads30d !== undefined ? (
                      <>
                        <p className="flex flex-wrap items-center gap-2.5 font-semibold text-[var(--text-primary)]">
                          <span className="inline-flex items-center gap-1">
                            <Download className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                            <span>{fmtCompact(col.markdownCol.downloads30d)}</span>
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Heart className="h-3.5 w-3.5 fill-[var(--accent)] text-[var(--accent)]" aria-hidden="true" />
                            <span>{fmtCompact(col.markdownCol.likes ?? 0)}</span>
                          </span>
                        </p>
                        {col.updatedLabel && (
                          <p className="text-[11px] text-[var(--text-muted)]">
                            Updated {col.updatedLabel}
                          </p>
                        )}
                      </>
                    ) : col.isLoading ? (
                      <span className="text-xs text-[var(--text-muted)]">Loading…</span>
                    ) : (
                      <span className="text-xs text-[var(--text-muted)]">—</span>
                    )}
                  </td>
                ))}
              </tr>

              {/* Hosted API */}
              {rowHasDiff(columns.map((c) => c.markdownCol.hostedApiLabel)) && (
              <tr className="bg-[var(--bg-surface)]/40">
                <td className="px-5 py-3.5 text-xs font-medium text-[var(--text-secondary)]">
                  Hosted API
                </td>
                {columns.map((col) => (
                  <td
                    key={`${col.key}-api`}
                    className="border-l border-[var(--border-subtle)] px-4 py-3.5 text-xs font-medium text-[var(--text-primary)]"
                  >
                    {col.markdownCol.hostedApiLabel ?? (col.isLoading ? "Checking…" : "—")}
                  </td>
                ))}
              </tr>
              )}

              {/* Languages (only shown when declared) */}
              {hasAnyLanguages &&
                rowHasDiff(columns.map((c) => c.languages.slice(0, 4).join(","))) && (
                <tr className="bg-[var(--bg-card)]">
                  <td className="px-5 py-3.5 text-xs font-medium text-[var(--text-secondary)]">
                    Languages
                  </td>
                  {columns.map((col) => (
                    <td
                      key={`${col.key}-lang`}
                      className="border-l border-[var(--border-subtle)] px-4 py-3.5 font-sans text-xs text-[var(--text-secondary)]"
                    >
                      {col.languages.length > 0
                        ? col.languages.slice(0, 4).join(", ")
                        : "—"}
                    </td>
                  ))}
                </tr>
              )}

              {/* Publisher Region */}
              {rowHasDiff(columns.map((c) => c.markdownCol.originBadge ?? "")) && (
              <tr className="bg-[var(--bg-surface)]/40">
                <td className="px-5 py-3.5 text-xs font-medium text-[var(--text-secondary)]">
                  Publisher Region
                </td>
                {columns.map((col) => (
                  <td
                    key={`${col.key}-origin`}
                    className="border-l border-[var(--border-subtle)] px-4 py-3.5 text-xs font-medium text-[var(--text-primary)]"
                  >
                    {col.markdownCol.originBadge ?? "Community · Unverified"}
                  </td>
                ))}
              </tr>
              )}

              {/* License & Access */}
              {rowHasDiff(
                columns.map((c) => `${c.markdownCol.licenseName}|${c.markdownCol.gated}`)
              ) && (
              <tr className="bg-[var(--bg-card)]">
                <td className="px-5 py-3.5 text-xs font-medium text-[var(--text-secondary)]">
                  License &amp; Access
                </td>
                {columns.map((col) => (
                  <td
                    key={`${col.key}-lic`}
                    className="border-l border-[var(--border-subtle)] px-4 py-3.5"
                  >
                    <p className="font-semibold text-[var(--text-primary)]">
                      {col.markdownCol.licenseName}
                    </p>
                    {col.markdownCol.gated ? (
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
                ))}
              </tr>
              )}

              {/* Chat Capabilities (only shown when at least 1 compared model has detected capabilities) */}
              {hasAnyCapabilities &&
                rowHasDiff(columns.map((c) => c.markdownCol.capabilities.join(","))) && (
                <tr className="bg-[var(--bg-surface)]/40">
                  <td className="px-5 py-3.5 text-xs font-medium text-[var(--text-secondary)]">
                    Chat Capabilities
                  </td>
                  {columns.map((col) => (
                    <td
                      key={`${col.key}-caps`}
                      className="border-l border-[var(--border-subtle)] px-4 py-3.5"
                    >
                      {col.markdownCol.capabilities.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {col.markdownCol.capabilities.map((cap) => (
                            <span
                              key={cap}
                              className="rounded-xs bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]"
                            >
                              {cap}
                            </span>
                          ))}
                        </div>
                      ) : (
                        <span className="text-xs text-[var(--text-muted)]">—</span>
                      )}
                    </td>
                  ))}
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Smart Comparison Suggestions Below Matrix (when 2-3 models are compared and slots remain) */}
      {columns.length >= 2 &&
        columns.length < MAX_SHORTLIST_ITEMS &&
        (isLoadingSuggestions || suggestions.length > 0) && (
          <section
            aria-label="Suggested models to add"
            className="space-y-3 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4 sm:p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                <h2 className="text-sm font-bold text-[var(--text-primary)]">
                  Suggested models to add ({MAX_SHORTLIST_ITEMS - columns.length}{" "}
                  {MAX_SHORTLIST_ITEMS - columns.length === 1 ? "slot" : "slots"} left)
                </h2>
              </div>
              <span className="font-tech text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                Matched to {columns[0]!.markdownCol.modelName} by size, task &amp; hardware fit
              </span>
            </div>

            <SuggestionCardsGrid
              suggestions={suggestions}
              isLoading={isLoadingSuggestions}
              onAdd={handleQuickAddSuggestion}
            />
          </section>
        )}
    </div>
  );
}
