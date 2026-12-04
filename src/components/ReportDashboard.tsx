"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertCircle,
  ArrowUpRight,
  BarChart3,
  Brain,
  Calendar,
  Check,
  ChevronDown,
  Code2,
  Copy,
  Download,
  Eye,
  FileText,
  Flame,
  Globe,
  Heart,
  Info,
  Languages,
  Layers,
  Lock,
  MessageSquare,
  Mic,
  Plus,
  RefreshCw,
  Scale,
  Search,
  ShieldCheck,
  Sparkles,
  Terminal,
  TrendingUp,
  WifiOff,
  Wrench,
  Zap,
} from "lucide-react";
import {
  EthernetPortIcon,
  MicrochipCircuitIcon,
  NetworkCardIcon,
  RamModuleIcon,
} from "./HardwareIcons";
import {
  formatReadableMetric,
  groupBenchmarksByDataset,
} from "@/lib/analyzer/benchmark-formatter";
import {
  evaluateHardwareCompatibility,
  normalizeHardwareInputForModel,
  type HardwareCheckInput,
} from "@/lib/analyzer/compatibility-engine";
import {
  customizeSnippetForWizard,
  estimateSnippetDownloadBytes,
  estimateSnippetDownloadLabel,
} from "@/lib/analyzer/installation-engine";
import { formatReportAsMarkdown } from "@/lib/analyzer/markdown-export";
import type { SmartAlternativeMatch } from "@/lib/analyzer/smart-alternatives";
import type {
  LicenseStatus,
  ModelXRayReport,
  RecommendedAlternative,
  VerifiedModelMetadata,
} from "@/lib/analyzer/types";
import { bytesToGiB } from "@/lib/analyzer/units";
import { resolveModelOrigin } from "@/lib/origin-engine";
import {
  getShortlist,
  isShortlisted,
  MAX_SHORTLIST_ITEMS,
  reportToShortlistEntry,
  subscribeShortlist,
  toggleShortlist,
} from "@/lib/shortlist-store";
import { HardwareSelector } from "./HardwareSelector";
import { ModelCompareModal } from "./ModelCompareModal";

export type AiUnderstandingStatus =
  | "idle"
  | "pending"
  | "slow"
  | "background"
  | "failed"
  | "offline";

interface ReportDashboardProps {
  report: ModelXRayReport;
  aiStatus?: AiUnderstandingStatus;
  onRetryAi?: () => void;
  onDismissAiNotice?: () => void;
  hardwareInput: HardwareCheckInput | null;
  onApplyHardwareInput: (input: HardwareCheckInput) => void;
  onClearHardwareInput: () => void;
  onSelectModel: (repoId: string) => void;
}

function getLicenseBadgeClasses(status: LicenseStatus): {
  pill: string;
  dot: string;
  shortNote: string;
} {
  switch (status) {
    case "allowed":
      return {
        pill: "bg-[var(--accent-soft)] text-[var(--accent-text)]",
        dot: "bg-[var(--accent)]",
        shortNote: "Commercial use",
      };
    case "conditional":
      return {
        pill: "bg-[var(--bg-card)] text-[var(--text-primary)]",
        dot: "bg-[var(--text-secondary)]",
        shortNote: "Conditional terms",
      };
    case "restricted":
      return {
        pill: "bg-[var(--badge-negative-bg)] text-[var(--badge-negative-text)]",
        dot: "bg-[var(--text-muted)]",
        shortNote: "Non-commercial",
      };
    case "unknown":
      return {
        pill: "bg-[var(--bg-card)] text-[var(--text-secondary)]",
        dot: "bg-[var(--text-muted)]",
        shortNote: "Verify terms",
      };
  }
}

function formatHeroFootprintParts(
  hardware: ModelXRayReport["hardware"]
): { primary: string; secondary: string | null } | null {
  const mem = hardware.memory;
  if (!mem) return null;

  const fmtGb = (gb: number): string =>
    gb < 1 ? gb.toFixed(2) : gb.toFixed(1).replace(/\.0$/, "");

  const fullPrecisionLabel = hardware.nativePrecision?.includes("BF16")
    ? "BF16"
    : "FP16";
  const hasInt4Option =
    hardware.workloadFamily === "llm" ||
    mem.relevantOptions.some((o) => o.id === "int4");

  if (hasInt4Option && mem.int4Gb > 0) {
    return {
      primary: `~${fmtGb(mem.int4Gb)} GB Q4`,
      secondary: `~${fmtGb(mem.fp16Gb)} GB ${fullPrecisionLabel}`,
    };
  }

  return {
    primary: `~${fmtGb(mem.fp16Gb)} GB ${fullPrecisionLabel}`,
    secondary: null,
  };
}

function formatCompact(value: number): string {
  return new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);
}

function formatDate(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

function formatRelativeDate(iso?: string): string {
  if (!iso) return "recently";
  const timestamp = new Date(iso).getTime();
  if (!Number.isFinite(timestamp)) return "recently";
  const diffMs = Math.max(0, Date.now() - timestamp);
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months}mo ago`;
  const years = Math.floor(days / 365);
  return `${years}y ago`;
}

function formatReadableWords(words: number): string {
  if (words >= 1_000_000) return `~${(words / 1_000_000).toFixed(1)}M words`;
  if (words >= 1_000) return `~${Math.round(words / 1_000).toLocaleString()}k words`;
  return `~${words.toLocaleString()} words`;
}

function parseBoundedScorePercent(
  rawScore: string,
  rawMetric: string
): number | null {
  const lowerMetric = rawMetric.toLowerCase();
  if (
    /\b(wer|cer|perplexity|ppl|loss|latency|ms|sec|elo|bpb|bits)\b/.test(
      lowerMetric
    )
  ) {
    return null;
  }
  const cleaned = rawScore.replace(/%/g, "").trim();
  const num = Number.parseFloat(cleaned);
  if (!Number.isFinite(num) || num < 0) return null;
  if (rawScore.includes("%") && num <= 100) return num;
  if (num > 0 && num <= 1 && /\b(acc|f1|pass|em|exact|score|ndcg|map)\b/.test(lowerMetric)) {
    return Math.round(num * 1000) / 10;
  }
  if (num > 1 && num <= 100) return num;
  return null;
}

function formatEtaSeconds(seconds: number): string {
  if (seconds < 60) return `~${Math.max(1, Math.round(seconds))} sec`;
  const mins = seconds / 60;
  if (mins < 60) return `~${Math.max(1, Math.round(mins))} min`;
  const hrs = mins / 60;
  return `~${hrs.toFixed(1)} hr`;
}

function getTaskFitIcon(task: string, detail: string) {
  const text = `${task} ${detail}`.toLowerCase();
  if (/\b(image|vision|photo|picture|screenshot|ocr|visual|video|diagram)\b/.test(text)) {
    return Eye;
  }
  if (/\b(cod(?:e|ing)|program|debug|software|developer|sql|script|python|javascript)\b/.test(text)) {
    return Code2;
  }
  if (/\b(reason|math|logic|think|problem|analy|science|proof)\b/.test(text)) {
    return Brain;
  }
  if (/\b(audio|speech|voice|transcrib|whisper|spoken|sound)\b/.test(text)) {
    return Mic;
  }
  if (/\b(embed|search|rag|retriev|vector|semantic|similar|rerank)\b/.test(text)) {
    return Search;
  }
  if (/\b(translat|multilingual|language)\b/.test(text)) {
    return Languages;
  }
  if (/\b(tool|agent|function|workflow|api|automat)\b/.test(text)) {
    return Wrench;
  }
  if (/\b(summar|document|extract|json|structur|report|classif)\b/.test(text)) {
    return FileText;
  }
  if (/\b(chat|convers|writ|email|draft|assistant|q&a|question|instruct)\b/.test(text)) {
    return MessageSquare;
  }
  return Layers;
}

function getHighlightIcon(text: string) {
  const lower = text.toLowerCase();
  if (/\b(language|english|multilingual|global|translat)\b/.test(lower)) {
    return Globe;
  }
  if (/\b(commercial|licen[cs]e|apache|mit|open[- ]?source|permissive)\b/.test(lower)) {
    return Scale;
  }
  if (/\b(fast|speed|lightweight|compact|small|laptop|edge|efficient|low[- ]?latency)\b/.test(lower)) {
    return Zap;
  }
  if (/\b(context|token|long|window|memory|document)\b/.test(lower)) {
    return Layers;
  }
  if (/\b(benchmark|score|accura|perform|quality|outperform|strong)\b/.test(lower)) {
    return TrendingUp;
  }
  if (/\b(local|offline|privac|secur|on[- ]?prem|self[- ]?host)\b/.test(lower)) {
    return ShieldCheck;
  }
  return Sparkles;
}

interface DownloadEtaRow {
  readonly label: string;
  readonly eta: string;
}

function buildDownloadEtaRows(bytes: number | null): readonly DownloadEtaRow[] {
  if (!bytes || bytes <= 0) return [];
  const bits = bytes * 8;
  const rows: DownloadEtaRow[] = [
    { label: "100 Mbps", eta: formatEtaSeconds(bits / 100_000_000) },
    { label: "1 Gbps", eta: formatEtaSeconds(bits / 1_000_000_000) },
  ];

  if (typeof navigator !== "undefined") {
    const conn = (
      navigator as Navigator & { connection?: { downlink?: number } }
    ).connection;
    if (
      typeof conn?.downlink === "number" &&
      Number.isFinite(conn.downlink) &&
      conn.downlink > 0
    ) {
      rows.push({
        label: `Your link (~${conn.downlink} Mbps)`,
        eta: formatEtaSeconds(bits / (conn.downlink * 1_000_000)),
      });
    }
  }

  return rows;
}

export function ReportDashboard({
  report,
  aiStatus = "idle",
  onRetryAi,
  onDismissAiNotice,
  hardwareInput,
  onApplyHardwareInput,
  onClearHardwareInput,
  onSelectModel,
}: ReportDashboardProps) {
  const [copiedReport, setCopiedReport] = useState(false);
  const [userPickedInstallId, setUserPickedInstallId] = useState<string | null>(
    null
  );
  const [copiedInstall, setCopiedInstall] = useState(false);
  const [smartMatches, setSmartMatches] = useState<
    readonly SmartAlternativeMatch[]
  >([]);
  const [isLoadingSmartMatches, setIsLoadingSmartMatches] = useState(false);

  const [isAiExpanded, setIsAiExpanded] = useState(false);
  const [compareAlternative, setCompareAlternative] =
    useState<RecommendedAlternative | null>(null);
  const [inShortlist, setInShortlist] = useState(false);
  const [shortlistCount, setShortlistCount] = useState(0);

  // Sync O(1) shortlist membership state across components/tabs
  useEffect(() => {
    const sync = () => {
      const list = getShortlist();
      setShortlistCount(list.length);
      setInShortlist(isShortlisted(report.repoId));
    };
    sync();
    return subscribeShortlist(sync);
  }, [report.repoId]);

  // Reset selected install snippet, compare modal, and AI dropdown state when switching models
  useEffect(() => {
    setUserPickedInstallId(null);
    setIsAiExpanded(false);
    setCompareAlternative(null);
  }, [report.repoId]);

  const verifiedMeta: VerifiedModelMetadata = useMemo(
    () =>
      report.hardware.verifiedMetadata ?? {
        repoId: report.repoId,
        publisher: report.author,
        modelName: report.modelName,
        revision: null,
        verifiedAt: report.analyzedAt,
        confidence: "low",
        sources: ["Hugging Face Model API"],
        totalParameters: report.hardware.parameterCount,
        activeParameters: null,
        architectureClass: "Unknown",
        architectureName: report.taxonomy.architecture,
        isMultimodal: false,
        numLayers: null,
        hiddenSize: null,
        numAttentionHeads: null,
        numKeyValueHeads: null,
        headDim: null,
        slidingWindowSize: null,
        localLayerCount: null,
        loopPasses: null,
        loopCoreLayers: null,
        totalExperts: null,
        activeExperts: null,
        maxContextTokens: report.taxonomy.contextWindow?.tokens ?? null,
        nativeWeightFormat: report.hardware.nativePrecision,
        nativeDtypeBreakdown: null,
        primaryWeightBytes: null,
        primaryShardCount: 0,
        auxiliaryWeightBytes: 0,
        totalCheckpointBytes: null,
        variants: [],
        missingFields: ["Weight file sizes unavailable"],
      },
    [report]
  );

  const effectiveHardwareInput = useMemo(
    () =>
      hardwareInput
        ? normalizeHardwareInputForModel(
            verifiedMeta,
            report.hardware.workloadFamily,
            hardwareInput
          )
        : null,
    [verifiedMeta, report.hardware.workloadFamily, hardwareInput]
  );

  const compatibility = useMemo(
    () =>
      effectiveHardwareInput
        ? evaluateHardwareCompatibility(
            verifiedMeta,
            report.hardware.workloadFamily,
            effectiveHardwareInput,
            report.gated
          )
        : null,
    [verifiedMeta, report.hardware.workloadFamily, effectiveHardwareInput, report.gated]
  );

  // Fetch smart hardware-matched alternatives when the checked system is incompatible or limited
  useEffect(() => {
    if (
      !hardwareInput ||
      !compatibility ||
      (compatibility.outcome !== "not-recommended" &&
        compatibility.outcome !== "limited")
    ) {
      setSmartMatches([]);
      setIsLoadingSmartMatches(false);
      return;
    }

    const controller = new AbortController();
    setIsLoadingSmartMatches(true);

    fetch("/api/alternatives", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        currentRepoId: report.repoId,
        currentAuthor: report.author,
        pipelineTag: report.taxonomy.pipelineTag,
        workloadFamily: report.hardware.workloadFamily,
        backend: hardwareInput.backend,
        tuningStatus: report.taxonomy.tuningStatus,
        specializations: report.taxonomy.specializations,
        hardwareSpec: {
          platformId: hardwareInput.platformId,
          primaryMemoryGb: hardwareInput.installedMemoryGiB,
          pcSystemRamGb: hardwareInput.pcSystemRamGiB ?? undefined,
          gpuCount: hardwareInput.gpuCount ?? 1,
        },
      }),
    })
      .then(async (res) => {
        if (!res.ok) return;
        const data = (await res.json()) as {
          matches?: readonly SmartAlternativeMatch[];
        };
        if (!controller.signal.aborted) {
          setSmartMatches(data.matches ?? []);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setSmartMatches([]);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoadingSmartMatches(false);
        }
      });

    return () => controller.abort();
  }, [
    hardwareInput,
    compatibility,
    report.repoId,
    report.author,
    report.taxonomy.pipelineTag,
    report.taxonomy.tuningStatus,
    report.taxonomy.specializations,
  ]);

  const effectiveInstallId =
    userPickedInstallId ??
    (compatibility?.outcome === "not-recommended" &&
    report.hostedInference.available
      ? "hosted-api"
      : undefined) ??
    report.installation[0]?.id ??
    "";

  const activeSnippet =
    report.installation.find((s) => s.id === effectiveInstallId) ??
    report.installation[0] ??
    null;

  const liveSnippetCode = useMemo(() => {
    if (!activeSnippet) return "";
    return customizeSnippetForWizard(activeSnippet, {
      contextTokens:
        compatibility?.contextTokensUsed ?? hardwareInput?.contextTokens ?? null,
      selectedVariant: compatibility?.selectedVariant ?? null,
      kvPrecision:
        compatibility?.kvPrecisionUsed ?? hardwareInput?.kvPrecision ?? "fp16",
      gated: report.gated,
    });
  }, [
    activeSnippet,
    compatibility?.contextTokensUsed,
    compatibility?.selectedVariant,
    compatibility?.kvPrecisionUsed,
    hardwareInput?.contextTokens,
    hardwareInput?.kvPrecision,
    report.gated,
  ]);

  const activeDownloadBytes = useMemo(() => {
    if (!activeSnippet) return null;
    return estimateSnippetDownloadBytes(activeSnippet, {
      selectedVariant: compatibility?.selectedVariant ?? null,
      hardware: report.hardware,
    });
  }, [activeSnippet, compatibility?.selectedVariant, report.hardware]);

  const activeDownloadLabel = useMemo(() => {
    if (!activeSnippet) return null;
    return estimateSnippetDownloadLabel(activeSnippet, {
      selectedVariant: compatibility?.selectedVariant ?? null,
      hardware: report.hardware,
    });
  }, [activeSnippet, compatibility?.selectedVariant, report.hardware]);

  const activeDownloadEtaRows = useMemo(
    () => buildDownloadEtaRows(activeDownloadBytes),
    [activeDownloadBytes]
  );

  const activeUnderstanding = report.understanding;
  const isPrimarySourceOnly =
    activeUnderstanding.generatedBy === "primary-source-synthesis";
  const showRefiningIndicator =
    isPrimarySourceOnly &&
    (aiStatus === "pending" || aiStatus === "slow" || aiStatus === "background");

  const handleCopyReport = async () => {
    try {
      const shareUrl =
        typeof window !== "undefined" ? window.location.href : undefined;
      await navigator.clipboard.writeText(
        formatReportAsMarkdown(
          {
            ...report,
            understanding: activeUnderstanding,
          },
          shareUrl
        )
      );
      setCopiedReport(true);
      setTimeout(() => setCopiedReport(false), 1500);
    } catch {
      setCopiedReport(false);
    }
  };

  const handleCopySnippet = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedInstall(true);
      setTimeout(() => setCopiedInstall(false), 2000);
    } catch {
      setCopiedInstall(false);
    }
  };

  const licenseBadge = getLicenseBadgeClasses(report.license.status);
  const createdLabel = formatDate(report.createdAt);
  const updatedLabel = formatDate(report.lastModified);
  const heroFootprint = formatHeroFootprintParts(report.hardware);
  const originProfile = useMemo(
    () =>
      report.origin ??
      resolveModelOrigin(report.repoId, report.taxonomy.baseModel),
    [report.origin, report.repoId, report.taxonomy.baseModel]
  );

  const isLlmOrEmbeddingContextRelevant =
    report.hardware.workloadFamily === "llm" ||
    report.hardware.workloadFamily === "embedding" ||
    report.hardware.workloadFamily === "classifier";

  return (
    <div className="space-y-6 sm:space-y-7">
      {/* 1. Model Identity, Compact License Card & Measured Hub Signals */}
      <header className="overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)]">
        <div className="space-y-4 p-5 sm:px-6 sm:py-5">
          {/* Layer 1: Publisher Identity, Model Name, Actions & Semantic Tags */}
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div className="min-w-0 flex-1 space-y-2.5">
              <div className="flex flex-wrap items-center gap-2 text-sm text-[var(--text-secondary)]">
                {report.authorAvatarUrl && (
                  <img
                    src={report.authorAvatarUrl}
                    alt={`${report.author} logo`}
                    width={28}
                    height={28}
                    loading="lazy"
                    className="h-7 w-7 shrink-0 rounded-md border border-[var(--border-subtle)] bg-white p-0.5 object-contain"
                    onError={(e) => {
                      e.currentTarget.style.display = "none";
                    }}
                  />
                )}
                <Link
                  href={`/companies/${encodeURIComponent(report.author)}`}
                  title={`Explore ${report.author} company profile`}
                  className="font-semibold text-[var(--text-primary)] underline decoration-[var(--border-hover)] underline-offset-2 transition-colors hover:text-[var(--accent-text)] hover:decoration-[var(--accent-border)]"
                >
                  {report.author}
                </Link>
                {originProfile.displayBadge && (
                  <span
                    title={
                      originProfile.baseModelOrigin
                        ? `Publisher Region: ${originProfile.displayBadge} · Base model origin: ${originProfile.baseModelOrigin.code} (${originProfile.baseModelOrigin.label})`
                        : `Publisher Region: ${originProfile.displayBadge}`
                    }
                    className="font-tech inline-flex items-center gap-1.5 rounded-xs bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]"
                  >
                    <span>{originProfile.displayBadge}</span>
                    {originProfile.confidence === "verified_org" &&
                      originProfile.baseModelOrigin && (
                        <span className="text-[var(--text-muted)]">
                          · Base: {originProfile.baseModelOrigin.code}
                        </span>
                      )}
                  </span>
                )}
                {report.taxonomy.baseModel &&
                  report.taxonomy.baseModel.toLowerCase() !==
                    report.repoId.toLowerCase() && (
                    <span className="group relative inline-flex items-center pl-1 text-xs font-medium text-[var(--text-muted)]">
                      <button
                        type="button"
                        onClick={() =>
                          onSelectModel(report.taxonomy.baseModel as string)
                        }
                        title={`Derived from ${report.taxonomy.baseModel}. Click to inspect base model`}
                        className="cursor-pointer rounded-xs text-left transition-colors hover:text-[var(--accent-text)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                      >
                        Built on{" "}
                        <span className="font-semibold text-[var(--text-secondary)] underline decoration-[var(--border-hover)] underline-offset-2 transition-colors group-hover:text-[var(--accent-text)] group-hover:decoration-[var(--accent-border)]">
                          {report.taxonomy.baseModel}
                        </span>
                      </button>
                      <span
                        role="tooltip"
                        className="pointer-events-none absolute bottom-full left-0 z-20 mb-1.5 w-max max-w-[260px] rounded-md border border-[var(--border-hover)] bg-[var(--bg-elevated)] px-2.5 py-1.5 text-[11px] font-medium leading-snug text-[var(--text-secondary)] opacity-0 shadow-lg transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100"
                      >
                        Click to inspect base model
                      </span>
                    </span>
                  )}
              </div>

              <h2 className="break-words [overflow-wrap:anywhere] text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-3xl">
                {report.modelName}
              </h2>

              {/* Semantic Category & Capability Chips (Grouped by Visual Type — Zero Middots) */}
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-tech rounded-sm bg-[var(--accent-soft)] px-2.5 py-0.5 text-xs font-semibold text-[var(--accent-text)]">
                  {report.taxonomy.taskLabel}
                </span>

                {report.hostedInference.available && (
                  <span className="inline-flex items-center gap-1.5 rounded-sm bg-[var(--bg-surface)] px-2.5 py-0.5 text-xs font-semibold text-[var(--text-primary)]">
                    <EthernetPortIcon className="h-3.5 w-3.5 text-[var(--accent-text)]" />
                    <span>Hosted API live</span>
                  </span>
                )}

                {report.chatCapabilities?.toolCalling && (
                  <span
                    title="Detected tool / function calling support in model chat template"
                    className="font-tech rounded-sm bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]"
                  >
                    Tool Calling
                  </span>
                )}
                {report.chatCapabilities?.reasoning && (
                  <span
                    title="Detected reasoning / <think> token handling in model chat template"
                    className="font-tech rounded-sm bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]"
                  >
                    Reasoning (&lt;think&gt;)
                  </span>
                )}
                {report.chatCapabilities?.systemPrompt && (
                  <span
                    title="Detected explicit system role handling in model chat template"
                    className="font-tech rounded-sm bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]"
                  >
                    System Prompt
                  </span>
                )}

                {report.cacheMeta?.isStaleFallback && (
                  <span
                    role="status"
                    className="inline-flex items-center gap-1.5 rounded-sm border border-amber-500/25 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-medium text-amber-700 dark:text-amber-300"
                  >
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500/80"
                      aria-hidden="true"
                    />
                    <span>
                      Cached snapshot ({formatRelativeDate(report.cacheMeta.cachedAt)}) · Hugging Face temporarily unavailable
                    </span>
                  </span>
                )}
              </div>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={!inShortlist && shortlistCount >= MAX_SHORTLIST_ITEMS}
                title={
                  inShortlist
                    ? "Remove from comparison shortlist"
                    : shortlistCount >= MAX_SHORTLIST_ITEMS
                      ? `Shortlist full (${MAX_SHORTLIST_ITEMS}/${MAX_SHORTLIST_ITEMS}). Remove a model to add another`
                      : shortlistCount === 1
                        ? "Add as 2nd model to unlock side-by-side comparison"
                        : "Add to comparison shortlist (pick at least 2 models to compare)"
                }
                onClick={() => {
                  const res = toggleShortlist(reportToShortlistEntry(report));
                  setInShortlist(res.active);
                  setShortlistCount(res.entries.length);
                }}
                className={`inline-flex min-w-[122px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-3.5 py-2 text-sm font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-[var(--accent)] focus:ring-offset-2 focus:ring-offset-[var(--bg-card)] disabled:cursor-not-allowed disabled:opacity-45 ${
                  inShortlist
                    ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                    : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--border-hover)] hover:bg-[var(--bg-elevated)]"
                }`}
              >
                {inShortlist ? (
                  <>
                    <Check className="h-4 w-4" aria-hidden="true" />
                    <span>Shortlisted</span>
                  </>
                ) : (
                  <>
                    <Plus className="h-4 w-4 text-[var(--text-secondary)]" aria-hidden="true" />
                    <span>Shortlist</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleCopyReport}
                className="inline-flex min-w-[152px] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2 text-sm font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--border-hover)] hover:bg-[var(--bg-elevated)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] focus:ring-offset-2 focus:ring-offset-[var(--bg-card)]"
              >
                {copiedReport ? (
                  <>
                    <Check className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4 text-[var(--text-secondary)]" aria-hidden="true" />
                    <span>Copy summary</span>
                  </>
                )}
              </button>

              <a
                href={report.hubUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2 text-sm font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--accent-text)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] focus:ring-offset-2 focus:ring-offset-[var(--bg-card)]"
              >
                <span>Hugging Face</span>
                <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
              </a>
            </div>
          </div>

          {/* Layer 2: Chunked Technical Specs Row (Scannable Micro-Labeled Blocks, Zero Dot Clutter) */}
          {(report.hardware.parameterDisplay !== "Unknown" ||
            heroFootprint !== null ||
            (isLlmOrEmbeddingContextRelevant && report.taxonomy.contextWindow !== null) ||
            report.taxonomy.languages.length > 0) && (
            <dl className="flex flex-wrap items-start gap-x-7 gap-y-3 border-t border-[var(--border-subtle)]/70 pt-3.5">
              {report.hardware.parameterDisplay !== "Unknown" && (
                <div className="min-w-0">
                  <dt className="font-tech text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--text-muted)]">
                    Size &amp; Precision
                  </dt>
                  <dd className="font-tech tabular-nums mt-0.5 flex flex-wrap items-baseline gap-x-1.5 text-sm">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {report.hardware.parameterDisplay}
                    </span>
                    {report.hardware.isMoE &&
                      report.hardware.activeParameterBillions && (
                        <span className="text-xs text-[var(--accent-text)]">
                          ({report.hardware.activeParameterBillions}B active)
                        </span>
                      )}
                    {report.hardware.nativePrecision && (
                      <span className="text-xs text-[var(--text-muted)]">
                        {report.hardware.nativePrecision}
                      </span>
                    )}
                  </dd>
                </div>
              )}

              {heroFootprint && (
                <div
                  className="min-w-0"
                  title="Rough memory footprint before hardware-specific KV cache and OS headroom"
                >
                  <dt className="font-tech text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--text-muted)]">
                    Est. Memory
                  </dt>
                  <dd className="font-tech tabular-nums mt-0.5 flex flex-wrap items-baseline gap-x-1.5 text-sm">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {heroFootprint.primary}
                    </span>
                    {heroFootprint.secondary && (
                      <span className="text-xs text-[var(--text-muted)]">
                        / {heroFootprint.secondary}
                      </span>
                    )}
                  </dd>
                </div>
              )}

              {isLlmOrEmbeddingContextRelevant &&
                report.taxonomy.contextWindow && (
                  <div className="min-w-0">
                    <dt className="font-tech text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--text-muted)]">
                      Max Context
                    </dt>
                    <dd className="font-tech tabular-nums mt-0.5 flex flex-wrap items-baseline gap-x-1.5 text-sm">
                      <span className="font-semibold text-[var(--text-primary)]">
                        {report.taxonomy.contextWindow.tokens.toLocaleString()} tokens
                      </span>
                      {report.hardware.workloadFamily === "llm" && (
                        <span className="text-xs text-[var(--text-muted)]">
                          ({formatReadableWords(report.taxonomy.contextWindow.approxWords)})
                        </span>
                      )}
                    </dd>
                  </div>
                )}

              {report.taxonomy.languages.length > 0 && (
                <div className="min-w-0">
                  <dt className="font-tech text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--text-muted)]">
                    Languages
                  </dt>
                  <dd className="mt-0.5 text-sm font-medium text-[var(--text-secondary)]">
                    {report.taxonomy.languages.slice(0, 3).join(", ")}
                  </dd>
                </div>
              )}
            </dl>
          )}
        </div>

        {/* Top Measured Strip + Compact License Mini-Card (Collapsed 1px Grid) */}
        <dl className="grid grid-cols-2 gap-px border-t border-[var(--border-subtle)] bg-[var(--border-subtle)] lg:grid-cols-4">
          <div className="bg-[var(--bg-surface)] px-4 py-3 sm:px-5 sm:py-3.5">
            <dt className="font-tech flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--text-muted)]">
              <Download className="h-3 w-3 text-[var(--accent)]" aria-hidden="true" />
              <span>Downloads (30d)</span>
            </dt>
            <dd className="font-tech tabular-nums mt-1 text-xl font-semibold text-[var(--text-primary)]">
              {formatCompact(report.downloads)}
            </dd>
            {report.downloadsAllTime !== null && (
              <dd className="font-tech tabular-nums mt-0.5 text-xs text-[var(--text-muted)]">
                {formatCompact(report.downloadsAllTime)} all-time
              </dd>
            )}
          </div>

          <div className="bg-[var(--bg-surface)] px-4 py-3 sm:px-5 sm:py-3.5">
            <dt className="font-tech flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--text-muted)]">
              <Heart className="h-3 w-3 fill-[var(--accent)] text-[var(--accent)]" aria-hidden="true" />
              <span>Community Likes</span>
            </dt>
            <dd className="font-tech tabular-nums mt-1 text-xl font-semibold text-[var(--text-primary)]">
              {formatCompact(report.likes)}
            </dd>
            {report.trendingScore !== null && report.trendingScore > 0 && (
              <dd className="font-tech tabular-nums mt-0.5 flex items-center gap-1 text-xs text-[var(--text-muted)]">
                <Flame className="h-3 w-3 text-[var(--accent)]" aria-hidden="true" />
                <span>Trending · {Math.round(report.trendingScore)}</span>
              </dd>
            )}
          </div>

          <div className="bg-[var(--bg-surface)] px-4 py-3 sm:px-5 sm:py-3.5">
            <dt className="font-tech flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--text-muted)]">
              <Calendar className="h-3 w-3 text-[var(--accent)]" aria-hidden="true" />
              <span>Repository Timeline</span>
            </dt>
            <dd className="font-tech tabular-nums mt-1 text-sm font-medium text-[var(--text-primary)]">
              {createdLabel ? `Released ${createdLabel}` : "Date unlisted"}
            </dd>
            {updatedLabel && (
              <dd className="font-tech tabular-nums mt-0.5 text-xs text-[var(--text-muted)]">
                Updated · {updatedLabel}
              </dd>
            )}
          </div>

          {/* Compact License Cell */}
          <div className="bg-[var(--bg-surface)] px-4 py-3 sm:px-5 sm:py-3.5">
            <div className="flex items-center justify-between gap-2">
              <dt className="font-tech text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--text-muted)]">
                License Posture
              </dt>
              <Scale className="h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden="true" />
            </div>
            <dd className="mt-1 flex flex-wrap items-center gap-1.5">
              <span
                className={`font-tech inline-flex items-center gap-1.5 rounded-xs px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${licenseBadge.pill}`}
              >
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 rounded-full ${licenseBadge.dot}`}
                />
                {report.license.badgeText}
              </span>
              {report.gated && (
                <span
                  title="This repository is gated on Hugging Face and requires accepting terms and authenticating with HF_TOKEN"
                  className="font-tech inline-flex items-center gap-1 rounded-xs bg-[var(--warn-soft)] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--warn-text)]"
                >
                  <Lock className="h-2.5 w-2.5 shrink-0" aria-hidden="true" />
                  <span>Gated · Requires HF_TOKEN</span>
                </span>
              )}
            </dd>
            <dd className="mt-1 truncate text-xs font-medium leading-snug text-[var(--text-primary)]" title={`${report.license.displayName} · ${licenseBadge.shortNote}`}>
              {report.license.displayName} ·{" "}
              <span className="text-[var(--text-muted)]">
                {licenseBadge.shortNote}
              </span>
            </dd>
          </div>
        </dl>
      </header>

      {/* 2. Guided System Compatibility Check (Byte-Exact, Real Hardware Presets) */}
      <HardwareSelector
        meta={verifiedMeta}
        workloadFamily={report.hardware.workloadFamily}
        checkInput={effectiveHardwareInput}
        compatibility={compatibility}
        onApplyInput={onApplyHardwareInput}
        onClearInput={onClearHardwareInput}
        smartMatches={smartMatches}
        isLoadingSmartMatches={isLoadingSmartMatches}
        onSelectModel={onSelectModel}
      />

      {/* 3. Optional Collapsible AI Analysis (Overview & Why It Matters) */}
      <section aria-labelledby="ai-analysis-heading" className="space-y-4">
        <button
          type="button"
          onClick={() => setIsAiExpanded((prev) => !prev)}
          aria-expanded={isAiExpanded}
          aria-controls="ai-analysis-panel"
          className="group flex w-full items-center justify-between gap-4 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] px-5 py-4 text-left transition-colors hover:border-[var(--border-hover)] hover:bg-[var(--bg-surface)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] sm:px-6"
        >
          <div>
            <p className="font-tech text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--accent-text)]">
              Grounded Synthesis
            </p>
            <h3
              id="ai-analysis-heading"
              className="mt-1 text-lg font-semibold tracking-tight text-[var(--text-primary)] sm:text-xl"
            >
              Model Capabilities &amp; Practical Fit
            </h3>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)] sm:text-sm">
              Plain-English overview, ideal use cases, and primary-source
              highlights
            </p>
          </div>

          <span className="font-tech inline-flex shrink-0 items-center gap-2 rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors group-hover:border-[var(--accent-border)] group-hover:text-[var(--accent-text)]">
            <span>{isAiExpanded ? "Hide" : "Explore"}</span>
            <ChevronDown
              className={`h-4 w-4 transition-transform duration-200 ${
                isAiExpanded ? "rotate-180" : ""
              }`}
              aria-hidden="true"
            />
          </span>
        </button>

        {isAiExpanded && (
          <div id="ai-analysis-panel" className="mxr-fade-in space-y-4 pt-1">
            {showRefiningIndicator && (
              <div
                role="status"
                aria-live="polite"
                className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 py-3 text-xs text-[var(--text-secondary)]"
              >
                <div className="flex items-center gap-2.5">
                  <span
                    aria-hidden="true"
                    className="mxr-breathe inline-block h-2 w-2 shrink-0 rounded-full bg-[var(--accent)]"
                  />
                  <span>
                    {aiStatus === "slow" || aiStatus === "background"
                      ? "AI analysis is still running in the background. You can collapse this section and keep exploring."
                      : "Generating AI analysis in the background…"}
                  </span>
                </div>
              </div>
            )}

            {isPrimarySourceOnly &&
              (aiStatus === "failed" || aiStatus === "offline") && (
                <div
                  role="alert"
                  className="flex flex-col justify-between gap-3 rounded-lg border-2 border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 py-3 text-xs sm:flex-row sm:items-center sm:px-5"
                >
                  <div className="flex items-start gap-2.5 sm:items-center">
                    {aiStatus === "offline" ? (
                      <WifiOff
                        className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-text)] sm:mt-0"
                        aria-hidden="true"
                      />
                    ) : (
                      <AlertCircle
                        className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-text)] sm:mt-0"
                        aria-hidden="true"
                      />
                    )}
                    <p className="font-medium leading-relaxed text-[var(--text-secondary)]">
                      {aiStatus === "offline"
                        ? "Connection interrupted. Your model report is safe. Check your connection and try again."
                        : "We couldn’t complete the AI analysis right now. Your model report is still available."}
                    </p>
                  </div>

                  {onRetryAi && (
                    <button
                      type="button"
                      onClick={onRetryAi}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-md border-2 border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-bold text-[var(--text-primary)] transition-colors hover:border-[var(--border-hover)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
                    >
                      <RefreshCw className="h-3 w-3" aria-hidden="true" />
                      Try again
                    </button>
                  )}
                </div>
              )}

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              {/* Card A: What You Can Use This Model For */}
              <article className="flex flex-col rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5 sm:p-6">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-tech inline-block rounded-xs bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--accent-text)]">
                    Overview
                  </span>
                  {activeUnderstanding.taskFit.length > 0 && (
                    <span className="font-tech tabular-nums text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--text-muted)]">
                      {String(activeUnderstanding.taskFit.length).padStart(2, "0")}{" "}
                      Capabilities
                    </span>
                  )}
                </div>

                <h4 className="mt-2.5 text-lg font-bold tracking-tight text-[var(--text-primary)] sm:text-xl">
                  What you can use this model for
                </h4>

                <p className="mt-3 border-l-2 border-[var(--accent)]/60 pl-3.5 text-sm leading-relaxed text-[var(--text-secondary)]">
                  {activeUnderstanding.plainSummary}
                </p>

                {activeUnderstanding.taskFit.length > 0 && (
                  <ul className="mt-5 divide-y divide-[var(--border-subtle)] overflow-hidden rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)]/55">
                    {activeUnderstanding.taskFit.map((item) => {
                      const TaskIcon = getTaskFitIcon(item.task, item.detail);
                      return (
                        <li
                          key={item.task}
                          className="flex items-start gap-3 p-3.5 transition-colors hover:bg-[var(--bg-surface)]"
                        >
                          <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-sm bg-[var(--accent-soft)] text-[var(--accent-text)]">
                            <TaskIcon aria-hidden="true" className="h-3.5 w-3.5" />
                          </span>
                          <div className="min-w-0 space-y-0.5">
                            <p className="text-sm font-semibold leading-snug text-[var(--text-primary)]">
                              {item.task}
                            </p>
                            <p className="text-xs leading-relaxed text-[var(--text-secondary)] sm:text-[13px]">
                              {item.detail}
                            </p>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </article>

              {/* Card B: Why It Stands Out & What to Expect */}
              <article className="flex flex-col justify-between rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5 sm:p-6">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-tech inline-block rounded-xs bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--accent-text)]">
                      Why It Matters
                    </span>
                    {activeUnderstanding.whyItsUseful.length > 0 && (
                      <span className="font-tech tabular-nums text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--text-muted)]">
                        {String(activeUnderstanding.whyItsUseful.length).padStart(2, "0")}{" "}
                        Highlights
                      </span>
                    )}
                  </div>

                  <h4 className="mt-2.5 text-lg font-bold tracking-tight text-[var(--text-primary)] sm:text-xl">
                    Why it stands out &amp; what to expect
                  </h4>

                  {activeUnderstanding.whyItsUseful.length > 0 ? (
                    <ul className="mt-4 divide-y divide-[var(--border-subtle)] overflow-hidden rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)]/55">
                      {activeUnderstanding.whyItsUseful.map((pt) => {
                        const HighlightIcon = getHighlightIcon(pt.text);
                        return (
                          <li
                            key={pt.text}
                            className="flex items-start gap-3 p-3.5 transition-colors hover:bg-[var(--bg-surface)]"
                          >
                            <span className="mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-sm bg-[var(--accent-soft)] text-[var(--accent-text)]">
                              <HighlightIcon aria-hidden="true" className="h-3.5 w-3.5" />
                            </span>
                            <span className="text-xs leading-relaxed text-[var(--text-secondary)] sm:text-[13px]">
                              {pt.text}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  ) : (
                    <p className="mt-3 text-sm leading-relaxed text-[var(--text-secondary)]">
                      No extra highlights were listed beyond the main tasks on the left.
                    </p>
                  )}
                </div>

                {activeUnderstanding.unverifiedOrMissing.filter(
                  (item) => !/\b(config\.json|readme\.md|attention geometry)\b/i.test(item)
                ).length > 0 && (
                  <div className="mt-5 rounded-sm border border-[var(--border-subtle)] border-l-2 border-l-[var(--warn-text)] bg-[var(--bg-surface)]/70 p-3.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                    <p className="font-tech inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--warn-text)]">
                      <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Good to keep in mind</span>
                    </p>
                    <ul className="mt-2 space-y-1.5">
                      {activeUnderstanding.unverifiedOrMissing
                        .filter(
                          (item) =>
                            !/\b(config\.json|readme\.md|attention geometry)\b/i.test(item)
                        )
                        .map((item) => (
                          <li key={item} className="leading-relaxed">
                            {item}
                          </li>
                        ))}
                    </ul>
                  </div>
                )}
              </article>
            </div>

            {report.benchmarks.length === 0 && (
              <p className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2.5 text-xs font-medium text-[var(--text-muted)]">
                Note: No structured benchmark tables were published in this model
                card (we never estimate or invent evaluation scores).
              </p>
            )}
          </div>
        )}
      </section>

      {/* 4. Benchmark Results */}
      {report.benchmarks.length > 0 && (
        <section aria-label="Benchmark results">
          <article className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 sm:p-7">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <p className="font-tech inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.12em] text-[var(--accent-text)]">
                <BarChart3 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Benchmark Telemetry</span>
              </p>
              <span className="font-tech text-xs text-[var(--text-muted)]">
                Source:{" "}
                {Array.from(new Set(report.benchmarks.map((b) => b.source))).join(
                  " · "
                )}
              </span>
            </div>

            <h3 className="mt-2 text-xl font-semibold tracking-tight text-[var(--text-primary)] sm:text-2xl">
              Published evaluation scores
            </h3>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Verified evaluation metrics reported in primary model metadata.
              Bounded accuracy/pass metrics render on a 0–100 calibrated scale.
            </p>

            {(() => {
              const benchmarkGroups = groupBenchmarksByDataset(
                report.benchmarks
              );
              const isOddCount = benchmarkGroups.length % 2 === 1;
              return (
                <div className="mt-5 grid grid-cols-1 gap-px overflow-hidden rounded-sm border border-[var(--border-subtle)] bg-[var(--border-subtle)] md:grid-cols-2">
                  {benchmarkGroups.map((group, idx) => {
                    const spanFullOnDesktop =
                      isOddCount && idx === benchmarkGroups.length - 1;
                    return (
                      <div
                        key={group.rawBenchmark}
                        className={`${
                          spanFullOnDesktop ? "md:col-span-2" : ""
                        } flex flex-col justify-between bg-[var(--bg-card)] p-5`}
                      >
                        <div>
                          {group.suite && (
                            <p className="font-tech mb-1 text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--text-muted)]">
                              {group.suite}
                            </p>
                          )}
                          <h4 className="break-words text-sm font-semibold leading-snug text-[var(--text-primary)] sm:text-base">
                            {group.displayName}
                          </h4>
                        </div>

                        <dl className="mt-4 space-y-3 border-t border-[var(--border-subtle)] pt-3.5">
                          {group.entries.map((entry) => {
                            const metricInfo = formatReadableMetric(
                              entry.metric
                            );
                            const barPct = parseBoundedScorePercent(
                              entry.score,
                              entry.metric
                            );
                            return (
                              <div
                                key={`${entry.benchmark}-${entry.metric}`}
                                className="space-y-1.5"
                              >
                                <div className="flex items-baseline justify-between gap-3 text-xs">
                                  <dt className="text-[var(--text-secondary)]">
                                    {metricInfo.label}
                                  </dt>
                                  <dd className="font-tech tabular-nums shrink-0 text-sm font-semibold text-[var(--accent-text)]">
                                    {entry.score}
                                  </dd>
                                </div>
                                {barPct !== null && (
                                  <div
                                    aria-hidden="true"
                                    className="h-2 w-full overflow-hidden rounded-xs border border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
                                  >
                                    <div
                                      className="h-full bg-[var(--accent)]/85 transition-all duration-300"
                                      style={{
                                        width: `${Math.max(3, Math.min(100, barPct))}%`,
                                      }}
                                    />
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </dl>
                      </div>
                    );
                  })}
                </div>
              );
            })()}

            {/* Expandable Technical Dataset Identifiers & Metadata */}
            <details className="mt-5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3">
              <summary className="flex cursor-pointer list-none items-center justify-between text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
                <span>Technical dataset identifiers &amp; metadata</span>
                <ChevronDown className="h-4 w-4" aria-hidden="true" />
              </summary>
              <div className="mt-3 overflow-x-auto border-t border-[var(--border-subtle)] pt-3">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[var(--border-subtle)] text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                      <th className="pb-2 pr-4 font-semibold">Raw Dataset ID</th>
                      <th className="pb-2 pr-4 font-semibold">Metric</th>
                      <th className="pb-2 pr-4 font-semibold">Score</th>
                      <th className="pb-2 font-semibold">Source</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--border-subtle)] font-tech">
                    {report.benchmarks.map((entry) => (
                      <tr key={`raw-${entry.benchmark}-${entry.metric}`}>
                        <td className="py-2 pr-4 break-all text-[var(--text-primary)]">
                          {entry.benchmark}
                        </td>
                        <td className="py-2 pr-4 text-[var(--text-secondary)]">
                          {entry.metric}
                        </td>
                        <td className="py-2 pr-4 font-semibold text-[var(--accent-text)]">
                          {entry.score}
                        </td>
                        <td className="py-2 text-[var(--text-muted)]">
                          {entry.source}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          </article>
        </section>
      )}

      {/* 5. General Same-Task Alternatives */}
      {report.alternatives.length > 0 && smartMatches.length === 0 && (
        <section aria-label="Recommended alternatives" className="space-y-4">
          <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
            <div>
              <span className="inline-block rounded-md bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-[0.1em] text-[var(--accent-text)]">
                Same Task Alternatives
              </span>
              <h3 className="mt-2.5 text-xl font-bold tracking-tight text-[var(--text-primary)] sm:text-2xl">
                Worth comparing
              </h3>
            </div>
            {compatibility && (
              <p className="text-xs font-semibold text-[var(--text-secondary)]">
                Checked against {compatibility.deviceName}
              </p>
            )}
          </div>

          <div
            className={`grid grid-cols-1 gap-5 ${
              report.alternatives.length === 1
                ? "md:grid-cols-1"
                : report.alternatives.length === 2
                  ? "md:grid-cols-2"
                  : "md:grid-cols-3"
            }`}
          >
            {report.alternatives.map((alt) => {
              const budgetGb = compatibility
                ? bytesToGiB(compatibility.memoryBudgetBytes, 1)
                : null;
              const usableMemGb = alt.usableMemGb ?? alt.requiredMemoryGb;
              const hasLiveHostedApi =
                alt.hasLiveHostedApi ?? alt.hostedInference;
              const fitsYourDevice =
                budgetGb !== null &&
                usableMemGb !== null &&
                usableMemGb <= budgetGb;
              const unknownFit = usableMemGb === null;
              const precisionTag = alt.memoryPrecisionLabel ?? "Q4";

              return (
                <div
                  key={alt.repoId}
                  role="button"
                  tabIndex={0}
                  onClick={() => onSelectModel(alt.repoId)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onSelectModel(alt.repoId);
                    }
                  }}
                  className="group flex cursor-pointer flex-col justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 text-left transition-colors hover:border-[var(--border-hover)] hover:bg-[var(--bg-surface)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] focus:ring-offset-2 focus:ring-offset-[var(--bg-canvas)]"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        {alt.comparisonRole && (
                          <span className="font-tech rounded-xs bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-text)]">
                            {alt.comparisonRole}
                          </span>
                        )}
                        <p className="break-words [overflow-wrap:anywhere] text-xs font-semibold text-[var(--text-muted)]">
                          {alt.author}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setCompareAlternative(alt);
                          }}
                          className="font-tech cursor-pointer rounded-xs border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)] opacity-100 transition-all hover:border-[var(--accent-border)] hover:text-[var(--accent-text)] focus:outline-none focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-[var(--accent)] [@media(hover:hover)]:sm:opacity-0 [@media(hover:hover)]:sm:group-hover:opacity-100"
                        >
                          Compare
                        </button>
                        <ArrowUpRight
                          aria-hidden="true"
                          className="h-4 w-4 shrink-0 text-[var(--text-muted)] transition-colors group-hover:text-[var(--accent-text)]"
                        />
                      </div>
                    </div>
                    <h4 className="mt-1.5 line-clamp-1 text-lg font-extrabold text-[var(--text-primary)] group-hover:text-[var(--accent-text)]">
                      {alt.modelName}
                    </h4>
                    <p className="mt-2.5 text-sm leading-relaxed text-[var(--text-secondary)]">
                      {alt.reason}
                    </p>
                  </div>

                  <div className="mt-5 flex items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3.5 text-xs tabular-nums">
                    {unknownFit ? (
                      <span className="font-semibold text-[var(--text-secondary)]">
                        {hasLiveHostedApi ? "Hosted API live" : alt.taskLabel}
                      </span>
                    ) : compatibility === null ? (
                      <span className="font-bold text-[var(--text-primary)]">
                        Est. {usableMemGb} GB ({precisionTag})
                      </span>
                    ) : fitsYourDevice ? (
                      <span className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent-soft)] px-2 py-0.5 font-bold text-[var(--accent-text)]">
                        Fits your system ({usableMemGb} GB · {precisionTag})
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 rounded-md bg-[var(--badge-negative-bg)] px-2 py-0.5 font-bold text-[var(--badge-negative-text)]">
                        Needs {usableMemGb} GB ({precisionTag})
                      </span>
                    )}
                    <span
                      title="30-day downloads"
                      aria-label={`${formatCompact(alt.downloads30d)} 30-day downloads`}
                      className="inline-flex shrink-0 items-center gap-1 font-medium text-[var(--text-muted)]"
                    >
                      <Download className="h-3 w-3 text-[var(--accent)]" aria-hidden="true" />
                      <span>{formatCompact(alt.downloads30d)}</span>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 6. Hardware-Matched Installation Instructions */}
      {activeSnippet && (
        <section aria-label="Installation instructions">
          <article className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 sm:p-7">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <span className="inline-flex items-center gap-1.5 rounded-md bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-[0.1em] text-[var(--accent-text)]">
                  <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
                  Quickstart
                </span>
                <h3 className="mt-2.5 text-xl font-bold tracking-tight text-[var(--text-primary)]">
                  How to run this model
                </h3>
              </div>

              <div className="flex flex-wrap gap-2">
                {report.installation.map((snippet) => {
                  const isActive = snippet.id === activeSnippet.id;
                  return (
                    <button
                      key={snippet.id}
                      type="button"
                      onClick={() => {
                        setUserPickedInstallId(snippet.id);
                        setCopiedInstall(false);
                      }}
                      className={`rounded-lg border px-3.5 py-1.5 text-xs font-bold transition-colors ${
                        isActive
                          ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {snippet.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <p className="mt-3 text-sm font-medium text-[var(--text-secondary)]">
              {activeSnippet.note}
            </p>

            <div className="relative mt-4 rounded-xl border border-[var(--code-border)] bg-[var(--code-bg)] p-5 text-[#F2F4EF]">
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
                  onClick={() => handleCopySnippet(liveSnippetCode)}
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
          </article>
        </section>
      )}

      {/* 7. Expandable Advanced Technical Information (Includes Limitations) */}
      <section aria-label="Advanced technical details">
        <details className="group rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 transition-colors hover:border-[var(--border-hover)]">
          <summary className="font-tech flex cursor-pointer list-none items-center justify-between text-sm font-semibold tracking-tight text-[var(--text-primary)]">
            <span>Advanced technical details &amp; limitations</span>
            <ChevronDown
              aria-hidden="true"
              className="h-4 w-4 text-[var(--text-secondary)] transition-transform group-open:rotate-180"
            />
          </summary>

          <dl className="mt-5 grid grid-cols-1 gap-4 border-t border-[var(--border-subtle)] pt-5 text-sm sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <dt className="font-tech inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)]">
                <MicrochipCircuitIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
                <span>Architecture</span>
              </dt>
              <dd className="font-tech mt-1 text-sm font-semibold text-[var(--text-primary)]">
                {report.taxonomy.architecture ?? "Not specified"}
              </dd>
            </div>
            <div>
              <dt className="font-tech text-xs font-medium text-[var(--text-muted)]">Model Type</dt>
              <dd className="font-tech mt-1 text-sm font-semibold text-[var(--text-primary)]">
                {report.taxonomy.modelType ?? "Not specified"}
              </dd>
            </div>
            <div>
              <dt className="font-tech text-xs font-medium text-[var(--text-muted)]">Exact Parameters</dt>
              <dd className="font-tech tabular-nums mt-1 text-sm font-semibold text-[var(--text-primary)]">
                {report.hardware.parameterCount
                  ? `${report.hardware.parameterCount.toLocaleString()} (${report.hardware.parameterSource})`
                  : "Unknown"}
              </dd>
            </div>
            {report.hardware.workloadFamily === "llm" && (
              <div>
                <dt className="font-tech inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)]">
                  <RamModuleIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
                  <span>4K Context KV-Cache Est.</span>
                </dt>
                <dd className="font-tech tabular-nums mt-1 text-sm font-semibold text-[var(--text-primary)]">
                  {report.hardware.memory
                    ? `${report.hardware.memory.kvCache4kGb} GB`
                    : "N/A"}
                </dd>
              </div>
            )}
            <div>
              <dt className="font-tech inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)]">
                <Globe className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" aria-hidden="true" />
                <span>Publisher Region</span>
              </dt>
              <dd className="font-tech mt-1 text-sm font-semibold text-[var(--text-primary)]">
                {originProfile.displayBadge ?? "Community · Unverified"}
                {originProfile.confidence === "verified_org" &&
                  originProfile.baseModelOrigin && (
                    <span className="ml-1.5 text-xs font-normal text-[var(--text-muted)]">
                      (Base: {originProfile.baseModelOrigin.code} ·{" "}
                      {originProfile.baseModelOrigin.label})
                    </span>
                  )}
              </dd>
            </div>
            <div>
              <dt className="font-tech text-xs font-medium text-[var(--text-muted)]">Pipeline &amp; Library</dt>
              <dd className="font-tech mt-1 text-sm font-semibold text-[var(--text-primary)]">
                {report.taxonomy.pipelineTag}
                {report.libraryName ? ` · ${report.libraryName}` : ""}
              </dd>
            </div>
            <div>
              <dt className="font-tech inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)]">
                <NetworkCardIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
                <span>Hosted Providers</span>
              </dt>
              <dd className="font-tech mt-1 text-sm font-semibold text-[var(--text-primary)]">
                {report.hostedInference.providers.length > 0
                  ? report.hostedInference.providers
                      .map((p) =>
                        p.latencyMs
                          ? `${p.provider} (${p.latencyMs}ms)`
                          : p.provider
                      )
                      .join(", ")
                  : "None active"}
              </dd>
            </div>
          </dl>

          {/* Limitations Moved Inside Advanced Technical Details */}
          <div className="mt-5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
            <div className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 text-[var(--accent-text)]" aria-hidden="true" />
              <p className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]">
                Limitations &amp; Things to Watch Out For
              </p>
            </div>
            {activeUnderstanding.limitations.points.length > 0 ? (
              <ul className="mt-2.5 space-y-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                {activeUnderstanding.limitations.points.map((pt) => (
                  <li key={pt.text}>
                    <span className="font-medium">• {pt.text}</span>{" "}
                    {pt.sources[0] && (
                      <a
                        href={pt.sources[0].url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="ml-1 font-semibold text-[var(--accent-text)] underline decoration-[var(--accent-border)] underline-offset-2 hover:opacity-80"
                      >
                        [{pt.sources[0].label}]
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-xs font-medium leading-relaxed text-[var(--text-secondary)]">
                {activeUnderstanding.limitations.missingDocumentationNote ??
                  "No specific limitations were listed by the creator."}
              </p>
            )}
          </div>

          {report.license.requirements.length > 0 && (
            <div className="mt-5 border-t border-[var(--border-subtle)] pt-4">
              <p className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                License Terms ({report.license.displayName})
              </p>
              <ul className="mt-2 space-y-1 text-xs font-medium text-[var(--text-secondary)]">
                {report.license.requirements.map((req) => (
                  <li key={req}>• {req}</li>
                ))}
              </ul>
            </div>
          )}

          {report.readme.promptTemplateHints.length > 0 && (
            <div className="mt-5 border-t border-[var(--border-subtle)] pt-4">
              <p className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                Detected Prompt Format
              </p>
              <ul className="mt-2 space-y-1 text-xs font-medium text-[var(--text-secondary)]">
                {report.readme.promptTemplateHints.map((hint) => (
                  <li key={hint}>• {hint}</li>
                ))}
              </ul>
            </div>
          )}

          {report.understanding.howItWorks.points.length > 0 && (
            <div className="mt-5 border-t border-[var(--border-subtle)] pt-4">
              <p className="text-xs font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                Architecture &amp; Training Mechanics
              </p>
              <ul className="mt-2 space-y-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                {report.understanding.howItWorks.points.map((pt) => (
                  <li key={pt.text}>
                    <span>• {pt.text}</span>{" "}
                    {pt.sources.map((src) => (
                      <a
                        key={`${src.label}-${src.url}`}
                        href={src.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="ml-1 font-semibold text-[var(--accent-text)] underline decoration-[var(--accent-border)] underline-offset-2 hover:opacity-80"
                      >
                        [{src.label}]
                      </a>
                    ))}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </details>
      </section>

      {compareAlternative && (
        <ModelCompareModal
          currentReport={report}
          currentCompatibility={compatibility}
          hardwareInput={hardwareInput}
          alternative={compareAlternative}
          onClose={() => setCompareAlternative(null)}
          onSelectModel={onSelectModel}
        />
      )}
    </div>
  );
}
