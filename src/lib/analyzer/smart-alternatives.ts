import { evaluateCustomHardware, type UserHardwareSpec } from "./hardware-advisor";
import type { InferenceBackendId } from "./hardware-catalog";
import { analyzeHardware } from "./hardware-engine";
import { extractHostedInference, fetchHfModelList } from "./hf-client";
import { analyzeLicense } from "./license-engine";
import { parseReadme } from "./readme-parser";
import { analyzeTaxonomy } from "./taxonomy-engine";
import type {
  CompatibilityLevel,
  HfModelApiResponse,
  ModelXRayReport,
  TuningStatus,
  WorkloadFamily,
} from "./types";

export type RecommendationConfidence =
  | "best-match"
  | "compatible-alternative"
  | "potential-alternative";

export interface SmartAlternativeRequest {
  readonly currentRepoId: string;
  readonly currentAuthor: string;
  readonly pipelineTag: string;
  readonly workloadFamily?: WorkloadFamily;
  readonly backend?: InferenceBackendId;
  readonly tuningStatus: TuningStatus;
  readonly specializations: readonly string[];
  readonly hardwareSpec: UserHardwareSpec;
}

export interface SmartAlternativeMatch {
  readonly repoId: string;
  readonly modelName: string;
  readonly author: string;
  readonly parameterDisplay: string;
  readonly chosenFormatTitle: string;
  readonly requiredMemoryGb: number;
  readonly usableMemoryGb: number;
  readonly level: CompatibilityLevel;
  readonly verdictBadge: string;
  readonly performanceLabel: string | null;
  readonly estimatedTokPerSec: number | null;
  readonly downloads30d: number;
  readonly likes: number;
  readonly licenseBadge: string;
  readonly isTopPick: boolean;
  readonly confidenceTier: RecommendationConfidence;
  readonly confidenceLabel: string;
  readonly whyBestForYou: string;
  readonly score: number;
}

const LEGACY_OR_JUNK_REPO_REGEX =
  /(?:^|\/)(gpt2(?:-medium|-large|-xl)?|distilgpt2|openai-gpt|opt-\d|bloom-\d|bloomz-\d|pythia-\d|cerebras-gpt|galactica-|dolly-v[12]|stablelm-base-alpha|llama-2-\d+b(?!-chat)|test-|dummy-|tiny-random|trl-internal-testing)(?:$|[-_])/i;

const HOBBYIST_MERGE_OR_NSFW_REGEX =
  /(?:^|[-_./])(uncensored|abliterated|heretic|nsfw|lewd|erotic|frankenmerge|dare-ties|slerp)(?:$|[-_./])/i;

const TRUSTED_PRIMARY_ORGS = new Set([
  "qwen",
  "meta-llama",
  "google",
  "microsoft",
  "mistralai",
  "deepseek-ai",
  "openai",
  "baai",
  "sentence-transformers",
  "huggingfacetb",
  "allenai",
  "nvidia",
  "ibm-granite",
  "coherelabs",
  "cohereforai",
  "black-forest-labs",
  "stabilityai",
  "facebook",
  "nomic-ai",
  "jinaai",
  "alibaba-nlp",
  "systran",
]);

const ADAPTER_OR_NON_STANDALONE_TAGS = new Set([
  "lora",
  "qlora",
  "peft",
  "adapter",
  "gguf-imatrix",
]);

const EMBEDDING_TAGS = new Set(["feature-extraction", "sentence-similarity"]);
const CLASSIFICATION_TAGS = new Set([
  "text-classification",
  "token-classification",
  "zero-shot-classification",
  "image-classification",
  "audio-classification",
]);
const DIFFUSION_TAGS = new Set([
  "text-to-image",
  "image-to-image",
  "text-to-video",
]);

function normalizeTaskTag(tag: string | undefined | null): string {
  return (tag ?? "").trim().toLowerCase();
}

function isTaskCompatible(
  targetPipeline: string,
  candidatePipeline: string
): boolean {
  const target = normalizeTaskTag(targetPipeline);
  const candidate = normalizeTaskTag(candidatePipeline);

  // Never guess when either task is missing or unknown
  if (!target || target === "unknown" || !candidate || candidate === "unknown") {
    return false;
  }

  if (target === candidate) return true;

  if (EMBEDDING_TAGS.has(target) && EMBEDDING_TAGS.has(candidate)) return true;
  if (CLASSIFICATION_TAGS.has(target) && CLASSIFICATION_TAGS.has(candidate)) {
    return target === candidate;
  }
  if (DIFFUSION_TAGS.has(target) && DIFFUSION_TAGS.has(candidate)) {
    return target === candidate;
  }

  return false;
}

function inferWorkloadFamilyFromPipeline(pipelineTag: string): WorkloadFamily {
  const tag = normalizeTaskTag(pipelineTag);
  if (tag === "automatic-speech-recognition" || tag === "text-to-speech") {
    return "audio";
  }
  if (EMBEDDING_TAGS.has(tag)) return "embedding";
  if (DIFFUSION_TAGS.has(tag)) return "diffusion";
  if (CLASSIFICATION_TAGS.has(tag)) return "classifier";
  if (tag === "text-generation" || tag === "image-text-to-text") return "llm";
  return "other";
}

interface BackendCheckResult {
  readonly supported: boolean;
  readonly formatVerified: boolean;
  readonly reason: string;
}

/**
 * Strictly validates whether a candidate model's architecture & format are compatible
 * with the user's selected inference backend.
 */
function checkBackendAndFormatCompatibility(
  meta: HfModelApiResponse,
  candidateReport: ModelXRayReport,
  backend: InferenceBackendId | undefined,
  platformId: UserHardwareSpec["platformId"]
): BackendCheckResult {
  const workload = candidateReport.hardware.workloadFamily;
  const tagSet = new Set((meta.tags ?? []).map((t) => t.toLowerCase().trim()));
  const lib = (meta.library_name ?? "").toLowerCase();
  const repoLower = meta.id.toLowerCase();
  const archLower = (candidateReport.taxonomy.architecture ?? "").toLowerCase();

  const hasGguf =
    tagSet.has("gguf") ||
    candidateReport.taxonomy.quantizationFormat === "GGUF" ||
    repoLower.includes("gguf");
  const hasMlx =
    tagSet.has("mlx") ||
    lib === "mlx" ||
    repoLower.startsWith("mlx-community/") ||
    repoLower.includes("-mlx");
  const hasSafetensors =
    Boolean(meta.safetensors?.total) ||
    tagSet.has("safetensors") ||
    lib === "transformers" ||
    lib === "sentence-transformers" ||
    lib === "diffusers";

  // If no backend was provided by caller, require at least verified weight format
  if (!backend) {
    return {
      supported: true,
      formatVerified: hasSafetensors || hasGguf || hasMlx,
      reason: "Compatible model format",
    };
  }

  switch (backend) {
    case "llama.cpp":
    case "ollama": {
      // llama.cpp & Ollama do NOT run Whisper ASR, Diffusers, or standard classifiers
      if (workload !== "llm" && workload !== "embedding") {
        return {
          supported: false,
          formatVerified: false,
          reason: `${backend} does not support ${workload} architectures`,
        };
      }
      if (hasGguf) {
        return {
          supported: true,
          formatVerified: true,
          reason: `Verified GGUF checkpoint for ${backend}`,
        };
      }
      // Non-GGUF LLM on llama.cpp/ollama is NOT directly runnable without conversion
      return {
        supported: false,
        formatVerified: false,
        reason: `No verified GGUF checkpoint in repository for ${backend}`,
      };
    }

    case "faster-whisper": {
      if (workload !== "audio") {
        return {
          supported: false,
          formatVerified: false,
          reason: "faster-whisper only supports Whisper speech-to-text models",
        };
      }
      const isWhisperFamily =
        repoLower.includes("whisper") ||
        archLower.includes("whisper") ||
        tagSet.has("whisper") ||
        tagSet.has("ctranslate2");
      if (!isWhisperFamily) {
        return {
          supported: false,
          formatVerified: false,
          reason: "faster-whisper requires a Whisper / CTranslate2 architecture",
        };
      }
      return {
        supported: true,
        formatVerified: true,
        reason: "Verified Whisper architecture for faster-whisper",
      };
    }

    case "diffusers": {
      if (workload !== "diffusion") {
        return {
          supported: false,
          formatVerified: false,
          reason: "diffusers only supports image/video diffusion models",
        };
      }
      return {
        supported: true,
        formatVerified: lib === "diffusers" || hasSafetensors,
        reason: "Verified diffusion pipeline for diffusers",
      };
    }

    case "sentence-transformers": {
      if (workload !== "embedding") {
        return {
          supported: false,
          formatVerified: false,
          reason: "sentence-transformers only supports embedding models",
        };
      }
      if (hasGguf && !hasSafetensors) {
        return {
          supported: false,
          formatVerified: false,
          reason: "GGUF-only repository is unsupported by sentence-transformers",
        };
      }
      return {
        supported: true,
        formatVerified: lib === "sentence-transformers" || hasSafetensors,
        reason: "Verified embedding model for sentence-transformers",
      };
    }

    case "mlx": {
      if (platformId !== "apple-silicon") {
        return {
          supported: false,
          formatVerified: false,
          reason: "MLX requires Apple Silicon",
        };
      }
      if (hasMlx) {
        return {
          supported: true,
          formatVerified: true,
          reason: "Verified MLX weights for Apple Silicon",
        };
      }
      return {
        supported: false,
        formatVerified: false,
        reason: "Repository does not publish verified MLX weights",
      };
    }

    case "vllm":
    case "sglang":
    case "tensorrt-llm": {
      if (platformId !== "gaming-gpu" && platformId !== "workstation-cloud") {
        return {
          supported: false,
          formatVerified: false,
          reason: `${backend} requires a dedicated GPU`,
        };
      }
      const allowedWorkload =
        backend === "vllm"
          ? workload === "llm" || workload === "embedding"
          : workload === "llm";
      if (!allowedWorkload) {
        return {
          supported: false,
          formatVerified: false,
          reason: `${backend} does not support ${workload} models`,
        };
      }
      if (hasGguf && !hasSafetensors) {
        return {
          supported: false,
          formatVerified: false,
          reason: `GGUF-only repository is not verified for ${backend}`,
        };
      }
      return {
        supported: true,
        formatVerified: hasSafetensors,
        reason: `Verified safetensors weights for ${backend}`,
      };
    }

    case "transformers": {
      if (hasGguf && !hasSafetensors) {
        return {
          supported: false,
          formatVerified: false,
          reason: "GGUF-only repository is not natively loaded by transformers",
        };
      }
      return {
        supported: true,
        formatVerified: hasSafetensors,
        reason: "Verified weights for Hugging Face transformers",
      };
    }
  }
}

function buildLightweightEvalReport(
  meta: HfModelApiResponse
): ModelXRayReport {
  const repoId = meta.id;
  const [authorPart, modelPart] = repoId.includes("/")
    ? [repoId.split("/")[0]!, repoId.split("/")[1]!]
    : [meta.author ?? "huggingface", repoId];

  const hardware = analyzeHardware(repoId, meta, null);
  const license = analyzeLicense(meta);
  const taxonomy = analyzeTaxonomy(
    repoId,
    meta,
    null,
    hardware.parameterBillions
  );
  const hostedInference = extractHostedInference(meta);

  return {
    repoId,
    hubUrl: `https://huggingface.co/${repoId}`,
    author: meta.author ?? authorPart,
    modelName: modelPart,
    downloads: meta.downloads ?? 0,
    downloadsAllTime: meta.downloadsAllTime ?? null,
    likes: meta.likes ?? 0,
    trendingScore: meta.trendingScore ?? null,
    createdAt: meta.createdAt ?? null,
    lastModified: meta.lastModified ?? null,
    libraryName: meta.library_name ?? null,
    gated: Boolean(meta.gated),
    tags: meta.tags ?? [],
    hostedInference,
    hardware,
    license,
    taxonomy,
    readme: parseReadme(null),
    understanding: {
      generatedBy: "primary-source-synthesis",
      plainSummary: "",
      taskFit: [],
      whyItsUseful: [],
      whatItDoes: { summary: "", points: [], sources: [] },
      howItWorks: { summary: "", points: [], sources: [] },
      whatYouCanBuild: { points: [], missingDocumentationNote: null },
      limitations: { points: [], missingDocumentationNote: null },
      unverifiedOrMissing: [],
      allSources: [],
    },
    benchmarks: [],
    alternatives: [],
    installation: [],
    analyzedAt: new Date().toISOString(),
  };
}

/**
 * Pure, deterministic filtering and ranking over candidate HF models for a user's
 * exact task, backend, format, and hardware memory constraints.
 */
export function rankCandidatesForHardware(
  candidates: readonly HfModelApiResponse[],
  req: SmartAlternativeRequest
): readonly SmartAlternativeMatch[] {
  const targetPipeline = normalizeTaskTag(req.pipelineTag);
  // Never guess task if target pipeline is unknown or missing
  if (!targetPipeline || targetPipeline === "unknown") {
    return [];
  }

  const targetWorkload =
    req.workloadFamily ?? inferWorkloadFamilyFromPipeline(targetPipeline);

  const seen = new Set<string>([req.currentRepoId.toLowerCase()]);
  const scored: Array<SmartAlternativeMatch & { readonly rawScore: number }> = [];

  const targetSpecs = new Set(req.specializations);
  const wantsCode = targetSpecs.has("Code Generation & Debugging");
  const wantsReasoning = targetSpecs.has("Step-by-Step Reasoning");
  const wantsVision = targetSpecs.has("Vision / Multimodal");

  const nowMs = Date.now();

  for (const meta of candidates) {
    const lowerId = meta.id.toLowerCase();
    if (seen.has(lowerId)) continue;
    seen.add(lowerId);

    if (meta.private || meta.disabled) continue;
    if (LEGACY_OR_JUNK_REPO_REGEX.test(meta.id)) continue;
    if (
      HOBBYIST_MERGE_OR_NSFW_REGEX.test(meta.id) &&
      !HOBBYIST_MERGE_OR_NSFW_REGEX.test(req.currentRepoId)
    ) {
      continue;
    }

    const tagSet = new Set((meta.tags ?? []).map((t) => t.toLowerCase().trim()));
    let isAdapterOnly = false;
    for (const badTag of ADAPTER_OR_NON_STANDALONE_TAGS) {
      if (tagSet.has(badTag)) {
        isAdapterOnly = true;
        break;
      }
    }
    if (isAdapterOnly) continue;

    // Require genuine community validation so random/untested uploads never win
    const likes = meta.likes ?? 0;
    const downloads = meta.downloads ?? 0;
    const sameAuthor =
      (meta.author ?? meta.id.split("/")[0] ?? "").toLowerCase() ===
      req.currentAuthor.toLowerCase();

    const passesQualityFloor =
      likes >= 30 ||
      (downloads >= 15_000 && likes >= 10) ||
      (sameAuthor && downloads >= 2_500 && likes >= 5);

    if (!passesQualityFloor) continue;

    // 1. HARD TASK GATE: Candidate must explicitly match the target pipeline_tag
    if (!isTaskCompatible(targetPipeline, meta.pipeline_tag ?? "")) {
      continue;
    }

    const candidateReport = buildLightweightEvalReport(meta);

    // 2. HARD WORKLOAD FAMILY GATE: Prevent cross-modality bleed
    if (
      targetWorkload !== "other" &&
      candidateReport.hardware.workloadFamily !== targetWorkload
    ) {
      continue;
    }

    // 3. HARD METADATA GATE: Must have a verified parameter count: never guess!
    if (
      candidateReport.hardware.parameterBillions === null ||
      candidateReport.hardware.parameterBillions <= 0.08
    ) {
      continue;
    }

    // 4. HARD TUNING GATE: Never recommend a raw Base model when user inspected Instruct/Chat
    if (
      req.tuningStatus === "instruct" &&
      candidateReport.taxonomy.tuningStatus === "base"
    ) {
      continue;
    }

    // 5. HARD BACKEND & FORMAT COMPATIBILITY GATE
    const backendCheck = checkBackendAndFormatCompatibility(
      meta,
      candidateReport,
      req.backend,
      req.hardwareSpec.platformId
    );
    if (!backendCheck.supported) {
      continue;
    }

    // Reject low-trust 3rd-party quantized forks unless user specifically needs GGUF/MLX
    const needsQuantRepo =
      req.backend === "llama.cpp" ||
      req.backend === "ollama" ||
      req.backend === "mlx";
    if (
      !needsQuantRepo &&
      !sameAuthor &&
      candidateReport.taxonomy.quantizationFormat !== null &&
      likes < 150
    ) {
      continue;
    }

    // 6. HARD HARDWARE MEMORY GATE: Must fit within available memory
    const evalResult = evaluateCustomHardware(candidateReport, req.hardwareSpec);
    if (
      evalResult.level === "heavy" ||
      evalResult.level === "unknown" ||
      evalResult.verdictBadge === "Partial GPU Offload" ||
      evalResult.requiredMemoryGb === null ||
      evalResult.requiredMemoryGb > evalResult.usableMemoryGb
    ) {
      continue;
    }

    const utilRatio = evalResult.requiredMemoryGb / evalResult.usableMemoryGb;
    const hasComfortableHeadroom = utilRatio <= 0.85;

    // Determine confidence tier honestly: never claim Best Match if format is unverified
    let confidenceTier: RecommendationConfidence;
    let confidenceLabel: string;
    if (backendCheck.formatVerified && hasComfortableHeadroom) {
      confidenceTier = "compatible-alternative"; // Top-ranked verified candidate upgrades to "best-match"
      confidenceLabel = "Compatible Alternative";
    } else if (backendCheck.formatVerified) {
      confidenceTier = "compatible-alternative";
      confidenceLabel = "Compatible Alternative";
    } else {
      confidenceTier = "potential-alternative";
      confidenceLabel = "Potential Alternative";
    }

    // --- Multi-Factor Composite Scoring (after strict filtering) ---
    let score = 0;

    // Verified format & backend support priority
    if (backendCheck.formatVerified) score += 25;

    // Memory sweet spot (balances capability vs headroom; avoids rewarding tiny weak models)
    if (utilRatio >= 0.25 && utilRatio <= 0.78) {
      score += 22;
    } else if (utilRatio >= 0.14 && utilRatio < 0.25) {
      score += 15;
    } else if (utilRatio > 0.78 && utilRatio <= 0.95) {
      score += 11;
    } else {
      score += 3;
    }

    if (evalResult.level === "instant") {
      score += 18;
    } else if (evalResult.level === "smooth") {
      score += 15;
    } else if (evalResult.estimatedTokPerSec !== null) {
      if (evalResult.estimatedTokPerSec >= 10) score += 8;
      else if (evalResult.estimatedTokPerSec < 7) score -= 10;
    }

    // Lineage, provenance & specialization match
    const candAuthorLower = candidateReport.author.toLowerCase();
    if (sameAuthor) score += 14;
    if (TRUSTED_PRIMARY_ORGS.has(candAuthorLower) || downloads >= 250_000) {
      score += 10;
    }

    const candSpecs = new Set(candidateReport.taxonomy.specializations);
    if (wantsCode) {
      score += candSpecs.has("Code Generation & Debugging") ? 14 : -10;
    }
    if (wantsReasoning && candSpecs.has("Step-by-Step Reasoning")) {
      score += 10;
    }
    if (wantsVision) {
      score += candSpecs.has("Vision / Multimodal") ? 12 : -8;
    }

    // Community adoption & recency
    const likeScore = Math.min(12, Math.log10(likes + 1) * 3.4);
    const dlScore = Math.min(10, Math.log10(downloads + 1) * 1.6);
    const trendBoost =
      meta.trendingScore && meta.trendingScore > 5
        ? Math.min(4, Math.log10(meta.trendingScore) * 2)
        : 0;
    score += likeScore + dlScore + trendBoost;

    const dateStr = meta.createdAt ?? meta.lastModified;
    if (dateStr) {
      const ageMonths =
        (nowMs - new Date(dateStr).getTime()) / (1000 * 60 * 60 * 24 * 30.4);
      if (ageMonths <= 12) score += 12;
      else if (ageMonths <= 24) score += 8;
      else if (ageMonths <= 36) score += 3;
      else score -= 8;
    }

    if (meta.gated) score -= 10;
    if (candidateReport.license.status === "allowed") score += 5;

    // Defensible, technically accurate explanation
    const whyParts: string[] = [];
    if (sameAuthor) {
      whyParts.push(
        `Same ${candidateReport.author} family (${candidateReport.taxonomy.taskLabel})`
      );
    } else if (wantsCode && candSpecs.has("Code Generation & Debugging")) {
      whyParts.push("Same-task coding model");
    } else {
      whyParts.push(
        `${candidateReport.hardware.parameterDisplay} ${candidateReport.taxonomy.taskLabel}`
      );
    }

    if (req.backend) {
      whyParts.push(backendCheck.reason);
    }

    whyParts.push(
      `uses ${evalResult.requiredMemoryGb} GB of your ${evalResult.usableMemoryGb} GB available ${evalResult.memoryKindLabel.toLowerCase()}`
    );

    if (evalResult.estimatedTokPerSec !== null) {
      whyParts.push(`est. ${evalResult.estimatedTokPerSec} tok/s`);
    }

    scored.push({
      repoId: candidateReport.repoId,
      modelName: candidateReport.modelName,
      author: candidateReport.author,
      parameterDisplay: candidateReport.hardware.parameterDisplay,
      chosenFormatTitle: evalResult.chosenFormatTitle ?? "Standard",
      requiredMemoryGb: evalResult.requiredMemoryGb,
      usableMemoryGb: evalResult.usableMemoryGb,
      level: evalResult.level,
      verdictBadge: evalResult.verdictBadge,
      performanceLabel: evalResult.performanceLabel,
      estimatedTokPerSec: evalResult.estimatedTokPerSec,
      downloads30d: downloads,
      likes,
      licenseBadge: candidateReport.license.badgeText,
      isTopPick: false,
      confidenceTier,
      confidenceLabel,
      whyBestForYou: `${whyParts[0]}: ${whyParts.slice(1).join(", ")}.`,
      score: Math.round(score * 10) / 10,
      rawScore: score,
    });
  }

  scored.sort((a, b) => b.rawScore - a.rawScore);

  const picked: SmartAlternativeMatch[] = [];
  const authorCounts = new Map<string, number>();

  for (const item of scored) {
    const count = authorCounts.get(item.author.toLowerCase()) ?? 0;
    if (count >= 2 && scored.length > 4) continue;
    authorCounts.set(item.author.toLowerCase(), count + 1);

    const { rawScore: _unused, ...cleanItem } = item;
    // Only assign Best Match when the top candidate has verified backend/format AND headroom
    const canBeBestMatch =
      picked.length === 0 &&
      cleanItem.confidenceTier === "compatible-alternative" &&
      cleanItem.requiredMemoryGb <= cleanItem.usableMemoryGb * 0.85;

    picked.push({
      ...cleanItem,
      isTopPick: canBeBestMatch,
      confidenceTier: canBeBestMatch ? "best-match" : cleanItem.confidenceTier,
      confidenceLabel: canBeBestMatch ? "Best Match" : cleanItem.confidenceLabel,
    });
    if (picked.length >= 3) break;
  }

  return picked;
}

/**
 * Fetches high-signal candidate pools from Hugging Face in parallel and returns
 * strictly compatible, verified alternatives for the user's task, backend, and hardware.
 */
export async function findSmartHardwareAlternatives(
  req: SmartAlternativeRequest
): Promise<readonly SmartAlternativeMatch[]> {
  const pipeline = normalizeTaskTag(req.pipelineTag);
  if (!pipeline || pipeline === "unknown") {
    return [];
  }

  const wantsCode = req.specializations.includes("Code Generation & Debugging");
  const wantsInstruct = req.tuningStatus === "instruct";
  const needsGguf = req.backend === "llama.cpp" || req.backend === "ollama";
  const needsMlx = req.backend === "mlx";

  const searchHint = needsGguf
    ? "gguf"
    : needsMlx
      ? "mlx"
      : wantsCode
        ? "coder"
        : wantsInstruct && pipeline === "text-generation"
          ? "instruct"
          : undefined;

  const [sameAuthorPool, likedPool, trendingPool, targetedPool] =
    await Promise.all([
      fetchHfModelList({
        sort: "downloads",
        pipelineTag: pipeline,
        search: req.currentAuthor,
        limit: 24,
      }),
      fetchHfModelList({
        sort: "likes",
        pipelineTag: pipeline,
        limit: 40,
      }),
      fetchHfModelList({
        sort: "trendingScore",
        pipelineTag: pipeline,
        limit: 35,
      }),
      searchHint
        ? fetchHfModelList({
            sort: "likes",
            pipelineTag: pipeline,
            search: searchHint,
            limit: 35,
          })
        : fetchHfModelList({
            sort: "downloads",
            pipelineTag: pipeline,
            limit: 30,
          }),
    ]);

  const combined = [
    ...sameAuthorPool,
    ...targetedPool,
    ...trendingPool,
    ...likedPool,
  ];

  return rankCandidatesForHardware(combined, req);
}
