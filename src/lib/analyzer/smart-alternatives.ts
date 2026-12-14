import { getCuratedRepoIdsForTask } from "@/lib/advisor-catalog";
import type { AdvisorTaskId } from "@/lib/advisor/advisor-engine";
import { resolveModelOrigin } from "@/lib/origin-engine";
import type { ModelSnapshotRow } from "@/lib/snapshot-store";
import { getSupabaseAdmin } from "@/lib/supabase-server";
import { evaluateCustomHardware, type UserHardwareSpec } from "./hardware-advisor";
import type { InferenceBackendId } from "./hardware-catalog";
import { analyzeHardware } from "./hardware-engine";
import {
  extractHostedInference,
  fetchHfModelInfo,
  fetchHfModelList,
} from "./hf-client";
import { analyzeLicense } from "./license-engine";
import { parseReadme } from "./readme-parser";
import { analyzeTaxonomy } from "./taxonomy-engine";
import type {
  CompatibilityLevel,
  DeploymentTier,
  HfModelApiResponse,
  LicenseStatus,
  ModelXRayReport,
  RecommendedAlternative,
  SmartTrioRole,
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
  readonly estimatedTokPerSecRange?: readonly [number, number] | null;
  readonly speedDisplayText?: string | null;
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

    case "bitnet.cpp": {
      const isBitNetModel =
        /bitnet|b1\.58|1\.58-?bit|ternary/i.test(`${repoLower} ${archLower}`);
      if (!isBitNetModel) {
        return {
          supported: false,
          formatVerified: false,
          reason: "bitnet.cpp only supports native 1.58-bit ternary BitNet models",
        };
      }
      return {
        supported: true,
        formatVerified: true,
        reason: "Verified native 1.58-bit ternary architecture for bitnet.cpp",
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

    if (evalResult.speedDisplayText) {
      whyParts.push(evalResult.speedDisplayText);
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
      estimatedTokPerSecRange: evalResult.estimatedTokPerSecRange ?? null,
      speedDisplayText: evalResult.speedDisplayText ?? null,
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

// ============================================================================
// 3-STAGE PEER-MATCHING ENGINE ("Worth Comparing" / SAME TASK ALTERNATIVES)
// ============================================================================

export type PeerLicenseTier =
  | "commercial_friendly"
  | "conditional"
  | "restricted"
  | "unknown";

export interface PeerCandidateProfile {
  readonly model_id: string;
  readonly modelName: string;
  readonly author: string;
  readonly task: string;
  readonly taskLabel: string;
  readonly parameterDisplay: string;
  readonly params_b: number | null;
  readonly disk_gb: number | null;
  readonly min_ram_q4_gb: number | null;
  readonly min_ram_fp16_gb: number | null;
  /** Packed 1-bit footprint when `is_1bit === true` (if explicitly known). */
  readonly packed_1bit_gb?: number | null;
  /** Pre-computed or normalized minimum usable footprint in GB. */
  readonly usableMemGb?: number | null;
  readonly memoryPrecisionLabel?: "1.58-bit" | "Q4" | "BF16" | "FP16";
  readonly nativePrecision?: string | null;
  readonly maxContextTokens?: number | null;
  readonly license_tier: PeerLicenseTier;
  readonly licenseStatus?: LicenseStatus;
  readonly licenseName?: string | null;
  readonly licenseBadge?: string;
  readonly is_gated: boolean;
  readonly is_verified_org: boolean;
  readonly is_1bit: boolean;
  readonly is_moe?: boolean;
  readonly is_coding?: boolean;
  readonly is_vision?: boolean;
  readonly is_reasoning?: boolean;
  readonly tool_calling?: boolean;
  readonly hasLiveHostedApi: boolean;
  readonly downloads_30d: number;
  readonly likes: number;
  readonly laptopLevel?: CompatibilityLevel;
  readonly laptopLabel?: string;
}

export interface ScoredPeerCandidate {
  readonly profile: PeerCandidateProfile;
  readonly usableMemGb: number | null;
  readonly tier: DeploymentTier | null;
  readonly score: number;
  readonly breakdown: {
    readonly memoryCloseness: number;
    readonly specialtyParity: number;
    readonly contextProximity: number;
    readonly licenseAndAdoption: number;
  };
}

export interface SmartTrioSelection extends ScoredPeerCandidate {
  readonly role: SmartTrioRole;
}

const PEER_ADOPTION_FLOOR = 5_000;
const SUPABASE_PEER_TIMEOUT_MS = 2_500;
const ONE_BIT_REGEX = /\b(1\.?58[- ]?bit|1[- ]?bit|bitnet|tq1_0|iq1_[sm])\b/i;

function normalizePeerLicenseTier(raw: string | null | undefined): PeerLicenseTier {
  const val = (raw ?? "").trim().toLowerCase();
  if (val === "commercial_friendly" || val === "allowed") {
    return "commercial_friendly";
  }
  if (val === "conditional") return "conditional";
  if (val === "restricted") return "restricted";
  return "unknown";
}

function peerLicenseTierToStatus(tier: PeerLicenseTier): LicenseStatus {
  switch (tier) {
    case "commercial_friendly":
      return "allowed";
    case "conditional":
      return "conditional";
    case "restricted":
      return "restricted";
    default:
      return "unknown";
  }
}

/**
 * Resolves a model's minimum usable memory footprint in GB:
 * packed 1-bit size if `is_1bit`, else `min_ram_q4_gb`, else `disk_gb`.
 */
export function resolveUsableMemGb(
  profile: Pick<
    PeerCandidateProfile,
    "is_1bit" | "packed_1bit_gb" | "usableMemGb" | "min_ram_q4_gb" | "disk_gb" | "params_b"
  >
): number | null {
  if (
    typeof profile.usableMemGb === "number" &&
    Number.isFinite(profile.usableMemGb) &&
    profile.usableMemGb > 0
  ) {
    return Math.round(profile.usableMemGb * 100) / 100;
  }

  if (profile.is_1bit) {
    if (
      typeof profile.packed_1bit_gb === "number" &&
      Number.isFinite(profile.packed_1bit_gb) &&
      profile.packed_1bit_gb > 0
    ) {
      return Math.round(profile.packed_1bit_gb * 100) / 100;
    }
    if (
      typeof profile.disk_gb === "number" &&
      Number.isFinite(profile.disk_gb) &&
      profile.disk_gb > 0
    ) {
      return Math.round(profile.disk_gb * 100) / 100;
    }
    if (
      typeof profile.min_ram_q4_gb === "number" &&
      Number.isFinite(profile.min_ram_q4_gb) &&
      profile.min_ram_q4_gb > 0
    ) {
      return Math.round(profile.min_ram_q4_gb * 100) / 100;
    }
    if (
      typeof profile.params_b === "number" &&
      Number.isFinite(profile.params_b) &&
      profile.params_b > 0
    ) {
      // Packed ternary 1.58-bit weights + minimal runtime overhead ≈ 0.55 GB/B
      return Math.round(profile.params_b * 0.55 * 100) / 100;
    }
    return null;
  }

  if (
    typeof profile.min_ram_q4_gb === "number" &&
    Number.isFinite(profile.min_ram_q4_gb) &&
    profile.min_ram_q4_gb > 0
  ) {
    return Math.round(profile.min_ram_q4_gb * 100) / 100;
  }

  if (
    typeof profile.disk_gb === "number" &&
    Number.isFinite(profile.disk_gb) &&
    profile.disk_gb > 0
  ) {
    return Math.round(profile.disk_gb * 100) / 100;
  }

  return null;
}

/**
 * Classifies a model's usable memory footprint into one of 4 hard Deployment Tiers:
 * - Tier 1 (Edge / Mobile / 8 GB CPU): <= 2.5 GB
 * - Tier 2 (Laptop / 16 GB RAM / Entry GPU): > 2.5 GB and <= 10 GB
 * - Tier 3 (Workstation / Single 24–48 GB GPU): > 10 GB and <= 35 GB
 * - Tier 4 (Multi-GPU / Datacenter Cluster): > 35 GB
 */
export function classifyDeploymentTier(usableMemGb: number): DeploymentTier {
  if (usableMemGb <= 2.5) return 1;
  if (usableMemGb <= 10) return 2;
  if (usableMemGb <= 35) return 3;
  return 4;
}

/**
 * Stage 1 — Hard Deployment Tiers & Pre-Filters (Pass/Fail Before Scoring).
 * Every candidate MUST pass ALL 5 hard gates. Having a hosted API never bypasses these gates.
 */
export function passesPeerHardGates(
  active: PeerCandidateProfile,
  candidate: PeerCandidateProfile
): boolean {
  // Gate 1: Exclude self, duplicate variants, and legacy/junk repos
  if (candidate.model_id.trim().toLowerCase() === active.model_id.trim().toLowerCase()) {
    return false;
  }
  if (LEGACY_OR_JUNK_REPO_REGEX.test(candidate.model_id)) {
    return false;
  }
  if (
    HOBBYIST_MERGE_OR_NSFW_REGEX.test(candidate.model_id) &&
    !HOBBYIST_MERGE_OR_NSFW_REGEX.test(active.model_id)
  ) {
    return false;
  }

  // Gate 2: Exact Task Parity
  const activeTask = normalizeTaskTag(active.task);
  const candTask = normalizeTaskTag(candidate.task);
  if (!activeTask || activeTask === "unknown" || !candTask || candTask === "unknown") {
    return false;
  }
  if (candTask !== activeTask) {
    return false;
  }

  // Gate 3: Strict Tier + Memory Band (0.3x–2.5x usableMemGb, or 0.25x–3.0x params_b when mem unknown)
  const activeMem = resolveUsableMemGb(active);
  const candMem = resolveUsableMemGb(candidate);

  if (activeMem !== null && activeMem > 0 && candMem !== null && candMem > 0) {
    const ratio = candMem / activeMem;
    if (ratio < 0.3 || ratio > 2.5) {
      return false;
    }
    const activeTier = classifyDeploymentTier(activeMem);
    const candTier = classifyDeploymentTier(candMem);
    // Same tier always allowed; adjacent tier allowed only because ratio is already within [0.3, 2.5]
    if (Math.abs(candTier - activeTier) > 1) {
      return false;
    }
  } else {
    // Fallback to params_b band ONLY when usable memory is unknown
    const activeParams = active.params_b;
    const candParams = candidate.params_b;
    if (
      activeParams === null ||
      activeParams <= 0 ||
      candParams === null ||
      candParams <= 0
    ) {
      return false;
    }
    const paramRatio = candParams / activeParams;
    if (paramRatio < 0.25 || paramRatio > 3.0) {
      return false;
    }
  }

  // Gate 4: Trust & Adoption Floor (is_verified_org === true OR downloads_30d >= 5000)
  if (!candidate.is_verified_org && candidate.downloads_30d < PEER_ADOPTION_FLOOR) {
    return false;
  }

  // Gate 5: No Hosted-API Bypass (enforced implicitly — hasLiveHostedApi never overrides Gates 1–4)
  return true;
}

function getContextBracket(tokens: number): 0 | 1 | 2 | 3 {
  if (tokens <= 8_192) return 0;
  if (tokens <= 32_768) return 1;
  if (tokens <= 131_072) return 2;
  return 3;
}

/**
 * Stage 2 — Deterministic 100-Point Closeness Distance Score.
 */
export function scorePeerCandidate(
  active: PeerCandidateProfile,
  candidate: PeerCandidateProfile
): ScoredPeerCandidate {
  const activeMem = resolveUsableMemGb(active);
  const candMem = resolveUsableMemGb(candidate);

  // 1. Memory Closeness (35 pts)
  let memoryCloseness = 0;
  if (activeMem !== null && activeMem > 0 && candMem !== null && candMem > 0) {
    memoryCloseness =
      35 * Math.max(0, 1 - Math.abs(Math.log2(candMem / activeMem)) / 1.5);
  } else if (
    active.params_b !== null &&
    active.params_b > 0 &&
    candidate.params_b !== null &&
    candidate.params_b > 0
  ) {
    memoryCloseness =
      35 *
      Math.max(0, 1 - Math.abs(Math.log2(candidate.params_b / active.params_b)) / 1.5);
  }

  // 2. Architecture & Specialty Parity (25 pts max)
  let specialtyPts = 0;
  if (active.is_1bit && candidate.is_1bit) specialtyPts += 12;
  if (active.is_coding && candidate.is_coding) specialtyPts += 12;
  if (active.is_vision && candidate.is_vision) specialtyPts += 10;
  if (active.is_reasoning && candidate.is_reasoning) specialtyPts += 8;
  if (active.is_moe && candidate.is_moe) specialtyPts += 5;
  if (active.tool_calling && candidate.tool_calling) specialtyPts += 5;
  const specialtyParity = Math.min(25, specialtyPts);

  // 3. Context Window Proximity (15 pts)
  let contextProximity = 7;
  if (
    active.maxContextTokens &&
    active.maxContextTokens > 0 &&
    candidate.maxContextTokens &&
    candidate.maxContextTokens > 0
  ) {
    const diff = Math.abs(
      getContextBracket(active.maxContextTokens) -
        getContextBracket(candidate.maxContextTokens)
    );
    contextProximity = diff === 0 ? 15 : diff === 1 ? 10 : diff === 2 ? 5 : 1;
  }

  // 4. License & Real Adoption (25 pts)
  const licensePts =
    candidate.license_tier === "commercial_friendly"
      ? 10
      : candidate.license_tier === "conditional"
        ? 4
        : 0;
  const adoptionPts = Math.min(
    15,
    Math.log10(Math.max(1, candidate.downloads_30d)) * 2.5
  );
  const licenseAndAdoption = licensePts + adoptionPts;

  const total = Math.min(
    100,
    Math.round(
      (memoryCloseness + specialtyParity + contextProximity + licenseAndAdoption) * 10
    ) / 10
  );

  return {
    profile: candidate,
    usableMemGb: candMem,
    tier: candMem !== null && candMem > 0 ? classifyDeploymentTier(candMem) : null,
    score: total,
    breakdown: {
      memoryCloseness: Math.round(memoryCloseness * 10) / 10,
      specialtyParity,
      contextProximity,
      licenseAndAdoption: Math.round(licenseAndAdoption * 10) / 10,
    },
  };
}

/**
 * Stage 3 — Intentional 3-Slot "Smart Trio" Selection.
 * Picks up to 3 distinct models with honest comparison roles:
 *   Slot 1: "Closest peer" (highest overall Closeness Score)
 *   Slot 2: "Lighter & faster" (lowest usableMemGb among remaining top-10 with usableMemGb <= activeMem * 1.15; else next highest-scoring)
 *   Slot 3: "Higher capacity" (highest-scoring remaining with usableMemGb >= activeMem & same tier; else next highest-scoring)
 */
export function selectSmartTrio(
  active: PeerCandidateProfile,
  candidates: readonly PeerCandidateProfile[]
): readonly SmartTrioSelection[] {
  const seen = new Set<string>([active.model_id.trim().toLowerCase()]);
  const scored: ScoredPeerCandidate[] = [];

  for (const cand of candidates) {
    const key = cand.model_id.trim().toLowerCase();
    if (seen.has(key)) continue;
    if (!passesPeerHardGates(active, cand)) continue;
    seen.add(key);
    scored.push(scorePeerCandidate(active, cand));
  }

  if (scored.length === 0) return [];

  scored.sort(
    (a, b) =>
      b.score - a.score ||
      b.profile.downloads_30d - a.profile.downloads_30d ||
      a.profile.model_id.localeCompare(b.profile.model_id)
  );

  const activeMem = resolveUsableMemGb(active);
  const activeTier =
    activeMem !== null && activeMem > 0 ? classifyDeploymentTier(activeMem) : null;

  const pickedIds = new Set<string>();
  const trio: SmartTrioSelection[] = [];

  // Slot 1: Closest peer
  const slot1 = scored[0]!;
  pickedIds.add(slot1.profile.model_id.toLowerCase());
  trio.push({ ...slot1, role: "Closest peer" });

  // Slot 2: Lighter & faster (lowest usableMemGb among remaining top-10 with usableMemGb <= activeMem * 1.15)
  const remainingAfter1 = scored.filter(
    (s) => !pickedIds.has(s.profile.model_id.toLowerCase())
  );
  if (remainingAfter1.length > 0) {
    const top10 = remainingAfter1.slice(0, 10);
    const lighterPool =
      activeMem !== null && activeMem > 0
        ? top10.filter(
            (s) => s.usableMemGb !== null && s.usableMemGb <= activeMem * 1.15
          )
        : [];

    const slot2 =
      lighterPool.length > 0
        ? [...lighterPool].sort(
            (a, b) =>
              (a.usableMemGb ?? Number.POSITIVE_INFINITY) -
                (b.usableMemGb ?? Number.POSITIVE_INFINITY) ||
              b.score - a.score
          )[0]!
        : remainingAfter1[0]!;

    pickedIds.add(slot2.profile.model_id.toLowerCase());
    trio.push({ ...slot2, role: "Lighter & faster" });
  }

  // Slot 3: Higher capacity (highest-scoring remaining with usableMemGb >= activeMem, <= activeMem * 2.5, same hardware class)
  const remainingAfter2 = scored.filter(
    (s) => !pickedIds.has(s.profile.model_id.toLowerCase())
  );
  if (remainingAfter2.length > 0) {
    const stepUpPool =
      activeMem !== null && activeMem > 0
        ? remainingAfter2.filter(
            (s) =>
              s.usableMemGb !== null &&
              s.usableMemGb >= activeMem &&
              s.usableMemGb <= activeMem * 2.5 &&
              (activeTier === null || s.tier === activeTier)
          )
        : [];

    const slot3 = stepUpPool.length > 0 ? stepUpPool[0]! : remainingAfter2[0]!;
    pickedIds.add(slot3.profile.model_id.toLowerCase());
    trio.push({ ...slot3, role: "Higher capacity" });
  }

  return trio;
}

function buildPeerReason(
  active: PeerCandidateProfile,
  selection: SmartTrioSelection
): string {
  const { profile, usableMemGb, role } = selection;
  const activeMem = resolveUsableMemGb(active);
  const precLabel = profile.memoryPrecisionLabel ?? (profile.is_1bit ? "1.58-bit" : "Q4");
  const memText = usableMemGb !== null ? `~${usableMemGb} GB (${precLabel})` : profile.parameterDisplay;

  if (role === "Lighter & faster" && activeMem !== null && usableMemGb !== null && usableMemGb < activeMem) {
    return `Lighter ${profile.parameterDisplay} peer: uses ${memText} instead of ~${activeMem} GB for faster local runs.`;
  }
  if (role === "Higher capacity" && activeMem !== null && usableMemGb !== null && usableMemGb >= activeMem) {
    return `Same-tier step-up (${profile.parameterDisplay}): ${memText} footprint with extra capacity in the same hardware class.`;
  }
  if (active.is_1bit && profile.is_1bit) {
    return `Direct 1-bit / ternary peer (${profile.parameterDisplay}) requiring ${memText} in the same edge tier.`;
  }
  if (profile.license_tier === "commercial_friendly" && active.license_tier !== "commercial_friendly") {
    return `Permissive commercial-friendly peer (${profile.parameterDisplay}, ${memText}) for the exact same task.`;
  }
  if (profile.hasLiveHostedApi && !active.hasLiveHostedApi) {
    return `Same-tier peer (${profile.parameterDisplay}, ${memText}) that also includes a live hosted API endpoint.`;
  }
  return `Closest ${profile.taskLabel.toLowerCase()} peer (${profile.parameterDisplay}) in the same hardware class at ${memText}.`;
}

export function peerMatchToRecommendedAlternative(
  active: PeerCandidateProfile,
  selection: SmartTrioSelection
): RecommendedAlternative {
  const { profile, usableMemGb, tier, score, role } = selection;
  const licenseStatus =
    profile.licenseStatus ?? peerLicenseTierToStatus(profile.license_tier);
  const precisionLabel: "1.58-bit" | "Q4" | "BF16" | "FP16" =
    profile.memoryPrecisionLabel ??
    (profile.is_1bit
      ? "1.58-bit"
      : profile.min_ram_q4_gb !== null
        ? "Q4"
        : profile.nativePrecision?.includes("BF16")
          ? "BF16"
          : "FP16");

  const laptopLevel: CompatibilityLevel =
    profile.laptopLevel ??
    (usableMemGb === null
      ? "unknown"
      : usableMemGb <= 2.5
        ? "instant"
        : usableMemGb <= 10
          ? "smooth"
          : usableMemGb <= 14
            ? "usable"
            : "heavy");

  const laptopLabel =
    profile.laptopLabel ??
    (laptopLevel === "instant"
      ? "Runs Instantly"
      : laptopLevel === "smooth"
        ? "Runs Smoothly"
        : laptopLevel === "usable"
          ? "Tight Fit"
          : laptopLevel === "heavy"
            ? "Needs Dedicated GPU"
            : "Check Specs");

  return {
    repoId: profile.model_id,
    modelName: profile.modelName,
    author: profile.author,
    taskLabel: profile.taskLabel,
    parameterDisplay: profile.parameterDisplay,
    parameterBillions: profile.params_b,
    usableMemGb,
    requiredMemoryGb: usableMemGb,
    memoryPrecisionLabel: precisionLabel,
    fp16MemoryGb: profile.min_ram_fp16_gb,
    int4MemoryGb: profile.min_ram_q4_gb,
    nativePrecision: profile.nativePrecision ?? null,
    maxContextTokens: profile.maxContextTokens ?? null,
    downloads30d: profile.downloads_30d,
    likes: profile.likes,
    hasLiveHostedApi: profile.hasLiveHostedApi,
    hostedInference: profile.hasLiveHostedApi,
    licenseStatus,
    licenseName: profile.licenseName ?? null,
    licenseBadge: profile.licenseBadge,
    gated: profile.is_gated,
    comparisonRole: role,
    deploymentTier: tier ?? undefined,
    closenessScore: score,
    reason: buildPeerReason(active, selection),
    laptopLevel,
    laptopLabel,
  };
}

export function reportToPeerProfile(
  report: Pick<
    ModelXRayReport,
    "repoId" | "downloads" | "hardware" | "taxonomy" | "license" | "hostedInference"
  > & {
    readonly author?: string;
    readonly modelName?: string;
    readonly likes?: number;
    readonly gated?: boolean;
    readonly tags?: readonly string[];
    readonly origin?: ModelXRayReport["origin"];
    readonly chatCapabilities?: ModelXRayReport["chatCapabilities"];
  }
): PeerCandidateProfile {
  const [authorFallback, modelFallback] = report.repoId.includes("/")
    ? [report.repoId.split("/")[0]!, report.repoId.split("/")[1]!]
    : ["huggingface", report.repoId];
  const author = report.author || authorFallback;
  const modelName = report.modelName || modelFallback;

  const haystack = [
    report.repoId,
    report.hardware.nativePrecision ?? "",
    report.taxonomy.quantizationFormat ?? "",
    ...(report.tags ?? []),
  ].join(" ");
  const is1Bit = ONE_BIT_REGEX.test(haystack);

  const diskBytes =
    report.hardware.verifiedMetadata?.totalCheckpointBytes ??
    report.hardware.verifiedMetadata?.primaryWeightBytes ??
    null;
  const diskGb =
    diskBytes !== null && Number.isFinite(diskBytes) && diskBytes > 0
      ? Math.round((diskBytes / 1024 ** 3) * 100) / 100
      : null;

  const usesFp16Default = report.hardware.memory?.defaultEvalPrecision === "FP16";
  const minQ4Gb = usesFp16Default
    ? report.hardware.memory?.fp16Gb ?? null
    : report.hardware.memory?.int4Gb ?? null;
  const minFp16Gb = report.hardware.memory?.fp16Gb ?? null;

  const origin =
    report.origin ?? resolveModelOrigin(report.repoId, report.taxonomy.baseModel);
  const isVerifiedOrg =
    origin.confidence === "verified_org" ||
    TRUSTED_PRIMARY_ORGS.has(author.toLowerCase());

  const specs = new Set(report.taxonomy.specializations);
  const repoLower = report.repoId.toLowerCase();

  const usableMemGb = resolveUsableMemGb({
    is_1bit: is1Bit,
    disk_gb: diskGb,
    min_ram_q4_gb: minQ4Gb,
    params_b: report.hardware.parameterBillions,
  });

  const memoryPrecisionLabel: "1.58-bit" | "Q4" | "BF16" | "FP16" = is1Bit
    ? "1.58-bit"
    : usesFp16Default
      ? report.hardware.nativePrecision?.includes("BF16")
        ? "BF16"
        : "FP16"
      : "Q4";

  return {
    model_id: report.repoId,
    modelName,
    author,
    task: report.taxonomy.pipelineTag || "unknown",
    taskLabel: report.taxonomy.taskLabel,
    parameterDisplay: report.hardware.parameterDisplay,
    params_b: report.hardware.parameterBillions,
    disk_gb: diskGb,
    min_ram_q4_gb: minQ4Gb,
    min_ram_fp16_gb: minFp16Gb,
    usableMemGb,
    memoryPrecisionLabel,
    nativePrecision: report.hardware.nativePrecision,
    maxContextTokens: report.taxonomy.contextWindow?.tokens ?? null,
    license_tier: normalizePeerLicenseTier(report.license.status),
    licenseStatus: report.license.status,
    licenseName: report.license.displayName,
    licenseBadge: report.license.badgeText,
    is_gated: Boolean(report.gated),
    is_verified_org: isVerifiedOrg,
    is_1bit: is1Bit,
    is_moe: report.hardware.isMoE,
    is_coding:
      specs.has("Code Generation & Debugging") || /\bcoder\b|codestral|starcoder/i.test(repoLower),
    is_vision:
      specs.has("Vision / Multimodal") ||
      report.taxonomy.pipelineTag === "image-text-to-text",
    is_reasoning:
      specs.has("Step-by-Step Reasoning") ||
      Boolean(report.chatCapabilities?.reasoning) ||
      /\b(r1|qwq|o1|reasoning|think)\b/i.test(repoLower),
    tool_calling: Boolean(report.chatCapabilities?.toolCalling),
    hasLiveHostedApi: Boolean(report.hostedInference?.available),
    downloads_30d: report.downloads ?? 0,
    likes: report.likes ?? 0,
  };
}

export function snapshotRowToPeerProfile(
  row: ModelSnapshotRow
): PeerCandidateProfile {
  const payload = row.report_payload;
  const fromPayload = payload ? reportToPeerProfile(payload) : null;

  const is1Bit = Boolean(row.is_1bit || fromPayload?.is_1bit);
  const usableMemGb = resolveUsableMemGb({
    is_1bit: is1Bit,
    disk_gb: row.disk_gb ?? fromPayload?.disk_gb ?? null,
    min_ram_q4_gb: row.min_ram_q4_gb ?? fromPayload?.min_ram_q4_gb ?? null,
    params_b: row.params_b ?? fromPayload?.params_b ?? null,
  });

  const [authorFallback, modelFallback] = row.model_id.includes("/")
    ? [row.model_id.split("/")[0]!, row.model_id.split("/")[1]!]
    : [row.publisher_org || "huggingface", row.model_id];

  return {
    model_id: row.model_id,
    modelName: fromPayload?.modelName ?? modelFallback,
    author: row.publisher_org || fromPayload?.author || authorFallback,
    task: row.task || fromPayload?.task || "unknown",
    taskLabel: fromPayload?.taskLabel ?? row.task,
    parameterDisplay:
      fromPayload?.parameterDisplay ??
      (row.params_b !== null ? `${row.params_b}B` : "Unknown"),
    params_b: row.params_b ?? fromPayload?.params_b ?? null,
    disk_gb: row.disk_gb ?? fromPayload?.disk_gb ?? null,
    min_ram_q4_gb: row.min_ram_q4_gb ?? fromPayload?.min_ram_q4_gb ?? null,
    min_ram_fp16_gb: row.min_ram_fp16_gb ?? fromPayload?.min_ram_fp16_gb ?? null,
    usableMemGb,
    memoryPrecisionLabel:
      is1Bit
        ? "1.58-bit"
        : fromPayload?.memoryPrecisionLabel ?? "Q4",
    nativePrecision: fromPayload?.nativePrecision ?? null,
    maxContextTokens: fromPayload?.maxContextTokens ?? null,
    license_tier: normalizePeerLicenseTier(row.license_tier),
    licenseStatus:
      fromPayload?.licenseStatus ??
      peerLicenseTierToStatus(normalizePeerLicenseTier(row.license_tier)),
    licenseName: fromPayload?.licenseName ?? null,
    licenseBadge: fromPayload?.licenseBadge,
    is_gated: Boolean(row.is_gated),
    is_verified_org: Boolean(row.is_verified_org),
    is_1bit: is1Bit,
    is_moe: Boolean(fromPayload?.is_moe || (row.active_params_b !== null && row.params_b !== null && row.active_params_b < row.params_b)),
    is_coding: Boolean(fromPayload?.is_coding),
    is_vision: Boolean(fromPayload?.is_vision),
    is_reasoning: Boolean(fromPayload?.is_reasoning),
    tool_calling: Boolean(fromPayload?.tool_calling),
    hasLiveHostedApi: Boolean(fromPayload?.hasLiveHostedApi),
    downloads_30d: row.downloads_30d ?? fromPayload?.downloads_30d ?? 0,
    likes: row.likes ?? fromPayload?.likes ?? 0,
  };
}

export function hfModelToPeerProfile(meta: HfModelApiResponse): PeerCandidateProfile {
  const light = buildLightweightEvalReport(meta);
  return reportToPeerProfile(light);
}

function mapPipelineToAdvisorTask(
  pipelineTag: string,
  isCoding: boolean
): AdvisorTaskId | null {
  const tag = normalizeTaskTag(pipelineTag);
  if (tag === "text-generation" || tag === "image-text-to-text") {
    return isCoding ? "coding" : "chat";
  }
  if (tag === "automatic-speech-recognition") return "speech";
  if (tag === "feature-extraction" || tag === "sentence-similarity") return "embeddings";
  if (tag === "text-to-image") return "image";
  return null;
}

/**
 * Queries Supabase `public.model_snapshots` first for fast, HF-downtime-safe peer candidates.
 * Returns `[]` cleanly when Supabase is unconfigured, times out, or errors.
 */
export async function querySupabasePeerCandidates(
  active: PeerCandidateProfile
): Promise<readonly PeerCandidateProfile[]> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return [];

  const normalizedTask = normalizeTaskTag(active.task);
  if (!normalizedTask || normalizedTask === "unknown") return [];

  const activeMem = resolveUsableMemGb(active);

  try {
    let query = supabase
      .from("model_snapshots")
      .select("*")
      .eq("task", normalizedTask)
      .neq("model_id", active.model_id)
      .or(`is_verified_org.eq.true,downloads_30d.gte.${PEER_ADOPTION_FLOOR}`)
      .order("downloads_30d", { ascending: false })
      .limit(30);

    if (activeMem !== null && activeMem > 0) {
      const minMem = Math.round(activeMem * 0.3 * 100) / 100;
      const maxMem = Math.round(activeMem * 2.5 * 100) / 100;
      query = query.gte("min_ram_q4_gb", minMem).lte("min_ram_q4_gb", maxMem);
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Supabase peer query timed out")), SUPABASE_PEER_TIMEOUT_MS);
    });

    const result = await Promise.race([Promise.resolve(query), timeout]).finally(
      () => {
        if (timer !== undefined) clearTimeout(timer);
      }
    );

    if (result.error || !Array.isArray(result.data)) {
      return [];
    }

    return (result.data as ModelSnapshotRow[]).map(snapshotRowToPeerProfile);
  } catch {
    return [];
  }
}

export interface FindPeerAlternativesOptions {
  /** Optional injected fallback candidates (used in unit tests or custom callers). */
  readonly fallbackCandidates?: readonly PeerCandidateProfile[];
  /** Disable live HF network fallback (useful for deterministic offline testing). */
  readonly skipNetworkFallback?: boolean;
}

/**
 * Orchestrates the 3-Stage Peer-Matching Engine:
 *   1. Supabase-first query on `model_snapshots` (strict SQL pre-filter + Stage 1 Hard Gates).
 *   2. Fallback to curated `advisor-catalog.ts` + live HF list ONLY if `< 3` qualifying peers exist.
 *   3. Stage 2 Closeness Distance Score (0–100) + Stage 3 Intentional 3-Slot "Smart Trio" selection.
 */
export async function findPeerAlternatives(
  active: PeerCandidateProfile,
  options?: FindPeerAlternativesOptions
): Promise<readonly RecommendedAlternative[]> {
  const normalizedTask = normalizeTaskTag(active.task);
  if (!normalizedTask || normalizedTask === "unknown") {
    return [];
  }

  // 1. Supabase-first candidate pool
  const supabasePool = await querySupabasePeerCandidates(active);
  const pool: PeerCandidateProfile[] = [...supabasePool];
  const qualifyingFromSupabase = selectSmartTrio(active, pool);

  // 2. Fallback ONLY if Supabase returned < 3 qualifying peers
  if (qualifyingFromSupabase.length < 3) {
    if (options?.fallbackCandidates && options.fallbackCandidates.length > 0) {
      pool.push(...options.fallbackCandidates);
    } else if (!options?.skipNetworkFallback) {
      const advisorTask = mapPipelineToAdvisorTask(
        normalizedTask,
        Boolean(active.is_coding)
      );
      const curatedIds = advisorTask
        ? getCuratedRepoIdsForTask(advisorTask).filter(
            (id) => id.toLowerCase() !== active.model_id.toLowerCase()
          )
        : [];

      const [curatedInfos, hfDownloads, hfLikes] = await Promise.all([
        Promise.all(
          curatedIds.slice(0, 12).map((id) => fetchHfModelInfo(id).catch(() => null))
        ),
        fetchHfModelList({
          sort: "downloads",
          pipelineTag: normalizedTask,
          limit: 30,
        }).catch(() => [] as readonly HfModelApiResponse[]),
        fetchHfModelList({
          sort: "likes",
          pipelineTag: normalizedTask,
          limit: 25,
        }).catch(() => [] as readonly HfModelApiResponse[]),
      ]);

      const hfCombined: HfModelApiResponse[] = [];
      for (const info of curatedInfos) {
        if (info) hfCombined.push(info);
      }
      hfCombined.push(...hfDownloads, ...hfLikes);

      for (const meta of hfCombined) {
        pool.push(hfModelToPeerProfile(meta));
      }
    }
  }

  // Stage 1 (Hard Gates) + Stage 2 (Closeness Score) + Stage 3 (Smart Trio)
  const trio = selectSmartTrio(active, pool);
  return trio.map((match) => peerMatchToRecommendedAlternative(active, match));
}
