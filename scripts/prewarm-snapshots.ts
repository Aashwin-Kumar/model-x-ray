import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyzeHardware } from "../src/lib/analyzer/hardware-engine";
import { fetchHfModelBundle, fetchHfModelInfo } from "../src/lib/analyzer/hf-client";
import { analyzeLicense } from "../src/lib/analyzer/license-engine";
import { parseReadme } from "../src/lib/analyzer/readme-parser";
import { analyzeTaxonomy } from "../src/lib/analyzer/taxonomy-engine";
import type { ModelUnderstanding } from "../src/lib/analyzer/types";
import { analyzeModelUnderstanding } from "../src/lib/analyzer/understanding-engine";
import {
  upsertUnderstandingSnapshot,
  type ModelSnapshotRow,
} from "../src/lib/snapshot-store";
import { getSupabaseAdmin } from "../src/lib/supabase-server";

export interface PrewarmCliOptions {
  readonly limit: number;
  readonly staleDays: number;
  readonly dryRun: boolean;
}

export interface PrewarmCandidateRow {
  readonly model_id: string;
  readonly understanding_payload: ModelUnderstanding | null;
  readonly understanding_updated_at: string | null;
  readonly updated_at: string;
  readonly hf_last_modified: string | null;
  readonly downloads_30d?: number;
}

export interface PrewarmSelectionResult {
  readonly candidates: readonly {
    readonly row: PrewarmCandidateRow;
    readonly reason: "missing-payload" | "stale-and-hf-modified";
  }[];
  readonly skippedCount: number;
}

export interface PrewarmRunSummary {
  readonly processed: number;
  readonly updated: number;
  readonly skipped: number;
  readonly failed: number;
  readonly elapsedMs: number;
  readonly dryRun: boolean;
}

export function parsePrewarmCliArgs(
  argv: readonly string[]
): PrewarmCliOptions {
  let limit = 25;
  let staleDays = 14;
  let dryRun = false;

  for (const arg of argv) {
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg.startsWith("--limit=")) {
      const parsed = Number.parseInt(arg.slice("--limit=".length), 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        limit = Math.min(200, parsed);
      }
    } else if (arg.startsWith("--stale-days=")) {
      const parsed = Number.parseInt(arg.slice("--stale-days=".length), 10);
      if (Number.isFinite(parsed) && parsed >= 0) {
        staleDays = parsed;
      }
    }
  }

  return { limit, staleDays, dryRun };
}

/**
 * Pure guardrail invariant: NEVER overwrite an existing valid AI summary with a
 * degraded deterministic AST fallback (`primary-source-synthesis`).
 */
export function shouldPersistUnderstanding(
  nextUnderstanding: ModelUnderstanding | null,
  existingUnderstanding: ModelUnderstanding | null
): boolean {
  if (!nextUnderstanding) return false;
  if (nextUnderstanding.generatedBy === "primary-source-synthesis") {
    return false;
  }
  // Valid AI-generated summary (hf-router-ai or llm-grounded)
  if (
    existingUnderstanding &&
    existingUnderstanding.generatedBy !== "primary-source-synthesis" &&
    nextUnderstanding.plainSummary.trim().length < 20
  ) {
    return false;
  }
  return true;
}

/**
 * Selects snapshot rows that need an AI summary refresh:
 * - `understanding_payload` is null, OR
 * - `updated_at` (or `understanding_updated_at`) is older than `staleDays` AND
 *   Hugging Face's live `lastModified` differs from our stored `hf_last_modified`.
 */
export async function selectPrewarmCandidates(
  rows: readonly PrewarmCandidateRow[],
  options: {
    readonly limit: number;
    readonly staleDays: number;
    readonly nowMs?: number;
    readonly fetchLiveLastModified: (modelId: string) => Promise<string | null>;
  }
): Promise<PrewarmSelectionResult> {
  const nowMs = options.nowMs ?? Date.now();
  const staleCutoffMs = nowMs - options.staleDays * 24 * 60 * 60 * 1000;
  const candidates: Array<{
    readonly row: PrewarmCandidateRow;
    readonly reason: "missing-payload" | "stale-and-hf-modified";
  }> = [];
  let skippedCount = 0;

  for (const row of rows) {
    if (candidates.length >= options.limit) break;

    if (!row.understanding_payload) {
      candidates.push({ row, reason: "missing-payload" });
      continue;
    }

    const refTimestamp = row.understanding_updated_at ?? row.updated_at;
    const refMs = Date.parse(refTimestamp);
    const isStale = Number.isFinite(refMs) && refMs < staleCutoffMs;

    if (!isStale) {
      skippedCount++;
      continue;
    }

    const liveLastModified = await options.fetchLiveLastModified(row.model_id);
    if (
      liveLastModified &&
      row.hf_last_modified !== liveLastModified
    ) {
      candidates.push({ row, reason: "stale-and-hf-modified" });
    } else {
      skippedCount++;
    }
  }

  return { candidates, skippedCount };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function runPrewarmSnapshots(
  options: PrewarmCliOptions & {
    readonly pacingMs?: number;
    readonly rowsOverride?: readonly PrewarmCandidateRow[];
    readonly fetchLiveLastModified?: (modelId: string) => Promise<string | null>;
    readonly generateSummary?: (modelId: string) => Promise<ModelUnderstanding | null>;
    readonly persistSummary?: (
      modelId: string,
      understanding: ModelUnderstanding
    ) => Promise<boolean>;
  }
): Promise<PrewarmRunSummary> {
  const startedAt = Date.now();
  const pacingMs = options.pacingMs ?? 2_000;

  let rows: readonly PrewarmCandidateRow[];
  if (options.rowsOverride) {
    rows = options.rowsOverride;
  } else {
    const supabase = getSupabaseAdmin();
    if (!supabase) {
      throw new Error(
        "Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY environment variables."
      );
    }

    const fetchPoolSize = Math.max(100, options.limit * 4);
    const { data, error } = await supabase
      .from("model_snapshots")
      .select(
        "model_id, understanding_payload, understanding_updated_at, updated_at, hf_last_modified, downloads_30d"
      )
      .order("downloads_30d", { ascending: false })
      .limit(fetchPoolSize);

    if (error) {
      throw new Error(`Failed to query public.model_snapshots: ${error.message}`);
    }
    rows = (data ?? []) as unknown as ModelSnapshotRow[];
  }

  const fetchLiveLastModified =
    options.fetchLiveLastModified ??
    (async (modelId: string) => {
      const info = await fetchHfModelInfo(modelId);
      return info?.lastModified ?? null;
    });

  const generateSummary =
    options.generateSummary ??
    (async (modelId: string) => {
      const bundle = await fetchHfModelBundle(modelId);
      const { metadata, config, readme } = bundle;
      const hardware = analyzeHardware(modelId, metadata, config);
      const license = analyzeLicense(metadata);
      const readmeAnalysis = parseReadme(readme);
      const taxonomy = analyzeTaxonomy(
        modelId,
        metadata,
        config,
        hardware.parameterBillions,
        readmeAnalysis.highlights
      );
      return analyzeModelUnderstanding(
        modelId,
        bundle,
        hardware,
        taxonomy,
        license,
        { skipAi: false }
      );
    });

  const persistSummary =
    options.persistSummary ??
    (async (modelId: string, understanding: ModelUnderstanding) =>
      upsertUnderstandingSnapshot(modelId, understanding));

  const { candidates, skippedCount } = await selectPrewarmCandidates(rows, {
    limit: options.limit,
    staleDays: options.staleDays,
    fetchLiveLastModified,
  });

  let processed = 0;
  let updated = 0;
  let skipped = skippedCount;
  let failed = 0;

  for (let i = 0; i < candidates.length; i++) {
    const { row, reason } = candidates[i]!;
    processed++;

    if (options.dryRun) {
      console.log(
        `[prewarm][dry-run] Would refresh ${row.model_id} (reason: ${reason})`
      );
      continue;
    }

    try {
      const nextUnderstanding = await generateSummary(row.model_id);
      if (!shouldPersistUnderstanding(nextUnderstanding, row.understanding_payload)) {
        console.warn(
          `[prewarm] Skipped ${row.model_id}: LLM unavailable (preserved existing cached summary without degraded AST overwrite)`
        );
        skipped++;
      } else {
        const saved = await persistSummary(row.model_id, nextUnderstanding!);
        if (saved) {
          console.log(
            `[prewarm] Updated ${row.model_id} (${nextUnderstanding!.generatedBy}, reason: ${reason})`
          );
          updated++;
        } else {
          console.warn(`[prewarm] Failed to persist ${row.model_id} to Supabase`);
          failed++;
        }
      }
    } catch (err: unknown) {
      console.error(
        `[prewarm] Error processing ${row.model_id}:`,
        err instanceof Error ? err.message : String(err)
      );
      failed++;
    }

    if (i < candidates.length - 1 && pacingMs > 0) {
      await sleep(pacingMs);
    }
  }

  return {
    processed,
    updated,
    skipped,
    failed,
    elapsedMs: Date.now() - startedAt,
    dryRun: options.dryRun,
  };
}

async function main(): Promise<void> {
  const cli = parsePrewarmCliArgs(process.argv.slice(2));
  const summary = await runPrewarmSnapshots(cli);
  console.log(
    `\n[prewarm] Run summary: ${JSON.stringify(summary)}`
  );
  if (summary.failed > 0 && summary.updated === 0 && !summary.dryRun) {
    process.exit(1);
  }
}

const isDirectExecution =
  typeof process !== "undefined" &&
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  main().catch((err: unknown) => {
    console.error("[prewarm] Fatal error:", err);
    process.exit(1);
  });
}
