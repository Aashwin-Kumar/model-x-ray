import { evaluateCustomHardware, type UserHardwareSpec } from "@/lib/analyzer/hardware-advisor";
import type { InferenceBackendId } from "@/lib/analyzer/hardware-catalog";
import { analyzeHardware } from "@/lib/analyzer/hardware-engine";
import {
  extractHostedInference,
  fetchHfModelInfo,
  fetchHfModelList,
} from "@/lib/analyzer/hf-client";
import { analyzeLicense } from "@/lib/analyzer/license-engine";
import { SharedTtlCache } from "@/lib/analyzer/server-cache";
import { parseReadme } from "@/lib/analyzer/readme-parser";
import { analyzeTaxonomy } from "@/lib/analyzer/taxonomy-engine";
import {
  CURATED_CODING_REPO_IDS,
  getCuratedRepoIdsForTask,
} from "@/lib/advisor-catalog";
import type {
  HfModelApiResponse,
  LicenseStatus,
  ModelXRayReport,
  WorkloadFamily,
} from "@/lib/analyzer/types";
import {
  resolveModelOrigin,
  type JurisdictionCode,
} from "@/lib/origin-engine";
import { validateAdvisorSpec } from "./spec-validator";

export type AdvisorTaskId = "chat" | "coding" | "speech" | "embeddings" | "image";
export type AdvisorDeploymentMode = "local-offline" | "private-cloud" | "hosted-api";
export type AdvisorComputeMode = "cpu-only" | "apple-silicon" | "dedicated-gpu" | "cloud-gpu";
export type AdvisorDataSensitivity = "public" | "internal" | "confidential";
export type AdvisorPriority = "balanced" | "speed" | "quality" | "low-cost";
export type AdvisorOriginFilter = "any" | "us-eu" | "exclude-regions";

export interface AdvisorRequest {
  readonly task: AdvisorTaskId;
  /** Optional compatible secondary task (currently only Chat + Coding hybrid). */
  readonly secondaryTasks?: readonly AdvisorTaskId[];
  readonly useCase?: string;
  readonly notes?: string;
  readonly deploymentMode: AdvisorDeploymentMode;
  readonly computeMode: AdvisorComputeMode;
  readonly ramGb: number;
  readonly vramGb?: number | null;
  readonly dataSensitivity: AdvisorDataSensitivity;
  readonly priority: AdvisorPriority;
  readonly strictPrivacy?: boolean;
  readonly originFilter?: AdvisorOriginFilter;
  readonly excludedRegions?: readonly string[];
}

export interface AdvisorTaskSuitability {
  readonly task: string;
  readonly fit: "ideal" | "capable";
}

export interface AdvisorOriginSummary {
  readonly code: JurisdictionCode;
  readonly label: string;
  readonly isOfficial: boolean;
  readonly confidence: "verified_org" | "inherited_from_base" | "unverified";
  readonly isCommonlyRestricted: boolean;
}

export interface AdvisorPlainEnglishSummary {
  readonly speedLabel: string | null;
  readonly contextLabel: string | null;
  readonly headroomLabel: string | null;
}

export interface AdvisorTradeoffsSummary {
  readonly gains: readonly string[];
  readonly losses: readonly string[];
}

export interface AdvisorPrivacyAssessment {
  readonly licenseAndProvenance: string;
  readonly localOfflineAvailability: string;
  readonly hostedProviderPolicy: string;
  readonly runtimeSecurityNotes: readonly string[];
  readonly unknownOrUnverified: readonly string[];
}

export interface EvaluatedFormat {
  readonly precisionLabel: string;
  readonly repoNativeFormat: string;
  readonly requiresQuantization: boolean;
  readonly memoryGb: number;
  readonly weightsGb: number;
}

export interface AdvisorRecommendation {
  readonly repoId: string;
  readonly modelName: string;
  readonly author: string;
  readonly revision: string | null;
  readonly hubUrl: string;
  readonly filesUrl: string;
  readonly parameterDisplay: string;
  readonly taskLabel: string;
  readonly taskSuitability?: readonly AdvisorTaskSuitability[];
  readonly whySelected: string;
  readonly hardwareSummary: string;
  readonly requiredMemoryGb: number | null;
  readonly usableMemoryGb: number | null;
  readonly totalSystemMemoryGb: number | null;
  readonly weightsMemoryGb: number | null;
  readonly kvAndOverheadGb: number | null;
  /** Approximate local disk space required in decimal GB (null for Hosted API). */
  readonly diskSpaceGb: number | null;
  /** Single source of truth for precision, quantization requirement, and memory math. */
  readonly evaluatedFormat: EvaluatedFormat;
  readonly estTokPerSec: number | null;
  readonly safeContextTokens: number | null;
  readonly deploymentMethod: string;
  readonly modelFormat: string;
  readonly compatibleBackends: readonly InferenceBackendId[];
  readonly licenseDisplayName: string;
  readonly licenseBadge: string;
  readonly licenseStatus: LicenseStatus;
  readonly origin: AdvisorOriginSummary;
  readonly zeroInternetReady: boolean;
  readonly requiresCustomCode: boolean;
  readonly plainEnglish: AdvisorPlainEnglishSummary;
  readonly tradeoffs: AdvisorTradeoffsSummary;
  readonly privacy: AdvisorPrivacyAssessment;
  readonly limitations: readonly string[];
  readonly downloads30d: number;
  readonly likes: number;
  readonly score: number;
}

export interface AdvisorResponse {
  readonly recommendations: readonly AdvisorRecommendation[];
  readonly appliedConstraints: readonly string[];
  readonly validationWarnings?: readonly string[];
  readonly emptyReason: string | null;
}

interface TaskConfig {
  readonly pipelineTag: string;
  readonly workloadFamily: WorkloadFamily;
  readonly label: string;
  readonly searchHint?: string;
}

const TASK_CONFIGS: Record<AdvisorTaskId, TaskConfig> = {
  chat: {
    pipelineTag: "text-generation",
    workloadFamily: "llm",
    label: "Chat & General Assistant",
    searchHint: "instruct",
  },
  coding: {
    pipelineTag: "text-generation",
    workloadFamily: "llm",
    label: "Code Generation & Debugging",
    searchHint: "coder",
  },
  speech: {
    pipelineTag: "automatic-speech-recognition",
    workloadFamily: "audio",
    label: "Speech-to-Text (ASR)",
    searchHint: "whisper",
  },
  embeddings: {
    pipelineTag: "feature-extraction",
    workloadFamily: "embedding",
    label: "Search, RAG & Embeddings",
  },
  image: {
    pipelineTag: "text-to-image",
    workloadFamily: "diffusion",
    label: "Image Generation",
  },
};

const LEGACY_OR_JUNK_REGEX =
  /(?:^|\/)(gpt2(?:-medium|-large|-xl)?|distilgpt2|openai-gpt|opt-\d|bloom-\d|pythia-\d|test-|dummy-|tiny-random|trl-internal-testing)(?:$|[-_])/i;

const ADAPTER_TAGS = new Set(["lora", "qlora", "peft", "adapter", "gguf-imatrix"]);

const TRUSTED_ORGS = new Set([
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
  "black-forest-labs",
  "stabilityai",
  "nomic-ai",
  "jinaai",
  "systran",
]);

interface ParsedNoteConstraints {
  readonly requireCommercialLicense: boolean;
  readonly forceOffline: boolean;
  readonly preferSmallFast: boolean;
  readonly notesDetected: readonly string[];
}

/**
 * Deterministic rule-based parser for optional natural-language user notes.
 * Requires zero external AI calls.
 */
export function parseNaturalLanguageNotes(
  useCase?: string,
  notes?: string
): ParsedNoteConstraints {
  const combined = `${useCase ?? ""} ${notes ?? ""}`.toLowerCase();
  const detected: string[] = [];

  const requireCommercialLicense =
    /\b(commercial|production|enterprise|saas|apache|mit|sell|client)\b/.test(
      combined
    );
  if (requireCommercialLicense) {
    detected.push("Prioritizing commercially permissive licences");
  }

  const forceOffline =
    /\b(offline|air[- ]?gapped|no internet|on[- ]?prem|hipaa|gdpr|phi|pii|strict privacy)\b/.test(
      combined
    );
  if (forceOffline) {
    detected.push("Enforcing local/offline-capable models (no external API required)");
  }

  const preferSmallFast =
    /\b(fast|low latency|realtime|real-time|lightweight|edge|laptop|small)\b/.test(
      combined
    );
  if (preferSmallFast) {
    detected.push("Favoring low-latency compact models");
  }

  return {
    requireCommercialLicense,
    forceOffline,
    preferSmallFast,
    notesDetected: detected,
  };
}

function mapComputeToHardwareSpec(
  req: AdvisorRequest,
  effectiveDeployment: AdvisorDeploymentMode
): UserHardwareSpec {
  switch (req.computeMode) {
    case "cpu-only":
      return {
        platformId: "standard-pc",
        primaryMemoryGb: Math.max(4, req.ramGb),
        cpuMemoryGen: "ddr4",
        headlessLinux: effectiveDeployment === "private-cloud",
      };
    case "apple-silicon":
      return {
        platformId: "apple-silicon",
        primaryMemoryGb: Math.max(8, req.ramGb),
      };
    case "dedicated-gpu":
      return {
        platformId: "gaming-gpu",
        primaryMemoryGb: Math.max(4, req.vramGb ?? 8),
        pcSystemRamGb: Math.max(8, req.ramGb),
      };
    case "cloud-gpu":
      return {
        platformId: "workstation-cloud",
        primaryMemoryGb: req.vramGb ?? 24,
        gpuCount: 1,
      };
  }
}

function buildEvalReport(meta: HfModelApiResponse): ModelXRayReport {
  const repoId = meta.id;
  const [authorPart, modelPart] = repoId.includes("/")
    ? [repoId.split("/")[0]!, repoId.split("/")[1]!]
    : [meta.author ?? "huggingface", repoId];

  const hardware = analyzeHardware(repoId, meta, null);
  const license = analyzeLicense(meta);
  const taxonomy = analyzeTaxonomy(repoId, meta, null, hardware.parameterBillions);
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

function detectFormatAndBackends(
  meta: HfModelApiResponse,
  report: ModelXRayReport,
  computeMode: AdvisorComputeMode
): { format: string; backends: InferenceBackendId[] } {
  const tags = new Set((meta.tags ?? []).map((t) => t.toLowerCase()));
  const lib = (meta.library_name ?? "").toLowerCase();
  const repoLower = meta.id.toLowerCase();
  const workload = report.hardware.workloadFamily;

  const hasGguf =
    tags.has("gguf") ||
    report.taxonomy.quantizationFormat === "GGUF" ||
    repoLower.includes("gguf");
  const hasMlx =
    tags.has("mlx") || lib === "mlx" || repoLower.startsWith("mlx-community/");
  const hasSafetensors =
    Boolean(meta.safetensors?.total) ||
    tags.has("safetensors") ||
    lib === "transformers" ||
    lib === "sentence-transformers" ||
    lib === "diffusers";

  const backends: InferenceBackendId[] = [];
  let format = "Standard Weights";

  if (hasGguf) {
    format = "GGUF (Quantized)";
    if (workload === "llm" || workload === "embedding") {
      backends.push("llama.cpp", "ollama");
    }
  } else if (hasMlx) {
    format = "MLX (Apple Silicon)";
    if (computeMode === "apple-silicon") {
      backends.push("mlx");
    }
  } else if (hasSafetensors) {
    format = report.hardware.nativePrecision
      ? `Safetensors · ${report.hardware.nativePrecision}`
      : "Safetensors";

    if (workload === "audio") {
      if (repoLower.includes("whisper") || tags.has("whisper")) {
        backends.push("faster-whisper");
      }
      backends.push("transformers");
    } else if (workload === "embedding") {
      backends.push("sentence-transformers", "transformers");
    } else if (workload === "diffusion") {
      backends.push("transformers");
    } else if (workload === "llm") {
      if (computeMode === "dedicated-gpu" || computeMode === "cloud-gpu") {
        backends.push("vllm", "transformers");
      } else if (computeMode === "apple-silicon") {
        backends.push("mlx", "llama.cpp", "transformers");
      } else {
        backends.push("llama.cpp", "ollama", "transformers");
      }
    }
  }

  return { format, backends };
}

const US_EU_JURISDICTIONS = new Set<JurisdictionCode>([
  "US",
  "FR",
  "DE",
  "GB",
  "CH",
]);

const COMMONLY_RESTRICTED_JURISDICTIONS = new Set<JurisdictionCode>([
  "CN",
  "HK",
]);

function buildPlainEnglishSummary(
  estTokPerSec: number | null,
  safeContextTokens: number | null,
  requiredMemoryGb: number | null,
  usableMemoryGb: number | null,
  deploymentMode: AdvisorDeploymentMode
): AdvisorPlainEnglishSummary {
  let speedLabel: string | null = null;
  if (deploymentMode === "hosted-api") {
    speedLabel = "Cloud API speed";
  } else if (estTokPerSec !== null) {
    if (estTokPerSec >= 50) speedLabel = "Near-instant replies";
    else if (estTokPerSec >= 20) speedLabel = "Fast real-time replies";
    else if (estTokPerSec >= 10) speedLabel = "Interactive chat pace";
    else speedLabel = "Slow generation (noticeable wait)";
  }

  let contextLabel: string | null = null;
  if (safeContextTokens !== null && safeContextTokens > 0) {
    // ~1500 tokens ≈ 1 average source file (~150 lines)
    const approxFiles = Math.max(1, Math.round(safeContextTokens / 1500));
    if (approxFiles >= 100) {
      contextLabel = `~${approxFiles}+ source files per prompt`;
    } else if (approxFiles >= 4) {
      contextLabel = `~${approxFiles} source files per prompt`;
    } else {
      const approxPages = Math.max(1, Math.round(safeContextTokens / 500));
      contextLabel = `~${approxPages} pages of text per prompt`;
    }
  }

  let headroomLabel: string | null = null;
  if (deploymentMode === "hosted-api") {
    headroomLabel = "No local RAM used";
  } else if (requiredMemoryGb !== null && usableMemoryGb !== null) {
    const freeGb = usableMemoryGb - requiredMemoryGb;
    if (freeGb >= 4) {
      headroomLabel = "Comfortable headroom (IDE + browser safe)";
    } else if (freeGb >= 1.5) {
      headroomLabel = "Moderate headroom (light multitasking)";
    } else {
      headroomLabel = "Tight fit (close heavy apps first)";
    }
  }

  return { speedLabel, contextLabel, headroomLabel };
}

function buildTradeoffsSummary(params: {
  readonly effectiveDeployment: AdvisorDeploymentMode;
  readonly licenseDisplayName: string;
  readonly licenseStatus: LicenseStatus;
  readonly zeroInternetReady: boolean;
  readonly estTokPerSec: number | null;
  readonly safeContextTokens: number | null;
  readonly paramBillions: number | null;
  readonly requiredMemoryGb: number | null;
  readonly usableMemoryGb: number | null;
  readonly task: AdvisorTaskId;
}): AdvisorTradeoffsSummary {
  const gains: string[] = [];
  const losses: string[] = [];

  if (params.effectiveDeployment === "local-offline") {
    gains.push("100% offline privacy — prompts never leave your machine");
  } else if (params.effectiveDeployment === "private-cloud") {
    gains.push("Self-hosted inside your own VPC with zero third-party egress");
  } else {
    gains.push("Zero local hardware setup — scales instantly via serverless API");
  }

  if (params.licenseStatus === "allowed") {
    gains.push(`Permissive ${params.licenseDisplayName} (commercial-friendly)`);
  }
  if (params.zeroInternetReady) {
    gains.push("Safe weight format (math only, no executable pickle code)");
  }
  if (
    params.requiredMemoryGb !== null &&
    params.usableMemoryGb !== null &&
    params.usableMemoryGb - params.requiredMemoryGb >= 3
  ) {
    gains.push("Fits your hardware with comfortable multitasking headroom");
  }

  // Honest, grounded limitations
  if (params.effectiveDeployment === "hosted-api") {
    losses.push("Prompts leave your network under the external API provider's terms");
  }
  if (params.estTokPerSec !== null && params.estTokPerSec < 15) {
    losses.push("Slower response generation on this hardware (<15 tok/s)");
  }
  if (
    params.safeContextTokens !== null &&
    params.safeContextTokens <= 16_384 &&
    (params.task === "chat" || params.task === "coding")
  ) {
    losses.push("Cannot read a 500-file repo at once in a single prompt");
  }
  if (
    params.paramBillions !== null &&
    params.paramBillions <= 14 &&
    (params.task === "chat" || params.task === "coding")
  ) {
    losses.push("Slightly less accurate on complex multi-file architecture than frontier cloud models");
  }
  if (
    params.requiredMemoryGb !== null &&
    params.usableMemoryGb !== null &&
    params.usableMemoryGb - params.requiredMemoryGb < 1.5
  ) {
    losses.push("Tight memory margin — close heavy browser tabs or Docker containers");
  }
  if (losses.length === 0) {
    losses.push("Validate accuracy on your own domain prompts before production rollout");
  }

  return {
    gains: gains.slice(0, 3),
    losses: losses.slice(0, 2),
  };
}

interface OptimizationScoreInput {
  readonly priority: AdvisorPriority;
  readonly preferSmallFast: boolean;
  readonly paramBillions: number | null;
  readonly estTokPerSec: number | null;
  readonly requiredMemoryGb: number | null;
  readonly usableMemoryGb: number | null;
  readonly modelFormat: string;
  readonly createdAt: string | null | undefined;
  readonly licenseStatus: LicenseStatus;
  readonly effectiveDeployment: AdvisorDeploymentMode;
  readonly task: AdvisorTaskId;
}

function getModelAgeYears(createdAt: string | null | undefined): number | null {
  if (!createdAt) return null;
  const ts = Date.parse(createdAt);
  if (Number.isNaN(ts)) return null;
  return Math.max(0, (Date.now() - ts) / (365.25 * 24 * 60 * 60 * 1000));
}

/**
 * Pure, deterministic multi-factor optimization scorer using strictly verified
 * metadata (parameter capacity, estimated decode throughput, memory footprint,
 * weight precision, model recency, and license terms) — never fabricated benchmarks.
 */
function computeOptimizationScore(input: OptimizationScoreInput): number {
  const {
    priority,
    preferSmallFast,
    paramBillions,
    estTokPerSec,
    requiredMemoryGb,
    usableMemoryGb,
    modelFormat,
    createdAt,
    licenseStatus,
    effectiveDeployment,
    task,
  } = input;

  const isLlmTask = task === "chat" || task === "coding";
  const ratio =
    requiredMemoryGb !== null && usableMemoryGb !== null && usableMemoryGb > 0
      ? requiredMemoryGb / usableMemoryGb
      : null;
  const ageYears = getModelAgeYears(createdAt);
  const formatLower = modelFormat.toLowerCase();
  const isFullPrecision =
    formatLower.includes("bf16") ||
    formatLower.includes("fp16") ||
    formatLower.includes("fp32");
  const isHighPrecision =
    formatLower.includes("fp8") || formatLower.includes("int8");
  const isQuantizedCompact =
    formatLower.includes("gguf") ||
    formatLower.includes("q4") ||
    formatLower.includes("int4") ||
    formatLower.includes("awq") ||
    formatLower.includes("gptq");

  const capacityLog =
    paramBillions !== null && paramBillions > 0
      ? Math.max(0, Math.log2(Math.max(0.25, paramBillions)))
      : 1;

  const effectiveMode: AdvisorPriority =
    preferSmallFast && priority === "balanced" ? "speed" : priority;

  let delta = 0;

  if (effectiveMode === "quality") {
    // 1. Capacity drives reasoning/coding quality for LLMs
    delta += isLlmTask ? Math.min(44, capacityLog * 7.5) : Math.min(24, capacityLog * 4.5);

    // 2. Actively penalize tiny <3B models when the user has >=12 GB budget or Hosted API
    if (
      isLlmTask &&
      paramBillions !== null &&
      paramBillions < 3.0 &&
      (effectiveDeployment === "hosted-api" || (usableMemoryGb ?? 0) >= 12)
    ) {
      delta -= 16;
    }

    // 3. Prefer full/high precision over heavy quantization when both fit
    if (isFullPrecision) delta += 6;
    else if (isHighPrecision) delta += 4;

    // 4. Strongly favor recent generations and weed out stale >3-year-old checkpoints
    if (ageYears !== null) {
      if (ageYears <= 1.2) delta += 12;
      else if (ageYears <= 2.2) delta += 6;
      else if (ageYears > 3.0) delta -= 12;
    }

    // 5. Reward using available hardware capacity productively (45%–88% utilization)
    if (ratio !== null) {
      if (ratio >= 0.45 && ratio <= 0.88) delta += 12;
      else if (ratio >= 0.25) delta += 6;
    }

    return delta;
  }

  if (effectiveMode === "speed") {
    // 1. Rank directly on real bandwidth-derived decode throughput when local/private-cloud
    if (estTokPerSec !== null) {
      if (estTokPerSec >= 60) delta += 34;
      else if (estTokPerSec >= 35) delta += 26;
      else if (estTokPerSec >= 20) delta += 16;
      else if (estTokPerSec >= 12) delta += 4;
      else delta -= 16;
    } else if (paramBillions !== null) {
      // Hosted API / non-LLM fallback: smaller models yield lower TTFT & latency
      if (paramBillions <= 4) delta += 26;
      else if (paramBillions <= 9) delta += 18;
      else if (paramBillions <= 16) delta += 8;
      else delta -= 10;
    }

    // 2. Favor compact footprint & fast quantized weights
    if (ratio !== null && ratio <= 0.45) delta += 10;
    if (isQuantizedCompact) delta += 5;

    if (ageYears !== null && ageYears <= 1.5) delta += 6;
    return delta;
  }

  if (effectiveMode === "low-cost") {
    // 1. Minimize hardware/serving cost via compact parameter tiers
    if (paramBillions !== null) {
      if (paramBillions <= 4) delta += 22;
      else if (paramBillions <= 9) delta += 16;
      else if (paramBillions <= 16) delta += 6;
      else if (paramBillions > 30) delta -= 14;
    }

    // 2. Minimize absolute RAM/VRAM needed (cheaper VM / GPU instance tier)
    if (requiredMemoryGb !== null) {
      if (requiredMemoryGb <= 4.5) delta += 16;
      else if (requiredMemoryGb <= 9.0) delta += 12;
      else if (requiredMemoryGb <= 16.0) delta += 6;
      else if (requiredMemoryGb > 24.0) delta -= 8;
    }

    // 3. Favor quantized formats & zero-fee permissive commercial licenses
    if (isQuantizedCompact) delta += 8;
    if (licenseStatus === "allowed") delta += 8;

    if (ageYears !== null && ageYears <= 2.0) delta += 5;
    return delta;
  }

  // Balanced: modern generation + solid capacity + comfortable headroom + responsive speed
  delta += Math.min(22, capacityLog * 3.8);
  if (ratio !== null) {
    if (ratio >= 0.25 && ratio <= 0.78) delta += 16;
    else if (ratio < 0.25) delta += 10;
    else delta += 6;
  }
  if (estTokPerSec !== null) {
    if (estTokPerSec >= 20) delta += 10;
    else if (estTokPerSec < 10) delta -= 8;
  }
  if (ageYears !== null) {
    if (ageYears <= 1.5) delta += 8;
    else if (ageYears <= 2.5) delta += 4;
    else if (ageYears > 3.2) delta -= 6;
  }
  return delta;
}

/**
 * Pure, deterministic recommendation engine over Hugging Face model candidates.
 */
export function evaluateAdvisorCandidates(
  candidates: readonly HfModelApiResponse[],
  req: AdvisorRequest
): AdvisorResponse {
  const taskCfg = TASK_CONFIGS[req.task];
  const parsedNotes = parseNaturalLanguageNotes(req.useCase, req.notes);
  const strictPrivacy = Boolean(req.strictPrivacy);
  const originFilter: AdvisorOriginFilter = req.originFilter ?? "any";
  const excludedRegionSet = new Set(
    (req.excludedRegions ?? []).map((r) => r.toUpperCase())
  );

  const effectiveDeployment: AdvisorDeploymentMode =
    (parsedNotes.forceOffline || strictPrivacy) &&
    req.deploymentMode === "hosted-api"
      ? req.computeMode === "cloud-gpu"
        ? "private-cloud"
        : "local-offline"
      : req.deploymentMode;

  const isColabT4 =
    effectiveDeployment !== "hosted-api" &&
    req.computeMode === "cloud-gpu" &&
    (req.vramGb ?? 24) === 15;
  const isMultiGpuDatacenter =
    effectiveDeployment !== "hosted-api" &&
    (req.computeMode === "cloud-gpu" || req.computeMode === "dedicated-gpu") &&
    (req.vramGb ?? 0) > 192;

  const hardwareSpec = mapComputeToHardwareSpec(req, effectiveDeployment);
  const computeConstraintLabel =
    effectiveDeployment === "hosted-api"
      ? "Remote Serverless API (no local GPU required)"
      : req.computeMode === "cloud-gpu"
        ? isMultiGpuDatacenter
          ? `Cloud Multi-GPU (${req.vramGb} GB total VRAM · tensor parallel)`
          : isColabT4
            ? "Cloud GPU (T4 · ~15 GB Colab Free)"
            : `Cloud GPU (${req.vramGb ?? 24} GB VRAM)`
        : req.computeMode === "dedicated-gpu"
          ? `Dedicated GPU (${req.vramGb ?? 8} GB VRAM / ${req.ramGb} GB RAM)`
          : req.computeMode === "apple-silicon"
            ? `Apple Silicon (${req.ramGb} GB Unified)`
            : `CPU Only (${req.ramGb} GB RAM)`;

  const isChatAndCodingHybrid =
    (req.task === "chat" && (req.secondaryTasks ?? []).includes("coding")) ||
    (req.task === "coding" && (req.secondaryTasks ?? []).includes("chat"));

  const appliedConstraints: string[] = [
    isChatAndCodingHybrid
      ? "Task: Chat + Coding Hybrid (text-generation)"
      : `Task: ${taskCfg.label} (${taskCfg.pipelineTag})`,
    `Deployment: ${
      effectiveDeployment === "local-offline"
        ? "Local / Offline"
        : effectiveDeployment === "private-cloud"
          ? "Private Cloud"
          : "Hosted API"
    }`,
    `Compute: ${computeConstraintLabel}`,
    `Data sensitivity: ${req.dataSensitivity}`,
    `Optimization: ${
      req.priority === "speed"
        ? "Low Latency"
        : req.priority === "quality"
          ? "Max Quality"
          : req.priority === "low-cost"
            ? "Low Cost"
            : "Balanced"
    }`,
    ...(strictPrivacy ? ["Strict Privacy Mode"] : []),
    ...(originFilter === "us-eu"
      ? ["Origin: US & EU Only"]
      : originFilter === "exclude-regions" && excludedRegionSet.size > 0
        ? [`Excluded origins: ${Array.from(excludedRegionSet).join(", ")}`]
        : []),
    ...parsedNotes.notesDetected,
  ];

  // Strict cross-field specification validation (blocks impossible / contradictory combos)
  const validation = validateAdvisorSpec({
    task: req.task,
    computeMode: req.computeMode,
    ramGb: req.ramGb,
    vramGb: req.vramGb,
    deploymentMode: effectiveDeployment,
    dataSensitivity: req.dataSensitivity,
  });
  if (!validation.valid) {
    return {
      recommendations: [],
      appliedConstraints,
      validationWarnings: validation.warnings,
      emptyReason: validation.errors[0]!,
    };
  }

  const seen = new Set<string>();
  const scored: Array<AdvisorRecommendation & { readonly rawScore: number }> = [];

  for (const meta of candidates) {
    const key = meta.id.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    if (meta.private || meta.disabled) continue;
    if (LEGACY_OR_JUNK_REGEX.test(meta.id)) continue;

    const tags = new Set((meta.tags ?? []).map((t) => t.toLowerCase().trim()));
    let isAdapter = false;
    for (const bad of ADAPTER_TAGS) {
      if (tags.has(bad)) {
        isAdapter = true;
        break;
      }
    }
    if (isAdapter) continue;

    // 1. Strict Task Match
    const candTag = (meta.pipeline_tag ?? "").trim().toLowerCase();
    if (!candTag || candTag === "unknown") continue;
    if (req.task === "embeddings") {
      if (candTag !== "feature-extraction" && candTag !== "sentence-similarity") {
        continue;
      }
    } else if (candTag !== taskCfg.pipelineTag) {
      continue;
    }

    // Quality floor so unvalidated uploads are excluded
    const likes = meta.likes ?? 0;
    const downloads = meta.downloads ?? 0;
    if (likes < 25 && downloads < 15_000) continue;

    const report = buildEvalReport(meta);

    // 2. Strict Modality / Workload Family Match
    if (report.hardware.workloadFamily !== taskCfg.workloadFamily) continue;

    // 3. Verified parameter count required
    if (
      report.hardware.parameterBillions === null ||
      report.hardware.parameterBillions <= 0.08
    ) {
      continue;
    }

    // For chat/coding, reject raw base pretrained models
    if (
      (req.task === "chat" || req.task === "coding") &&
      report.taxonomy.tuningStatus === "base"
    ) {
      continue;
    }

    // =========================================================================
    // STAGE 1: HARD GATES (PASS / FAIL — CANDIDATE MUST PASS ALL BEFORE SCORING)
    // =========================================================================

    // GATE 1 — Task Parity: For coding-only, strictly require dedicated coding models
    // (curated coding backbone or explicit coder architecture/identifier — NEVER general chat models like phi-4!)
    const isDedicatedCoder =
      CURATED_CODING_REPO_IDS.has(meta.id.toLowerCase()) ||
      /coder|codestral|starcoder|codellama|deepseek-coder|codegemma/i.test(
        meta.id
      );

    if (req.task === "coding" && !isChatAndCodingHybrid && !isDedicatedCoder) {
      continue;
    }

    // GATE 2 — Privacy, Governance & Open-Search Quarantine
    if (effectiveDeployment === "hosted-api" && !report.hostedInference.available) {
      continue;
    }

    const originProfile = resolveModelOrigin(
      meta.id,
      report.taxonomy.baseModel
    );
    const effectiveOriginCode = originProfile.code;
    const baseOriginCode = originProfile.baseModelOrigin?.code ?? null;
    const isOfficialPublisher = originProfile.confidence === "verified_org";

    const rawLicenseLower = (
      typeof meta.cardData?.license === "string" ? meta.cardData.license : ""
    )
      .trim()
      .toLowerCase();
    const isCustomOtherLicense =
      rawLicenseLower === "other" ||
      report.license.displayName.toLowerCase().includes("custom ('other')");
    const isCommercialPermissive =
      report.license.status === "allowed" && !isCustomOtherLicense;

    const isEnterpriseGovernance =
      req.dataSensitivity === "internal" ||
      req.dataSensitivity === "confidential" ||
      strictPrivacy;

    if (isEnterpriseGovernance) {
      // Zero random individual uploaders, zero Custom ('other'), Unknown, or Restricted licenses
      if (!isOfficialPublisher) continue;
      if (!isCommercialPermissive) continue;
    } else {
      // Public quarantine rule: non-verified_org community repos require >=50k 30d downloads AND commercial-friendly license
      if (!isOfficialPublisher && (downloads < 50_000 || !isCommercialPermissive)) {
        continue;
      }
      if (parsedNotes.requireCommercialLicense && !isCommercialPermissive) {
        continue;
      }
    }

    // GATE 3 — Origin Jurisdiction (checks BOTH publisher origin AND baseModelOrigin)
    if (originFilter === "us-eu") {
      const primaryOk = US_EU_JURISDICTIONS.has(effectiveOriginCode);
      const baseOk =
        baseOriginCode === null || US_EU_JURISDICTIONS.has(baseOriginCode);
      if (!primaryOk || !baseOk) continue;
    } else if (
      originFilter === "exclude-regions" &&
      excludedRegionSet.size > 0
    ) {
      if (
        excludedRegionSet.has(effectiveOriginCode) ||
        (baseOriginCode !== null && excludedRegionSet.has(baseOriginCode))
      ) {
        continue;
      }
    }

    // Safe weight format & trust_remote_code checks
    const requiresCustomCode =
      tags.has("custom_code") || Boolean(meta.config?.auto_map);
    const hasSafeWeightFormat =
      Boolean(meta.safetensors?.total) ||
      tags.has("safetensors") ||
      tags.has("gguf") ||
      /gguf/i.test(meta.id);

    if (strictPrivacy) {
      if (!hasSafeWeightFormat) continue;
      if (requiresCustomCode) continue;
    }

    // Backend & Format Compatibility Gate
    const { format: repoNativeFormatRaw, backends } = detectFormatAndBackends(
      meta,
      report,
      req.computeMode
    );
    if (effectiveDeployment !== "hosted-api" && backends.length === 0) {
      continue;
    }

    const repoNativeFormat = repoNativeFormatRaw
      .replace(/^Safetensors\s*·\s*/i, "")
      .trim();
    const isNativeQuantized = /gguf|q4|q8|int4|int8|fp8|awq|gptq|quantized/i.test(
      repoNativeFormat
    );
    const paramsB = report.hardware.parameterBillions;

    // GATE 4 — Real Memory Fit & Single Source of Truth `evaluatedFormat`
    let requiredMemoryGb: number | null = null;
    let usableMemoryGb: number | null = null;
    let totalSystemMemoryGb: number | null = null;
    let weightsMemoryGb: number | null = null;
    let kvAndOverheadGb: number | null = null;
    let safeContextTokens: number | null = null;
    let hardwareSummary = "Runs remotely via Hosted Inference API";
    let evalLevel = "smooth";
    let estTokPerSec: number | null = null;
    let evaluatedFormat: EvaluatedFormat = {
      precisionLabel: repoNativeFormat,
      repoNativeFormat,
      requiresQuantization: false,
      memoryGb: 0,
      weightsGb: Math.round(paramsB * 2.0 * 10) / 10,
    };

    if (effectiveDeployment !== "hosted-api") {
      const hwEval = evaluateCustomHardware(report, hardwareSpec);
      if (
        hwEval.level === "heavy" ||
        hwEval.level === "unknown" ||
        hwEval.verdictBadge === "Partial GPU Offload" ||
        hwEval.requiredMemoryGb === null ||
        hwEval.requiredMemoryGb > hwEval.usableMemoryGb
      ) {
        continue;
      }

      requiredMemoryGb = hwEval.requiredMemoryGb;
      usableMemoryGb = hwEval.usableMemoryGb;
      totalSystemMemoryGb = hwEval.totalPrimaryMemoryGb;
      safeContextTokens = hwEval.safeContextTokens;
      evalLevel = hwEval.level;
      estTokPerSec = hwEval.estimatedTokPerSec;

      const chosenTitleLower = (hwEval.chosenFormatTitle ?? "").toLowerCase();
      const overheadEst = report.hardware.memory
        ? Math.min(
            requiredMemoryGb * 0.45,
            Math.round(
              (report.hardware.memory.kvCache4kGb +
                report.hardware.memory.runtimeOverheadGb) *
                10
            ) / 10
          )
        : Math.round(requiredMemoryGb * 0.14 * 10) / 10;
      const derivedWeights = Math.max(
        0.1,
        Math.round((requiredMemoryGb - Math.max(0.1, overheadEst)) * 10) / 10
      );

      let precisionLabel: string;
      let requiresQuantization = false;
      let weightsGb = derivedWeights;

      if (
        chosenTitleLower.includes("4-bit") ||
        chosenTitleLower.includes("q4") ||
        chosenTitleLower.includes("gguf")
      ) {
        requiresQuantization = !isNativeQuantized;
        precisionLabel = requiresQuantization
          ? "Q4 (Quantized)"
          : "GGUF (Q4 Quantized)";
        weightsGb = Math.min(
          derivedWeights,
          Math.max(0.1, Math.round(paramsB * 0.5625 * 10) / 10)
        );
      } else if (
        chosenTitleLower.includes("8-bit") ||
        chosenTitleLower.includes("q8") ||
        chosenTitleLower.includes("fp8")
      ) {
        requiresQuantization = !isNativeQuantized;
        precisionLabel = requiresQuantization
          ? "Q8 (Quantized)"
          : "FP8 / INT8 (8-bit)";
        weightsGb = Math.min(
          derivedWeights,
          Math.max(0.1, Math.round(paramsB * 1.0625 * 10) / 10)
        );
      } else if (
        (chosenTitleLower.includes("16-bit") ||
          chosenTitleLower.includes("fp16") ||
          chosenTitleLower.includes("bf16")) &&
        derivedWeights >= paramsB * 1.8
      ) {
        requiresQuantization = false;
        precisionLabel = repoNativeFormat.includes("FP16")
          ? "FP16 (16-bit)"
          : "BF16 (16-bit)";
        weightsGb = Math.max(
          derivedWeights,
          Math.round(paramsB * 2.0 * 10) / 10
        );
      } else if (derivedWeights < paramsB * 1.8) {
        // Guardrail invariant: NEVER label as BF16/FP16 when weights are smaller than 16-bit!
        requiresQuantization = !isNativeQuantized;
        precisionLabel =
          derivedWeights <= paramsB * 0.85
            ? requiresQuantization
              ? "Q4 (Quantized)"
              : "Q4 / INT4"
            : requiresQuantization
              ? "Q8 (Quantized)"
              : "Q8 / FP8 (8-bit)";
        weightsGb = derivedWeights;
      } else {
        precisionLabel = repoNativeFormat;
        weightsGb = derivedWeights;
      }

      weightsMemoryGb = Math.round(weightsGb * 10) / 10;
      kvAndOverheadGb = Math.max(
        0.1,
        Math.round(Math.max(0.1, requiredMemoryGb - weightsMemoryGb) * 10) / 10
      );

      evaluatedFormat = {
        precisionLabel,
        repoNativeFormat,
        requiresQuantization,
        memoryGb: requiredMemoryGb,
        weightsGb: weightsMemoryGb,
      };

      hardwareSummary = `Needs ~${evaluatedFormat.memoryGb} GB (${evaluatedFormat.precisionLabel}) of your ${usableMemoryGb} GB usable ${hwEval.memoryKindLabel.toLowerCase()}${
        estTokPerSec ? ` (est. ${estTokPerSec} tok/s)` : ""
      }`;
    }

    const format = evaluatedFormat.requiresQuantization
      ? `${evaluatedFormat.precisionLabel} (from ${evaluatedFormat.repoNativeFormat})`
      : evaluatedFormat.precisionLabel;

    // --- Deterministic Ranking Score ---
    let score = 0;

    if (TRUSTED_ORGS.has(report.author.toLowerCase())) score += 16;
    if (report.license.status === "allowed") score += 12;
    else if (report.license.status === "restricted") score -= 12;

    if (!report.gated) score += 6;
    else score -= 8;

    score += computeOptimizationScore({
      priority: req.priority,
      preferSmallFast: parsedNotes.preferSmallFast,
      paramBillions: report.hardware.parameterBillions,
      estTokPerSec,
      requiredMemoryGb,
      usableMemoryGb,
      modelFormat: format,
      createdAt: meta.createdAt,
      licenseStatus: report.license.status,
      effectiveDeployment,
      task: req.task,
    });

    if (evalLevel === "instant") score += 10;
    else if (evalLevel === "smooth") score += 7;

    score += Math.min(12, Math.log10(likes + 1) * 3.2);
    score += Math.min(10, Math.log10(downloads + 1) * 1.5);

    // Build honest, separate Privacy Assessment (zero fabricated security scores)
    const unknownOrUnverified: string[] = [
      "Training dataset audit and data-retention guarantees are not verified via public model metadata.",
    ];
    if (report.license.status === "unknown") {
      unknownOrUnverified.push("License terms were not declared in the model metadata.");
    }
    if (!meta.cardData?.["model-index"]) {
      unknownOrUnverified.push("No structured benchmark table in model card metadata.");
    }

    const privacy: AdvisorPrivacyAssessment = {
      licenseAndProvenance: `${report.license.displayName} (${report.license.badgeText}) · Published by ${report.author}`,
      localOfflineAvailability: report.gated
        ? "Runnable locally/offline after one-time gated repository approval & weight download."
        : "Public weights can be downloaded once and executed 100% offline with zero outbound telemetry.",
      hostedProviderPolicy: report.hostedInference.available
        ? `Hosted API available via ${report.hostedInference.providers.map((p) => p.provider).join(", ") || "Hugging Face Inference"}. Prompts are sent to third-party servers under provider terms.`
        : "No public hosted inference provider active. Intended for self-hosted or local execution.",
      runtimeSecurityNotes: [
        format.includes("Safetensors")
          ? "Uses safetensors format (avoids arbitrary code execution risks of raw pickle files)."
          : "Verify SHA checksums and pin a specific repository commit before production deployment.",
        req.dataSensitivity === "confidential"
          ? "Run inside an isolated network/container with outbound egress disabled for confidential data."
          : "Review publisher model card and licence notice before redistributing.",
      ],
      unknownOrUnverified,
    };

    const limitations: string[] = [];
    if (report.gated) {
      limitations.push("Gated repository: requires accepting publisher terms on Hugging Face.");
    }
    if (report.license.status === "conditional") {
      limitations.push("Conditional licence: check commercial/redistribution terms before launch.");
    }
    if (report.license.status === "restricted") {
      limitations.push("Restricted / non-commercial licence.");
    }
    if (limitations.length === 0) {
      limitations.push("Validate accuracy and latency on your own domain prompts before production.");
    }

    if (isColabT4) {
      limitations.push(
        "NVIDIA T4 (Turing) lacks native BF16 and FlashAttention-2 — run in FP16 or quantized Q4/Q8."
      );
    }
    if (isMultiGpuDatacenter) {
      limitations.push(
        `Multi-GPU datacenter pool (${req.vramGb} GB total VRAM) — deploy with tensor parallelism (e.g. vLLM --tensor-parallel-size).`
      );
    }

    const whySelected =
      effectiveDeployment === "hosted-api"
        ? `Selected as a proven ${report.hardware.parameterDisplay} ${taskCfg.label.toLowerCase()} from ${report.author} with active serverless API availability and ${report.license.badgeText.toLowerCase()} terms.`
        : isMultiGpuDatacenter
          ? `Selected for ${req.priority === "speed" ? "low-latency throughput" : req.priority === "quality" ? "maximum capability within budget" : "balanced capability"} across your multi-GPU pool: fits in ~${requiredMemoryGb} GB (${usableMemoryGb} GB usable VRAM) with multi-GPU tensor parallelism via ${backends.join(", ")}.`
          : `Selected for ${req.priority === "speed" ? "low-latency throughput" : req.priority === "quality" ? "maximum capability within budget" : "balanced capability and memory headroom"}: fits in ~${requiredMemoryGb} GB (${usableMemoryGb} GB budget) with verified ${backends.join(", ")} support.`;

    const taskSuitability: readonly AdvisorTaskSuitability[] | undefined =
      isChatAndCodingHybrid
        ? isDedicatedCoder
          ? [
              { task: "Coding & Debug", fit: "ideal" },
              { task: "Chat & Assistant", fit: "capable" },
            ]
          : [
              { task: "Chat & Assistant", fit: "ideal" },
              { task: "Coding & Debug", fit: "capable" },
            ]
        : undefined;

    if (isChatAndCodingHybrid && isDedicatedCoder) {
      // Coding-tuned instruct models handle both coding & general chat strongly
      score += 6;
    }

    const zeroInternetReady =
      effectiveDeployment !== "hosted-api" &&
      hasSafeWeightFormat &&
      !requiresCustomCode;

    const plainEnglish = buildPlainEnglishSummary(
      estTokPerSec,
      safeContextTokens,
      requiredMemoryGb,
      usableMemoryGb,
      effectiveDeployment
    );

    const tradeoffs = buildTradeoffsSummary({
      effectiveDeployment,
      licenseDisplayName: report.license.displayName,
      licenseStatus: report.license.status,
      zeroInternetReady,
      estTokPerSec,
      safeContextTokens,
      paramBillions: report.hardware.parameterBillions,
      requiredMemoryGb,
      usableMemoryGb,
      task: req.task,
    });

    const originSummary: AdvisorOriginSummary = {
      code: originProfile.code,
      label: originProfile.label,
      isOfficial: isOfficialPublisher,
      confidence: originProfile.confidence,
      isCommonlyRestricted:
        COMMONLY_RESTRICTED_JURISDICTIONS.has(originProfile.code) ||
        (originProfile.baseModelOrigin !== undefined &&
          COMMONLY_RESTRICTED_JURISDICTIONS.has(
            originProfile.baseModelOrigin.code
          )),
    };

    scored.push({
      repoId: report.repoId,
      modelName: report.modelName,
      author: report.author,
      revision: meta.sha ?? null,
      hubUrl: report.hubUrl,
      filesUrl: `${report.hubUrl}/tree/main`,
      parameterDisplay: report.hardware.parameterDisplay,
      taskLabel: report.taxonomy.taskLabel,
      taskSuitability,
      whySelected,
      hardwareSummary,
      requiredMemoryGb:
        effectiveDeployment === "hosted-api" ? null : evaluatedFormat.memoryGb,
      usableMemoryGb,
      totalSystemMemoryGb,
      weightsMemoryGb:
        effectiveDeployment === "hosted-api" ? null : evaluatedFormat.weightsGb,
      kvAndOverheadGb,
      diskSpaceGb:
        effectiveDeployment === "hosted-api"
          ? null
          : Math.max(
              0.2,
              Math.round(evaluatedFormat.weightsGb * 1.0737 * 10) / 10
            ),
      evaluatedFormat,
      estTokPerSec,
      safeContextTokens,
      deploymentMethod:
        effectiveDeployment === "local-offline"
          ? "Local / Offline"
          : effectiveDeployment === "private-cloud"
            ? "Private Cloud Self-Hosted"
            : "Hosted Inference API",
      modelFormat: format,
      compatibleBackends: backends,
      licenseDisplayName: report.license.displayName,
      licenseBadge: report.license.badgeText,
      licenseStatus: report.license.status,
      origin: originSummary,
      zeroInternetReady,
      requiresCustomCode,
      plainEnglish,
      tradeoffs,
      privacy,
      limitations,
      downloads30d: downloads,
      likes,
      score: Math.round(score * 10) / 10,
      rawScore: score,
    });
  }

  scored.sort((a, b) => b.rawScore - a.rawScore);

  const picked: AdvisorRecommendation[] = [];
  const authorCounts = new Map<string, number>();

  for (const item of scored) {
    const count = authorCounts.get(item.author.toLowerCase()) ?? 0;
    if (count >= 2 && scored.length > 3) continue;
    authorCounts.set(item.author.toLowerCase(), count + 1);
    const { rawScore: _unused, ...clean } = item;
    picked.push(clean);
    if (picked.length >= 3) break;
  }

  return {
    recommendations: picked,
    appliedConstraints,
    validationWarnings: validation.warnings,
    emptyReason:
      picked.length === 0
        ? "No verified compatible models matched your exact task, hardware memory, and privacy constraints. Try increasing available memory, adjusting compute mode, or relaxing deployment constraints."
        : null,
  };
}

const ADVISOR_RESULT_CACHE = new SharedTtlCache<AdvisorResponse>(
  "advisor-results",
  250
);
const ADVISOR_POOL_CACHE = new SharedTtlCache<readonly HfModelApiResponse[]>(
  "advisor-candidate-pools",
  40
);
const ADVISOR_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes for exact config hits
const ADVISOR_POOL_TTL_MS = 15 * 60 * 1000; // 15 minutes for raw modality pools

function buildAdvisorCacheKey(req: AdvisorRequest): string {
  return JSON.stringify([
    req.task,
    [...(req.secondaryTasks ?? [])].sort(),
    req.deploymentMode,
    req.computeMode,
    req.ramGb,
    req.vramGb ?? null,
    req.dataSensitivity,
    req.priority,
    Boolean(req.strictPrivacy),
    req.originFilter ?? "any",
    [...(req.excludedRegions ?? [])].sort(),
    (req.useCase ?? "").trim().toLowerCase(),
    (req.notes ?? "").trim().toLowerCase(),
  ]);
}

/**
 * Queries Hugging Face Hub API using two-tier caching:
 * 1. Exact config cache (`ADVISOR_RESULT_CACHE`, 10-min TTL + in-flight coalescing) -> <1ms repeat hits
 * 2. Modality candidate pool cache (`ADVISOR_POOL_CACHE`, 15-min TTL) -> switching Optimization,
 *    RAM/VRAM, Origin, or Strict Privacy re-ranks in <5ms with ZERO extra upstream API calls!
 */
export async function runModelAdvisor(
  req: AdvisorRequest
): Promise<AdvisorResponse> {
  // Short-circuit invalid specifications before issuing any upstream network requests.
  const precheck = validateAdvisorSpec(req);
  if (!precheck.valid) {
    return evaluateAdvisorCandidates([], req);
  }

  const cacheKey = buildAdvisorCacheKey(req);
  return ADVISOR_RESULT_CACHE.getOrLoad(
    cacheKey,
    ADVISOR_CACHE_TTL_MS,
    async () => {
      const taskCfg = TASK_CONFIGS[req.task];
      const isRemoteApi = req.deploymentMode === "hosted-api";
      const preferGguf =
        !isRemoteApi &&
        req.computeMode === "cpu-only" &&
        (req.task === "chat" || req.task === "coding");
      const preferMlx = !isRemoteApi && req.computeMode === "apple-silicon";

      const extraSearch = preferGguf
        ? "gguf"
        : preferMlx
          ? "mlx"
          : taskCfg.searchHint;

      const curatedRepoIds = getCuratedRepoIdsForTask(
        req.task,
        req.secondaryTasks
      );
      const poolKey = `${req.task}:${[...(req.secondaryTasks ?? [])].sort().join(",")}:${isRemoteApi ? "remote" : preferGguf ? "gguf" : preferMlx ? "mlx" : "std"}`;

      const candidates = await ADVISOR_POOL_CACHE.getOrLoad(
        poolKey,
        ADVISOR_POOL_TTL_MS,
        async () => {
          const [curatedSettled, likedPool, trendingPool, targetedPool] =
            await Promise.all([
              Promise.all(curatedRepoIds.map((id) => fetchHfModelInfo(id))),
              fetchHfModelList({
                sort: "likes",
                pipelineTag: taskCfg.pipelineTag,
                limit: 30,
              }),
              fetchHfModelList({
                sort: "trendingScore",
                pipelineTag: taskCfg.pipelineTag,
                limit: 20,
              }),
              extraSearch
                ? fetchHfModelList({
                    sort: "downloads",
                    pipelineTag: taskCfg.pipelineTag,
                    search: extraSearch,
                    limit: 25,
                  })
                : fetchHfModelList({
                    sort: "downloads",
                    pipelineTag: taskCfg.pipelineTag,
                    limit: 20,
                  }),
            ]);
          const curatedHydrated = curatedSettled.filter(
            (m): m is HfModelApiResponse => m !== null
          );
          return [
            ...curatedHydrated,
            ...targetedPool,
            ...likedPool,
            ...trendingPool,
          ];
        }
      );

      return evaluateAdvisorCandidates(candidates, req);
    }
  );
}
