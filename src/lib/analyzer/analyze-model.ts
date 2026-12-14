import { resolveModelOrigin } from "../origin-engine";
import {
  getSharedModelDsaIndex,
  LEGACY_HF_ROOT_REPOS,
} from "../search-index";
import {
  CURRENT_SCHEMA_VERSION,
  getSnapshot,
  upsertReportSnapshot,
  upsertUnderstandingSnapshot,
} from "../snapshot-store";
import { buildModelDownloadSummary } from "./download-catalog";
import { findRecommendedAlternatives } from "./discovery-engine";
import { analyzeHardware } from "./hardware-engine";
import {
  extractHostedInference,
  fetchHfAuthorAvatar,
  fetchHfModelBundle,
} from "./hf-client";
import { buildInstallationSnippets } from "./installation-engine";
import { analyzeLicense } from "./license-engine";
import { resolveMissingOrNotFoundModel } from "./model-search";
import { normalizeModelInput } from "./normalize";
import { parseReadme } from "./readme-parser";
import { SharedTtlCache } from "./server-cache";
import { analyzeTaxonomy } from "./taxonomy-engine";
import {
  AnalyzerError,
  type BenchmarkEntry,
  type ChatTemplateCapabilities,
  type HfModelApiResponse,
  type HfTokenizerConfig,
  type ModelUnderstanding,
  type ModelXRayReport,
} from "./types";

/**
 * Positively detects chat-template capabilities from `tokenizer_config.json`.
 * Never guesses when `chat_template` is absent.
 */
export function detectChatTemplateCapabilities(
  chatTemplate: HfTokenizerConfig["chat_template"] | null | undefined
): ChatTemplateCapabilities {
  if (!chatTemplate) {
    return { toolCalling: false, reasoning: false, systemPrompt: false };
  }

  const raw =
    typeof chatTemplate === "string"
      ? chatTemplate
      : chatTemplate
          .map((entry) => `${entry.name ?? ""} ${entry.template ?? ""}`)
          .join("\n");

  if (!raw.trim()) {
    return { toolCalling: false, reasoning: false, systemPrompt: false };
  }

  const toolCalling = /\b(tools|tool_call|tool_calls|function_call)\b/i.test(raw);
  const reasoning = /<think>|<\|thought\|>|\breasoning_content\b/i.test(raw);
  const systemPrompt =
    /['"]role['"]?\s*\]?\s*==\s*['"]system['"]|\brole\s*==\s*['"]system['"]|['"]system['"]\s*==\s*[\w.'"\[\]]*role/i.test(
      raw
    );

  return { toolCalling, reasoning, systemPrompt };
}
import { analyzeModelUnderstanding } from "./understanding-engine";

const REPORT_CACHE_TTL_MS = 15 * 60 * 1000;
const reportCache = new SharedTtlCache<ModelXRayReport>("analysis-reports", 100);

function extractStructuredBenchmarks(
  metadata: HfModelApiResponse
): readonly BenchmarkEntry[] {
  const modelIndex = metadata.cardData?.["model-index"];
  if (!modelIndex || modelIndex.length === 0) return [];

  const entries: BenchmarkEntry[] = [];
  const seen = new Set<string>();

  for (const modelEntry of modelIndex) {
    for (const res of modelEntry.results ?? []) {
      const datasetName = res.dataset?.name ?? res.dataset?.type ?? res.task?.name;
      if (!datasetName) continue;

      for (const metric of res.metrics ?? []) {
        if (metric.value === undefined) continue;
        const metricName = metric.name ?? metric.type ?? "Score";
        const key = `${datasetName.toLowerCase()}::${metricName.toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);

        const formattedScore =
          typeof metric.value === "number"
            ? String(Math.round(metric.value * 100) / 100)
            : metric.value;

        entries.push({
          benchmark: datasetName,
          metric: metricName,
          score: formattedScore,
          source: "Model Card Metadata",
        });

        if (entries.length >= 8) return entries;
      }
    }
  }

  return entries;
}

export interface AnalyzeModelOptions {
  readonly includeAi?: boolean;
  /**
   * Enables rate-limited 1-call HF search fallback on 404/omitted-org inputs.
   * Enabled ONLY on interactive `/api/analyze` requests; kept `false` on SSR
   * `/models/[...slug]` routes so search bots/scanners cost 0 HF search hits.
   */
  readonly allowHfSearchFallback?: boolean;
  /** Internal recursion guard when auto-resolving an omitted `org/` prefix. */
  readonly _isAutoResolved?: boolean;
}

/**
 * Orchestrates normalization, Hugging Face Hub fetching, evidence-grounded model understanding,
 * and hardware/license/taxonomy engines into a single typed ModelXRayReport.
 */
export async function analyzeModel(
  rawInput: string,
  options?: AnalyzeModelOptions
): Promise<ModelXRayReport> {
  const repoId = normalizeModelInput(rawInput);
  const cacheKey = repoId.toLowerCase();

  // Pre-check omitted `org/` BEFORE touching Hugging Face (`0` wasted 404 API hits!):
  // Only ~15 legacy 2019 repos (`LEGACY_HF_ROOT_REPOS`) exist without an `org/` slash.
  if (
    !repoId.includes("/") &&
    !LEGACY_HF_ROOT_REPOS.has(cacheKey) &&
    !options?._isAutoResolved
  ) {
    const { resolvedRepoId, suggestions } = await resolveMissingOrNotFoundModel(
      repoId,
      { allowHfNetwork: Boolean(options?.allowHfSearchFallback) }
    );

    if (resolvedRepoId && resolvedRepoId.toLowerCase() !== cacheKey) {
      return analyzeModel(resolvedRepoId, {
        ...options,
        _isAutoResolved: true,
      });
    }

    const hint =
      suggestions.length > 0
        ? `Hugging Face model IDs include a publisher prefix (for example, "${suggestions[0]!.repoId}"). Click a match below or check the spelling.`
        : "Include the publisher prefix like owner/model-name (e.g., microsoft/bitnet-b1.58-2B-4T).";
    throw new AnalyzerError(
      "NOT_FOUND",
      `Model "${repoId}" was not found without its publisher prefix.`,
      404,
      hint,
      suggestions
    );
  }

  const cachedReport = reportCache.get(cacheKey);
  if (
    cachedReport &&
    (!options?.includeAi ||
      cachedReport.understanding.generatedBy !== "primary-source-synthesis")
  ) {
    return cachedReport;
  }

  return reportCache.getOrLoad(
    `${cacheKey}:${options?.includeAi ? "ai" : "fast"}`,
    REPORT_CACHE_TTL_MS,
    async () => {
      const snapshot = await getSnapshot(repoId);

      // Fresh Supabase hit: return immediately without hitting Hugging Face
      if (snapshot?.isFresh && snapshot.row.report_payload) {
        const mergedUnderstanding =
          snapshot.row.understanding_payload ??
          snapshot.row.report_payload.understanding;

        if (
          !options?.includeAi ||
          mergedUnderstanding.generatedBy !== "primary-source-synthesis"
        ) {
          const hydrated: ModelXRayReport = {
            ...snapshot.row.report_payload,
            understanding: mergedUnderstanding,
            cacheMeta: {
              source: "supabase",
              isStaleFallback: false,
              cachedAt: snapshot.row.fetched_at,
            },
          };
          reportCache.set(cacheKey, hydrated, REPORT_CACHE_TTL_MS);
          return hydrated;
        }
      }

      try {
        const [bundle, authorAvatarUrl] = await Promise.all([
          fetchHfModelBundle(repoId),
          fetchHfAuthorAvatar(repoId.split("/")[0] ?? ""),
        ]);
        const { metadata, config, readme, binaryInspection } = bundle;

        const hardware = analyzeHardware(repoId, metadata, config, binaryInspection);
        const license = analyzeLicense(metadata);
        const readmeAnalysis = parseReadme(readme);
        const taxonomy = analyzeTaxonomy(
          repoId,
          metadata,
          config,
          hardware.parameterBillions,
          readmeAnalysis.highlights
        );
        const hostedInference = extractHostedInference(metadata);

        const structuredBenchmarks = extractStructuredBenchmarks(metadata);
        const benchmarks =
          structuredBenchmarks.length > 0
            ? structuredBenchmarks
            : readmeAnalysis.benchmarks;

        const hasGgufFiles = (metadata.siblings ?? []).some((s) =>
          s.rfilename.toLowerCase().endsWith(".gguf")
        );
        const hasChatTemplate = Boolean(bundle.tokenizerConfig?.chat_template);
        const chatCapabilities = detectChatTemplateCapabilities(
          bundle.tokenizerConfig?.chat_template
        );
        const origin = resolveModelOrigin(
          repoId,
          metadata.cardData?.base_model ?? taxonomy.baseModel
        );

        const gatedFlag =
          metadata.gated === true ||
          (typeof metadata.gated === "string" &&
            metadata.gated.trim().length > 0 &&
            metadata.gated.trim().toLowerCase() !== "false");

        const installation = buildInstallationSnippets(
          repoId,
          metadata.library_name ?? null,
          taxonomy,
          hardware,
          hostedInference,
          {
            hasGgufFiles,
            hasChatTemplate,
          }
        );

        const downloadCatalog = buildModelDownloadSummary(
          repoId,
          metadata.siblings,
          gatedFlag,
          license
        );

        const [understanding, alternatives] = await Promise.all([
          analyzeModelUnderstanding(repoId, bundle, hardware, taxonomy, license, {
            skipAi: !options?.includeAi,
          }),
          findRecommendedAlternatives({
            repoId,
            author: metadata.author ?? (repoId.includes("/") ? repoId.split("/")[0]! : "huggingface"),
            modelName: repoId.includes("/") ? repoId.split("/")[1]! : repoId,
            downloads: metadata.downloads ?? 0,
            likes: metadata.likes ?? 0,
            gated: Boolean(metadata.gated),
            tags: metadata.tags ?? [],
            origin,
            chatCapabilities,
            createdAt: metadata.createdAt ?? null,
            hasChatTemplate,
            hardware,
            taxonomy,
            license,
            hostedInference,
          }),
        ]);

        const [authorPart, modelPart] = repoId.includes("/")
          ? [repoId.split("/")[0]!, repoId.split("/")[1]!]
          : [metadata.author ?? "huggingface", repoId];

        const assembled: ModelXRayReport = {
          repoId,
          hubUrl: `https://huggingface.co/${repoId}`,
          author: metadata.author ?? authorPart,
          authorAvatarUrl,
          modelName: modelPart,
          downloads: metadata.downloads ?? 0,
          downloadsAllTime: metadata.downloadsAllTime ?? null,
          likes: metadata.likes ?? 0,
          trendingScore: metadata.trendingScore ?? null,
          createdAt: metadata.createdAt ?? null,
          lastModified: metadata.lastModified ?? null,
          libraryName: metadata.library_name ?? null,
          gated:
            metadata.gated === true ||
            (typeof metadata.gated === "string" &&
              metadata.gated.trim().length > 0 &&
              metadata.gated.trim().toLowerCase() !== "false"),
          origin,
          chatCapabilities,
          tags: metadata.tags ?? [],
          hostedInference,
          hardware,
          license,
          taxonomy,
          readme: readmeAnalysis,
          understanding,
          benchmarks,
          alternatives,
          installation,
          downloadCatalog,
          analyzedAt: new Date().toISOString(),
          cacheMeta: {
            source: "live",
            isStaleFallback: false,
          },
        };

        // Persist safely (strict try/catch + 3s timeout inside snapshot-store)
        await upsertReportSnapshot(assembled);
        if (
          options?.includeAi &&
          understanding.generatedBy !== "primary-source-synthesis"
        ) {
          await upsertUnderstandingSnapshot(repoId, understanding);
        }

        // Enrich the in-memory O(1) DSA index with every verified analyzed model
        getSharedModelDsaIndex().upsert({
          repoId: assembled.repoId,
          author: assembled.author,
          modelName: assembled.modelName,
          taskLabel: assembled.taxonomy.taskLabel,
          parameterDisplay: assembled.hardware.parameterDisplay,
          downloads30d: assembled.downloads,
          likes: assembled.likes,
          isVerifiedOrg: assembled.origin?.confidence === "verified_org",
        });

        reportCache.set(cacheKey, assembled, REPORT_CACHE_TTL_MS);
        return assembled;
      } catch (error: unknown) {
        // Zero-downtime fallback: serve stale Supabase snapshot if HF is unavailable
        if (snapshot?.row?.report_payload) {
          return {
            ...snapshot.row.report_payload,
            understanding:
              snapshot.row.understanding_payload ??
              snapshot.row.report_payload.understanding,
            cacheMeta: {
              source: "supabase",
              isStaleFallback: true,
              cachedAt: snapshot.row.fetched_at,
            },
          };
        }

        // Smart Missing-`org/` Auto-Resolution & "Did You Mean?" Suggestions on 404
        if (error instanceof AnalyzerError && error.code === "NOT_FOUND") {
          const { resolvedRepoId, suggestions } =
            await resolveMissingOrNotFoundModel(repoId, {
              allowHfNetwork: Boolean(options?.allowHfSearchFallback),
            });

          if (
            resolvedRepoId &&
            resolvedRepoId.toLowerCase() !== repoId.toLowerCase() &&
            !options?._isAutoResolved
          ) {
            return analyzeModel(resolvedRepoId, {
              ...options,
              _isAutoResolved: true,
            });
          }

          if (suggestions.length > 0) {
            const hint = !repoId.includes("/")
              ? `Hugging Face model IDs include a publisher prefix (for example, "${suggestions[0]!.repoId}"). Click a match below or check the spelling.`
              : "Check the spelling or select one of the closest matching Hugging Face repositories below.";
            throw new AnalyzerError(
              "NOT_FOUND",
              `Model "${repoId}" was not found on Hugging Face Hub.`,
              404,
              hint,
              suggestions
            );
          }
        }

        throw error;
      }
    },
    (report) => !report.cacheMeta?.isStaleFallback
  );
}

/**
 * Generates plain-English AI understanding for a model as soon as the report loads,
 * sharing the cached HF bundle so Hugging Face is never fetched twice.
 */
export async function analyzeModelUnderstandingOnly(
  rawInput: string
): Promise<ModelUnderstanding> {
  const repoId = normalizeModelInput(rawInput);
  const cacheKey = repoId.toLowerCase();

  const snapshot = await getSnapshot(repoId);
  const cachedUnderstanding = snapshot?.row?.understanding_payload ?? null;

  // Fresh Supabase hit with matching schema version: zero LLM token cost
  if (
    cachedUnderstanding &&
    snapshot?.row.schema_version === CURRENT_SCHEMA_VERSION &&
    snapshot.isFresh
  ) {
    const existing = reportCache.get(cacheKey);
    if (existing) {
      reportCache.set(
        cacheKey,
        { ...existing, understanding: cachedUnderstanding },
        REPORT_CACHE_TTL_MS
      );
    }
    return cachedUnderstanding;
  }

  try {
    const bundle = await fetchHfModelBundle(repoId);
    const { metadata, config, readme, binaryInspection } = bundle;

    const hardware = analyzeHardware(repoId, metadata, config, binaryInspection);
    const license = analyzeLicense(metadata);
    const readmeAnalysis = parseReadme(readme);
    const taxonomy = analyzeTaxonomy(
      repoId,
      metadata,
      config,
      hardware.parameterBillions,
      readmeAnalysis.highlights
    );

    const understanding = await analyzeModelUnderstanding(
      repoId,
      bundle,
      hardware,
      taxonomy,
      license,
      { skipAi: false }
    );

    if (understanding.generatedBy !== "primary-source-synthesis") {
      await upsertUnderstandingSnapshot(repoId, understanding);
      const existing = reportCache.get(cacheKey);
      if (existing) {
        reportCache.set(
          cacheKey,
          { ...existing, understanding },
          REPORT_CACHE_TTL_MS
        );
      }
      return understanding;
    }

    // LLM providers failed/unavailable: fall back to stale cached understanding if present
    if (cachedUnderstanding) {
      return cachedUnderstanding;
    }

    return understanding;
  } catch (error: unknown) {
    // HF or LLM failure: serve stale cached understanding rather than failing
    if (cachedUnderstanding) {
      return cachedUnderstanding;
    }
    throw error;
  }
}
