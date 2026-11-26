import { evaluateCustomHardware, type UserHardwareSpec } from "./hardware-advisor";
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
} from "./types";

export interface SmartAlternativeRequest {
  readonly currentRepoId: string;
  readonly currentAuthor: string;
  readonly pipelineTag: string;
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
]);

const ADAPTER_OR_NON_STANDALONE_TAGS = new Set([
  "lora",
  "qlora",
  "peft",
  "adapter",
  "gguf-imatrix",
]);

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
 * Pure, deterministic scoring & filtering over candidate HF models for a user's EXACT hardware.
 * Exported directly so unit tests can verify quality gates and sweet-spot ranking deterministically.
 */
export function rankCandidatesForHardware(
  candidates: readonly HfModelApiResponse[],
  req: SmartAlternativeRequest
): readonly SmartAlternativeMatch[] {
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

    const candidateReport = buildLightweightEvalReport(meta);

    // Must have a verified parameter count — never guess on unknown-size repos!
    if (
      candidateReport.hardware.parameterBillions === null ||
      candidateReport.hardware.parameterBillions <= 0.08
    ) {
      continue;
    }

    // Reject tuning downgrades: if user inspected an Instruct/Chat LLM, never recommend a raw Base model!
    if (
      req.tuningStatus === "instruct" &&
      candidateReport.taxonomy.tuningStatus === "base"
    ) {
      continue;
    }

    // Reject quantized-wrapper re-uploads (e.g. random 3rd-party GGUF/AWQ forks) when scoring canonical models,
    // unless the user is on CPU/Mac and it's an official publisher release
    if (
      !sameAuthor &&
      candidateReport.taxonomy.quantizationFormat !== null &&
      likes < 150
    ) {
      continue;
    }

    // Evaluate against the user's EXACT hardware spec!
    const evalResult = evaluateCustomHardware(candidateReport, req.hardwareSpec);

    // HARD GATE: Must genuinely fit in their primary memory (never "heavy" or partial-RAM spill!)
    if (
      evalResult.level === "heavy" ||
      evalResult.level === "unknown" ||
      evalResult.verdictBadge === "Partial GPU Offload" ||
      evalResult.requiredMemoryGb === null ||
      evalResult.requiredMemoryGb > evalResult.usableMemoryGb
    ) {
      continue;
    }

    // --- Multi-Factor Composite Scoring (0 - 100+) ---
    let score = 0;

    // 1. Hardware Sweet-Spot Utilization & Responsiveness (0 - 42 pts):
    // Balance model capability with actual interactive speed on THIS hardware.
    const utilRatio = evalResult.requiredMemoryGb / evalResult.usableMemoryGb;
    if (utilRatio >= 0.25 && utilRatio <= 0.78) {
      score += 22; // Ideal capability-to-headroom sweet spot
    } else if (utilRatio >= 0.14 && utilRatio < 0.25) {
      score += 15; // Compact & fast
    } else if (utilRatio > 0.78 && utilRatio <= 0.95) {
      score += 11; // Tight fit
    } else {
      score += 3; // Under-utilizes available memory (<14%)
    }

    if (evalResult.level === "instant") {
      score += 20;
    } else if (evalResult.level === "smooth") {
      score += 16;
    } else if (evalResult.estimatedTokPerSec !== null) {
      if (evalResult.estimatedTokPerSec >= 10) score += 8;
      else if (evalResult.estimatedTokPerSec >= 7) score += 0;
      else score -= 12; // Penalize sluggish <7 tok/s when smoother models exist
    }

    // 2. Lineage, Provenance & Specialization Match (0 - 36 pts):
    const candAuthorLower = candidateReport.author.toLowerCase();
    if (sameAuthor) {
      score += 14; // Official smaller sibling from the exact same lab/family!
    }
    if (TRUSTED_PRIMARY_ORGS.has(candAuthorLower) || downloads >= 250_000) {
      score += 10; // Proven primary lab or widely deployed production checkpoint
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

    // 3. Community Trust & Real-World Adoption (0 - 24 pts):
    const likeScore = Math.min(12, Math.log10(likes + 1) * 3.4);
    const dlScore = Math.min(10, Math.log10(downloads + 1) * 1.6);
    const trendBoost =
      meta.trendingScore && meta.trendingScore > 5
        ? Math.min(4, Math.log10(meta.trendingScore) * 2)
        : 0;
    score += likeScore + dlScore + trendBoost;

    // 4. Modernity / Recency (0 - 12 pts):
    const dateStr = meta.createdAt ?? meta.lastModified;
    if (dateStr) {
      const ageMonths =
        (nowMs - new Date(dateStr).getTime()) / (1000 * 60 * 60 * 24 * 30.4);
      if (ageMonths <= 12) score += 12;
      else if (ageMonths <= 24) score += 8;
      else if (ageMonths <= 36) score += 3;
      else score -= 8; // Penalize outdated pre-2024 architectures
    }

    // 5. Frictionless Access & Commercial Rights (-12 to +6 pts):
    if (meta.gated) {
      score -= 10; // Avoid sending user into a gated approval wall if an open model is just as good!
    }
    if (candidateReport.license.status === "allowed") {
      score += 5;
    }

    // Build crisp, human-specific explanation for WHY this alternative was chosen
    const whyParts: string[] = [];
    if (sameAuthor) {
      whyParts.push(`Smaller ${candidateReport.author} family model`);
    } else if (wantsCode && candSpecs.has("Code Generation & Debugging")) {
      whyParts.push("Top-rated coding model for this memory tier");
    } else {
      whyParts.push(
        `Strong ${candidateReport.hardware.parameterDisplay} ${candidateReport.taxonomy.taskLabel.toLowerCase()}`
      );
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
      whyBestForYou: `${whyParts[0]} — ${whyParts.slice(1).join(", ")}.`,
      score: Math.round(score * 10) / 10,
      rawScore: score,
    });
  }

  scored.sort((a, b) => b.rawScore - a.rawScore);

  // Diversify top 3 slightly so we don't return 3 near-identical checkpoints if variety exists
  const picked: SmartAlternativeMatch[] = [];
  const authorCounts = new Map<string, number>();

  for (const item of scored) {
    const count = authorCounts.get(item.author.toLowerCase()) ?? 0;
    if (count >= 2 && scored.length > 4) continue;
    authorCounts.set(item.author.toLowerCase(), count + 1);

    const { rawScore: _unused, ...cleanItem } = item;
    picked.push({
      ...cleanItem,
      isTopPick: picked.length === 0,
    });
    if (picked.length >= 3) break;
  }

  return picked;
}

/**
 * Fetches high-signal candidate pools from Hugging Face in parallel (same-author family,
 * trending, community-liked, and specialization-matched) and returns the top 3 models
 * proven to fit and perform well on the user's exact hardware.
 */
export async function findSmartHardwareAlternatives(
  req: SmartAlternativeRequest
): Promise<readonly SmartAlternativeMatch[]> {
  const pipeline =
    req.pipelineTag && req.pipelineTag !== "unknown"
      ? req.pipelineTag
      : "text-generation";

  const wantsCode = req.specializations.includes("Code Generation & Debugging");
  const wantsInstruct = req.tuningStatus === "instruct";

  const searchHint = wantsCode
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
