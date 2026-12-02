import type { ModelUnderstanding, ModelXRayReport } from "./analyzer/types";
import { getSupabaseAdmin } from "./supabase-server";

/**
 * Bump this constant whenever the `report_payload` shape changes to automatically
 * invalidate older cached rows and trigger a fresh Hugging Face analysis.
 */
export const CURRENT_SCHEMA_VERSION = 1;

/** Freshness window for cached model snapshots (24 hours). */
export const FRESH_TTL_MS = 24 * 60 * 60 * 1000;

/** Strict timeout so a slow or unreachable database never stalls a user request. */
const SNAPSHOT_TIMEOUT_MS = 3_000;

export interface ModelSnapshotRow {
  readonly model_id: string;
  readonly task: string;
  readonly architecture: string | null;
  readonly publisher_org: string;
  readonly origin_code: string;
  readonly base_origin_code: string | null;
  readonly params_b: number | null;
  readonly active_params_b: number | null;
  readonly disk_gb: number | null;
  readonly min_ram_q4_gb: number | null;
  readonly min_ram_fp16_gb: number | null;
  readonly license_tier: string;
  readonly is_gated: boolean;
  readonly is_verified_org: boolean;
  readonly is_1bit: boolean;
  readonly downloads_30d: number;
  readonly likes: number;
  readonly hf_last_modified: string | null;
  readonly schema_version: number;
  readonly report_payload: ModelXRayReport;
  readonly understanding_payload: ModelUnderstanding | null;
  readonly understanding_updated_at: string | null;
  readonly fetched_at: string;
  readonly updated_at: string;
}

export interface SnapshotLookupResult {
  readonly row: ModelSnapshotRow;
  readonly isFresh: boolean;
}

function normalizeModelId(modelId: string): string {
  return modelId.trim();
}

async function withTimeout<T>(
  promise: PromiseLike<T>,
  timeoutMs: number = SNAPSHOT_TIMEOUT_MS
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`Supabase snapshot operation timed out after ${timeoutMs}ms`));
    }, timeoutMs);
  });

  try {
    return await Promise.race([Promise.resolve(promise), timeoutPromise]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

function detectIs1Bit(report: ModelXRayReport): boolean {
  const haystack = [
    report.repoId,
    report.hardware.nativePrecision ?? "",
    report.taxonomy.quantizationFormat ?? "",
    ...report.tags,
  ].join(" ");
  return /\b(1\.?58[- ]?bit|1[- ]?bit|bitnet|tq1_0|iq1_[sm])\b/i.test(haystack);
}

function extractDiskGb(report: ModelXRayReport): number | null {
  const bytes =
    report.hardware.verifiedMetadata?.totalCheckpointBytes ??
    report.hardware.verifiedMetadata?.primaryWeightBytes ??
    null;
  if (bytes === null || !Number.isFinite(bytes) || bytes <= 0) {
    return null;
  }
  return Math.round((bytes / 1024 ** 3) * 100) / 100;
}

/**
 * Fetches a cached snapshot row for `modelId` from `public.model_snapshots`.
 * Returns `null` cleanly on miss, missing env vars, DB error, or timeout (never throws).
 */
export async function getSnapshot(
  modelId: string
): Promise<SnapshotLookupResult | null> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return null;

  const normalizedId = normalizeModelId(modelId);
  if (!normalizedId) return null;

  try {
    const { data, error } = await withTimeout(
      supabase
        .from("model_snapshots")
        .select("*")
        .eq("model_id", normalizedId)
        .maybeSingle()
    );

    if (error) {
      console.warn(`[snapshot-store] getSnapshot failed for "${normalizedId}": ${error.message}`);
      return null;
    }

    if (!data) {
      return null;
    }

    const row = data as ModelSnapshotRow;
    const fetchedAtMs = new Date(row.fetched_at).getTime();
    const isFresh =
      row.schema_version === CURRENT_SCHEMA_VERSION &&
      Number.isFinite(fetchedAtMs) &&
      Date.now() - fetchedAtMs < FRESH_TTL_MS;

    return { row, isFresh };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(`[snapshot-store] getSnapshot error for "${normalizedId}": ${message}`);
    return null;
  }
}

/**
 * Upserts a full analyzed report and its structured query columns into `public.model_snapshots`.
 * Intentionally omits `understanding_payload` and `understanding_updated_at` so refreshing a
 * stale report never wipes an existing LLM understanding payload.
 */
export async function upsertReportSnapshot(
  report: ModelXRayReport
): Promise<void> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return;

  const normalizedId = normalizeModelId(report.repoId);
  if (!normalizedId) return;

  const nowIso = new Date().toISOString();
  const publisherOrg =
    report.author ||
    (normalizedId.includes("/") ? normalizedId.split("/")[0]! : "huggingface");

  // Strip ephemeral cacheMeta before storing in jsonb
  const { cacheMeta: _discardedCacheMeta, ...cleanPayload } = report;

  const record = {
    model_id: normalizedId,
    task: report.taxonomy.pipelineTag || "unknown",
    architecture:
      report.taxonomy.architecture ??
      report.hardware.verifiedMetadata?.architectureName ??
      null,
    publisher_org: publisherOrg,
    origin_code: report.origin?.code ?? "UNKNOWN",
    base_origin_code: report.origin?.baseModelOrigin?.code ?? null,
    params_b: report.hardware.parameterBillions ?? null,
    active_params_b: report.hardware.activeParameterBillions ?? null,
    disk_gb: extractDiskGb(report),
    min_ram_q4_gb: report.hardware.memory?.int4Gb ?? null,
    min_ram_fp16_gb: report.hardware.memory?.fp16Gb ?? null,
    license_tier: report.license.status || "unknown",
    is_gated: Boolean(report.gated),
    is_verified_org: report.origin?.confidence === "verified_org",
    is_1bit: detectIs1Bit(report),
    downloads_30d: Math.max(0, Math.trunc(report.downloads ?? 0)),
    likes: Math.max(0, Math.trunc(report.likes ?? 0)),
    hf_last_modified: report.lastModified ?? null,
    schema_version: CURRENT_SCHEMA_VERSION,
    report_payload: cleanPayload,
    fetched_at: nowIso,
    updated_at: nowIso,
  };

  try {
    const { error } = await withTimeout(
      supabase
        .from("model_snapshots")
        .upsert(record, { onConflict: "model_id" })
    );

    if (error) {
      console.warn(
        `[snapshot-store] upsertReportSnapshot failed for "${normalizedId}": ${error.message}`
      );
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(
      `[snapshot-store] upsertReportSnapshot error for "${normalizedId}": ${message}`
    );
  }
}

/**
 * Persists a generated LLM understanding payload onto an existing snapshot row
 * without touching the report payload or fetched_at timestamp.
 */
export async function upsertUnderstandingSnapshot(
  modelId: string,
  understandingPayload: unknown
): Promise<void> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return;

  const normalizedId = normalizeModelId(modelId);
  if (!normalizedId) return;

  const nowIso = new Date().toISOString();

  try {
    const { error } = await withTimeout(
      supabase
        .from("model_snapshots")
        .update({
          understanding_payload: understandingPayload,
          understanding_updated_at: nowIso,
          updated_at: nowIso,
        })
        .eq("model_id", normalizedId)
    );

    if (error) {
      console.warn(
        `[snapshot-store] upsertUnderstandingSnapshot failed for "${normalizedId}": ${error.message}`
      );
    }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    console.warn(
      `[snapshot-store] upsertUnderstandingSnapshot error for "${normalizedId}": ${message}`
    );
  }
}
