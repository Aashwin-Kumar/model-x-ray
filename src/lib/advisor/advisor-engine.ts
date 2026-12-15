import {
  CANONICAL_DEVICE_PRESETS,
  classifyCanonicalHeadroom,
  compareFiveStageEvaluations,
  computeCanonicalMobileUsableMemoryGb,
  computeCanonicalOsReserveGiB,
  evaluateLifecycleStatus,
  isValidRuntimeFormatPair,
  PERFORMANCE_UNAVAILABLE_TEXT,
  resolveValidRuntimeFormatTuples,
  runFiveStageCompatibilityPipeline,
  type CpuPrefillWarning,
  type FullCompatibilityEvaluation,
  type MeasuredBenchmarkRecord,
  type MemorySafetyMargins,
  type PresetOsTarget,
  type ValidatedRuntimeFormatTuple,
} from "@/core/sizing-engine";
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
  CATALOG_SUPERSEDED_BY,
  CURATED_CODING_REPO_IDS,
  getCuratedRepoIdsForTask,
} from "@/lib/advisor-catalog";
import type {
  HfConfigJson,
  HfModelApiResponse,
  LicenseStatus,
  ModelXRayReport,
  WorkloadFamily,
} from "@/lib/analyzer/types";
import {
  resolveModelOrigin,
  type JurisdictionCode,
} from "@/lib/origin-engine";
import {
  resolveMobileProfileForRam,
  resolveMobileRuntimeRecommendation,
} from "./mobile-tiers";
import { validateAdvisorSpec } from "./spec-validator";

export type AdvisorTaskId = "chat" | "coding" | "speech" | "embeddings" | "image";
export type AdvisorDeploymentMode = "local-offline" | "private-cloud" | "hosted-api";
export type DeploymentTarget = "local_desktop" | "private_cloud" | "edge_headless";
export type AdvisorComputeMode =
  | "cpu-only"
  | "apple-silicon"
  | "dedicated-gpu"
  | "cloud-gpu"
  | "mobile-edge";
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
  /** Optional explicit deployment intent (e.g., "production" vs "research" prototyping). */
  readonly deploymentIntent?: "production" | "local" | "research";
  readonly computeMode: AdvisorComputeMode;
  readonly ramGb: number;
  /** Optional explicitly observed/available RAM ceiling in GiB (e.g. 1.8 GB on a 4 GB phone). */
  readonly availableRamGb?: number | null;
  readonly vramGb?: number | null;
  /** Target context length assumed for KV & compute-buffer sizing (default: 2048 mobile, 4096 desktop/server). */
  readonly contextTokens?: number;
  /** Explicit SPDX license allowlist (defaults to ["Apache-2.0", "MIT"] for internal/confidential). */
  readonly licenseAllowlist?: readonly string[];
  readonly mobileOs?: "ios" | "android";
  readonly selectedBackend?: InferenceBackendId | null;
  readonly measuredBenchmarks?: readonly MeasuredBenchmarkRecord[];
  readonly customMemoryMargins?: Partial<MemorySafetyMargins>;
  /** Optional pre-fetched config.json map keyed by lowercase repoId for deterministic geometry dispatch. */
  readonly configByRepoId?: Readonly<Record<string, HfConfigJson>>;
  readonly dataSensitivity: AdvisorDataSensitivity;
  readonly priority: AdvisorPriority;
  readonly strictPrivacy?: boolean;
  readonly originFilter?: AdvisorOriginFilter;
  readonly excludedRegions?: readonly string[];
}

export interface AdvisorTaskSuitability {
  readonly task: string;
  readonly fit: "ideal" | "capable" | "limited" | "unverified";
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
  readonly weightFormat: string;
  readonly nativeQuant: string | null;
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
  /** Explicit `[min, max]` decode throughput range backed by `@/core/sizing-engine`. */
  readonly estTokPerSecRange?: readonly [number, number] | null;
  /** Honest display range (e.g. `est. 9–16 tok/s (DDR4–DDR5 range)`). */
  readonly speedDisplayText?: string | null;
  readonly speedFormulaText?: string | null;
  /** CPU Prefill (TTFT) latency warning when CPU-only + ctx >= 2048 + activeParams >= 3B. */
  readonly cpuPrefillWarning?: CpuPrefillWarning | null;
  /** Distinct trade-off slot role in Balanced mode (e.g. Best Overall Balance / Higher-Intelligence Tier / Ultra-Light). */
  readonly slotRole?: string | null;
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
  /** Structured Private Cloud / headless concurrency OOM warning when free RAM < 1.5 GiB. */
  readonly concurrencyWarning?: string | null;
  readonly downloads30d: number;
  readonly likes: number;
  readonly score: number;
  /** Single-source-of-truth 5-stage compatibility evaluation consumed by Cards, Inspector & Exports. */
  readonly compatibility?: FullCompatibilityEvaluation;
}

export interface RejectedAdvisorCandidate {
  readonly repoId: string;
  readonly modelName: string;
  readonly stage:
  | "license"
  | "runtime"
  | "offline"
  | "memory"
  | "task"
  | "governance";
  readonly reasons: readonly string[];
  readonly compatibility?: FullCompatibilityEvaluation;
}

export interface AdvisorResponse {
  readonly recommendations: readonly AdvisorRecommendation[];
  readonly rejectedCandidates?: readonly RejectedAdvisorCandidate[];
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
    detected.push("Prioritizing commercially permissive licenses");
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
        // Leave cpuMemoryGen unspecified for generic CPU tiers so the canonical engine uses realistic 25–55 GB/s DDR4–DDR5 bounds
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
    case "mobile-edge":
      return {
        platformId: "standard-pc",
        primaryMemoryGb: Math.max(4, req.ramGb),
        mobileMode: true,
      };
  }
}

function buildEvalReport(
  meta: HfModelApiResponse,
  config: HfConfigJson | null = null
): ModelXRayReport {
  const repoId = meta.id;
  const [authorPart, modelPart] = repoId.includes("/")
    ? [repoId.split("/")[0]!, repoId.split("/")[1]!]
    : [meta.author ?? "huggingface", repoId];

  const hardware = analyzeHardware(repoId, meta, config);
  const license = analyzeLicense(meta);
  const taxonomy = analyzeTaxonomy(repoId, meta, config, hardware.parameterBillions);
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

  const isNative1Bit =
    report.hardware.nativePrecision === "Native 1.58-bit" ||
    /bitnet|b1\.58|1\.58-?bit/i.test(repoLower);

  const backends: InferenceBackendId[] = [];
  let format = "Standard Weights";

  if (isNative1Bit) {
    format = "Native 1.58-bit";
    if (workload === "llm") {
      backends.push("bitnet.cpp");
    }
  } else if (hasGguf) {
    format = "GGUF (Quantized)";
    if (workload === "llm" || (workload === "embedding" && computeMode !== "mobile-edge")) {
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
      if (computeMode !== "mobile-edge") {
        if (repoLower.includes("whisper") || tags.has("whisper")) {
          backends.push("faster-whisper");
        }
        backends.push("transformers");
      }
    } else if (workload === "embedding") {
      if (computeMode !== "mobile-edge") {
        backends.push("sentence-transformers", "transformers");
      }
    } else if (workload === "diffusion") {
      if (computeMode !== "mobile-edge") {
        backends.push("transformers");
      }
    } else if (workload === "llm") {
      if (computeMode === "mobile-edge") {
        backends.push("llama.cpp");
      } else if (computeMode === "dedicated-gpu" || computeMode === "cloud-gpu") {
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

export function resolveDeploymentTarget(
  deploymentMode: AdvisorDeploymentMode,
  computeMode?: AdvisorComputeMode
): DeploymentTarget | null {
  switch (deploymentMode) {
    case "local-offline":
      return computeMode === "mobile-edge" ? "edge_headless" : "local_desktop";
    case "private-cloud":
      return "private_cloud";
    case "hosted-api":
      return null;
  }
}

/**
 * Pure, exhaustively-typed SSOT headroom copy formatter backed by `@/core/sizing-engine`.
 * Unified thresholds:
 * - >= 4.0 GiB free -> Comfortable (multitasking safe)
 * - 2.0–4.0 GiB free -> Tight (close heavy apps)
 * - < 2.0 GiB free -> Swap / OOM Risk
 * Enforces deployment isolation so `private_cloud` and `edge_headless` NEVER emit
 * desktop strings ("IDE", "browser", "heavy apps").
 */
export function getHeadroomStatus(
  freeGiB: number,
  _totalUsableGiB: number,
  deploymentTarget: DeploymentTarget
): string {
  switch (deploymentTarget) {
    case "local_desktop":
      return classifyCanonicalHeadroom(freeGiB, "desktop").label;
    case "edge_headless":
      return classifyCanonicalHeadroom(freeGiB, "mobile").label;
    case "private_cloud":
      return classifyCanonicalHeadroom(freeGiB, "private_cloud").label;
    default: {
      const _exhaustive: never = deploymentTarget;
      return _exhaustive;
    }
  }
}

export interface StandardizedWeightFormatResult {
  readonly precisionLabel: string;
  readonly weightFormat: string;
  readonly nativeQuant: string | null;
  readonly requiresQuantization: boolean;
  readonly weightsGb: number;
}

/**
 * Pure SSOT weight & quantization label resolver.
 * Eliminates mixed `"Q4 (Quantized)"` vs `"GGUF (Q4 Quantized)"` labels, surfaces native
 * low-bit checkpoints (`Native MXFP4`, `Native 1.58-bit`), and restricts GPU-only schemes
 * (`AWQ`, `FP8`, `GPTQ`) to dedicated/cloud GPU targets.
 */
export function resolveStandardizedWeightFormat(params: {
  readonly repoNativeFormat: string;
  readonly nativePrecision: string | null;
  readonly chosenTitleLower: string;
  readonly derivedWeightsGb: number;
  readonly paramsB: number;
  readonly computeMode: AdvisorComputeMode;
  readonly isNativeQuantized: boolean;
  readonly hasMlx: boolean;
}): StandardizedWeightFormatResult {
  const {
    repoNativeFormat,
    nativePrecision,
    chosenTitleLower,
    derivedWeightsGb,
    paramsB,
    computeMode,
    isNativeQuantized,
    hasMlx,
  } = params;

  const isDedicatedOrCloudGpu =
    computeMode === "dedicated-gpu" || computeMode === "cloud-gpu";

  // 1. Native low-bit checkpoints (MXFP4, BitNet 1.58-bit)
  if (nativePrecision === "Native MXFP4" || /mxfp4/i.test(repoNativeFormat)) {
    const weightsGb = Math.min(
      derivedWeightsGb,
      Math.max(0.1, Math.round(paramsB * 0.58 * 10) / 10)
    );
    return {
      precisionLabel: "Native MXFP4",
      weightFormat: "Native MXFP4",
      nativeQuant: "MXFP4",
      requiresQuantization: false,
      weightsGb,
    };
  }

  if (nativePrecision === "Native 1.58-bit" || /1\.58-?bit/i.test(repoNativeFormat)) {
    const weightsGb = Math.min(
      derivedWeightsGb,
      Math.max(0.1, Math.round(paramsB * 0.22 * 10) / 10)
    );
    return {
      precisionLabel: "Native 1.58-bit",
      weightFormat: "Native 1.58-bit",
      nativeQuant: "1.58-bit",
      requiresQuantization: false,
      weightsGb,
    };
  }

  // 2. 4-bit quantized tier
  const is4BitChosen =
    chosenTitleLower.includes("4-bit") ||
    chosenTitleLower.includes("q4") ||
    chosenTitleLower.includes("gguf") ||
    derivedWeightsGb <= paramsB * 0.85;

  if (is4BitChosen) {
    const weightsGb = Math.min(
      derivedWeightsGb,
      Math.max(0.1, Math.round(paramsB * 0.58 * 10) / 10)
    );
    const requiresQuantization = !isNativeQuantized;

    if (computeMode === "cpu-only" || computeMode === "mobile-edge") {
      return {
        precisionLabel: "GGUF (Q4_K_M)",
        weightFormat: "GGUF (Q4_K_M)",
        nativeQuant: isNativeQuantized ? "GGUF" : null,
        requiresQuantization,
        weightsGb,
      };
    }

    if (computeMode === "apple-silicon") {
      const label = hasMlx ? "MLX (4-bit)" : "GGUF (Q4_K_M)";
      return {
        precisionLabel: label,
        weightFormat: label,
        nativeQuant: hasMlx ? "MLX" : isNativeQuantized ? "GGUF" : null,
        requiresQuantization,
        weightsGb,
      };
    }

    if (isDedicatedOrCloudGpu) {
      if (/awq/i.test(repoNativeFormat)) {
        return {
          precisionLabel: "AWQ (4-bit)",
          weightFormat: "AWQ (4-bit)",
          nativeQuant: "AWQ",
          requiresQuantization: false,
          weightsGb,
        };
      }
      if (/gptq/i.test(repoNativeFormat)) {
        return {
          precisionLabel: "GPTQ (4-bit)",
          weightFormat: "GPTQ (4-bit)",
          nativeQuant: "GPTQ",
          requiresQuantization: false,
          weightsGb,
        };
      }
      const label = isNativeQuantized ? "GGUF (Q4_K_M)" : "AWQ / GGUF (4-bit)";
      return {
        precisionLabel: label,
        weightFormat: label,
        nativeQuant: isNativeQuantized ? "GGUF" : null,
        requiresQuantization,
        weightsGb,
      };
    }
  }

  // 3. 8-bit quantized tier
  const is8BitChosen =
    chosenTitleLower.includes("8-bit") ||
    chosenTitleLower.includes("q8") ||
    chosenTitleLower.includes("fp8") ||
    derivedWeightsGb < paramsB * 1.8;

  if (is8BitChosen) {
    const weightsGb = Math.min(
      derivedWeightsGb,
      Math.max(0.1, Math.round(paramsB * 1.06 * 10) / 10)
    );
    const requiresQuantization = !isNativeQuantized;

    if (computeMode === "cpu-only" || computeMode === "mobile-edge") {
      return {
        precisionLabel: "GGUF (Q8_0)",
        weightFormat: "GGUF (Q8_0)",
        nativeQuant: isNativeQuantized ? "GGUF" : null,
        requiresQuantization,
        weightsGb,
      };
    }

    if (computeMode === "apple-silicon") {
      const label = hasMlx ? "MLX (8-bit)" : "GGUF (Q8_0)";
      return {
        precisionLabel: label,
        weightFormat: label,
        nativeQuant: hasMlx ? "MLX" : isNativeQuantized ? "GGUF" : null,
        requiresQuantization,
        weightsGb,
      };
    }

    const gpuLabel = /fp8/i.test(repoNativeFormat) ? "FP8 (8-bit)" : "FP8 / Q8_0 (8-bit)";
    return {
      precisionLabel: gpuLabel,
      weightFormat: gpuLabel,
      nativeQuant: /fp8/i.test(repoNativeFormat) ? "FP8" : null,
      requiresQuantization,
      weightsGb,
    };
  }

  // 4. Full 16-bit (BF16 / FP16) — invariant: weightsGb >= paramsB * 1.8
  const fullLabel = repoNativeFormat.includes("FP16") ? "FP16 (16-bit)" : "BF16 (16-bit)";
  return {
    precisionLabel: fullLabel,
    weightFormat: fullLabel,
    nativeQuant: null,
    requiresQuantization: false,
    weightsGb: Math.max(derivedWeightsGb, Math.round(paramsB * 2.0 * 10) / 10),
  };
}

function buildPlainEnglishSummary(
  estTokPerSec: number | null,
  safeContextTokens: number | null,
  requiredMemoryGb: number | null,
  usableMemoryGb: number | null,
  deploymentMode: AdvisorDeploymentMode,
  computeMode?: AdvisorComputeMode,
  task?: AdvisorTaskId,
  performanceKind?: "measured_benchmark" | "documented_estimate" | "unknown",
  memoryClassification?: "Comfortable" | "Tight fit" | "High risk" | "Incompatible" | "Unverified"
): AdvisorPlainEnglishSummary {
  let speedLabel: string | null = null;
  if (deploymentMode === "hosted-api") {
    speedLabel = "Cloud API speed";
  } else if (performanceKind === "unknown") {
    speedLabel = "Performance data unavailable";
  } else if (performanceKind === "measured_benchmark" && estTokPerSec !== null) {
    speedLabel = `Benchmark verified (${estTokPerSec} tok/s)`;
  } else if (estTokPerSec !== null) {
    if (estTokPerSec >= 50) speedLabel = "Fast (near-instant replies)";
    else if (estTokPerSec >= 20) speedLabel = "Fast";
    else if (estTokPerSec >= 10) speedLabel = "Usable";
    else speedLabel = "Slow generation (noticeable wait)";
  }

  let contextLabel: string | null = null;
  if (safeContextTokens !== null && safeContextTokens > 0) {
    if (task === "coding" && computeMode !== "mobile-edge") {
      // ~1500 tokens ≈ 1 average source file (~150 lines)
      const approxFiles = Math.max(1, Math.round(safeContextTokens / 1500));
      contextLabel =
        approxFiles >= 100
          ? `~${approxFiles}+ source files per prompt`
          : `~${approxFiles} source files per prompt`;
    } else {
      const approxPages = Math.max(1, Math.round(safeContextTokens / 500));
      contextLabel =
        approxPages >= 100
          ? `~${approxPages}+ pages per chat`
          : `~${approxPages} pages per prompt`;
    }
  }

  let headroomLabel: string | null = null;
  const deploymentTarget = resolveDeploymentTarget(deploymentMode, computeMode);
  if (deploymentTarget === null) {
    headroomLabel = "No local RAM used";
  } else if (requiredMemoryGb !== null && usableMemoryGb !== null) {
    const freeGb = Math.max(0, usableMemoryGb - requiredMemoryGb);
    if (deploymentTarget === "edge_headless" && memoryClassification) {
      headroomLabel =
        memoryClassification === "Comfortable"
          ? "Comfortable mobile headroom"
          : memoryClassification === "Tight fit"
            ? "Tight fit (close background apps)"
            : memoryClassification === "High risk"
              ? "High risk: near mobile OS memory limit"
              : memoryClassification;
    } else {
      headroomLabel = getHeadroomStatus(freeGb, usableMemoryGb, deploymentTarget);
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
    gains.push("100% offline privacy: prompts never leave your machine");
  } else if (params.effectiveDeployment === "private-cloud") {
    gains.push("Self-hosted inside your own VPC with zero third-party egress");
  } else {
    gains.push("Zero local hardware setup, scales instantly via serverless API");
  }

  if (params.licenseStatus === "allowed") {
    gains.push(`Permissive ${params.licenseDisplayName} (commercial-friendly)`);
  }
  if (params.zeroInternetReady) {
    gains.push("Safe weight format (no executable code in model files)");
  }
  if (
    params.requiredMemoryGb !== null &&
    params.usableMemoryGb !== null &&
    params.usableMemoryGb - params.requiredMemoryGb >= 4.0
  ) {
    gains.push(
      params.effectiveDeployment === "private-cloud"
        ? "Fits your VPC memory budget with healthy API serving headroom (>= 4.0 GiB free)"
        : "Comfortable (multitasking safe): >= 4.0 GiB free headroom"
    );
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
    params.usableMemoryGb - params.requiredMemoryGb < 2.0
  ) {
    losses.push(
      params.effectiveDeployment === "private-cloud"
        ? "Swap / OOM Risk (<2.0 GiB free): single-request only, OOM risk under concurrent API traffic"
        : "Swap / OOM Risk (<2.0 GiB free): close heavy apps first"
    );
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
  readonly isSuperseded?: boolean;
  readonly generationNumber?: number | null;
}

export interface ModelFamilyGeneration {
  readonly family: string;
  readonly generation: number;
  readonly sizeBracket: string;
}

/**
 * Extracts normalized (family, generation, sizeBracket) for generational superseding
 * so newer generations (e.g. Qwen3-14B) consistently outrank older ones (Qwen2.5-14B-Instruct).
 */
/**
 * Normalizes sibling packaging variants (e.g. `Qwen/Qwen3-4B`, `Qwen/Qwen3-4B-GGUF`,
 * `mlx-community/Qwen3-4B-4bit`) to a single canonical model key so the same model
 * never occupies two slots in the Top 3 recommendations.
 */
export function getCanonicalModelKey(repoId: string): string {
  const modelPart = (repoId.includes("/") ? repoId.split("/")[1]! : repoId)
    .toLowerCase()
    .trim();
  return modelPart
    .replace(
      /(?:[-_.](?:gguf|mlx|awq|gptq|fp8|fp16|bf16|int4|int8|nvfp4|mxfp4|exl2|bnb|4bit|8bit|1bit|q[2-8]_[a-z0-9_]+))+$/gi,
      ""
    )
    .replace(/[-_]+$/, "");
}

function buildComparativeWhySelected(
  item: AdvisorRecommendation & { readonly paramBillions: number },
  winner: AdvisorRecommendation & { readonly paramBillions: number },
  effectiveDeployment: AdvisorDeploymentMode
): string {
  if (effectiveDeployment === "hosted-api") {
    if (item.paramBillions > winner.paramBillions * 1.15) {
      return `Larger ${item.parameterDisplay} hosted alternative to ${winner.modelName} for heavier reasoning (${item.licenseDisplayName} license).`;
    }
    if (item.paramBillions < winner.paramBillions * 0.85) {
      return `Lighter, lower-cost ${item.parameterDisplay} hosted alternative to ${winner.modelName} (${item.licenseDisplayName} license).`;
    }
    if (item.origin.code !== winner.origin.code && item.origin.code !== "UNKNOWN") {
      return `${item.origin.label} (${item.author}) hosted alternative to ${winner.modelName} with ${item.licenseDisplayName} license.`;
    }
    return `Alternative ${item.parameterDisplay} hosted option from ${item.author} (${item.licenseDisplayName} license).`;
  }

  const reqGb = item.requiredMemoryGb;
  const winReqGb = winner.requiredMemoryGb;
  const tok = item.estTokPerSec;
  const winTok = winner.estTokPerSec;
  const freeGb =
    reqGb !== null && item.usableMemoryGb !== null
      ? Math.max(0, Math.round((item.usableMemoryGb - reqGb) * 10) / 10)
      : null;

  const memDelta =
    reqGb !== null && winReqGb !== null && Math.abs(reqGb - winReqGb) >= 0.4
      ? reqGb > winReqGb
        ? ` (+${(reqGb - winReqGb).toFixed(1)} GB RAM)`
        : ` (${(winReqGb - reqGb).toFixed(1)} GB less RAM)`
      : "";

  const hasVerifiedSpeed =
    item.compatibility?.stage5Performance.kind !== "unknown" &&
    item.speedDisplayText !== null &&
    item.speedDisplayText !== PERFORMANCE_UNAVAILABLE_TEXT;
  const winnerHasVerifiedSpeed =
    winner.compatibility?.stage5Performance.kind !== "unknown" &&
    winner.speedDisplayText !== null &&
    winner.speedDisplayText !== PERFORMANCE_UNAVAILABLE_TEXT;

  const speedCompare =
    hasVerifiedSpeed && winnerHasVerifiedSpeed
      ? `${item.speedDisplayText} vs. ${winner.speedDisplayText}`
      : hasVerifiedSpeed
        ? item.speedDisplayText ?? ""
        : "";

  // 1. Larger capacity alternative (e.g. 7B vs 4B, or 14B vs 8B)
  if (item.paramBillions > winner.paramBillions * 1.15) {
    const trade =
      tok !== null && winTok !== null && tok < winTok - 2
        ? `, trading speed (${speedCompare})${memDelta}`
        : memDelta;
    return `Larger ${item.parameterDisplay} alternative to ${winner.modelName} for deeper reasoning${trade}.`;
  }

  // 2. Strictly faster alternative (e.g. MoE like gpt-oss-20b vs dense 14B, or compact model)
  if (tok !== null && winTok !== null && tok >= winTok + 4) {
    const caveat = item.concurrencyWarning
      ? ", with a tighter memory margin"
      : memDelta;
    return `Faster alternative to ${winner.modelName} (${speedCompare})${caveat}.`;
  }

  // 3. Lighter memory footprint alternative
  if (reqGb !== null && winReqGb !== null && reqGb <= winReqGb - 0.8) {
    return `Lighter alternative to ${winner.modelName} (~${reqGb} vs. ${winReqGb} GB${freeGb !== null ? `, leaving ~${freeGb} GB free` : ""}).`;
  }

  // 4. Different origin / vendor diversity alternative
  if (item.origin.code !== winner.origin.code && item.origin.code !== "UNKNOWN") {
    return `${item.origin.label} (${item.author}) alternative to ${winner.modelName}: ~${reqGb} GB${speedCompare ? `, ${speedCompare}` : ""}, ${item.licenseDisplayName}.`;
  }

  // 5. Fallback specific delta
  return `Alternative ${item.parameterDisplay} option from ${item.author} (~${reqGb} GB${speedCompare ? `, ${speedCompare}` : ""}) via ${item.compatibleBackends.join(", ")}.`;
}

export function parseModelFamilyAndGeneration(
  repoId: string
): ModelFamilyGeneration | null {
  const modelPart = (repoId.includes("/") ? repoId.split("/")[1]! : repoId).toLowerCase();

  const qwenCoder = /^qwen(\d+(?:\.\d+)?)-coder-(\d+(?:\.\d+)?b)/i.exec(modelPart);
  if (qwenCoder) {
    return {
      family: "qwen-coder",
      generation: Number.parseFloat(qwenCoder[1]!),
      sizeBracket: qwenCoder[2]!.toLowerCase(),
    };
  }

  const qwen = /^qwen(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?b)/i.exec(modelPart);
  if (qwen) {
    return {
      family: "qwen",
      generation: Number.parseFloat(qwen[1]!),
      sizeBracket: qwen[2]!.toLowerCase(),
    };
  }

  const llama = /^llama-(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?b)/i.exec(modelPart);
  if (llama) {
    return {
      family: "llama",
      generation: Number.parseFloat(llama[1]!),
      sizeBracket: llama[2]!.toLowerCase(),
    };
  }

  const gemma = /^gemma-(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?b)/i.exec(modelPart);
  if (gemma) {
    return {
      family: "gemma",
      generation: Number.parseFloat(gemma[1]!),
      sizeBracket: gemma[2]!.toLowerCase(),
    };
  }

  const granite = /^granite-(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?b|tiny|small|micro)/i.exec(modelPart);
  if (granite) {
    return {
      family: "granite",
      generation: Number.parseFloat(granite[1]!),
      sizeBracket: granite[2]!.toLowerCase(),
    };
  }

  return null;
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
    isSuperseded = false,
    generationNumber = null,
  } = input;

  const isLlmTask = task === "chat" || task === "coding";
  const ratio =
    requiredMemoryGb !== null && usableMemoryGb !== null && usableMemoryGb > 0
      ? requiredMemoryGb / usableMemoryGb
      : null;
  const freeGb =
    requiredMemoryGb !== null && usableMemoryGb !== null
      ? Math.max(0, usableMemoryGb - requiredMemoryGb)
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
    // Weighted composite of (qualityScore, usableSpeedScore, memorySafetyScore)
    let qualityScore = isLlmTask
      ? Math.min(44, capacityLog * 7.5)
      : Math.min(24, capacityLog * 4.5);

    // Penalize tiny <3B models when the user has >=12 GB budget or Hosted API
    if (
      isLlmTask &&
      paramBillions !== null &&
      paramBillions < 3.0 &&
      (effectiveDeployment === "hosted-api" || (usableMemoryGb ?? 0) >= 12)
    ) {
      qualityScore -= 16;
    }

    // Prefer full/high precision over heavy quantization when both fit
    if (isFullPrecision) qualityScore += 6;
    else if (isHighPrecision) qualityScore += 4;

    // Strongly favor recent generations & newer architecture families; penalize superseded predecessors
    if (ageYears !== null) {
      if (ageYears <= 1.2) qualityScore += 12;
      else if (ageYears <= 2.2) qualityScore += 6;
      else if (ageYears > 3.0) qualityScore -= 12;
    }
    if (generationNumber !== null && generationNumber >= 3.0) {
      qualityScore += 8;
    }
    if (isSuperseded) {
      qualityScore -= 24;
    }

    // Usable speed score: rewards fast MoE / efficient architectures without overpowering quality
    let usableSpeedScore = 0;
    if (estTokPerSec !== null) {
      if (estTokPerSec >= 25) usableSpeedScore += 8;
      else if (estTokPerSec >= 12) usableSpeedScore += 5;
      else if (estTokPerSec >= 6) usableSpeedScore += 2;
    }

    // Memory safety score: productive utilization + soft OOM risk penalty on private_cloud when freeGiB < 1.5
    let memorySafetyScore = 0;
    if (ratio !== null) {
      if (ratio >= 0.45 && ratio <= 0.85) memorySafetyScore += 12;
      else if (ratio >= 0.25 && ratio <= 0.9) memorySafetyScore += 6;
    }
    if (effectiveDeployment === "private-cloud" && freeGb !== null) {
      if (freeGb < 1.5) {
        // Soft OOM risk penalty for production concurrency stability
        memorySafetyScore -= 18;
      } else if (freeGb >= 2.5) {
        memorySafetyScore += 6;
      }
    }

    return qualityScore + usableSpeedScore + memorySafetyScore;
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
    if (estTokPerSec >= 18) delta += 10;
    else if (estTokPerSec >= 10) delta += 6;
    else if (estTokPerSec < 6) delta -= 12;
    else delta -= 6;
  }
  if (ageYears !== null) {
    if (ageYears <= 1.5) delta += 8;
    else if (ageYears <= 2.5) delta += 4;
    else if (ageYears > 3.2) delta -= 6;
  }
  return delta;
}

interface HardwarePipelineEnvelope {
  readonly totalDeviceRamGb: number;
  readonly usableDeviceRamGb: number;
  readonly usableRamSource: string;
  readonly memoryKindLabel: "System RAM" | "Unified Memory" | "GPU VRAM";
  readonly targetOs: PresetOsTarget;
  readonly hardwarePlatformId: string;
  readonly hasExactHardwareBandwidth: boolean;
  readonly bandwidthGBpsMin: number | null;
  readonly bandwidthGBpsMax: number | null;
  readonly efficiencyFactorRange: readonly [number, number];
  readonly memoryType: string | null;
  readonly gpuCount: number;
  readonly supportsFp8: boolean;
}

function resolveHardwarePipelineEnvelope(
  req: AdvisorRequest,
  effectiveDeployment: AdvisorDeploymentMode
): HardwarePipelineEnvelope {
  const hasExplicitAvail =
    req.availableRamGb !== undefined &&
    req.availableRamGb !== null &&
    Number.isFinite(req.availableRamGb) &&
    req.availableRamGb > 0;

  if (req.computeMode === "mobile-edge") {
    const total = Math.max(2, req.ramGb);
    const mobileOs: PresetOsTarget = req.mobileOs ?? "android";
    const defaultCap = computeCanonicalMobileUsableMemoryGb(total, req.mobileOs);
    const usable = hasExplicitAvail
      ? Math.min(total, Math.round(req.availableRamGb! * 100) / 100)
      : defaultCap.usableGb;
    return {
      totalDeviceRamGb: total,
      usableDeviceRamGb: usable,
      usableRamSource: hasExplicitAvail
        ? "User / device reported available RAM"
        : `Mobile OS (${mobileOs}) Jetsam/LMK safety reserve`,
      memoryKindLabel: "Unified Memory",
      targetOs: mobileOs,
      hardwarePlatformId: `mobile-edge-${mobileOs}-${total}gb`,
      hasExactHardwareBandwidth: false,
      bandwidthGBpsMin: null,
      bandwidthGBpsMax: null,
      efficiencyFactorRange: [0.42, 0.58],
      memoryType: "Mobile LPDDR Unified RAM (bus unverified)",
      gpuCount: 1,
      supportsFp8: false,
    };
  }

  if (req.computeMode === "cpu-only") {
    const total = Math.max(2, req.ramGb);
    const isHeadless = effectiveDeployment === "private-cloud";
    const reserve = computeCanonicalOsReserveGiB({
      presetId: "cpu-intel-core",
      platformId: "standard-pc",
      memoryKind: "System RAM",
      totalInstalledGiB: total,
      gpuCount: 1,
      reserveMode: isHeadless ? "headless" : "desktop",
    });
    const defaultUsable = Math.max(
      1.5,
      Math.round((total - reserve) * 10) / 10
    );
    const usable = hasExplicitAvail
      ? Math.min(total, Math.round(req.availableRamGb! * 100) / 100)
      : defaultUsable;
    return {
      totalDeviceRamGb: total,
      usableDeviceRamGb: usable,
      usableRamSource: hasExplicitAvail
        ? "User / device reported available RAM"
        : isHeadless
          ? "Headless Linux OS reserve"
          : "Desktop OS reserve",
      memoryKindLabel: "System RAM",
      targetOs: "linux",
      hardwarePlatformId: `cpu-only-${total}gb`,
      hasExactHardwareBandwidth: false,
      bandwidthGBpsMin: null,
      bandwidthGBpsMax: null,
      efficiencyFactorRange: [0.45, 0.65],
      memoryType: "Generic CPU System RAM (bus unverified)",
      gpuCount: 1,
      supportsFp8: false,
    };
  }

  if (req.computeMode === "apple-silicon") {
    const total = Math.max(8, req.ramGb);
    const presetId =
      total >= 128
        ? "apple-m3-ultra"
        : total >= 48
          ? "apple-m4-max"
          : total >= 24
            ? "apple-m4-pro"
            : "apple-m4-base";
    const preset = CANONICAL_DEVICE_PRESETS.find((p) => p.id === presetId);
    const reserve = computeCanonicalOsReserveGiB({
      presetId,
      platformId: "apple-silicon",
      memoryKind: "Unified Memory",
      totalInstalledGiB: total,
      gpuCount: 1,
      reserveMode: "desktop",
    });
    const defaultUsable = Math.max(
      2.5,
      Math.round((total - reserve) * 10) / 10
    );
    const usable = hasExplicitAvail
      ? Math.min(total, Math.round(req.availableRamGb! * 100) / 100)
      : defaultUsable;
    return {
      totalDeviceRamGb: total,
      usableDeviceRamGb: usable,
      usableRamSource: hasExplicitAvail
        ? "User / device reported available Unified Memory"
        : "macOS Unified Memory reserve",
      memoryKindLabel: "Unified Memory",
      targetOs: "macos",
      hardwarePlatformId: presetId,
      hasExactHardwareBandwidth: Boolean(preset),
      bandwidthGBpsMin: preset?.bandwidthGBpsMin ?? null,
      bandwidthGBpsMax: preset?.bandwidthGBpsMax ?? null,
      efficiencyFactorRange: preset?.efficiencyFactorRange ?? [0.68, 0.8],
      memoryType: preset?.memoryType ?? "LPDDR5X Unified",
      gpuCount: 1,
      supportsFp8: false,
    };
  }

  // Dedicated GPU or Cloud GPU
  const isCloud = req.computeMode === "cloud-gpu";
  const totalVram = Math.max(4, req.vramGb ?? (isCloud ? 24 : 8));
  const gpuPresets = CANONICAL_DEVICE_PRESETS.filter((p) =>
    isCloud
      ? p.platformId === "workstation-cloud"
      : p.platformId === "gaming-gpu"
  );
  const closestPreset =
    gpuPresets.find((p) => p.defaultMemoryGiB === totalVram) ??
    gpuPresets.reduce((best, curr) =>
      Math.abs(curr.defaultMemoryGiB - totalVram) <
        Math.abs(best.defaultMemoryGiB - totalVram)
        ? curr
        : best
    );

  const presetId =
    isCloud && totalVram === 15
      ? "cloud-colab-t4-15"
      : closestPreset?.id ?? "gpu-custom";
  const reserve = computeCanonicalOsReserveGiB({
    presetId,
    platformId: isCloud ? "workstation-cloud" : "gaming-gpu",
    memoryKind: "GPU VRAM",
    totalInstalledGiB: totalVram,
    gpuCount: 1,
    reserveMode: isCloud ? "headless" : "desktop",
  });
  const usable = Math.max(1.5, Math.round((totalVram - reserve) * 10) / 10);

  return {
    totalDeviceRamGb: totalVram,
    usableDeviceRamGb: usable,
    usableRamSource: isCloud
      ? "Headless CUDA/ROCm context reserve"
      : "Desktop GPU driver/display reserve",
    memoryKindLabel: "GPU VRAM",
    targetOs: "linux",
    hardwarePlatformId: presetId,
    hasExactHardwareBandwidth: Boolean(closestPreset),
    bandwidthGBpsMin: closestPreset?.bandwidthGBpsMin ?? null,
    bandwidthGBpsMax: closestPreset?.bandwidthGBpsMax ?? null,
    efficiencyFactorRange: closestPreset?.efficiencyFactorRange ?? [0.65, 0.82],
    memoryType: closestPreset?.memoryType ?? "GDDR6/HBM",
    gpuCount: 1,
    supportsFp8: closestPreset?.capabilities.fp8 ?? false,
  };
}

function classifyRejectionStage(
  evalResult: FullCompatibilityEvaluation,
  requireOffline: boolean
): RejectedAdvisorCandidate["stage"] {
  if (evalResult.stage1License.status !== "eligible") return "license";
  if (
    requireOffline &&
    !evalResult.stage2Runtime.offlineExecutable &&
    /api only|no downloadable weights/i.test(
      evalResult.stage2Runtime.modelFormat
    )
  ) {
    return "offline";
  }
  if (evalResult.stage2Runtime.overallStatus !== "Verified") return "runtime";
  if (requireOffline && !evalResult.stage2Runtime.offlineExecutable) {
    return "offline";
  }
  if (
    evalResult.stage4Memory.classification === "Incompatible" ||
    evalResult.stage4Memory.classification === "Unverified"
  ) {
    return "memory";
  }
  return "task";
}

function mapTaskFitToUiBadge(
  fit: "strong" | "capable" | "limited" | "insufficient_evidence" | "unsuitable"
): AdvisorTaskSuitability["fit"] {
  if (fit === "strong") return "ideal";
  if (fit === "capable") return "capable";
  if (fit === "limited") return "limited";
  return "unverified";
}

function computeIntentWeightedScore(params: {
  readonly priority: AdvisorPriority;
  readonly preferSmallFast: boolean;
  readonly paramBillions: number | null;
  readonly activeParamBillions: number | null;
  readonly precisionRetentionScore: number;
  readonly safeContextTokens: number | null;
  readonly targetContextTokens: number;
  readonly estTokPerSec: number | null;
  readonly requiredMemoryGb: number | null;
  readonly usableMemoryGb: number | null;
  readonly createdAt: string | null | undefined;
  readonly isSuperseded: boolean;
  readonly generationNumber: number | null;
  readonly isOfficialPublisher: boolean;
  readonly isDedicatedCoder: boolean;
  readonly isChatAndCodingHybrid: boolean;
  readonly task: AdvisorTaskId;
  readonly downloads30d: number;
  readonly likes: number;
}): number {
  const {
    priority,
    preferSmallFast,
    paramBillions,
    activeParamBillions,
    precisionRetentionScore,
    safeContextTokens,
    targetContextTokens,
    estTokPerSec,
    requiredMemoryGb,
    usableMemoryGb,
    createdAt,
    isSuperseded,
    generationNumber,
    isOfficialPublisher,
    isDedicatedCoder,
    isChatAndCodingHybrid,
    task,
    downloads30d,
    likes,
  } = params;

  const effectiveMode: AdvisorPriority =
    preferSmallFast && priority === "balanced" ? "speed" : priority;

  // 1. Task Quality [0..100]
  const pB = Math.max(0.25, paramBillions ?? 1);
  let taskQuality = Math.min(82, Math.max(15, Math.log2(pB) * 18 + 20));
  const ageYears = getModelAgeYears(createdAt);
  if (ageYears !== null) {
    if (ageYears <= 1.2) taskQuality += 10;
    else if (ageYears <= 2.2) taskQuality += 4;
    else if (ageYears > 3.0) taskQuality -= 14;
  }
  if (generationNumber !== null && generationNumber >= 3.0) {
    taskQuality += 8;
  }
  if (isSuperseded) {
    taskQuality -= 22;
  }
  if ((task === "coding" || isChatAndCodingHybrid) && isDedicatedCoder) {
    taskQuality += 10;
  } else if (task === "chat" && !isChatAndCodingHybrid && isDedicatedCoder) {
    taskQuality -= 14;
  }
  taskQuality = Math.max(0, Math.min(100, taskQuality));

  // 2. Precision Retention [0..100]
  const precisionRetention = Math.max(0, Math.min(100, precisionRetentionScore));

  // 3. Context Fit [0..100]
  const ctx = safeContextTokens ?? targetContextTokens;
  const contextFit = Math.max(
    10,
    Math.min(100, Math.round((Math.min(ctx, 131_072) / Math.max(targetContextTokens, 4096)) * 35 + 45))
  );

  // 4. Decode Speed [0..100] (uses measured/estimated tok/s, or active-param efficiency when unknown)
  const effectiveActiveB = Math.max(0.25, activeParamBillions ?? pB);
  const decodeSpeed =
    estTokPerSec !== null
      ? Math.max(5, Math.min(100, Math.round(Math.log2(Math.max(1, estTokPerSec)) * 14)))
      : Math.max(10, Math.min(95, Math.round(95 - Math.log2(effectiveActiveB) * 14)));

  // 5. Memory Headroom [0..100]
  const freeGb =
    requiredMemoryGb !== null && usableMemoryGb !== null
      ? Math.max(0, usableMemoryGb - requiredMemoryGb)
      : null;
  const freeRatio =
    freeGb !== null && usableMemoryGb !== null && usableMemoryGb > 0
      ? freeGb / usableMemoryGb
      : 0.3;
  const memoryHeadroom = Math.max(
    5,
    Math.min(100, Math.round(freeRatio * 180 + (freeGb !== null && freeGb >= 2.0 ? 20 : 0)))
  );

  // 6. Ecosystem Maturity [0..100] (NEVER dominates Max Quality)
  const ecosystemMaturity = Math.max(
    0,
    Math.min(
      100,
      (isOfficialPublisher ? 35 : 10) +
        Math.min(35, Math.log10(likes + 1) * 9) +
        Math.min(30, Math.log10(downloads30d + 1) * 4.5)
    )
  );

  switch (effectiveMode) {
    case "quality":
      return (
        0.55 * taskQuality +
        0.2 * precisionRetention +
        0.15 * contextFit +
        0.1 * decodeSpeed
      );
    case "speed":
      return (
        0.55 * decodeSpeed +
        0.25 * taskQuality +
        0.2 * memoryHeadroom
      );
    case "low-cost":
      return (
        0.45 * memoryHeadroom +
        0.35 * decodeSpeed +
        0.2 * taskQuality
      );
    case "balanced":
    default:
      return (
        0.35 * taskQuality +
        0.3 * decodeSpeed +
        0.2 * memoryHeadroom +
        0.15 * ecosystemMaturity
      );
  }
}

/**
 * Pure, deterministic recommendation engine over Hugging Face model candidates.
 * Evaluates every candidate through the decoupled 5-stage compatibility pipeline
 * (`@/core/sizing-engine`) and ranks strictly by hierarchical compatibility evidence.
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

  const requireOffline = effectiveDeployment !== "hosted-api";
  const isColabT4 =
    requireOffline &&
    req.computeMode === "cloud-gpu" &&
    (req.vramGb ?? 24) === 15;
  const isMultiGpuDatacenter =
    requireOffline &&
    (req.computeMode === "cloud-gpu" || req.computeMode === "dedicated-gpu") &&
    (req.vramGb ?? 0) > 192;

  const mobileTier =
    req.computeMode === "mobile-edge"
      ? resolveMobileProfileForRam(req.ramGb, req.mobileOs)
      : null;
  const envelope = resolveHardwarePipelineEnvelope(req, effectiveDeployment);
  const hardwareSpec = mapComputeToHardwareSpec(req, effectiveDeployment);
  const targetContextTokens =
    req.contextTokens ?? (req.computeMode === "mobile-edge" ? 2048 : 4096);

  const isEnterpriseGovernance =
    req.dataSensitivity === "internal" ||
    req.dataSensitivity === "confidential" ||
    strictPrivacy;

  const effectiveLicenseAllowlist: readonly string[] | null =
    req.licenseAllowlist && req.licenseAllowlist.length > 0
      ? req.licenseAllowlist
      : isEnterpriseGovernance
        ? ["Apache-2.0", "MIT"]
        : null;

  const computeConstraintLabel =
    effectiveDeployment === "hosted-api"
      ? "Remote Serverless API (no local GPU required)"
      : mobileTier
        ? `Mobile / Edge (${envelope.totalDeviceRamGb} GB Unified RAM · ~${envelope.usableDeviceRamGb} GB usable)`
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

  const allowlistText = effectiveLicenseAllowlist
    ? effectiveLicenseAllowlist.join(" / ")
    : "Permissive commercial";

  const sensitivityConstraint =
    req.dataSensitivity === "internal"
      ? effectiveDeployment === "hosted-api"
        ? `Data sensitivity: internal — Permissive commercial licenses only (${allowlistText}) · Official publishers`
        : `Data sensitivity: internal — Permissive commercial licenses only (${allowlistText}) · Zero external API calls`
      : req.dataSensitivity === "confidential"
        ? `Data sensitivity: confidential — Air-gapped local/VPC only · Permissive commercial licenses (${allowlistText})`
        : "Data sensitivity: public";

  const appliedConstraints: string[] = [
    isChatAndCodingHybrid
      ? "Task: Chat + Coding Hybrid (text-generation)"
      : `Task: ${taskCfg.label} (${taskCfg.pipelineTag})`,
    `Deployment: ${effectiveDeployment === "local-offline"
      ? "Local / Offline"
      : effectiveDeployment === "private-cloud"
        ? "Private Cloud"
        : "Hosted API"
    }`,
    `Compute: ${computeConstraintLabel}`,
    sensitivityConstraint,
    `Optimization: ${req.priority === "speed"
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
    availableRamGb: req.availableRamGb,
    vramGb: req.vramGb,
    deploymentMode: effectiveDeployment,
    dataSensitivity: req.dataSensitivity,
  });
  if (!validation.valid) {
    return {
      recommendations: [],
      rejectedCandidates: [],
      appliedConstraints,
      validationWarnings: validation.warnings,
      emptyReason: validation.errors[0]!,
    };
  }

  const seen = new Set<string>();
  const rejectedCandidates: RejectedAdvisorCandidate[] = [];
  const scored: Array<
    AdvisorRecommendation & {
      readonly rawScore: number;
      readonly paramBillions: number;
      readonly pipelineEval: FullCompatibilityEvaluation;
    }
  > = [];

  // Pre-scan candidate pool for highest generation per (family, sizeBracket)
  const candidateIdsLower = new Set(candidates.map((c) => c.id.toLowerCase()));
  const maxGenByFamilySize = new Map<string, number>();
  for (const c of candidates) {
    const fg = parseModelFamilyAndGeneration(c.id);
    if (!fg) continue;
    const fgKey = `${fg.family}:${fg.sizeBracket}`;
    const prev = maxGenByFamilySize.get(fgKey) ?? 0;
    if (fg.generation > prev) {
      maxGenByFamilySize.set(fgKey, fg.generation);
    }
  }

  for (const meta of candidates) {
    const key = meta.id.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const lifecycle = evaluateLifecycleStatus(meta.id, meta);
    if (!lifecycle.active) {
      rejectedCandidates.push({
        repoId: meta.id,
        modelName: meta.id.split("/")[1] ?? meta.id,
        stage: "governance",
        reasons: [lifecycle.reason ?? "Inactive repository."],
      });
      continue;
    }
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
      if (
        candTag !== "feature-extraction" &&
        candTag !== "sentence-similarity"
      ) {
        continue;
      }
    } else if (candTag !== taskCfg.pipelineTag) {
      continue;
    }

    // Quality floor for open Hub searches (skip only for small explicit audit pools)
    const likes = meta.likes ?? 0;
    const downloads = meta.downloads ?? 0;
    if (candidates.length > 20 && likes < 25 && downloads < 15_000) continue;

    const injectedConfig = req.configByRepoId?.[key] ?? null;
    const report = buildEvalReport(meta, injectedConfig);

    // 2. Strict Modality / Workload Family Match
    if (report.hardware.workloadFamily !== taskCfg.workloadFamily) continue;

    // Dedicated coder check for coding-only mode
    const isDedicatedCoder =
      CURATED_CODING_REPO_IDS.has(key) ||
      /coder|codestral|starcoder|codellama|deepseek-coder|codegemma/i.test(
        meta.id
      );

    if (req.task === "coding" && !isChatAndCodingHybrid && !isDedicatedCoder) {
      continue;
    }

    // Hosted API gate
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

    // Origin Jurisdiction Gate (checks BOTH publisher origin AND baseModelOrigin)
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
      tags.has("custom_code") ||
      Boolean(injectedConfig?.auto_map) ||
      Boolean(meta.config?.auto_map);
    const hasSafeWeightFormat =
      Boolean(meta.safetensors?.total) ||
      tags.has("safetensors") ||
      tags.has("gguf") ||
      /gguf/i.test(meta.id);

    const { format: repoNativeFormatRaw, backends: legacyBackends } =
      detectFormatAndBackends(meta, report, req.computeMode);
    const repoNativeFormat = repoNativeFormatRaw
      .replace(/^Safetensors\s*·\s*/i, "")
      .trim();
    const isNativeQuantized =
      /gguf|q4|q8|int4|int8|fp8|awq|gptq|mxfp4|1\.58-?bit|quantized/i.test(
        repoNativeFormat
      );
    const hasMlxFormat = /mlx/i.test(repoNativeFormatRaw);
    const isNative1Bit =
      report.hardware.nativePrecision === "Native 1.58-bit" ||
      /bitnet|b1\.58|1\.58-?bit/i.test(key);
    const isNativeMxfp4 =
      report.hardware.nativePrecision === "Native MXFP4" ||
      /mxfp4|gpt-oss-(?:20|120)b/i.test(key);

    const hasGgufInRepo =
      tags.has("gguf") ||
      /(?:^|[-_./])gguf(?:$|[-_./])/i.test(key) ||
      (meta.siblings ?? []).some((s) =>
        s.rfilename.toLowerCase().endsWith(".gguf")
      );
    const supportsAwqGptq = !/qwen3_5|qwen4|mamba|rwkv|bitnet/i.test(
      `${injectedConfig?.model_type ?? ""} ${key}`
    );

    // STAGE 2: Deployment-Aware Validated (Runtime, Format) Tuples
    const validTuples = resolveValidRuntimeFormatTuples({
      deploymentMode: effectiveDeployment,
      deploymentIntent: req.deploymentIntent,
      computeMode: req.computeMode,
      workloadFamily: taskCfg.workloadFamily,
      isNative1Bit,
      isNativeMxfp4,
      hasVerifiedGguf: hasGgufInRepo,
      hasMlx: hasMlxFormat,
      supportsFp8: envelope.supportsFp8,
      supportsAwqGptq,
      nativeFormat: repoNativeFormat,
      selectedBackend: req.selectedBackend ?? null,
    });

    // STAGE 3: Dynamic Precision Ladder — evaluate surviving (runtime, format) tuples against usable RAM/VRAM
    type TupleEvaluation = {
      readonly tuple: ValidatedRuntimeFormatTuple;
      readonly evalResult: FullCompatibilityEvaluation;
    };

    const evaluatedTuples: TupleEvaluation[] = validTuples.map((tuple) => ({
      tuple,
      evalResult: runFiveStageCompatibilityPipeline({
        repoId: meta.id,
        metadata: meta,
        config: injectedConfig,
        workloadFamily: taskCfg.workloadFamily,
        parameterBillions: report.hardware.parameterBillions,
        activeParameterBillions: report.hardware.activeParameterBillions,
        tuningStatus: report.taxonomy.tuningStatus,
        baseModel: report.taxonomy.baseModel,
        isOfficialPublisher,
        isDedicatedCoderCatalog: isDedicatedCoder,
        task: req.task,
        isChatAndCodingHybrid,
        computeMode: req.computeMode,
        targetOs: envelope.targetOs,
        requireOffline,
        licenseAllowlist: effectiveLicenseAllowlist,
        requireCommercialPermissive:
          isEnterpriseGovernance || parsedNotes.requireCommercialLicense,
        totalDeviceRamGb: envelope.totalDeviceRamGb,
        usableDeviceRamGb: envelope.usableDeviceRamGb,
        usableRamSource: envelope.usableRamSource,
        contextTokens: targetContextTokens,
        kvPrecision: "fp16",
        quantizationId: tuple.quantizationId,
        selectedBackend: tuple.runtime,
        requestedQuantization: tuple.formatLabel,
        hardwarePlatformId: envelope.hardwarePlatformId,
        hasExactHardwareBandwidth: envelope.hasExactHardwareBandwidth,
        bandwidthGBpsMin: envelope.bandwidthGBpsMin,
        bandwidthGBpsMax: envelope.bandwidthGBpsMax,
        efficiencyFactorRange: envelope.efficiencyFactorRange,
        memoryType: envelope.memoryType,
        gpuCount: envelope.gpuCount,
        customMemoryMargins: req.customMemoryMargins,
        measuredBenchmarks: req.measuredBenchmarks,
      }),
    }));

    const fittingTuples = evaluatedTuples.filter(
      (item) =>
        item.evalResult.stage4Memory.classification !== "Incompatible" &&
        item.evalResult.stage4Memory.classification !== "Unverified"
    );

    // Choose optimal tuple per user Optimization intent:
    // - Max Quality: highest-precision format that fits cleanly (never over-compresses to 4-bit when FP8/Q8/BF16 fits!)
    // - Max Speed: compact/fast format (4-bit / FP8 / MXFP4) maximizing throughput & batching headroom
    // - Balanced / Low-Cost: healthy headroom (>= 2.0 GiB free if available; Q4_K_M on <= 16 GB CPU)
    let chosenTupleEval: TupleEvaluation =
      evaluatedTuples[evaluatedTuples.length - 1] ?? evaluatedTuples[0]!;

    if (fittingTuples.length > 0) {
      if (req.priority === "quality") {
        // validTuples is ordered highest precision -> lowest
        chosenTupleEval = fittingTuples[0]!;
      } else if (req.priority === "speed" || req.priority === "low-cost") {
        // Prefer compact 4-bit / MXFP4 / FP8 for maximum decode speed & batch headroom
        const compactFit = [...fittingTuples]
          .reverse()
          .find((t) => t.tuple.quantizationId !== "fp16");
        chosenTupleEval = compactFit ?? fittingTuples[fittingTuples.length - 1]!;
      } else {
        // Balanced: on <= 16 GB CPU prefer Q4_K_M; otherwise pick highest precision with >= 2.0 GiB free headroom
        const isSmallCpu =
          req.computeMode === "cpu-only" &&
          req.ramGb <= 16 &&
          (report.hardware.parameterBillions ?? 99) <= 3.0;
        if (isSmallCpu) {
          chosenTupleEval =
            fittingTuples.find((t) => t.tuple.quantizationId === "int4") ??
            fittingTuples[fittingTuples.length - 1]!;
        } else {
          const comfortableFit = fittingTuples.find(
            (t) => (t.evalResult.stage4Memory.remainingHeadroomGb ?? 0) >= 2.0
          );
          chosenTupleEval = comfortableFit ?? fittingTuples[fittingTuples.length - 1]!;
        }
      }
    }

    const selectedTuple = chosenTupleEval.tuple;
    const pipelineEval = chosenTupleEval.evalResult;
    const hwEvalForAux =
      requireOffline ? evaluateCustomHardware(report, hardwareSpec) : null;

    // Enterprise governance publisher gate + strict privacy safety gate
    const governanceReasons: string[] = [];
    if (isEnterpriseGovernance && !isOfficialPublisher) {
      governanceReasons.push(
        `Governance: ${meta.id} is not from a verified official publisher (required for ${req.dataSensitivity} data).`
      );
    } else if (
      !isEnterpriseGovernance &&
      !isOfficialPublisher &&
      (downloads < 50_000 || pipelineEval.stage1License.status !== "eligible")
    ) {
      governanceReasons.push(
        `Governance: Community repo below 50k downloads or lacks permissive license.`
      );
    }
    if (strictPrivacy) {
      if (!hasSafeWeightFormat) {
        governanceReasons.push("Strict Privacy: No safe tensor weight format verified.");
      }
      if (requiresCustomCode) {
        governanceReasons.push("Strict Privacy: Requires trust_remote_code execution.");
      }
    }

    // For hosted API, local RAM is not a disqualifier; only license, task & governance apply
    const isQualified =
      effectiveDeployment === "hosted-api"
        ? pipelineEval.stage1License.status === "eligible" &&
        pipelineEval.stage3Task.overallFit !== "unsuitable" &&
        governanceReasons.length === 0
        : pipelineEval.qualified && governanceReasons.length === 0;

    if (!isQualified) {
      const reasons = [
        ...pipelineEval.disqualificationReasons,
        ...governanceReasons,
      ];
      rejectedCandidates.push({
        repoId: report.repoId,
        modelName: report.modelName,
        stage:
          governanceReasons.length > 0 &&
            pipelineEval.disqualificationReasons.length === 0
            ? "governance"
            : classifyRejectionStage(pipelineEval, requireOffline),
        reasons,
        compatibility: pipelineEval,
      });
      continue;
    }

    const paramsB = report.hardware.parameterBillions ?? 0;

    // Derive ALL memory, format, and speed values STRICTLY from pipelineEval (SSOT)
    const stage4 = pipelineEval.stage4Memory;
    const stage5 = pipelineEval.stage5Performance;
    const stage2 = pipelineEval.stage2Runtime;
    const stage3 = pipelineEval.stage3Task;

    const requiredMemoryGb =
      effectiveDeployment === "hosted-api"
        ? null
        : stage4.totalInferenceMemoryGb.value;
    const usableMemoryGb =
      effectiveDeployment === "hosted-api"
        ? null
        : stage4.usableDeviceRamGb.value;
    const totalSystemMemoryGb =
      effectiveDeployment === "hosted-api"
        ? null
        : stage4.totalDeviceRamGb.value;
    const weightsMemoryGb =
      effectiveDeployment === "hosted-api" ? null : stage4.weightMemoryGb.value;
    const kvAndOverheadGb =
      effectiveDeployment === "hosted-api"
        ? null
        : Math.round(
          ((stage4.kvCacheGb.value ?? 0) +
            (stage4.computeBuffersGb.value ?? 0) +
            (stage4.runtimeOverheadGb.value ?? 0)) *
          100
        ) / 100;
    const diskSpaceGb =
      effectiveDeployment === "hosted-api" ? null : stage4.modelFileSizeGb.value;

    // Strict runtime-format guard: never emit invalid (runtime, format) pairs
    const validLabel = isValidRuntimeFormatPair(
      selectedTuple.runtime,
      selectedTuple.formatLabel
    )
      ? selectedTuple.formatLabel
      : "BF16 (16-bit)";

    const evaluatedFormat: EvaluatedFormat = {
      precisionLabel: validLabel,
      weightFormat: validLabel,
      nativeQuant: isNativeQuantized ? selectedTuple.formatLabel : null,
      repoNativeFormat,
      requiresQuantization: selectedTuple.requiresQuantization,
      memoryGb: requiredMemoryGb ?? 0,
      weightsGb: weightsMemoryGb ?? Math.round(paramsB * 0.6 * 10) / 10,
    };

    const format = evaluatedFormat.requiresQuantization
      ? `${evaluatedFormat.precisionLabel} (from ${evaluatedFormat.repoNativeFormat})`
      : evaluatedFormat.precisionLabel;

    // Performance evidence — strictly from Stage 5 (ZERO fabricated tok/s!)
    const estTokPerSecRange =
      effectiveDeployment === "hosted-api" ? null : stage5.tokPerSecRange;
    const estTokPerSec =
      effectiveDeployment === "hosted-api" || stage5.tokPerSecRange === null
        ? null
        : stage5.kind === "measured_benchmark"
          ? stage5.tokPerSecRange[0]
          : Math.round(
            (stage5.tokPerSecRange[0] + stage5.tokPerSecRange[1]) / 2
          );
    const speedDisplayText =
      effectiveDeployment === "hosted-api" ? null : stage5.displayText;
    const speedFormulaText =
      effectiveDeployment === "hosted-api" ? null : stage5.formulaText;

    const cpuPrefillWarning: CpuPrefillWarning | null =
      effectiveDeployment !== "hosted-api" && req.computeMode === "cpu-only"
        ? (hwEvalForAux ?? evaluateCustomHardware(report, hardwareSpec))
          .cpuPrefillWarning ?? null
        : null;

    const safeContextTokens =
      effectiveDeployment === "hosted-api"
        ? stage3.contextTokens
        : (hwEvalForAux ?? evaluateCustomHardware(report, hardwareSpec))
          .safeContextTokens ?? stage4.contextTokensAssumed;

    const verifiedBackends: InferenceBackendId[] =
      effectiveDeployment === "private-cloud" && req.computeMode !== "cpu-only"
        ? [selectedTuple.runtime]
        : stage2.verifiedBackends.length > 0
          ? Array.from(new Set([selectedTuple.runtime, ...stage2.verifiedBackends])).filter(
              (b) => isValidRuntimeFormatPair(b, evaluatedFormat.precisionLabel)
            )
          : legacyBackends.filter((b) =>
              isValidRuntimeFormatPair(b, evaluatedFormat.precisionLabel)
            );

    const hardwareSummary =
      effectiveDeployment === "hosted-api"
        ? "Runs remotely via Hosted Inference API"
        : `${evaluatedFormat.memoryGb} GB est. runtime RAM of ${usableMemoryGb} GB usable (${totalSystemMemoryGb} GB total ${envelope.memoryKindLabel.toLowerCase()} · ${evaluatedFormat.precisionLabel} · ${stage4.classification})`;

    // Generational superseding check (family + parameter bracket + curated catalog)
    const familyGen = parseModelFamilyAndGeneration(meta.id);
    const catalogSuccessor = CATALOG_SUPERSEDED_BY.get(key);
    const hasNewerPoolGen =
      familyGen !== null &&
      (maxGenByFamilySize.get(`${familyGen.family}:${familyGen.sizeBracket}`) ??
        0) > familyGen.generation;
    const isSuperseded =
      hasNewerPoolGen ||
      (catalogSuccessor !== undefined &&
        candidateIdsLower.has(catalogSuccessor));

    const freeGbForWarning = stage4.remainingHeadroomGb;
    const concurrencyWarning: string | null =
      effectiveDeployment === "private-cloud" &&
        freeGbForWarning !== null &&
        freeGbForWarning < 1.5
        ? `Tight memory margin (${freeGbForWarning.toFixed(1)} GiB free): single-request only, OOM risk under concurrent API traffic.`
        : null;

    // --- Stage 4: Intent-Weighted Ranking Score ---
    const score = computeIntentWeightedScore({
      priority: req.priority,
      preferSmallFast: parsedNotes.preferSmallFast,
      paramBillions: report.hardware.parameterBillions,
      activeParamBillions: report.hardware.activeParameterBillions,
      precisionRetentionScore: selectedTuple.precisionRetentionScore,
      safeContextTokens,
      targetContextTokens,
      estTokPerSec,
      requiredMemoryGb,
      usableMemoryGb,
      createdAt: meta.createdAt,
      isSuperseded,
      generationNumber: familyGen?.generation ?? null,
      isOfficialPublisher,
      isDedicatedCoder,
      isChatAndCodingHybrid,
      task: req.task,
      downloads30d: downloads,
      likes,
    });

    // Honest, separate Privacy & Unverified Assessment
    const unknownOrUnverified: string[] = [
      "Training dataset audit and data-retention guarantees are not verified via public model metadata.",
    ];
    if (pipelineEval.stage1License.derivativeArtifactCaveat) {
      unknownOrUnverified.push(pipelineEval.stage1License.derivativeArtifactCaveat);
    }
    if (stage5.kind === "unknown") {
      unknownOrUnverified.push(PERFORMANCE_UNAVAILABLE_TEXT);
    }
    for (const m of stage4.missingInformation) {
      unknownOrUnverified.push(m);
    }
    if (stage3.benchmarkEvidence.length === 0) {
      unknownOrUnverified.push(
        "No structured benchmark table in model card metadata."
      );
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
          : "Review publisher model card and license notice before redistributing.",
      ],
      unknownOrUnverified,
    };

    const limitations: string[] = [...stage3.reasoningLimitations];
    if (report.gated) {
      limitations.push(
        "Gated repository: requires accepting publisher terms on Hugging Face."
      );
    }
    if (stage4.classification === "High risk") {
      limitations.push(stage4.explanation);
    }
    if (stage5.kind === "unknown") {
      limitations.push(PERFORMANCE_UNAVAILABLE_TEXT);
    }
    if (isColabT4) {
      limitations.push(
        "NVIDIA T4 (Turing) lacks native BF16 and FlashAttention-2. Run in FP16 or quantized Q4/Q8."
      );
    }
    if (isMultiGpuDatacenter) {
      limitations.push(
        `Multi-GPU datacenter pool (${req.vramGb} GB total VRAM): deploy with tensor parallelism (e.g. vLLM --tensor-parallel-size).`
      );
    }
    if (cpuPrefillWarning) {
      limitations.push(cpuPrefillWarning.detail);
    }
    if (mobileTier !== null && requireOffline && paramsB > 4.5) {
      limitations.push(
        "4.5B+ models on phones/tablets can cause thermal throttling and high battery drain; keep context <= 2K tokens."
      );
    }
    if (limitations.length === 0) {
      limitations.push(
        "Validate accuracy and latency on your own domain prompts before production."
      );
    }

    const mobileRec =
      mobileTier !== null && requireOffline
        ? resolveMobileRuntimeRecommendation(
          report.repoId,
          evaluatedFormat.precisionLabel,
          req.mobileOs
        )
        : null;
    const backendList =
      verifiedBackends.length > 0
        ? verifiedBackends.join(", ")
        : stage2.recommendedBackend ?? "llama.cpp";
    const multiGpuSuffix = isMultiGpuDatacenter
      ? " (multi-GPU tensor parallelism)"
      : "";

    let whySelected: string;
    if (effectiveDeployment === "hosted-api") {
      whySelected = `Qualified ${report.hardware.parameterDisplay} ${taskCfg.label.toLowerCase()} model available via hosted API (${report.license.displayName} license).`;
    } else if (mobileRec) {
      const perfNote =
        stage5.kind === "measured_benchmark" && speedDisplayText
          ? `, ${speedDisplayText}`
          : " (device speed unverified)";
      whySelected = `${stage4.classification} on mobile (~${requiredMemoryGb} GB est. runtime RAM from ~${diskSpaceGb} GB file at ${stage4.contextTokensAssumed.toLocaleString("en-US")} ctx, out of ${usableMemoryGb} GB usable${perfNote}). Verified runtime: ${backendList}. ${mobileRec.summary}`;
    } else {
      const speedBit =
        stage5.kind !== "unknown" && speedDisplayText
          ? `, ${speedDisplayText}`
          : "";
      switch (req.priority) {
        case "quality":
          whySelected = `Selected ${evaluatedFormat.precisionLabel} on ${backendList}${multiGpuSuffix} (${requiredMemoryGb} GB of ${usableMemoryGb} GB usable${speedBit}) for Max Quality—maximizes precision retention within your memory budget.`;
          break;
        case "speed":
          whySelected = `Selected ${evaluatedFormat.precisionLabel} on ${backendList}${multiGpuSuffix} (${requiredMemoryGb} GB used${speedBit}) for Max Speed and low-latency throughput.`;
          break;
        case "low-cost":
          whySelected = `Lightweight ${evaluatedFormat.precisionLabel} fit on ${backendList}${multiGpuSuffix} (~${requiredMemoryGb} GB used, ${report.license.displayName}) for lowest hardware footprint.`;
          break;
        default:
          whySelected = `Balanced ${evaluatedFormat.precisionLabel} deployment on ${backendList}${multiGpuSuffix} (~${requiredMemoryGb} GB of ${usableMemoryGb} GB usable${speedBit}) for production stability.`;
          break;
      }
    }

    // Honest Stage 3 Task Suitability Badges (never fakes Coding capability!)
    const taskSuitability: readonly AdvisorTaskSuitability[] | undefined =
      isChatAndCodingHybrid
        ? isDedicatedCoder
          ? [
            {
              task: "Coding & Debug",
              fit: mapTaskFitToUiBadge(
                stage3.codingFit ?? "insufficient_evidence"
              ),
            },
            {
              task: "Chat & Assistant",
              fit: mapTaskFitToUiBadge(stage3.chatFit),
            },
          ]
          : [
            {
              task: "Chat & Assistant",
              fit: mapTaskFitToUiBadge(stage3.chatFit),
            },
            {
              task: "Coding & Debug",
              fit: mapTaskFitToUiBadge(
                stage3.codingFit ?? "insufficient_evidence"
              ),
            },
          ]
        : undefined;

    const zeroInternetReady =
      requireOffline &&
      stage2.offlineExecutable &&
      hasSafeWeightFormat &&
      !requiresCustomCode;

    const plainEnglish = buildPlainEnglishSummary(
      estTokPerSec,
      safeContextTokens,
      requiredMemoryGb,
      usableMemoryGb,
      effectiveDeployment,
      req.computeMode,
      req.task,
      stage5.kind,
      stage4.classification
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
      requiredMemoryGb,
      usableMemoryGb,
      totalSystemMemoryGb,
      weightsMemoryGb,
      kvAndOverheadGb,
      diskSpaceGb,
      evaluatedFormat,
      estTokPerSec,
      estTokPerSecRange,
      speedDisplayText,
      speedFormulaText,
      cpuPrefillWarning,
      slotRole: null,
      safeContextTokens,
      deploymentMethod:
        effectiveDeployment === "hosted-api"
          ? "Hosted Inference API"
          : mobileRec
            ? `Mobile (${mobileRec.appLabel})`
            : effectiveDeployment === "private-cloud"
              ? "Private Cloud Self-Hosted"
              : "Local / Offline",
      modelFormat: format,
      compatibleBackends: verifiedBackends,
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
      concurrencyWarning,
      downloads30d: downloads,
      likes,
      score: Math.round(score * 10) / 10,
      compatibility: pipelineEval,
      rawScore: score,
      paramBillions: paramsB,
      pipelineEval,
    });
  }

  // STRICT 7-LEVEL HIERARCHICAL SORT (Hard compatibility stages ALWAYS precede optimization score!)
  scored.sort((a, b) =>
    compareFiveStageEvaluations(
      { eval: a.pipelineEval, optimizationScore: a.rawScore },
      { eval: b.pipelineEval, optimizationScore: b.rawScore },
      requireOffline,
      {
        priority: req.priority,
        isHostedApi: effectiveDeployment === "hosted-api",
      }
    )
  );

  const getModelFamilyKey = (repoId: string, author: string): string => {
    const parsed = parseModelFamilyAndGeneration(repoId);
    if (parsed) return parsed.family;
    const modelPart = (repoId.includes("/") ? repoId.split("/")[1]! : repoId)
      .toLowerCase()
      .trim();
    if (/^qwen/.test(modelPart)) return "qwen";
    if (/^llama/.test(modelPart)) return "llama";
    if (/^gemma/.test(modelPart)) return "gemma";
    if (/^codestral/.test(modelPart)) return "codestral";
    if (/^mistral|^ministral/.test(modelPart)) return "mistral";
    if (/^phi/.test(modelPart)) return "phi";
    if (/^granite/.test(modelPart)) return "granite";
    if (/^smollm/.test(modelPart)) return "smollm";
    if (/^bitnet/.test(modelPart)) return "bitnet";
    if (/^deepseek/.test(modelPart)) return "deepseek";
    if (/^gpt-oss/.test(modelPart)) return "gpt-oss";
    return author.toLowerCase();
  };

  type ScoredRec = AdvisorRecommendation & {
    readonly rawScore: number;
    readonly paramBillions: number;
    readonly pipelineEval: FullCompatibilityEvaluation;
  };

  // Deduplicate sibling packaging variants first (keep highest-ranked variant per canonical model)
  const dedupedScored: ScoredRec[] = [];
  const seenCanonicalFirst = new Set<string>();
  for (const item of scored) {
    const ck = getCanonicalModelKey(item.repoId);
    if (seenCanonicalFirst.has(ck)) continue;
    seenCanonicalFirst.add(ck);
    dedupedScored.push(item);
  }

  const pickedWithMeta: Array<ScoredRec & { readonly assignedSlotRole?: string }> = [];
  const usedFamilies = new Set<string>();
  const usedOrgs = new Set<string>();
  const usedCanonical = new Set<string>();
  const usedOrigins = new Set<string>();

  const pushPick = (item: ScoredRec, slotRole?: string) => {
    usedFamilies.add(getModelFamilyKey(item.repoId, item.author));
    usedOrgs.add(item.author.toLowerCase());
    usedCanonical.add(getCanonicalModelKey(item.repoId));
    if (item.origin.code !== "UNKNOWN") usedOrigins.add(item.origin.code);
    pickedWithMeta.push({ ...item, assignedSlotRole: slotRole });
  };

  const isBalancedLocalLlm =
    req.priority === "balanced" &&
    effectiveDeployment !== "hosted-api" &&
    (req.task === "chat" || req.task === "coding") &&
    dedupedScored.length >= 2;

  if (isBalancedLocalLlm) {
    // Slot #1: Best Overall Balance
    const slot1 = dedupedScored[0];
    if (slot1) {
      pushPick(slot1, "Best Overall Balance");
    }

    // Slot #2: Higher-Intelligence Tier (from qualified pool only, distinct family, >= 2.0 GiB free)
    if (slot1 && pickedWithMeta.length < 3) {
      const higherTierCandidates = dedupedScored
        .filter((c) => {
          const fam = getModelFamilyKey(c.repoId, c.author);
          if (usedFamilies.has(fam)) return false;
          if (usedCanonical.has(getCanonicalModelKey(c.repoId))) return false;
          const freeGb = c.pipelineEval.stage4Memory.remainingHeadroomGb ?? 0;
          return (
            c.licenseStatus === "allowed" &&
            c.paramBillions > slot1.paramBillions * 1.15 &&
            freeGb >= 2.0
          );
        })
        .sort(
          (a, b) =>
            b.paramBillions - a.paramBillions || b.rawScore - a.rawScore
        );

      const slot2 = higherTierCandidates[0];
      if (slot2) {
        pushPick(slot2, "Higher-Intelligence Tier");
      }
    }

    // Slot #3: Ultra-Light / Diverse Origin (from qualified pool only)
    if (pickedWithMeta.length < 3) {
      const ultraLightCandidates = dedupedScored
        .filter((c) => {
          const fam = getModelFamilyKey(c.repoId, c.author);
          if (usedFamilies.has(fam)) return false;
          if (usedCanonical.has(getCanonicalModelKey(c.repoId))) return false;
          return (
            (c.requiredMemoryGb !== null && c.requiredMemoryGb <= 2.2) ||
            c.paramBillions <= 2.5
          );
        })
        .sort((a, b) => {
          const aNewOrigin =
            a.origin.code !== "UNKNOWN" && !usedOrigins.has(a.origin.code)
              ? 1
              : 0;
          const bNewOrigin =
            b.origin.code !== "UNKNOWN" && !usedOrigins.has(b.origin.code)
              ? 1
              : 0;
          if (aNewOrigin !== bNewOrigin) return bNewOrigin - aNewOrigin;
          return b.rawScore - a.rawScore;
        });

      const slot3 = ultraLightCandidates[0];
      if (slot3) {
        pushPick(slot3, "Ultra-Light / Diverse Origin");
      }
    }
  }

  // Fill remaining slots (up to 3) strictly capping at 1 model per family/org when distinct families exist
  for (const item of dedupedScored) {
    if (pickedWithMeta.length >= 3) break;
    const ck = getCanonicalModelKey(item.repoId);
    if (usedCanonical.has(ck)) continue;
    const fam = getModelFamilyKey(item.repoId, item.author);
    const org = item.author.toLowerCase();
    if (usedFamilies.has(fam) || usedOrgs.has(org)) continue;
    pushPick(item);
  }

  // Relax org cap only if < 3 distinct orgs exist, while still preferring distinct families
  if (pickedWithMeta.length < 3) {
    for (const item of dedupedScored) {
      if (pickedWithMeta.length >= 3) break;
      const ck = getCanonicalModelKey(item.repoId);
      if (usedCanonical.has(ck)) continue;
      const fam = getModelFamilyKey(item.repoId, item.author);
      if (usedFamilies.has(fam)) continue;
      pushPick(item);
    }
  }

  if (pickedWithMeta.length < 3) {
    const authorCounts = new Map<string, number>();
    for (const p of pickedWithMeta) {
      const a = p.author.toLowerCase();
      authorCounts.set(a, (authorCounts.get(a) ?? 0) + 1);
    }
    for (const item of dedupedScored) {
      if (pickedWithMeta.length >= 3) break;
      const ck = getCanonicalModelKey(item.repoId);
      if (usedCanonical.has(ck)) continue;
      const count = authorCounts.get(item.author.toLowerCase()) ?? 0;
      if (count >= 2 && dedupedScored.length > 3) continue;
      authorCounts.set(item.author.toLowerCase(), count + 1);
      pushPick(item);
    }
  }

  const winner = pickedWithMeta[0];
  const picked: AdvisorRecommendation[] = pickedWithMeta.map((item, idx) => {
    const {
      rawScore: _raw,
      paramBillions: _pb,
      pipelineEval: _pe,
      assignedSlotRole,
      ...clean
    } = item;
    if (idx === 0 || !winner) {
      return {
        ...clean,
        slotRole: assignedSlotRole ?? null,
      };
    }
    return {
      ...clean,
      slotRole: assignedSlotRole ?? null,
      whySelected: buildComparativeWhySelected(
        item,
        winner,
        effectiveDeployment
      ),
    };
  });

  return {
    recommendations: picked,
    rejectedCandidates,
    appliedConstraints,
    validationWarnings: validation.warnings,
    emptyReason:
      picked.length === 0
        ? "No verified compatible models matched your exact task, runtime, hardware memory, and licensing constraints. Review rejected candidates or try increasing available memory, adjusting context length, or changing compute mode."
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
    req.availableRamGb ?? null,
    req.vramGb ?? null,
    req.contextTokens ?? null,
    req.mobileOs ?? null,
    [...(req.licenseAllowlist ?? [])].sort(),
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
        (req.computeMode === "cpu-only" || req.computeMode === "mobile-edge") &&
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
