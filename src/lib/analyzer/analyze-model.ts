import { resolveModelOrigin } from "../origin-engine";
import { findRecommendedAlternatives } from "./discovery-engine";
import { analyzeHardware } from "./hardware-engine";
import {
  extractHostedInference,
  fetchHfAuthorAvatar,
  fetchHfModelBundle,
} from "./hf-client";
import { buildInstallationSnippets } from "./installation-engine";
import { analyzeLicense } from "./license-engine";
import { normalizeModelInput } from "./normalize";
import { parseReadme } from "./readme-parser";
import { SharedTtlCache } from "./server-cache";
import { analyzeTaxonomy } from "./taxonomy-engine";
import type {
  BenchmarkEntry,
  ChatTemplateCapabilities,
  HfModelApiResponse,
  HfTokenizerConfig,
  ModelUnderstanding,
  ModelXRayReport,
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
      const [bundle, authorAvatarUrl] = await Promise.all([
        fetchHfModelBundle(repoId),
        fetchHfAuthorAvatar(repoId.split("/")[0] ?? ""),
      ]);
      const { metadata, config, readme } = bundle;

      const hardware = analyzeHardware(repoId, metadata, config);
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

      const [understanding, alternatives] = await Promise.all([
        analyzeModelUnderstanding(repoId, bundle, hardware, taxonomy, license, {
          skipAi: !options?.includeAi,
        }),
        findRecommendedAlternatives({
          repoId,
          downloads: metadata.downloads ?? 0,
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
        analyzedAt: new Date().toISOString(),
      };

      reportCache.set(cacheKey, assembled, REPORT_CACHE_TTL_MS);
      return assembled;
    }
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
  const bundle = await fetchHfModelBundle(repoId);
  const { metadata, config, readme } = bundle;

  const hardware = analyzeHardware(repoId, metadata, config);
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

  const cacheKey = repoId.toLowerCase();
  const existing = reportCache.get(cacheKey);
  if (
    existing &&
    understanding.generatedBy !== "primary-source-synthesis"
  ) {
    reportCache.set(
      cacheKey,
      { ...existing, understanding },
      REPORT_CACHE_TTL_MS
    );
  }

  return understanding;
}
