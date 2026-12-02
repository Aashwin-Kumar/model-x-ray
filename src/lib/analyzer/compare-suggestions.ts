import { isLegacyOrNoiseCandidate, looksLikeInstructCandidate } from "./discovery-engine";
import { analyzeHardware } from "./hardware-engine";
import { extractHostedInference, fetchHfModelList } from "./hf-client";
import { analyzeLicense } from "./license-engine";
import { analyzeTaxonomy } from "./taxonomy-engine";
import type { LicenseStatus, WorkloadFamily } from "./types";
import { resolveModelOrigin } from "../origin-engine";

export type CompareMatchAngle =
  | "Direct peer"
  | "Lighter alternative"
  | "Step-up option"
  | "Commercial-friendly"
  | "Hosted API ready";

export interface CompareSuggestionRequest {
  readonly anchorRepoId: string;
  readonly anchorAuthor: string;
  readonly pipelineTag: string;
  readonly workloadFamily: WorkloadFamily;
  readonly parameterBillions: number | null;
  readonly tuningStatus: "instruct" | "base" | "not-applicable";
  readonly specializations: readonly string[];
  readonly licenseStatus: LicenseStatus;
  readonly createdAt?: string | null;
  readonly excludeRepoIds: readonly string[];
  readonly usableMemoryGiB?: number | null;
  readonly deviceLabel?: string | null;
}

export interface CompareSuggestionItem {
  readonly repoId: string;
  readonly modelName: string;
  readonly author: string;
  readonly taskLabel: string;
  readonly parameterDisplay: string;
  readonly parameterBillions: number | null;
  readonly estimatedMemoryGb: number | null;
  readonly memoryPrecisionLabel: "Q4" | "BF16" | "FP16";
  readonly fitsUserHardware: boolean | null;
  readonly licenseName: string;
  readonly licenseStatus: LicenseStatus;
  readonly gated: boolean;
  readonly originBadge: string | null;
  readonly matchAngle: CompareMatchAngle;
  readonly whyCompare: string;
  readonly unverifiedNote: string | null;
  readonly score: number;
}

const ADAPTER_OR_MERGE_REGEX = /\b(lora|qlora|peft|adapter|gguf-imatrix)\b/i;

export function scoreCompareCandidate(params: {
  readonly anchorAuthor: string;
  readonly anchorParamsB: number | null;
  readonly anchorIsInstruct: boolean;
  readonly anchorSpecs: ReadonlySet<string>;
  readonly anchorLicenseStatus: LicenseStatus;
  readonly usableMemoryGiB: number | null;
  readonly candRepoId: string;
  readonly candAuthor: string;
  readonly candParamsB: number | null;
  readonly candIsInstruct: boolean;
  readonly candSpecs: readonly string[];
  readonly candRequiredGb: number | null;
  readonly candLicenseStatus: LicenseStatus;
  readonly candGated: boolean;
  readonly candHosted: boolean;
  readonly candDownloads: number;
  readonly candLikes: number;
}): {
  readonly score: number;
  readonly matchAngle: CompareMatchAngle;
  readonly fitsUserHardware: boolean | null;
} {
  let score = 0;
  let matchAngle: CompareMatchAngle = "Direct peer";

  // 1. Parameter / size-band similarity (log-ratio distance)
  if (
    params.anchorParamsB !== null &&
    params.anchorParamsB > 0 &&
    params.candParamsB !== null &&
    params.candParamsB > 0
  ) {
    const ratio = params.candParamsB / params.anchorParamsB;
    const logDist = Math.abs(Math.log2(ratio));
    if (logDist <= 1.0) {
      // Within 0.5x - 2x -> true direct peer
      score += 28;
      matchAngle = "Direct peer";
    } else if (ratio < 0.5 && ratio >= 0.2) {
      score += 20;
      matchAngle = "Lighter alternative";
    } else if (ratio > 2.0 && ratio <= 4.0) {
      score += 14;
      matchAngle = "Step-up option";
    } else {
      // Wildly mismatched size class (e.g. 70B next to 0.8B)
      score -= 14;
      matchAngle = ratio < 1 ? "Lighter alternative" : "Step-up option";
    }
  } else if (params.candParamsB === null) {
    // Penalize unverified size so verified models rank first
    score -= 8;
  }

  // 2. Instruct / base parity
  if (params.anchorIsInstruct === params.candIsInstruct) {
    score += 12;
  } else if (params.anchorIsInstruct && !params.candIsInstruct) {
    score -= 8;
  }

  // 3. Domain specialization overlap (O(k) via Set)
  let specOverlap = 0;
  for (const s of params.candSpecs) {
    if (params.anchorSpecs.has(s.toLowerCase())) specOverlap += 1;
  }
  score += Math.min(16, specOverlap * 8);

  // 4. Cross-publisher diversity (comparing different labs is higher signal)
  if (params.candAuthor.toLowerCase() !== params.anchorAuthor.toLowerCase()) {
    score += 10;
  }

  // 5. Hardware fit awareness (when user has a configured machine)
  let fitsUserHardware: boolean | null = null;
  if (params.usableMemoryGiB !== null && params.candRequiredGb !== null) {
    fitsUserHardware = params.candRequiredGb <= params.usableMemoryGiB;
    score += fitsUserHardware ? 16 : -6;
  }

  // 6. License & openness
  if (params.candLicenseStatus === "allowed") {
    score += 8;
    if (
      params.anchorLicenseStatus !== "allowed" &&
      matchAngle === "Direct peer"
    ) {
      matchAngle = "Commercial-friendly";
    }
  } else if (params.candLicenseStatus === "restricted") {
    score -= 6;
  }

  if (!params.candGated) {
    score += 4;
  } else {
    score -= 4;
  }

  if (params.candHosted && matchAngle === "Direct peer" && fitsUserHardware === false) {
    matchAngle = "Hosted API ready";
  }

  // 7. Community adoption signal (log-scaled so legacy giants don't swamp peers)
  score += Math.min(8, Math.log10(params.candLikes + 1) * 2.2);
  score += Math.min(6, Math.log10(params.candDownloads + 1) * 1.0);

  return { score, matchAngle, fitsUserHardware };
}

/**
 * Generates up to 4 high-relevance, evidence-grounded comparison suggestions
 * based on the shortlisted anchor model's task, size class, tuning parity,
 * specializations, license, and the user's hardware budget.
 */
export async function findCompareSuggestions(
  req: CompareSuggestionRequest
): Promise<readonly CompareSuggestionItem[]> {
  const pipeline =
    req.pipelineTag && req.pipelineTag !== "unknown"
      ? req.pipelineTag
      : undefined;
  if (!pipeline) return [];

  const [trendingRaw, downloadsRaw] = await Promise.all([
    fetchHfModelList({
      sort: "trendingScore",
      pipelineTag: pipeline,
      limit: 24,
    }),
    fetchHfModelList({
      sort: "downloads",
      pipelineTag: pipeline,
      limit: 24,
    }),
  ]);

  // O(1) exclusion set for already shortlisted models
  const excludeSet = new Set<string>(
    [req.anchorRepoId, ...req.excludeRepoIds].map((id) => id.trim().toLowerCase())
  );

  const merged = [];
  for (const cand of [...trendingRaw, ...downloadsRaw]) {
    const key = cand.id.toLowerCase();
    if (excludeSet.has(key)) continue;
    excludeSet.add(key);
    if (ADAPTER_OR_MERGE_REGEX.test(cand.id)) continue;
    if ((cand.tags ?? []).some((t) => ADAPTER_OR_MERGE_REGEX.test(t))) continue;
    merged.push(cand);
  }

  const isModernLlm = req.workloadFamily === "llm";
  const anchorIsInstruct =
    req.tuningStatus === "instruct" || looksLikeInstructCandidate(req.anchorRepoId);
  const anchorSpecs = new Set(req.specializations.map((s) => s.toLowerCase()));
  const usableGiB =
    typeof req.usableMemoryGiB === "number" && req.usableMemoryGiB > 0
      ? req.usableMemoryGiB
      : null;

  const scored: CompareSuggestionItem[] = [];

  for (const cand of merged) {
    if (isLegacyOrNoiseCandidate(cand.id, cand.createdAt ?? null, isModernLlm)) {
      continue;
    }

    const hw = analyzeHardware(cand.id, cand, null);
    const lic = analyzeLicense(cand);
    const tax = analyzeTaxonomy(cand.id, cand, null, hw.parameterBillions);
    const hosted = extractHostedInference(cand);
    const origin = resolveModelOrigin(cand.id, cand.cardData?.base_model ?? tax.baseModel);

    const usesFp16 = hw.memory?.defaultEvalPrecision === "FP16";
    const requiredGb = usesFp16
      ? hw.memory?.fp16Gb ?? null
      : hw.memory?.int4Gb ?? null;
    const precisionLabel: "Q4" | "BF16" | "FP16" = usesFp16
      ? hw.nativePrecision?.includes("BF16")
        ? "BF16"
        : "FP16"
      : "Q4";

    const [authorPart, modelPart] = cand.id.includes("/")
      ? [cand.id.split("/")[0]!, cand.id.split("/")[1]!]
      : [cand.author ?? "huggingface", cand.id];
    const author = cand.author ?? authorPart;
    const candIsInstruct =
      tax.tuningStatus === "instruct" ||
      looksLikeInstructCandidate(cand.id, cand.tags);

    const { score, matchAngle, fitsUserHardware } = scoreCompareCandidate({
      anchorAuthor: req.anchorAuthor,
      anchorParamsB: req.parameterBillions,
      anchorIsInstruct,
      anchorSpecs,
      anchorLicenseStatus: req.licenseStatus,
      usableMemoryGiB: usableGiB,
      candRepoId: cand.id,
      candAuthor: author,
      candParamsB: hw.parameterBillions,
      candIsInstruct,
      candSpecs: tax.specializations,
      candRequiredGb: requiredGb,
      candLicenseStatus: lic.status,
      candGated: Boolean(cand.gated),
      candHosted: hosted.available,
      candDownloads: cand.downloads ?? 0,
      candLikes: cand.likes ?? 0,
    });

    // Build honest, evidence-backed 1-sentence reason
    const reasonParts: string[] = [];
    if (hw.parameterDisplay !== "Unknown") {
      if (matchAngle === "Direct peer") {
        reasonParts.push(`Similar ${hw.parameterDisplay} size class from ${author}`);
      } else if (matchAngle === "Lighter alternative") {
        reasonParts.push(`Lighter ${hw.parameterDisplay} option from ${author}`);
      } else if (matchAngle === "Step-up option") {
        reasonParts.push(`Higher-capacity ${hw.parameterDisplay} step-up from ${author}`);
      } else {
        reasonParts.push(`${hw.parameterDisplay} ${tax.taskLabel.toLowerCase()} from ${author}`);
      }
    } else {
      reasonParts.push(`Active ${tax.taskLabel.toLowerCase()} from ${author}`);
    }

    if (fitsUserHardware === true && requiredGb !== null) {
      reasonParts.push(
        `fits your ${req.deviceLabel ? req.deviceLabel : "saved hardware"} (~${requiredGb} GB ${precisionLabel})`
      );
    } else if (requiredGb !== null) {
      reasonParts.push(`est. ~${requiredGb} GB (${precisionLabel})`);
    }

    if (lic.status === "allowed") {
      reasonParts.push(lic.displayName);
    } else if (lic.status === "restricted") {
      reasonParts.push("non-commercial license");
    }

    const unverifiedParts: string[] = [];
    if (hw.parameterDisplay === "Unknown") {
      unverifiedParts.push("Size unverified");
    }
    if (lic.status === "unknown") {
      unverifiedParts.push("License undeclared");
    }

    scored.push({
      repoId: cand.id,
      modelName: modelPart,
      author,
      taskLabel: tax.taskLabel,
      parameterDisplay: hw.parameterDisplay,
      parameterBillions: hw.parameterBillions,
      estimatedMemoryGb: requiredGb,
      memoryPrecisionLabel: precisionLabel,
      fitsUserHardware,
      licenseName: lic.displayName,
      licenseStatus: lic.status,
      gated: Boolean(cand.gated),
      originBadge: origin.displayBadge,
      matchAngle,
      whyCompare: `${reasonParts.join(" · ")}.`,
      unverifiedNote:
        unverifiedParts.length > 0 ? unverifiedParts.join(" · ") : null,
      score,
    });
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, 4);
}
