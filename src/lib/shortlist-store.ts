import type {
  CompatibilityReport,
  HardwareCheckInput,
} from "./analyzer/compatibility-engine";
import { findDevicePreset } from "./analyzer/hardware-catalog";
import type {
  ChatTemplateCapabilities,
  LicenseStatus,
  ModelXRayReport,
} from "./analyzer/types";
import { applyHardwareToUrlSearchParams } from "./hardware-persistence";
import { resolveModelOrigin } from "./origin-engine";
import { getModelPagePath } from "./seo/site-config";

export const SHORTLIST_STORAGE_KEY = "mxr:shortlist:v1";
export const SHORTLIST_CHANGE_EVENT = "mxr:shortlist-change";
export const MAX_SHORTLIST_ITEMS = 4;

export interface ShortlistEntry {
  readonly repoId: string;
  readonly modelName: string;
  readonly author: string;
  readonly authorAvatarUrl?: string | null;
  readonly taskLabel: string;
  readonly parameterDisplay: string;
  readonly parameterBillions: number | null;
  readonly nativePrecision: string | null;
  readonly fp16Gb: number | null;
  readonly int4Gb: number | null;
  readonly maxContextTokens: number | null;
  readonly licenseName: string;
  readonly licenseStatus: LicenseStatus;
  readonly gated: boolean;
  readonly originBadge: string | null;
  readonly chatCapabilities?: ChatTemplateCapabilities;
  readonly addedAt: number;
}

// O(1) in-memory mirror to avoid repeated JSON.parse on hot render paths
let cachedEntries: readonly ShortlistEntry[] | null = null;
let cachedKeySet: Set<string> = new Set();

function rebuildCache(entries: readonly ShortlistEntry[]): readonly ShortlistEntry[] {
  const seen = new Set<string>();
  const deduped: ShortlistEntry[] = [];
  for (const item of entries) {
    if (!item || typeof item.repoId !== "string" || !item.repoId.trim()) {
      continue;
    }
    const key = item.repoId.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(item);
    if (deduped.length >= MAX_SHORTLIST_ITEMS) break;
  }
  cachedEntries = deduped;
  cachedKeySet = seen;
  return deduped;
}

function notifyShortlistChange(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(SHORTLIST_CHANGE_EVENT));
}

function persistEntries(entries: readonly ShortlistEntry[]): readonly ShortlistEntry[] {
  const normalized = rebuildCache(entries);
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(
        SHORTLIST_STORAGE_KEY,
        JSON.stringify(normalized)
      );
    } catch {
      // Ignore quota / private mode errors
    }
    notifyShortlistChange();
  }
  return normalized;
}

/**
 * Loads the bounded shortlist (max 4 items) from localStorage with O(1) memory cache.
 */
export function getShortlist(): readonly ShortlistEntry[] {
  if (cachedEntries !== null) return cachedEntries;
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(SHORTLIST_STORAGE_KEY);
    if (!raw) return rebuildCache([]);
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return rebuildCache([]);
    return rebuildCache(parsed as ShortlistEntry[]);
  } catch {
    return rebuildCache([]);
  }
}

/**
 * Forces a fresh read from localStorage (used on cross-tab `storage` events).
 */
export function invalidateShortlistCache(): readonly ShortlistEntry[] {
  cachedEntries = null;
  cachedKeySet = new Set();
  return getShortlist();
}

/**
 * O(1) membership check via internal lowercase Set.
 */
export function isShortlisted(repoId: string): boolean {
  if (cachedEntries === null) {
    getShortlist();
  }
  return cachedKeySet.has(repoId.trim().toLowerCase());
}

/**
 * Converts a full ModelXRayReport into a compact serializable ShortlistEntry.
 */
export function reportToShortlistEntry(report: ModelXRayReport): ShortlistEntry {
  const origin =
    report.origin ?? resolveModelOrigin(report.repoId, report.taxonomy.baseModel);
  return {
    repoId: report.repoId,
    modelName: report.modelName,
    author: report.author,
    authorAvatarUrl: report.authorAvatarUrl ?? null,
    taskLabel: report.taxonomy.taskLabel,
    parameterDisplay: report.hardware.parameterDisplay,
    parameterBillions: report.hardware.parameterBillions,
    nativePrecision: report.hardware.nativePrecision,
    fp16Gb: report.hardware.memory?.fp16Gb ?? null,
    int4Gb: report.hardware.memory?.int4Gb ?? null,
    maxContextTokens: report.taxonomy.contextWindow?.tokens ?? null,
    licenseName: report.license.displayName,
    licenseStatus: report.license.status,
    gated: report.gated,
    originBadge: origin.displayBadge,
    chatCapabilities: report.chatCapabilities,
    addedAt: Date.now(),
  };
}

/**
 * Adds a model to the shortlist (no-op if already present or at max capacity).
 * Returns `{ added, reason }`.
 */
export function addToShortlist(entry: ShortlistEntry): {
  readonly entries: readonly ShortlistEntry[];
  readonly added: boolean;
  readonly reason: "added" | "exists" | "full";
} {
  const current = getShortlist();
  const key = entry.repoId.toLowerCase();
  if (cachedKeySet.has(key)) {
    return { entries: current, added: false, reason: "exists" };
  }
  if (current.length >= MAX_SHORTLIST_ITEMS) {
    return { entries: current, added: false, reason: "full" };
  }
  const next = persistEntries([...current, entry]);
  return { entries: next, added: true, reason: "added" };
}

/**
 * Removes a model from the shortlist in a single O(k) pass (k <= 4).
 */
export function removeFromShortlist(repoId: string): readonly ShortlistEntry[] {
  const key = repoId.trim().toLowerCase();
  const current = getShortlist();
  if (!cachedKeySet.has(key)) return current;
  return persistEntries(current.filter((item) => item.repoId.toLowerCase() !== key));
}

/**
 * Toggles a model in/out of the shortlist.
 */
export function toggleShortlist(entry: ShortlistEntry): {
  readonly entries: readonly ShortlistEntry[];
  readonly active: boolean;
  readonly reason: "added" | "removed" | "full";
} {
  if (isShortlisted(entry.repoId)) {
    return {
      entries: removeFromShortlist(entry.repoId),
      active: false,
      reason: "removed",
    };
  }
  const res = addToShortlist(entry);
  return {
    entries: res.entries,
    active: res.added,
    reason: res.added ? "added" : "full",
  };
}

export function clearShortlist(): readonly ShortlistEntry[] {
  return persistEntries([]);
}

/**
 * Subscribes to shortlist updates (same tab + cross-tab storage events).
 */
export function subscribeShortlist(
  listener: (entries: readonly ShortlistEntry[]) => void
): () => void {
  if (typeof window === "undefined") return () => {};
  const onLocal = () => listener(getShortlist());
  const onStorage = (e: StorageEvent) => {
    if (e.key === SHORTLIST_STORAGE_KEY || e.key === null) {
      listener(invalidateShortlistCache());
    }
  };
  window.addEventListener(SHORTLIST_CHANGE_EVENT, onLocal);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(SHORTLIST_CHANGE_EVENT, onLocal);
    window.removeEventListener("storage", onStorage);
  };
}

/**
 * Builds a shareable `/compare?models=...&arch=...` relative path.
 */
export function buildComparePath(
  repoIds: readonly string[],
  hardwareInput?: HardwareCheckInput | null
): string {
  const params = new URLSearchParams();
  const seen = new Set<string>();
  const cleanIds: string[] = [];
  for (const id of repoIds) {
    const trimmed = id.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleanIds.push(trimmed);
    if (cleanIds.length >= MAX_SHORTLIST_ITEMS) break;
  }
  if (cleanIds.length > 0) {
    params.set("models", cleanIds.join(","));
  }
  if (hardwareInput) {
    applyHardwareToUrlSearchParams(params, hardwareInput, { includeQuant: false });
  }
  const qs = params.toString();
  return qs ? `/compare?${qs}` : "/compare";
}

/**
 * Builds a `/models/org/repo` path preserving the active hardware/runtime context.
 */
export function buildModelXRayPath(
  repoId: string,
  hardwareInput?: HardwareCheckInput | null
): string {
  const basePath = getModelPagePath(repoId);
  if (!hardwareInput) return basePath;
  const params = new URLSearchParams();
  applyHardwareToUrlSearchParams(params, hardwareInput, { includeQuant: false });
  const qs = params.toString();
  return qs ? `${basePath}?${qs}` : basePath;
}

/**
 * Parses and deduplicates `?models=org/a,org/b` in O(n) via Set, bounded to MAX_SHORTLIST_ITEMS.
 */
export function parseCompareModelsParam(params: URLSearchParams): readonly string[] {
  const raw = params.get("models");
  if (!raw) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(",")) {
    const trimmed = part.trim();
    if (!trimmed || trimmed.length > 160) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
    if (result.length >= MAX_SHORTLIST_ITEMS) break;
  }
  return result;
}

export interface CompareMarkdownColumn {
  readonly repoId: string;
  readonly modelName: string;
  readonly taskLabel?: string;
  readonly libraryName?: string | null;
  readonly architecture?: string | null;
  readonly parameterDisplay: string;
  readonly isMoE?: boolean;
  readonly activeParameterBillions?: number | null;
  readonly nativePrecision: string | null;
  readonly fp16Gb: number | null;
  readonly int4Gb: number | null;
  readonly diskSizeLabel?: string | null;
  readonly maxContextTokens: number | null;
  readonly licenseName: string;
  readonly gated: boolean;
  readonly originBadge: string | null;
  readonly capabilities: readonly string[];
  readonly downloads30d?: number | null;
  readonly likes?: number | null;
  readonly updatedLabel?: string | null;
  readonly hostedApiLabel?: string | null;
  readonly compatibility: CompatibilityReport | null;
}

function fmtGbCell(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return "—";
  return val < 1 ? `~${val.toFixed(2)} GB` : `~${val.toFixed(1).replace(/\.0$/, "")} GB`;
}

function fmtCompactCell(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(val);
}

/**
 * Single-pass O(M × R) GitHub-Flavored Markdown comparison brief & matrix
 * for pasting directly into GitHub PRs, ADRs, Notion docs, Jira, or Slack.
 */
export function formatShortlistAsMarkdown(
  columns: readonly CompareMarkdownColumn[],
  hardwareLabel?: string | null,
  shareUrl?: string
): string {
  if (columns.length === 0) return "";
  const lines: string[] = [];
  const dateStamp = new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "2-digit",
    timeZone: "UTC",
  }).format(new Date());

  lines.push("## MODELXRAY Side-by-Side Comparison");
  lines.push(
    `> **Evaluated:** ${columns.length} candidate models · **Date:** ${dateStamp} (UTC)`
  );
  if (hardwareLabel) {
    lines.push(`> **Target Hardware:** ${hardwareLabel}`);
  }
  lines.push("");

  // Executive Takeaways (helps devs, leads, and reviewers spot winners instantly)
  const takeaways: string[] = [];
  const withInt4 = columns.filter(
    (c) => c.int4Gb !== null && Number.isFinite(c.int4Gb) && c.int4Gb > 0
  );
  if (withInt4.length >= 2) {
    const lightest = [...withInt4].sort(
      (a, b) => (a.int4Gb ?? 9999) - (b.int4Gb ?? 9999)
    )[0]!;
    takeaways.push(
      `- **Lightest Memory Footprint (Q4):** \`${lightest.repoId}\` (${fmtGbCell(lightest.int4Gb)} Q4 / ${fmtGbCell(lightest.fp16Gb)} FP16)`
    );
  }
  const withCtx = columns.filter(
    (c) =>
      c.maxContextTokens !== null &&
      Number.isFinite(c.maxContextTokens) &&
      c.maxContextTokens > 0
  );
  if (withCtx.length >= 2) {
    const longest = [...withCtx].sort(
      (a, b) => (b.maxContextTokens ?? 0) - (a.maxContextTokens ?? 0)
    )[0]!;
    takeaways.push(
      `- **Longest Context Window:** \`${longest.repoId}\` (${longest.maxContextTokens!.toLocaleString("en-US")} tokens)`
    );
  }
  const compatibleCols = columns.filter(
    (c) => c.compatibility?.outcome === "compatible"
  );
  if (compatibleCols.length > 0) {
    const fastest = [...compatibleCols].sort(
      (a, b) =>
        (b.compatibility?.bandwidthEstimate?.estimatedTokPerSec ?? 0) -
        (a.compatibility?.bandwidthEstimate?.estimatedTokPerSec ?? 0)
    )[0]!;
    const speedNote = fastest.compatibility?.bandwidthEstimate
      ? ` (~${fastest.compatibility.bandwidthEstimate.estimatedTokPerSec} tok/s est.)`
      : "";
    takeaways.push(
      `- **Best Hardware Fit:** \`${fastest.repoId}\`${speedNote} — ${fastest.compatibility!.headline}`
    );
  }
  const gatedRepos = columns.filter((c) => c.gated).map((c) => `\`${c.repoId}\``);
  takeaways.push(
    gatedRepos.length > 0
      ? `- **Access / Governance:** ${gatedRepos.length} gated repo(s) require \`HF_TOKEN\` approval (${gatedRepos.join(", ")})`
      : `- **Access / Governance:** All ${columns.length} models allow open weight downloads (no gated token required)`
  );

  if (takeaways.length > 0) {
    lines.push("### Executive Takeaways");
    lines.push(...takeaways);
    lines.push("");
  }

  lines.push("### Specification Matrix");
  const header = ["Metric", ...columns.map((c) => `**${c.repoId}**`)];
  const sep = ["---", ...columns.map(() => "---")];
  lines.push(`| ${header.join(" | ")} |`);
  lines.push(`| ${sep.join(" | ")} |`);

  const rows: Array<[string, ...string[]]> = [];

  if (columns.some((c) => c.compatibility !== null)) {
    rows.push([
      "Hardware Verdict",
      ...columns.map((c) => {
        if (!c.compatibility) return "—";
        const tok = c.compatibility.bandwidthEstimate
          ? ` (~${c.compatibility.bandwidthEstimate.estimatedTokPerSec} tok/s)`
          : "";
        return `**${c.compatibility.outcomeLabel}**${tok} — ${c.compatibility.headline}`;
      }),
    ]);
  }

  if (columns.some((c) => c.taskLabel)) {
    rows.push([
      "Task & Runtime",
      ...columns.map((c) => {
        const meta = [c.libraryName, c.architecture].filter(Boolean).join(" · ");
        return meta ? `${c.taskLabel ?? "—"} (${meta})` : (c.taskLabel ?? "—");
      }),
    ]);
  }

  rows.push(
    [
      "Size & Precision",
      ...columns.map((c) => {
        const moe =
          c.isMoE && c.activeParameterBillions
            ? ` [${c.activeParameterBillions}B active]`
            : "";
        return c.nativePrecision
          ? `${c.parameterDisplay}${moe} (${c.nativePrecision})`
          : `${c.parameterDisplay}${moe}`;
      }),
    ],
    [
      "Est. Memory (Q4 / FP16)",
      ...columns.map((c) => `${fmtGbCell(c.int4Gb)} / ${fmtGbCell(c.fp16Gb)}`),
    ]
  );

  if (columns.some((c) => c.diskSizeLabel)) {
    rows.push([
      "Disk Download",
      ...columns.map((c) => c.diskSizeLabel ?? "—"),
    ]);
  }

  if (columns.some((c) => c.maxContextTokens !== null)) {
    rows.push([
      "Max Context",
      ...columns.map((c) =>
        c.maxContextTokens ? `${c.maxContextTokens.toLocaleString("en-US")} tokens` : "—"
      ),
    ]);
  }

  rows.push(
    [
      "Publisher Region",
      ...columns.map((c) => c.originBadge ?? "Community · Unverified"),
    ],
    [
      "License & Access",
      ...columns.map((c) =>
        c.gated ? `${c.licenseName} (Gated · HF_TOKEN)` : `${c.licenseName} (Open)`
      ),
    ]
  );

  if (columns.some((c) => c.capabilities.length > 0)) {
    rows.push([
      "Capabilities",
      ...columns.map((c) =>
        c.capabilities.length > 0 ? c.capabilities.join(", ") : "Standard"
      ),
    ]);
  }

  if (columns.some((c) => c.hostedApiLabel)) {
    rows.push([
      "Deployment / API",
      ...columns.map((c) => c.hostedApiLabel ?? "Local / self-hosted"),
    ]);
  }

  if (columns.some((c) => c.downloads30d !== null && c.downloads30d !== undefined)) {
    rows.push([
      "Adoption (30d)",
      ...columns.map((c) =>
        c.downloads30d !== null && c.downloads30d !== undefined
          ? `${fmtCompactCell(c.downloads30d)} dl · ${fmtCompactCell(c.likes ?? 0)} likes${c.updatedLabel ? ` (${c.updatedLabel})` : ""}`
          : "—"
      ),
    ]);
  }

  for (const row of rows) {
    lines.push(`| ${row.join(" | ")} |`);
  }

  lines.push("");
  lines.push("### Verification Sources");
  for (const c of columns) {
    const encoded = c.repoId
      .split("/")
      .map((part) => encodeURIComponent(part))
      .join("/");
    lines.push(`- **${c.repoId}:** https://huggingface.co/${encoded}`);
  }

  if (shareUrl) {
    lines.push("");
    lines.push(`**Interactive Comparison:** ${shareUrl}`);
  }

  return lines.join("\n");
}

/**
 * O(1) usable memory budget estimator for hardware-aware discovery badges
 * (avoids constructing a full CompatibilityReport per trending card).
 */
export function estimateQuickHardwareBudget(input: HardwareCheckInput): {
  readonly usableGiB: number;
  readonly shortDeviceLabel: string;
} {
  const preset = findDevicePreset(input.devicePresetId);
  const gpuCount =
    preset?.supportsMultiGpu && input.gpuCount && input.gpuCount > 1
      ? input.gpuCount
      : 1;
  const totalGiB = input.installedMemoryGiB * gpuCount;

  let reserveGiB: number;
  if (input.reserveMode === "headless") {
    reserveGiB =
      input.platformId === "gaming-gpu"
        ? 0.35 * gpuCount
        : input.platformId === "workstation-cloud"
          ? 0.5 * gpuCount
          : Math.max(1.0, Math.min(2.5, totalGiB * 0.08));
  } else if (input.platformId === "standard-pc") {
    reserveGiB = totalGiB <= 8 ? 3.5 : totalGiB <= 16 ? 4.5 : 6.0;
  } else if (
    input.platformId === "apple-silicon" ||
    preset?.memoryKind === "Unified Memory"
  ) {
    reserveGiB =
      totalGiB <= 24 ? Math.max(2.5, totalGiB * 0.25) : Math.min(12, totalGiB * 0.18);
  } else if (input.platformId === "gaming-gpu") {
    reserveGiB = (totalGiB <= 6 ? 0.8 : 1.0) * gpuCount;
  } else {
    reserveGiB = 1.2 * gpuCount;
  }

  const usableGiB = Math.max(1, Math.round((totalGiB - reserveGiB) * 10) / 10);
  const shortName = preset
    ? preset.name.replace(/\s*\([^)]*\)\s*/g, "").trim()
    : input.platformId === "apple-silicon"
      ? "Apple Silicon"
      : input.platformId === "gaming-gpu"
        ? "GPU"
        : "Your PC";

  return {
    usableGiB,
    shortDeviceLabel: `${shortName} (${totalGiB} GiB)`,
  };
}
