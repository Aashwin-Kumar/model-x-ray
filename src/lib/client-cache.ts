import type { DiscoveryFeed, ModelUnderstanding, ModelXRayReport } from "./analyzer/types";

const CLIENT_REPORT_TTL_MS = 15 * 60 * 1000;
const CLIENT_DISCOVERY_TTL_MS = 15 * 60 * 1000;
const STORAGE_PREFIX = "modelxray:cache:v1:";
const REPORT_INDEX_KEY = `${STORAGE_PREFIX}report-index`;
const DISCOVERY_KEY = `${STORAGE_PREFIX}discovery`;
const MAX_STORED_REPORTS = 12;

interface StoredEntry<T> {
  readonly expiresAt: number;
  readonly value: T;
}

const memoryReports = new Map<string, StoredEntry<ModelXRayReport>>();
let memoryDiscovery: StoredEntry<DiscoveryFeed> | null = null;

function canonicalLookupKey(rawInput: string): string {
  const trimmed = rawInput.trim();
  try {
    if (/^https?:\/\//i.test(trimmed)) {
      const u = new URL(trimmed);
      const parts = u.pathname.split("/").filter(Boolean);
      if (parts.length >= 2) {
        return `${parts[0]}/${parts[1]}`.toLowerCase();
      }
      if (parts.length === 1) {
        return parts[0]!.toLowerCase();
      }
    }
  } catch {
    // Fall back to trimmed lowercase key
  }
  return trimmed.replace(/^\/+|\/+$/g, "").toLowerCase();
}

function readStorage<T>(key: string): StoredEntry<T> | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredEntry<T>;
    if (!parsed || typeof parsed.expiresAt !== "number" || parsed.expiresAt <= Date.now()) {
      window.localStorage.removeItem(key);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function writeStorage<T>(key: string, value: T, ttlMs: number): void {
  if (typeof window === "undefined") return;
  try {
    const entry: StoredEntry<T> = {
      expiresAt: Date.now() + ttlMs,
      value,
    };
    window.localStorage.setItem(key, JSON.stringify(entry));
  } catch {
    // Ignore storage quota or private-mode errors gracefully
  }
}

function trackStoredReportKey(repoKey: string): void {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem(REPORT_INDEX_KEY);
    const list: string[] = raw ? (JSON.parse(raw) as string[]) : [];
    const next = [repoKey, ...list.filter((k) => k !== repoKey)];
    while (next.length > MAX_STORED_REPORTS) {
      const evicted = next.pop();
      if (evicted) {
        window.localStorage.removeItem(`${STORAGE_PREFIX}report:${evicted}`);
        memoryReports.delete(evicted);
      }
    }
    window.localStorage.setItem(REPORT_INDEX_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage index errors
  }
}

export function getCachedReport(rawInput: string): ModelXRayReport | null {
  const key = canonicalLookupKey(rawInput);
  if (!key) return null;

  const mem = memoryReports.get(key);
  if (mem) {
    if (mem.expiresAt > Date.now()) {
      return mem.value;
    }
    memoryReports.delete(key);
  }

  const stored = readStorage<ModelXRayReport>(`${STORAGE_PREFIX}report:${key}`);
  if (stored) {
    memoryReports.set(key, stored);
    return stored.value;
  }

  return null;
}

export function setCachedReport(report: ModelXRayReport, rawInput?: string): void {
  const repoKey = report.repoId.toLowerCase();
  const entry: StoredEntry<ModelXRayReport> = {
    expiresAt: Date.now() + CLIENT_REPORT_TTL_MS,
    value: report,
  };

  memoryReports.set(repoKey, entry);
  writeStorage(`${STORAGE_PREFIX}report:${repoKey}`, report, CLIENT_REPORT_TTL_MS);
  trackStoredReportKey(repoKey);

  if (rawInput) {
    const aliasKey = canonicalLookupKey(rawInput);
    if (aliasKey && aliasKey !== repoKey) {
      memoryReports.set(aliasKey, entry);
    }
  }
}

export function patchCachedReportUnderstanding(
  repoId: string,
  understanding: ModelUnderstanding
): void {
  const repoKey = repoId.toLowerCase();
  const existing = getCachedReport(repoId);
  if (!existing) return;
  const updated: ModelXRayReport = { ...existing, understanding };
  setCachedReport(updated);
  memoryReports.set(repoKey, {
    expiresAt: Date.now() + CLIENT_REPORT_TTL_MS,
    value: updated,
  });
}

export interface RecentCachedModel {
  readonly repoId: string;
  readonly modelName: string;
  readonly author: string;
  readonly parameterDisplay: string;
  readonly taskLabel: string;
}

/**
 * Returns the most recently inspected models from the client localStorage report cache.
 */
export function getRecentCachedModels(limit: number = 5): readonly RecentCachedModel[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(REPORT_INDEX_KEY);
    if (!raw) return [];
    const keys = JSON.parse(raw) as unknown;
    if (!Array.isArray(keys)) return [];

    const recent: RecentCachedModel[] = [];
    for (const key of keys) {
      if (typeof key !== "string" || !key) continue;
      const entry = readStorage<ModelXRayReport>(`${STORAGE_PREFIX}report:${key}`);
      if (!entry) continue;
      const r = entry.value;
      recent.push({
        repoId: r.repoId,
        modelName: r.modelName,
        author: r.author,
        parameterDisplay: r.hardware.parameterDisplay,
        taskLabel: r.taxonomy.taskLabel,
      });
      if (recent.length >= limit) break;
    }
    return recent;
  } catch {
    return [];
  }
}

export function getCachedDiscoveryFeed(): DiscoveryFeed | null {
  if (memoryDiscovery && memoryDiscovery.expiresAt > Date.now()) {
    return memoryDiscovery.value;
  }
  memoryDiscovery = null;

  const stored = readStorage<DiscoveryFeed>(DISCOVERY_KEY);
  if (stored) {
    memoryDiscovery = stored;
    return stored.value;
  }
  return null;
}

export function setCachedDiscoveryFeed(feed: DiscoveryFeed): void {
  memoryDiscovery = {
    expiresAt: Date.now() + CLIENT_DISCOVERY_TTL_MS,
    value: feed,
  };
  writeStorage(DISCOVERY_KEY, feed, CLIENT_DISCOVERY_TTL_MS);
}
