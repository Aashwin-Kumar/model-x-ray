import type { CpuPrefillWarning } from "@/core/sizing-engine";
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
 * Pure, exhaustively-typed SSOT headroom copy formatter.
 * Enforces deployment isolation so `private_cloud` and `edge_headless` NEVER emit
 * desktop strings ("IDE", "browser", "heavy apps").
 */
export function getHeadroomStatus(
  freeGiB: number,
  totalUsableGiB: number,
  deploymentTarget: DeploymentTarget
): string {
  const safeTotal = Math.max(0.1, totalUsableGiB);
  const freeRatio = freeGiB / safeTotal;

  switch (deploymentTarget) {
    case "local_desktop": {
      if (freeRatio >= 0.25) return "Comfortable headroom (IDE + browser safe)";
      if (freeRatio >= 0.12) return "Moderate headroom (light multitasking)";
      return "Tight fit (close heavy apps first)";
    }
    case "edge_headless": {
      if (freeRatio < 0.15 || freeGiB < 0.7) {
        return "Tight fit (OS memory kill risk if background apps run)";
      }
      if (freeRatio >= 0.28) {
        return "Safe phone headroom (below OS memory limit)";
      }
      return "Moderate fit (keep context <= 4K)";
    }
    case "private_cloud": {
      if (freeRatio < 0.1 || freeGiB < 1.5) {
        return "Tight fit: single-request only (OOM risk under concurrency)";
      }
      if (freeRatio >= 0.2 && freeGiB >= 2.5) {
        return "Healthy headroom (API server + 4K–8K ctx)";
      }
      return "Moderate headroom (limit concurrent requests)";
    }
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
  task?: AdvisorTaskId
): AdvisorPlainEnglishSummary {
  let speedLabel: string | null = null;
  if (deploymentMode === "hosted-api") {
    speedLabel = "Cloud API speed";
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
    headroomLabel = getHeadroomStatus(freeGb, usableMemoryGb, deploymentTarget);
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
    params.usableMemoryGb - params.requiredMemoryGb >= 3
  ) {
    gains.push(
      params.effectiveDeployment === "private-cloud"
        ? "Fits your VPC memory budget with healthy API serving headroom"
        : "Fits your hardware with comfortable multitasking headroom"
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
    params.usableMemoryGb - params.requiredMemoryGb < 1.5
  ) {
    losses.push(
      params.effectiveDeployment === "private-cloud"
        ? "Tight memory margin (<1.5 GiB free): single-request only, OOM risk under concurrent API traffic"
        : "Tight memory margin: close heavy apps first"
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

  const speedCompare =
    item.speedDisplayText && winner.speedDisplayText
      ? `${item.speedDisplayText} vs. ${winner.speedDisplayText}`
      : item.speedDisplayText ?? "";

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

  const mobileTier =
    req.computeMode === "mobile-edge" ? resolveMobileProfileForRam(req.ramGb) : null;
  const hardwareSpec = mapComputeToHardwareSpec(req, effectiveDeployment);
  const computeConstraintLabel =
    effectiveDeployment === "hosted-api"
      ? "Remote Serverless API (no local GPU required)"
      : mobileTier
        ? `Mobile / Edge (${mobileTier.ramGb} GB Unified RAM · ~${mobileTier.usableGb} GB usable)`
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

  const sensitivityConstraint =
    req.dataSensitivity === "internal"
      ? effectiveDeployment === "hosted-api"
        ? "Data sensitivity: internal — Permissive commercial licenses only (Apache 2.0 / MIT) · Official publishers"
        : "Data sensitivity: internal — Permissive commercial licenses only (Apache 2.0 / MIT) · Zero external API calls"
      : req.dataSensitivity === "confidential"
        ? "Data sensitivity: confidential — Air-gapped local/VPC only · Permissive commercial licenses (Apache 2.0 / MIT)"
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
  const scored: Array<
    AdvisorRecommendation & {
      readonly rawScore: number;
      readonly paramBillions: number;
    }
  > = [];

  // Pre-scan candidate pool for highest generation per (family, sizeBracket) so newer
  // generations (e.g. Qwen3-14B) supersede older equivalents (e.g. Qwen2.5-14B-Instruct).
  const candidateIdsLower = new Set(candidates.map((c) => c.id.toLowerCase()));
  const maxGenByFamilySize = new Map<string, number>();
  for (const c of candidates) {
    const fg = parseModelFamilyAndGeneration(c.id);
    if (!fg) continue;
    const key = `${fg.family}:${fg.sizeBracket}`;
    const prev = maxGenByFamilySize.get(key) ?? 0;
    if (fg.generation > prev) {
      maxGenByFamilySize.set(key, fg.generation);
    }
  }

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
    const isNativeQuantized = /gguf|q4|q8|int4|int8|fp8|awq|gptq|mxfp4|1\.58-?bit|quantized/i.test(
      repoNativeFormat
    );
    const hasMlxFormat = /mlx/i.test(repoNativeFormatRaw);
    const paramsB = report.hardware.parameterBillions;

    // Hard Mobile/Edge Guard: never recommend models above the phone tier's sustained thermal/RAM ceiling
    if (
      effectiveDeployment !== "hosted-api" &&
      mobileTier !== null &&
      paramsB > mobileTier.maxParamBillions
    ) {
      continue;
    }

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
    let estTokPerSecRange: readonly [number, number] | null = null;
    let speedDisplayText: string | null = null;
    let speedFormulaText: string | null = null;
    let cpuPrefillWarning: CpuPrefillWarning | null = null;
    let evaluatedFormat: EvaluatedFormat = {
      precisionLabel: repoNativeFormat,
      weightFormat: repoNativeFormat,
      nativeQuant: isNativeQuantized ? repoNativeFormat : null,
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
      estTokPerSecRange = hwEval.estimatedTokPerSecRange ?? null;
      speedDisplayText = hwEval.speedDisplayText ?? null;
      speedFormulaText = hwEval.speedFormulaText ?? null;
      cpuPrefillWarning = hwEval.cpuPrefillWarning ?? null;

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

      const resolvedFormat = resolveStandardizedWeightFormat({
        repoNativeFormat,
        nativePrecision: report.hardware.nativePrecision,
        chosenTitleLower,
        derivedWeightsGb: derivedWeights,
        paramsB,
        computeMode: req.computeMode,
        isNativeQuantized,
        hasMlx: hasMlxFormat,
      });

      weightsMemoryGb = Math.round(resolvedFormat.weightsGb * 10) / 10;
      kvAndOverheadGb = Math.max(
        0.1,
        Math.round(Math.max(0.1, requiredMemoryGb - weightsMemoryGb) * 10) / 10
      );

      evaluatedFormat = {
        precisionLabel: resolvedFormat.precisionLabel,
        weightFormat: resolvedFormat.weightFormat,
        nativeQuant: resolvedFormat.nativeQuant,
        repoNativeFormat,
        requiresQuantization: resolvedFormat.requiresQuantization,
        memoryGb: requiredMemoryGb,
        weightsGb: weightsMemoryGb,
      };

      const speedTag = speedDisplayText ? ` (${speedDisplayText})` : "";
      hardwareSummary = `${evaluatedFormat.memoryGb} GB used of ${usableMemoryGb} GB usable (${totalSystemMemoryGb} GB total ${hwEval.memoryKindLabel.toLowerCase()} · ${evaluatedFormat.precisionLabel})${speedTag}`;
    }

    const format = evaluatedFormat.requiresQuantization
      ? `${evaluatedFormat.precisionLabel} (from ${evaluatedFormat.repoNativeFormat})`
      : evaluatedFormat.precisionLabel;

    // Generational superseding check (family + parameter bracket + curated catalog)
    const familyGen = parseModelFamilyAndGeneration(meta.id);
    const catalogSuccessor = CATALOG_SUPERSEDED_BY.get(meta.id.toLowerCase());
    const hasNewerPoolGen =
      familyGen !== null &&
      (maxGenByFamilySize.get(`${familyGen.family}:${familyGen.sizeBracket}`) ?? 0) >
      familyGen.generation;
    const isSuperseded =
      hasNewerPoolGen ||
      (catalogSuccessor !== undefined && candidateIdsLower.has(catalogSuccessor));

    const freeGbForWarning =
      requiredMemoryGb !== null && usableMemoryGb !== null
        ? Math.max(0, usableMemoryGb - requiredMemoryGb)
        : null;
    const concurrencyWarning: string | null =
      effectiveDeployment === "private-cloud" &&
        freeGbForWarning !== null &&
        freeGbForWarning < 1.5
        ? `Tight memory margin (${freeGbForWarning.toFixed(1)} GiB free): single-request only, OOM risk under concurrent API traffic.`
        : null;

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
      isSuperseded,
      generationNumber: familyGen?.generation ?? null,
    });

    if (evalLevel === "instant") score += 10;
    else if (evalLevel === "smooth") score += 7;

    if (mobileTier !== null && effectiveDeployment !== "hosted-api") {
      const idLower = report.repoId.toLowerCase();
      if (evaluatedFormat.nativeQuant === "1.58-bit") score += 10;
      if (
        (req.priority !== "quality" || mobileTier.ramGb < 16) &&
        /gemma-3n|smollm2|llama-3\.2|qwen3-1\.7|qwen2\.5-(?:0\.5|1\.5|3)b/.test(
          idLower
        )
      ) {
        score += 9;
      }
      if (evaluatedFormat.nativeQuant === "GGUF") score += 6;
      if (paramsB > 4.5 && mobileTier.ramGb < 16) score -= 10;
    }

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
          : "Review publisher model card and license notice before redistributing.",
      ],
      unknownOrUnverified,
    };

    const limitations: string[] = [];
    if (report.gated) {
      limitations.push("Gated repository: requires accepting publisher terms on Hugging Face.");
    }
    if (report.license.status === "conditional") {
      limitations.push("Conditional license: check commercial/redistribution terms before launch.");
    }
    if (report.license.status === "restricted") {
      limitations.push("Restricted / non-commercial license.");
    }
    if (limitations.length === 0) {
      limitations.push("Validate accuracy and latency on your own domain prompts before production.");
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

    if (mobileTier !== null && effectiveDeployment !== "hosted-api" && paramsB > 4.5) {
      limitations.push(
        "4.5B+ models on phones/tablets can cause thermal throttling and high battery drain; keep context <= 2K tokens."
      );
    }

    const mobileRec =
      mobileTier !== null && effectiveDeployment !== "hosted-api"
        ? resolveMobileRuntimeRecommendation(
            report.repoId,
            evaluatedFormat.precisionLabel
          )
        : null;
    const backendList = backends.join(", ");
    const multiGpuSuffix = isMultiGpuDatacenter ? " (multi-GPU tensor parallelism)" : "";
    let whySelected: string;
    if (effectiveDeployment === "hosted-api") {
      switch (req.priority) {
        case "quality":
          whySelected = `Strongest ${report.hardware.parameterDisplay} ${taskCfg.label.toLowerCase()} model available via hosted API (${report.license.displayName} license).`;
          break;
        case "speed":
          whySelected = `Fast, low-latency ${report.hardware.parameterDisplay} ${taskCfg.label.toLowerCase()} model on hosted API (${report.license.displayName} license).`;
          break;
        case "low-cost":
          whySelected = `Cost-efficient ${report.hardware.parameterDisplay} ${taskCfg.label.toLowerCase()} model on hosted API (${report.license.displayName} license).`;
          break;
        default:
          whySelected = `Reliable ${report.hardware.parameterDisplay} ${taskCfg.label.toLowerCase()} model on hosted API (${report.license.displayName} license).`;
          break;
      }
    } else if (mobileRec) {
      whySelected = `Mobile-safe ${report.hardware.parameterDisplay} fit (~${requiredMemoryGb} GB of ${usableMemoryGb} GB usable phone ceiling${speedDisplayText ? `, ${speedDisplayText}` : ""}). ${mobileRec.summary}`;
    } else {
      switch (req.priority) {
        case "quality":
          whySelected = `Best answer quality that fits your ${usableMemoryGb} GB memory budget (~${requiredMemoryGb} GB used), running via ${backendList}${multiGpuSuffix}.`;
          break;
        case "speed":
          whySelected = `Fastest replies on your hardware (${speedDisplayText ? `${speedDisplayText}, ` : ""}~${requiredMemoryGb} GB used), running via ${backendList}${multiGpuSuffix}.`;
          break;
        case "low-cost":
          whySelected = `Lightweight, low-cost pick (~${requiredMemoryGb} GB used, ${report.license.displayName}), running via ${backendList}${multiGpuSuffix}.`;
          break;
        default:
          whySelected = `Strong balance of quality, speed, and free memory (~${requiredMemoryGb} GB of ${usableMemoryGb} GB budget), running via ${backendList}${multiGpuSuffix}.`;
          break;
      }
    }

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
      effectiveDeployment,
      req.computeMode,
      req.task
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
      concurrencyWarning,
      downloads30d: downloads,
      likes,
      score: Math.round(score * 10) / 10,
      rawScore: score,
      paramBillions: paramsB,
    });
  }

  scored.sort((a, b) => b.rawScore - a.rawScore);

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
  };

  // Deduplicate sibling packaging variants first (keep highest-scoring variant per canonical model)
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
  const usedCanonical = new Set<string>();
  const usedOrigins = new Set<string>();

  const pushPick = (item: ScoredRec, slotRole?: string) => {
    usedFamilies.add(getModelFamilyKey(item.repoId, item.author));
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
    // Slot #1: Best Overall Balance (strongest quality-to-speed ratio with safe multitasking headroom)
    const slot1 = dedupedScored[0];
    if (slot1) {
      pushPick(slot1, "Best Overall Balance");
    }

    // Slot #2: Higher-Intelligence Tier (largest safe model from a DISTINCT family with >= 2.0 GiB free headroom)
    if (slot1 && pickedWithMeta.length < 3) {
      const higherTierCandidates = dedupedScored
        .filter((c) => {
          const fam = getModelFamilyKey(c.repoId, c.author);
          if (usedFamilies.has(fam)) return false;
          if (usedCanonical.has(getCanonicalModelKey(c.repoId))) return false;
          const freeGb =
            c.usableMemoryGb !== null && c.requiredMemoryGb !== null
              ? c.usableMemoryGb - c.requiredMemoryGb
              : 0;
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

    // Slot #3: Ultra-Light / Diverse Origin (fast Q4_K_M / native 1-bit <= 2.2 GB footprint, distinct family & origin where available)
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
            a.origin.code !== "UNKNOWN" && !usedOrigins.has(a.origin.code) ? 1 : 0;
          const bNewOrigin =
            b.origin.code !== "UNKNOWN" && !usedOrigins.has(b.origin.code) ? 1 : 0;
          if (aNewOrigin !== bNewOrigin) return bNewOrigin - aNewOrigin;
          return b.rawScore - a.rawScore;
        });

      const slot3 = ultraLightCandidates[0];
      if (slot3) {
        pushPick(slot3, "Ultra-Light / Diverse Origin");
      }
    }
  }

  // Fill any remaining slots (up to 3) strictly prioritizing distinct model families first
  for (const item of dedupedScored) {
    if (pickedWithMeta.length >= 3) break;
    const ck = getCanonicalModelKey(item.repoId);
    if (usedCanonical.has(ck)) continue;
    const fam = getModelFamilyKey(item.repoId, item.author);
    if (usedFamilies.has(fam)) continue;
    pushPick(item);
  }

  // Only allow a second model from the same family if < 3 distinct families exist in the entire eligible pool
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
      whySelected: buildComparativeWhySelected(item, winner, effectiveDeployment),
    };
  });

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
