import type {
  HfConfigJson,
  HfModelApiResponse,
  LicenseStatus,
  WorkloadFamily,
} from "@/lib/analyzer/types";
import { analyzeLicense } from "@/lib/analyzer/license-engine";
import {
  calculateComputeBufferBytes,
  calculateDispatchedKvAndState,
  extractLayerArchitectureDispatch,
} from "./kv-state-engine";
import { calculateDecodeSpeedRange } from "./capability-and-speed";
import type {
  InferenceBackendId,
  KvQuantizationMode,
  PresetOsTarget,
} from "./types";
import { BYTES_PER_GIB, BYTES_PER_MIB, bytesToGiB, gibToBytes } from "./units";

// ============================================================================
// COMMON DATA VALIDATION & PROVENANCE LAYER
// ============================================================================

export type VerificationStatus =
  | "Verified"
  | "Estimated"
  | "Unverified"
  | "Unknown"
  | "Incompatible";

export interface AuditedProperty<T> {
  readonly value: T;
  readonly source: string;
  readonly status: VerificationStatus;
  readonly lastVerifiedAt?: string | null;
  readonly estimationMethod?: string | null;
}

// ============================================================================
// STAGE 1B: LIFECYCLE & HEALTH GATE + DEPLOYMENT RUNTIME-FORMAT MATRIX
// ============================================================================

export interface LifecycleEvaluation {
  readonly active: boolean;
  readonly reason: string | null;
}

const DEPRECATED_TAGS = new Set([
  "deprecated",
  "discontinued",
  "archived",
  "obsolete",
  "broken",
  "corrupted",
]);

/**
 * Excludes deprecated, discontinued, archived, or broken-weight checkpoints before scoring.
 */
export function evaluateLifecycleStatus(
  repoId: string,
  metadata: HfModelApiResponse
): LifecycleEvaluation {
  if (metadata.private || metadata.disabled) {
    return {
      active: false,
      reason: "Repository is private or disabled on Hugging Face.",
    };
  }

  const tags = (metadata.tags ?? []).map((t) => t.toLowerCase().trim());
  for (const t of tags) {
    if (DEPRECATED_TAGS.has(t)) {
      return {
        active: false,
        reason: `Repository is marked '${t}' and excluded by lifecycle gate.`,
      };
    }
  }

  if (/(?:^|[-_./])(deprecated|discontinued|archived|broken)(?:$|[-_./])/i.test(repoId)) {
    return {
      active: false,
      reason: "Model identifier indicates a deprecated or archived release.",
    };
  }

  return { active: true, reason: null };
}

export type QuantizationTierId =
  | "fp32"
  | "fp16"
  | "int8"
  | "int4"
  | "mxfp4"
  | "bitnet_1_58";

export interface ValidatedRuntimeFormatTuple {
  readonly runtime: InferenceBackendId;
  readonly quantizationId: QuantizationTierId;
  readonly formatLabel: string;
  readonly precisionRetentionScore: number;
  readonly requiresQuantization: boolean;
}

/**
 * Strict validation guard ensuring invalid `(runtime, format)` pairs can NEVER be emitted.
 */
export function isValidRuntimeFormatPair(
  runtime: InferenceBackendId,
  formatLabel: string
): boolean {
  const fmt = formatLabel.toLowerCase();
  if (runtime === "vllm" || runtime === "sglang") {
    // Private Cloud serving engines never emit GGUF or bitsandbytes desktop-only labels
    return !/\bgguf\b|\bbitsandbytes\b|\bnf4\b/i.test(fmt);
  }
  if (runtime === "llama.cpp" || runtime === "ollama") {
    // Local GGUF runtimes never pair with AWQ, GPTQ, FP8, or bitsandbytes
    return !/\bawq\b|\bgptq\b|\bfp8\b|\bbitsandbytes\b|\bnf4\b/i.test(fmt);
  }
  if (runtime === "mlx") {
    return !/\bawq\b|\bgptq\b|\bfp8\b|\bgguf\b|\bbitsandbytes\b/i.test(fmt);
  }
  if (runtime === "transformers") {
    // Research/prototyping transformers never pairs with GGUF or Q4_K_M / Q8_0
    return !/\bgguf\b|\bq4_k_m\b|\bq8_0\b/i.test(fmt);
  }
  return true;
}

/**
 * Resolves the ordered list of valid `(runtime, format)` tuples for a candidate
 * given Deployment Environment, Hardware Capabilities, and Model Native Format.
 * Ordered from highest precision retention to lowest so Stage 3 can pick dynamically.
 */
export function resolveValidRuntimeFormatTuples(params: {
  readonly deploymentMode: "local-offline" | "private-cloud" | "hosted-api";
  readonly deploymentIntent?: "production" | "local" | "research";
  readonly computeMode:
    | "cpu-only"
    | "apple-silicon"
    | "dedicated-gpu"
    | "cloud-gpu"
    | "mobile-edge";
  readonly workloadFamily: WorkloadFamily;
  readonly isNative1Bit: boolean;
  readonly isNativeMxfp4: boolean;
  readonly hasVerifiedGguf: boolean;
  readonly hasMlx: boolean;
  readonly supportsFp8: boolean;
  readonly supportsAwqGptq: boolean;
  readonly nativeFormat: string;
  readonly selectedBackend?: InferenceBackendId | null;
}): readonly ValidatedRuntimeFormatTuple[] {
  const {
    deploymentMode,
    deploymentIntent,
    computeMode,
    workloadFamily,
    isNative1Bit,
    isNativeMxfp4,
    hasVerifiedGguf,
    hasMlx,
    supportsFp8,
    supportsAwqGptq,
    nativeFormat,
    selectedBackend = null,
  } = params;

  if (workloadFamily !== "llm") {
    const nonLlmRuntime: InferenceBackendId =
      workloadFamily === "audio"
        ? "faster-whisper"
        : workloadFamily === "embedding"
          ? "sentence-transformers"
          : "diffusers";
    return [
      {
        runtime: nonLlmRuntime,
        quantizationId: "fp16",
        formatLabel: nativeFormat || "FP16 (16-bit)",
        precisionRetentionScore: 100,
        requiresQuantization: false,
      },
    ];
  }

  if (isNative1Bit) {
    return [
      {
        runtime: "bitnet.cpp",
        quantizationId: "bitnet_1_58",
        formatLabel: "Native 1.58-bit",
        precisionRetentionScore: 74,
        requiresQuantization: false,
      },
    ];
  }

  const fullPrecisionLabel = /fp16/i.test(nativeFormat)
    ? "FP16 (16-bit)"
    : "BF16 (16-bit)";
  const isResearchMode =
    deploymentIntent === "research" || selectedBackend === "transformers";

  // 1. Private Cloud / Production NVIDIA GPU Serving (vLLM / SGLang; NEVER transformers or GGUF)
  if (
    !isResearchMode &&
    (deploymentMode === "private-cloud" || computeMode === "cloud-gpu") &&
    computeMode !== "cpu-only"
  ) {
    const runtime: InferenceBackendId =
      selectedBackend === "sglang" ? "sglang" : "vllm";
    const tuples: ValidatedRuntimeFormatTuple[] = [];

    if (isNativeMxfp4) {
      tuples.push({
        runtime,
        quantizationId: "mxfp4",
        formatLabel: "Native MXFP4",
        precisionRetentionScore: 86,
        requiresQuantization: false,
      });
    } else {
      tuples.push({
        runtime,
        quantizationId: "fp16",
        formatLabel: fullPrecisionLabel,
        precisionRetentionScore: 100,
        requiresQuantization: false,
      });
      if (supportsFp8) {
        tuples.push({
          runtime,
          quantizationId: "int8",
          formatLabel: "FP8 (8-bit)",
          precisionRetentionScore: 93,
          requiresQuantization: !/fp8/i.test(nativeFormat),
        });
      }
      if (supportsAwqGptq) {
        tuples.push({
          runtime,
          quantizationId: "int4",
          formatLabel: /gptq/i.test(nativeFormat) ? "GPTQ (4-bit)" : "AWQ (4-bit)",
          precisionRetentionScore: 79,
          requiresQuantization: !/awq|gptq/i.test(nativeFormat),
        });
      }
    }
    return tuples.filter((t) => isValidRuntimeFormatPair(t.runtime, t.formatLabel));
  }

  // 2. Research / Prototyping / Fine-tuning (transformers; NEVER GGUF)
  if (isResearchMode && computeMode !== "mobile-edge") {
    const tuples: ValidatedRuntimeFormatTuple[] = [
      {
        runtime: "transformers",
        quantizationId: "fp16",
        formatLabel: fullPrecisionLabel,
        precisionRetentionScore: 100,
        requiresQuantization: false,
      },
      {
        runtime: "transformers",
        quantizationId: "int8",
        formatLabel: "bitsandbytes (INT8)",
        precisionRetentionScore: 90,
        requiresQuantization: true,
      },
      {
        runtime: "transformers",
        quantizationId: "int4",
        formatLabel: "bitsandbytes (NF4)",
        precisionRetentionScore: 76,
        requiresQuantization: true,
      },
    ];
    return tuples.filter((t) => isValidRuntimeFormatPair(t.runtime, t.formatLabel));
  }

  // 3. Apple Silicon Local (MLX / llama.cpp; NEVER AWQ/GPTQ/FP8)
  if (computeMode === "apple-silicon") {
    const runtime: InferenceBackendId =
      selectedBackend === "llama.cpp" ? "llama.cpp" : "mlx";
    const tuples: ValidatedRuntimeFormatTuple[] =
      runtime === "mlx"
        ? [
            {
              runtime: "mlx",
              quantizationId: "fp16",
              formatLabel: fullPrecisionLabel,
              precisionRetentionScore: 100,
              requiresQuantization: false,
            },
            {
              runtime: "mlx",
              quantizationId: "int8",
              formatLabel: "MLX (8-bit)",
              precisionRetentionScore: 94,
              requiresQuantization: !hasMlx,
            },
            {
              runtime: "mlx",
              quantizationId: "int4",
              formatLabel: "MLX (4-bit)",
              precisionRetentionScore: 80,
              requiresQuantization: !hasMlx,
            },
          ]
        : [
            {
              runtime: "llama.cpp",
              quantizationId: "int8",
              formatLabel: "GGUF (Q8_0)",
              precisionRetentionScore: 94,
              requiresQuantization: !hasVerifiedGguf,
            },
            {
              runtime: "llama.cpp",
              quantizationId: "int4",
              formatLabel: "GGUF (Q4_K_M)",
              precisionRetentionScore: 80,
              requiresQuantization: !hasVerifiedGguf,
            },
          ];
    return tuples.filter((t) => isValidRuntimeFormatPair(t.runtime, t.formatLabel));
  }

  // 4. Local Desktop / Dedicated GPU / CPU / Mobile (llama.cpp; NEVER AWQ/GPTQ/FP8)
  const localRuntime: InferenceBackendId =
    selectedBackend === "ollama" && computeMode !== "mobile-edge"
      ? "ollama"
      : "llama.cpp";
  const localTuples: ValidatedRuntimeFormatTuple[] = [];

  if (isNativeMxfp4) {
    localTuples.push({
      runtime: localRuntime,
      quantizationId: "mxfp4",
      formatLabel: "Native MXFP4",
      precisionRetentionScore: 86,
      requiresQuantization: false,
    });
  } else {
    if (computeMode === "dedicated-gpu" && !hasVerifiedGguf) {
      // Native Safetensors 16-bit & bitsandbytes INT8 run directly on transformers (Verified!)
      localTuples.push(
        {
          runtime: "transformers",
          quantizationId: "fp16",
          formatLabel: fullPrecisionLabel,
          precisionRetentionScore: 100,
          requiresQuantization: false,
        },
        {
          runtime: "transformers",
          quantizationId: "int8",
          formatLabel: "bitsandbytes (INT8)",
          precisionRetentionScore: 90,
          requiresQuantization: true,
        }
      );
    }
    if (computeMode !== "mobile-edge") {
      localTuples.push({
        runtime: localRuntime,
        quantizationId: "int8",
        formatLabel: "GGUF (Q8_0)",
        precisionRetentionScore: 94,
        requiresQuantization: !hasVerifiedGguf,
      });
    }
    localTuples.push({
      runtime: localRuntime,
      quantizationId: hasVerifiedGguf || computeMode !== "mobile-edge" ? "int4" : "fp16",
      formatLabel:
        hasVerifiedGguf || computeMode !== "mobile-edge"
          ? "GGUF (Q4_K_M)"
          : fullPrecisionLabel,
      precisionRetentionScore:
        hasVerifiedGguf || computeMode !== "mobile-edge" ? 80 : 100,
      requiresQuantization: !hasVerifiedGguf && computeMode !== "mobile-edge",
    });
  }

  return localTuples.filter((t) =>
    isValidRuntimeFormatPair(t.runtime, t.formatLabel)
  );
}

// ============================================================================
// STAGE 1: LICENSE ELIGIBILITY
// ============================================================================

export type LicenseEligibilityStatus = "eligible" | "unverified" | "ineligible";

export interface LicenseEvaluation {
  readonly status: LicenseEligibilityStatus;
  readonly verificationStatus: VerificationStatus;
  readonly rawLicense: string | null;
  readonly normalizedSpdx: string | null;
  readonly displayName: string;
  readonly licenseCategory: LicenseStatus;
  readonly derivativeArtifactCaveat: string | null;
  readonly reason: string;
}

function normalizeLicenseToken(raw: string): string {
  const lower = raw.trim().toLowerCase();
  if (lower === "apache 2.0" || lower === "apache-2" || lower === "apache2" || lower === "apache license 2.0") {
    return "apache-2.0";
  }
  if (lower === "mit license") return "mit";
  return lower;
}

/**
 * Stage 1: Independent license eligibility check.
 * Never classifies unknown, missing, or custom ("other") licenses as permissive.
 * Flags derivative-artifact licensing caveats when a repo is a community conversion or derived checkpoint.
 */
export function evaluateLicenseEligibility(params: {
  readonly metadata: HfModelApiResponse;
  readonly allowlist?: readonly string[] | null;
  readonly requireCommercialPermissive: boolean;
  readonly baseModel?: string | null;
  readonly isOfficialPublisher?: boolean;
}): LicenseEvaluation {
  const {
    metadata,
    allowlist,
    requireCommercialPermissive,
    baseModel = null,
    isOfficialPublisher = true,
  } = params;

  const analyzed = analyzeLicense(metadata);
  const rawLicense = analyzed.rawLicense;
  const normalizedSpdx = rawLicense ? normalizeLicenseToken(rawLicense) : null;

  const sameAuthorAsBase =
    baseModel !== null &&
    baseModel.includes("/") &&
    metadata.id.includes("/") &&
    baseModel.split("/")[0]!.toLowerCase() === metadata.id.split("/")[0]!.toLowerCase();

  const isDerivativeArtifact =
    !isOfficialPublisher ||
    (baseModel !== null &&
      baseModel.trim().length > 0 &&
      baseModel.toLowerCase() !== metadata.id.toLowerCase() &&
      !sameAuthorAsBase);

  const derivativeArtifactCaveat = isDerivativeArtifact
    ? "Repository metadata declares the repo's license tag, which may not independently verify upstream base weights, tokenizer, or third-party quantization script terms."
    : null;

  // Unknown or missing license is NEVER treated as permissive
  if (!rawLicense || analyzed.status === "unknown") {
    return {
      status: "unverified",
      verificationStatus: "Unverified",
      rawLicense,
      normalizedSpdx,
      displayName: analyzed.displayName,
      licenseCategory: analyzed.status,
      derivativeArtifactCaveat,
      reason:
        "License metadata is missing or unrecognized. Cannot assume permissive commercial rights without inspecting the repository LICENSE file.",
    };
  }

  // Explicit allowlist (e.g. ["Apache-2.0", "MIT"])
  if (allowlist && allowlist.length > 0) {
    const normalizedAllow = new Set(allowlist.map(normalizeLicenseToken));
    if (normalizedSpdx && normalizedAllow.has(normalizedSpdx)) {
      return {
        status: "eligible",
        verificationStatus: isDerivativeArtifact ? "Unverified" : "Verified",
        rawLicense,
        normalizedSpdx,
        displayName: analyzed.displayName,
        licenseCategory: analyzed.status,
        derivativeArtifactCaveat,
        reason: `Declared SPDX license (${analyzed.displayName}) matches the requested allowlist (${allowlist.join(", ")}).`,
      };
    }

    return {
      status: "ineligible",
      verificationStatus: "Incompatible",
      rawLicense,
      normalizedSpdx,
      displayName: analyzed.displayName,
      licenseCategory: analyzed.status,
      derivativeArtifactCaveat,
      reason: `Declared license (${analyzed.displayName}) is not in the required allowlist (${allowlist.join(", ")}).`,
    };
  }

  if (requireCommercialPermissive) {
    if (
      analyzed.status === "allowed" &&
      normalizedSpdx !== "other" &&
      !analyzed.displayName.toLowerCase().includes("custom ('other')")
    ) {
      return {
        status: "eligible",
        verificationStatus: isDerivativeArtifact ? "Unverified" : "Verified",
        rawLicense,
        normalizedSpdx,
        displayName: analyzed.displayName,
        licenseCategory: analyzed.status,
        derivativeArtifactCaveat,
        reason: `Declared permissive commercial license (${analyzed.displayName}).`,
      };
    }
    return {
      status: "ineligible",
      verificationStatus: "Incompatible",
      rawLicense,
      normalizedSpdx,
      displayName: analyzed.displayName,
      licenseCategory: analyzed.status,
      derivativeArtifactCaveat,
      reason: `Declared license (${analyzed.displayName}) does not satisfy permissive commercial license requirements.`,
    };
  }

  if (analyzed.status === "restricted") {
    return {
      status: "ineligible",
      verificationStatus: "Incompatible",
      rawLicense,
      normalizedSpdx,
      displayName: analyzed.displayName,
      licenseCategory: analyzed.status,
      derivativeArtifactCaveat,
      reason: `License (${analyzed.displayName}) is restricted / non-commercial.`,
    };
  }

  return {
    status: "eligible",
    verificationStatus: analyzed.status === "allowed" ? "Verified" : "Unverified",
    rawLicense,
    normalizedSpdx,
    displayName: analyzed.displayName,
    licenseCategory: analyzed.status,
    derivativeArtifactCaveat,
    reason: `License declared as ${analyzed.displayName}.`,
  };
}

// ============================================================================
// STAGE 2: ARCHITECTURE & RUNTIME COMPATIBILITY MATRIX
// ============================================================================

export type RuntimeCompatStatus = "Verified" | "Unverified" | "Incompatible";

export interface RuntimeCompatibilityRow {
  readonly backend: InferenceBackendId;
  readonly modelFormat: string;
  readonly quantizationFormat: string;
  readonly targetOs: PresetOsTarget | "unknown";
  readonly status: RuntimeCompatStatus;
  readonly requiresConversion: boolean;
  readonly offlineSupported: boolean;
  readonly requiredFeatures: readonly string[];
  readonly reason: string;
}

export interface RuntimeCompatibilityEvaluation {
  readonly overallStatus: RuntimeCompatStatus;
  readonly architecture: string | null;
  readonly modelFormat: string;
  readonly quantizationFormat: string;
  readonly hasVerifiedGgufArtifacts: boolean;
  readonly isNative1Bit: boolean;
  readonly offlineExecutable: boolean;
  readonly recommendedBackend: InferenceBackendId | null;
  readonly verifiedBackends: readonly InferenceBackendId[];
  readonly matrix: readonly RuntimeCompatibilityRow[];
  readonly summary: string;
}

const KNOWN_LLAMA_CPP_ARCHITECTURES =
  /(llama|qwen2|qwen3|mistral|gemma|phi3|phi|granite|smollm|deepseek|starcoder|command|cohere|internlm|olmo|yi)/i;

const STANDARD_GGUF_QUANT_REGEX =
  /\b(Q[2-8]_[A-Z0-9_]+|IQ[1-4]_[A-Z0-9_]+|F16|BF16|Q4_K_M|Q8_0|Q4_0)\b/i;

/**
 * Stage 2: Explicit architecture + format + quantization + OS + device runtime compatibility matrix.
 * Never assumes a repo supports llama.cpp or mobile apps merely because it exists on Hugging Face.
 */
export function evaluateRuntimeCompatibility(params: {
  readonly repoId: string;
  readonly metadata: HfModelApiResponse;
  readonly config: HfConfigJson | null;
  readonly workloadFamily: WorkloadFamily;
  readonly computeMode:
    | "cpu-only"
    | "apple-silicon"
    | "dedicated-gpu"
    | "cloud-gpu"
    | "mobile-edge";
  readonly targetOs: PresetOsTarget | "unknown";
  readonly requireOffline: boolean;
  readonly selectedBackend?: InferenceBackendId | null;
  readonly requestedQuantization?: string | null;
  readonly requiresExternalApi?: boolean;
}): RuntimeCompatibilityEvaluation {
  const {
    repoId,
    metadata,
    config,
    workloadFamily,
    computeMode,
    targetOs,
    requireOffline,
    selectedBackend = null,
    requestedQuantization = null,
    requiresExternalApi = false,
  } = params;

  const lowerId = repoId.toLowerCase();
  const tags = new Set((metadata.tags ?? []).map((t) => t.toLowerCase().trim()));
  const lib = (metadata.library_name ?? "").toLowerCase();
  const siblings = metadata.siblings ?? [];

  const architecture =
    config?.architectures?.[0] ??
    metadata.config?.architectures?.[0] ??
    config?.model_type ??
    metadata.config?.model_type ??
    null;

  const ggufSiblings = siblings.filter(
    (s) =>
      s.rfilename.toLowerCase().endsWith(".gguf") &&
      !/mmproj|imatrix/i.test(s.rfilename)
  );
  const safetensorsSiblings = siblings.filter((s) =>
    s.rfilename.toLowerCase().endsWith(".safetensors")
  );
  const binSiblings = siblings.filter((s) =>
    s.rfilename.toLowerCase().endsWith(".bin")
  );

  const hasVerifiedGgufArtifacts =
    ggufSiblings.length > 0 || tags.has("gguf") || /(?:^|[-_./])gguf(?:$|[-_./])/i.test(lowerId);
  const hasSafetensors =
    safetensorsSiblings.length > 0 ||
    Boolean(metadata.safetensors?.total) ||
    tags.has("safetensors");
  const hasAnyDownloadableWeights =
    hasVerifiedGgufArtifacts || hasSafetensors || binSiblings.length > 0;
  const hasMlx =
    tags.has("mlx") || lib === "mlx" || lowerId.startsWith("mlx-community/");

  const quantMethod = (config?.quantization_config?.quant_method ?? "").toLowerCase();
  const isNative1Bit =
    quantMethod === "bitnet" ||
    /bitnet|b1\.58|1\.58-?bit|ternary/i.test(`${lowerId} ${architecture ?? ""}`);
  const reqQuantLower = (requestedQuantization ?? "").toLowerCase();
  const isNativeMxfp4 =
    quantMethod === "mxfp4" ||
    /mxfp4|gpt-oss-(?:20|120)b/i.test(lowerId) ||
    reqQuantLower.includes("mxfp4");
  const isAwq =
    quantMethod === "awq" ||
    tags.has("awq") ||
    /\bawq\b/i.test(lowerId) ||
    reqQuantLower.includes("awq");
  const isGptq =
    quantMethod === "gptq" ||
    tags.has("gptq") ||
    /\bgptq\b/i.test(lowerId) ||
    reqQuantLower.includes("gptq");
  const isFp8 =
    quantMethod === "fp8" ||
    /\bfp8\b/i.test(lowerId) ||
    reqQuantLower.includes("fp8") ||
    Boolean(metadata.safetensors?.parameters?.F8_E4M3);
  const isExl2 =
    /\bexl2\b/i.test(lowerId) ||
    tags.has("exl2") ||
    reqQuantLower.includes("exl2");
  const requiresCustomCode =
    tags.has("custom_code") ||
    Boolean(config?.auto_map) ||
    Boolean(metadata.config?.auto_map);
  const apiOnlyRepo =
    requiresExternalApi ||
    tags.has("api-only") ||
    tags.has("external-api") ||
    tags.has("closed-weights");

  const modelFormat = isNative1Bit
    ? "Native 1.58-bit Ternary"
    : hasVerifiedGgufArtifacts
      ? "GGUF"
      : hasMlx
        ? "MLX"
        : isAwq
          ? "AWQ (Safetensors)"
          : isGptq
            ? "GPTQ (Safetensors)"
            : isExl2
              ? "EXL2"
              : hasSafetensors
                ? "Safetensors"
                : hasAnyDownloadableWeights
                  ? "PyTorch (.bin)"
                  : "No Downloadable Weights (API-only or Empty)";

  // Determine exact quantization format
  let quantizationFormat = requestedQuantization ?? "Unknown";
  if (!requestedQuantization) {
    if (isNative1Bit) {
      quantizationFormat = "1.58-bit (i2_s / ternary)";
    } else if (isNativeMxfp4) {
      quantizationFormat = "Native MXFP4";
    } else if (isAwq) {
      quantizationFormat = "AWQ 4-bit";
    } else if (isGptq) {
      quantizationFormat = "GPTQ 4-bit";
    } else if (isFp8) {
      quantizationFormat = "FP8";
    } else if (isExl2) {
      quantizationFormat = "EXL2";
    } else if (ggufSiblings.length > 0) {
      const q4File = ggufSiblings.find((s) => /q4_k_m/i.test(s.rfilename));
      const matched = (q4File ?? ggufSiblings[0]!).rfilename.match(
        STANDARD_GGUF_QUANT_REGEX
      );
      quantizationFormat = matched?.[1]?.toUpperCase() ?? "GGUF (Mixed/Unspecified)";
    } else if (hasVerifiedGgufArtifacts) {
      quantizationFormat = "GGUF (Q4_K_M / Multi-quant)";
    } else if (metadata.safetensors?.parameters?.BF16) {
      quantizationFormat = "BF16";
    } else if (metadata.safetensors?.parameters?.F16) {
      quantizationFormat = "FP16";
    } else if (metadata.safetensors?.parameters?.F32) {
      quantizationFormat = "FP32";
    } else {
      quantizationFormat = "Unspecified";
    }
  }

  const isMobileTarget =
    computeMode === "mobile-edge" || targetOs === "android" || targetOs === "ios";
  const archKnownForLlamaCpp =
    KNOWN_LLAMA_CPP_ARCHITECTURES.test(`${architecture ?? ""} ${lowerId}`);
  const hasExplicitUnsupportedArch =
    architecture !== null &&
    !archKnownForLlamaCpp &&
    !isNative1Bit &&
    !isNativeMxfp4;

  // If offline execution is required and model requires an external API or has no downloadable weight files, fail hard
  if (requireOffline && (apiOnlyRepo || !hasAnyDownloadableWeights)) {
    const offlineReason = apiOnlyRepo
      ? "Model requires an external API and cannot execute under Local / Offline (external_api_calls: false) constraints."
      : "Repository has no verified downloadable weight files (safetensors/GGUF/.bin); cannot execute locally offline.";
    return {
      overallStatus: "Incompatible",
      architecture,
      modelFormat: apiOnlyRepo ? "External API Only" : modelFormat,
      quantizationFormat,
      hasVerifiedGgufArtifacts,
      isNative1Bit,
      offlineExecutable: false,
      recommendedBackend: null,
      verifiedBackends: [],
      matrix: [
        {
          backend: selectedBackend ?? "llama.cpp",
          modelFormat: apiOnlyRepo ? "External API Only" : modelFormat,
          quantizationFormat,
          targetOs,
          status: "Incompatible",
          requiresConversion: false,
          offlineSupported: false,
          requiredFeatures: [],
          reason: offlineReason,
        },
      ],
      summary: `Incompatible with Local / Offline deployment: ${offlineReason}`,
    };
  }

  const matrix: RuntimeCompatibilityRow[] = [];

  // 1. Evaluate `bitnet.cpp` (Native 1.58-bit ternary models)
  if (isNative1Bit) {
    if (isMobileTarget) {
      const isIos = targetOs === "ios";
      matrix.push({
        backend: "bitnet.cpp",
        modelFormat,
        quantizationFormat,
        targetOs,
        status: isIos ? "Incompatible" : "Unverified",
        requiresConversion: false,
        offlineSupported: !isIos,
        requiredFeatures: ["ARM64 i2_s/TL1 LUT kernels", "Termux + proot Debian C++ toolchain"],
        reason: isIos
          ? "bitnet.cpp is not supported on iOS / App Store runtimes."
          : "Unverified on mobile: requires compiling microsoft/BitNet from source inside Termux + Debian proot on Android; not supported in Play Store GUI apps (PocketPal AI / ChatterUI) or standard mobile llama.cpp.",
      });
    } else {
      matrix.push({
        backend: "bitnet.cpp",
        modelFormat,
        quantizationFormat,
        targetOs,
        status: "Verified",
        requiresConversion: false,
        offlineSupported: true,
        requiredFeatures: ["Custom microsoft/BitNet (bitnet.cpp) ternary LUT kernels"],
        reason:
          "Supported via custom microsoft/BitNet (bitnet.cpp) CLI build using native 1.58-bit i2_s / TL1 / TL2 kernels.",
      });
    }

    // Standard llama.cpp / ollama CANNOT execute native 1.58-bit i2_s BitNet weights
    matrix.push({
      backend: "llama.cpp",
      modelFormat,
      quantizationFormat,
      targetOs,
      status: "Incompatible",
      requiresConversion: false,
      offlineSupported: false,
      requiredFeatures: ["bitnet.cpp i2_s kernel (absent in standard llama.cpp)"],
      reason:
        "Standard llama.cpp, PocketPal AI, LM Studio, and Ollama do not execute native BitNet 1.58-bit i2_s ternary kernels.",
    });
  } else if (workloadFamily === "llm") {
    // 2. Evaluate `llama.cpp`
    if (isAwq || isGptq || isExl2 || hasMlx || (isFp8 && !hasVerifiedGgufArtifacts)) {
      matrix.push({
        backend: "llama.cpp",
        modelFormat,
        quantizationFormat,
        targetOs,
        status: "Incompatible",
        requiresConversion: true,
        offlineSupported: false,
        requiredFeatures: ["GGUF tensor format"],
        reason: `llama.cpp cannot load ${modelFormat} (${quantizationFormat}) weights directly.`,
      });
    } else if (hasExplicitUnsupportedArch || (requiresCustomCode && isMobileTarget)) {
      matrix.push({
        backend: "llama.cpp",
        modelFormat,
        quantizationFormat,
        targetOs,
        status: "Incompatible",
        requiresConversion: !hasVerifiedGgufArtifacts,
        offlineSupported: false,
        requiredFeatures: ["Supported llama.cpp model architecture kernel"],
        reason: `Architecture (${architecture ?? "custom_code"}) is not verified/supported by llama.cpp kernels on ${targetOs}.`,
      });
    } else if (hasVerifiedGgufArtifacts) {
      const status: RuntimeCompatStatus = archKnownForLlamaCpp
        ? "Verified"
        : "Unverified";
      matrix.push({
        backend: "llama.cpp",
        modelFormat,
        quantizationFormat,
        targetOs,
        status,
        requiresConversion: false,
        offlineSupported: true,
        requiredFeatures: isMobileTarget
          ? ["GGUF v2/v3", targetOs === "ios" ? "Metal mobile app" : "ARM64 NEON / Vulkan"]
          : ["GGUF v2/v3"],
        reason:
          status === "Verified"
            ? `Repository publishes verified GGUF weights (${quantizationFormat}) for a llama.cpp-supported architecture (${architecture ?? "Transformer"}).`
            : `Repository contains GGUF files, but model architecture (${architecture ?? "unlisted"}) has not been verified against llama.cpp kernel support.`,
      });
    } else if (hasSafetensors) {
      // CRITICAL: Safetensors-only repo is NOT directly runnable on mobile llama.cpp without external GGUF conversion!
      matrix.push({
        backend: "llama.cpp",
        modelFormat,
        quantizationFormat,
        targetOs,
        status: "Unverified",
        requiresConversion: true,
        offlineSupported: true,
        requiredFeatures: ["External GGUF quantization / conversion required"],
        reason:
          "Repository hosts Safetensors weights only (no verified .gguf files in this repo). Requires converting to GGUF or locating a verified GGUF counterpart before running in llama.cpp / mobile apps.",
      });
    }

    // 3. Evaluate `ollama` (desktop/server only; never mobile)
    if (!isMobileTarget && hasVerifiedGgufArtifacts && archKnownForLlamaCpp) {
      matrix.push({
        backend: "ollama",
        modelFormat,
        quantizationFormat,
        targetOs,
        status: "Verified",
        requiresConversion: false,
        offlineSupported: true,
        requiredFeatures: ["GGUF format"],
        reason: "Verified GGUF weights supported by Ollama on desktop/server OS.",
      });
    }

    // 4. Evaluate `mlx` (Apple Silicon macOS only)
    if (computeMode === "apple-silicon" && targetOs !== "ios") {
      matrix.push({
        backend: "mlx",
        modelFormat,
        quantizationFormat,
        targetOs,
        status: hasMlx || hasSafetensors ? "Verified" : "Incompatible",
        requiresConversion: false,
        offlineSupported: hasMlx || hasSafetensors,
        requiredFeatures: ["Apple Silicon macOS", "Metal Unified Memory"],
        reason:
          hasMlx || hasSafetensors
            ? "Supported on Apple Silicon macOS via mlx-lm."
            : "MLX requires MLX or Safetensors checkpoints.",
      });
    }

    // 5. Evaluate `transformers` & `vllm`
    if (isMobileTarget) {
      matrix.push({
        backend: "transformers",
        modelFormat,
        quantizationFormat,
        targetOs,
        status: "Incompatible",
        requiresConversion: false,
        offlineSupported: false,
        requiredFeatures: ["Desktop/server Python + PyTorch"],
        reason:
          "Desktop/server Python runtime — not supported natively on mobile OS.",
      });
      matrix.push({
        backend: "vllm",
        modelFormat,
        quantizationFormat,
        targetOs,
        status: "Incompatible",
        requiresConversion: false,
        offlineSupported: false,
        requiredFeatures: ["Linux CUDA/ROCm or macOS 15+ vllm-metal"],
        reason:
          "Desktop/server Python runtime — not supported natively on mobile OS.",
      });
    } else if (hasSafetensors) {
      if (computeMode === "dedicated-gpu" || computeMode === "cloud-gpu") {
        const winVllm = targetOs === "windows";
        // Production GPU serving prioritizes vLLM before transformers
        matrix.push({
          backend: "vllm",
          modelFormat,
          quantizationFormat,
          targetOs,
          status: winVllm ? "Unverified" : isExl2 ? "Incompatible" : "Verified",
          requiresConversion: false,
          offlineSupported: !winVllm && !isExl2,
          requiredFeatures: winVllm
            ? ["WSL2 (Ubuntu) or Docker with CUDA"]
            : ["Linux GPU CUDA/ROCm"],
          reason: winVllm
            ? "vLLM does not run natively on Windows; requires WSL2 / Docker."
            : isExl2
              ? "vLLM does not load EXL2 checkpoints."
              : "Safetensors weights supported by vLLM on Linux GPUs.",
        });
      }
      matrix.push({
        backend: "transformers",
        modelFormat,
        quantizationFormat,
        targetOs,
        status: "Verified",
        requiresConversion: false,
        offlineSupported: true,
        requiredFeatures: ["Python + PyTorch"],
        reason: "Official Safetensors weights natively supported by Hugging Face transformers.",
      });
    }
  } else {
    // Non-LLM workloads (embeddings, speech, image)
    const nonLlmBackend: InferenceBackendId =
      workloadFamily === "audio"
        ? lowerId.includes("whisper")
          ? "faster-whisper"
          : "transformers"
        : workloadFamily === "embedding"
          ? "sentence-transformers"
          : workloadFamily === "diffusion"
            ? "diffusers"
            : "transformers";

    matrix.push({
      backend: nonLlmBackend,
      modelFormat,
      quantizationFormat,
      targetOs,
      status: isMobileTarget ? "Incompatible" : hasSafetensors ? "Verified" : "Unverified",
      requiresConversion: false,
      offlineSupported: !isMobileTarget && hasAnyDownloadableWeights,
      requiredFeatures: [nonLlmBackend],
      reason: isMobileTarget
        ? `${nonLlmBackend} is a desktop/server runtime and is not supported natively on mobile OS.`
        : `Supported via ${nonLlmBackend}.`,
    });
  }

  // If caller pinned a specific backend (e.g., testing llama.cpp against a BitNet model),
  // evaluate overall status strictly against that selected backend!
  const evaluatedRows = selectedBackend
    ? matrix.filter((r) => r.backend === selectedBackend)
    : matrix;

  const verifiedBackends = evaluatedRows
    .filter((r) => r.status === "Verified")
    .map((r) => r.backend);
  const unverifiedBackends = evaluatedRows
    .filter((r) => r.status === "Unverified")
    .map((r) => r.backend);

  let overallStatus: RuntimeCompatStatus;
  let recommendedBackend: InferenceBackendId | null;
  let summary: string;

  if (verifiedBackends.length > 0) {
    overallStatus = "Verified";
    recommendedBackend = verifiedBackends[0]!;
    summary =
      evaluatedRows.find((r) => r.backend === recommendedBackend)?.reason ??
      `Verified compatible with ${recommendedBackend}.`;
  } else if (unverifiedBackends.length > 0) {
    overallStatus = "Unverified";
    recommendedBackend = unverifiedBackends[0]!;
    summary =
      evaluatedRows.find((r) => r.backend === recommendedBackend)?.reason ??
      `Runtime compatibility with ${recommendedBackend} is unverified.`;
  } else {
    overallStatus = "Incompatible";
    recommendedBackend = null;
    summary =
      evaluatedRows[0]?.reason ??
      `No compatible runtime available for ${modelFormat} (${quantizationFormat}) on ${targetOs}.`;
  }

  return {
    overallStatus,
    architecture,
    modelFormat,
    quantizationFormat,
    hasVerifiedGgufArtifacts,
    isNative1Bit,
    offlineExecutable:
      hasAnyDownloadableWeights &&
      evaluatedRows.some((r) => r.offlineSupported && r.status !== "Incompatible"),
    recommendedBackend,
    verifiedBackends,
    matrix,
    summary,
  };
}

// ============================================================================
// STAGE 3: TASK SUITABILITY (SEPARATED FROM HARDWARE FIT)
// ============================================================================

export type TaskCapabilityLevel =
  | "strong"
  | "capable"
  | "limited"
  | "insufficient_evidence"
  | "unsuitable";

export interface TaskSuitabilityEvaluation {
  readonly overallFit: TaskCapabilityLevel;
  readonly verificationStatus: VerificationStatus;
  readonly chatFit: TaskCapabilityLevel;
  readonly codingFit: TaskCapabilityLevel | null;
  readonly instructionFollowing: "verified" | "unverified" | "base_model";
  readonly contextTokens: number | null;
  readonly benchmarkEvidence: readonly string[];
  readonly reasoningLimitations: readonly string[];
  readonly summary: string;
}

const DEDICATED_CODER_REGEX =
  /(coder|codestral|starcoder|codellama|deepseek-coder|codegemma|qwen2\.5-coder|qwen3-coder)/i;

/**
 * Stage 3: Independent task suitability evaluation.
 * Never classifies a general chat model as a strong coding model merely because pretraining data included code.
 */
export function evaluateTaskSuitability(params: {
  readonly repoId: string;
  readonly metadata: HfModelApiResponse;
  readonly config: HfConfigJson | null;
  readonly task: "chat" | "coding" | "speech" | "embeddings" | "image";
  readonly isChatAndCodingHybrid: boolean;
  readonly parameterBillions: number | null;
  readonly isDedicatedCoderCatalog?: boolean;
  readonly tuningStatus: "instruct" | "base" | "not-applicable";
  readonly contextTokens: number | null;
}): TaskSuitabilityEvaluation {
  const {
    repoId,
    metadata,
    task,
    isChatAndCodingHybrid,
    parameterBillions,
    isDedicatedCoderCatalog = false,
    tuningStatus,
    contextTokens,
  } = params;

  const benchmarkEvidence: string[] = [];
  const reasoningLimitations: string[] = [];
  const lowerId = repoId.toLowerCase();
  const tags = new Set((metadata.tags ?? []).map((t) => t.toLowerCase()));

  // Extract ONLY genuine published structured benchmarks from HF cardData["model-index"]
  let hasPublishedCodeBenchmark = false;
  for (const entry of metadata.cardData?.["model-index"] ?? []) {
    for (const res of entry.results ?? []) {
      const dsName = res.dataset?.name ?? res.dataset?.type ?? res.task?.name;
      if (!dsName) continue;
      if (/humaneval|mbpp|livecodebench|swe-bench|bigcode|code/i.test(dsName)) {
        hasPublishedCodeBenchmark = true;
      }
      for (const m of res.metrics ?? []) {
        if (m.value !== undefined) {
          benchmarkEvidence.push(`${dsName} (${m.name ?? m.type ?? "score"}: ${m.value})`);
        }
      }
    }
  }

  const isDedicatedCoder =
    isDedicatedCoderCatalog ||
    DEDICATED_CODER_REGEX.test(lowerId) ||
    tags.has("code");

  const instructionFollowing: TaskSuitabilityEvaluation["instructionFollowing"] =
    tuningStatus === "instruct"
      ? "verified"
      : tuningStatus === "base"
        ? "base_model"
        : "unverified";

  if (task !== "chat" && task !== "coding") {
    return {
      overallFit: "capable",
      verificationStatus: benchmarkEvidence.length > 0 ? "Verified" : "Estimated",
      chatFit: "unsuitable",
      codingFit: null,
      instructionFollowing,
      contextTokens,
      benchmarkEvidence: benchmarkEvidence.slice(0, 6),
      reasoningLimitations: [],
      summary: `Specialized ${task} model.`,
    };
  }

  if (tuningStatus === "base") {
    return {
      overallFit: "unsuitable",
      verificationStatus: "Incompatible",
      chatFit: "unsuitable",
      codingFit: isChatAndCodingHybrid || task === "coding" ? "unsuitable" : null,
      instructionFollowing: "base_model",
      contextTokens,
      benchmarkEvidence: benchmarkEvidence.slice(0, 6),
      reasoningLimitations: [
        "Base pretrained model (not instruction/chat tuned); unsuitable for interactive assistant or coding chat.",
      ],
      summary: "Unsuitable: raw base foundation checkpoint without instruction tuning.",
    };
  }

  // Evaluate general Chat fit from parameter tier + instruction tuning
  let chatFit: TaskCapabilityLevel;
  if (parameterBillions === null) {
    chatFit = "insufficient_evidence";
  } else if (isDedicatedCoder && (task === "chat" || isChatAndCodingHybrid)) {
    // Dedicated coding models are capable at general chat, while their primary strength is coding
    chatFit = parameterBillions >= 3 ? "capable" : "limited";
  } else if (parameterBillions >= 7) {
    chatFit = "strong";
  } else if (parameterBillions >= 3) {
    chatFit = "capable";
  } else {
    chatFit = "limited";
    reasoningLimitations.push(
      `Compact ${parameterBillions.toFixed(1)}B parameter budget limits multi-step reasoning, nuanced instruction adherence, and factual recall.`
    );
  }

  if (/bitnet|b1\.58|1\.58-?bit/i.test(lowerId)) {
    reasoningLimitations.push(
      "1.58-bit ternary weights trade reasoning depth and code fidelity for low weight footprint."
    );
  }

  if (contextTokens !== null && contextTokens <= 4096) {
    reasoningLimitations.push(
      `Short ${contextTokens.toLocaleString("en-US")}-token context window limits multi-file code context.`
    );
  }

  // Evaluate Coding fit strictly from dedicated coding training + coding benchmark evidence
  let codingFit: TaskCapabilityLevel | null = null;
  if (task === "coding" || isChatAndCodingHybrid) {
    if (isDedicatedCoder) {
      if (parameterBillions !== null && parameterBillions >= 7) {
        codingFit = "strong";
      } else if (parameterBillions !== null && parameterBillions >= 3) {
        codingFit = "capable";
      } else {
        codingFit = "limited";
        reasoningLimitations.push(
          "Dedicated coding model, but <= 2B parameter scale limits complex debugging and multi-file refactoring to simple completions."
        );
      }
    } else if (hasPublishedCodeBenchmark) {
      codingFit =
        parameterBillions !== null && parameterBillions >= 7 ? "capable" : "limited";
    } else {
      // General chat model without dedicated coding specialization or published coding benchmarks
      codingFit = "insufficient_evidence";
      reasoningLimitations.push(
        "General chat model with no dedicated code-tuning or published coding benchmarks in model metadata; coding reliability is unverified."
      );
    }
  }

  if (benchmarkEvidence.length === 0) {
    reasoningLimitations.push(
      "No structured evaluation benchmarks published in repository metadata."
    );
  }

  let overallFit: TaskCapabilityLevel;
  if (task === "coding" && !isChatAndCodingHybrid) {
    overallFit = codingFit ?? "insufficient_evidence";
  } else if (isChatAndCodingHybrid) {
    // In Chat + Coding Hybrid, overall fit cannot exceed the weaker verified dimension by more than one tier
    if (codingFit === "insufficient_evidence") {
      overallFit = "insufficient_evidence";
    } else if (chatFit === "limited" || codingFit === "limited") {
      overallFit = "limited";
    } else if (chatFit === "strong" && codingFit === "strong") {
      overallFit = "strong";
    } else {
      overallFit = "capable";
    }
  } else {
    overallFit = chatFit;
  }

  const verificationStatus: VerificationStatus =
    codingFit === "insufficient_evidence" || overallFit === "insufficient_evidence"
      ? "Unverified"
      : benchmarkEvidence.length > 0
        ? "Verified"
        : "Estimated";

  const summary = isChatAndCodingHybrid
    ? `Chat: ${chatFit.replace(/_/g, " ")} · Coding: ${(codingFit ?? "insufficient_evidence").replace(/_/g, " ")}.`
    : `Task fit: ${overallFit.replace(/_/g, " ")}.`;

  return {
    overallFit,
    verificationStatus,
    chatFit,
    codingFit,
    instructionFollowing,
    contextTokens,
    benchmarkEvidence: benchmarkEvidence.slice(0, 6),
    reasoningLimitations,
    summary,
  };
}

// ============================================================================
// STAGE 4: TRANSPARENT RUNTIME MEMORY ESTIMATION (SEPARATE FROM FILE SIZE)
// ============================================================================

export type MemoryCompatibilityClass =
  | "Comfortable"
  | "Tight fit"
  | "High risk"
  | "Incompatible"
  | "Unverified";

export interface MemorySafetyMargins {
  /** Minimum free GiB after full runtime load to classify as `Comfortable`. */
  readonly comfortableMinFreeGiB: number;
  /** Minimum free GiB after full runtime load to classify as `Tight fit` (below this is `High risk`). */
  readonly tightMinFreeGiB: number;
}

export interface TransparentMemoryEvaluation {
  readonly classification: MemoryCompatibilityClass;
  readonly verificationStatus: VerificationStatus;
  readonly contextTokensAssumed: number;
  readonly kvPrecisionAssumed: KvQuantizationMode;
  readonly modelFileSizeGb: AuditedProperty<number | null>;
  readonly weightMemoryGb: AuditedProperty<number | null>;
  readonly kvCacheGb: AuditedProperty<number | null>;
  readonly computeBuffersGb: AuditedProperty<number | null>;
  readonly runtimeOverheadGb: AuditedProperty<number | null>;
  readonly totalInferenceMemoryGb: AuditedProperty<number | null>;
  readonly usableDeviceRamGb: AuditedProperty<number>;
  readonly totalDeviceRamGb: AuditedProperty<number>;
  readonly remainingHeadroomGb: number | null;
  readonly marginsApplied: MemorySafetyMargins;
  readonly missingInformation: readonly string[];
  readonly explanation: string;
}

function roundTwo(v: number): number {
  return Math.round(v * 100) / 100;
}

/**
 * Resolves configurable safety margins scaled cleanly to device memory class:
 * - Mobile / Edge (<= 8 GiB): Tight margin 0.30 GiB (below -> High risk of Jetsam/LMK kill), Comfortable >= 0.75 GiB
 * - Desktop / Workstation / Cloud: Canonical unified policy (Tight 2.0 GiB, Comfortable >= 4.0 GiB)
 */
export function resolveMemorySafetyMargins(params: {
  readonly isMobile: boolean;
  readonly totalRamGb: number;
  readonly customMargins?: Partial<MemorySafetyMargins>;
}): MemorySafetyMargins {
  const defaultMargins: MemorySafetyMargins =
    params.isMobile && params.totalRamGb <= 8
      ? { comfortableMinFreeGiB: 0.75, tightMinFreeGiB: 0.30 }
      : params.isMobile
        ? { comfortableMinFreeGiB: 1.5, tightMinFreeGiB: 0.6 }
        : { comfortableMinFreeGiB: 4.0, tightMinFreeGiB: 2.0 };

  return {
    comfortableMinFreeGiB:
      params.customMargins?.comfortableMinFreeGiB ??
      defaultMargins.comfortableMinFreeGiB,
    tightMinFreeGiB:
      params.customMargins?.tightMinFreeGiB ?? defaultMargins.tightMinFreeGiB,
  };
}

/**
 * Stage 4: Transparent runtime memory estimator.
 * Strictly separates on-disk file size from runtime memory:
 *   Total Runtime RAM = Model Weights in RAM + KV Cache (context-dependent) + Compute Buffers + Runtime/App Overhead
 * Never treats model file size as runtime RAM.
 * Returns `Unverified` if essential parameters/weights are missing.
 */
export function evaluateMemoryFeasibility(params: {
  readonly repoId: string;
  readonly metadata: HfModelApiResponse;
  readonly config: HfConfigJson | null;
  readonly workloadFamily: WorkloadFamily;
  readonly parameterBillions: number | null;
  readonly quantizationId: "fp32" | "fp16" | "int8" | "int4" | "mxfp4" | "bitnet_1_58";
  readonly contextTokens: number;
  readonly kvPrecision?: KvQuantizationMode;
  readonly backend: InferenceBackendId;
  readonly totalDeviceRamGb: number;
  readonly usableDeviceRamGb: number;
  readonly usableRamSource: string;
  readonly isMobile: boolean;
  readonly customMargins?: Partial<MemorySafetyMargins>;
}): TransparentMemoryEvaluation {
  const {
    repoId,
    metadata,
    config,
    workloadFamily,
    parameterBillions,
    quantizationId,
    contextTokens,
    kvPrecision = "fp16",
    backend,
    totalDeviceRamGb,
    usableDeviceRamGb,
    usableRamSource,
    isMobile,
    customMargins,
  } = params;

  const marginsApplied = resolveMemorySafetyMargins({
    isMobile,
    totalRamGb: totalDeviceRamGb,
    customMargins,
  });
  const missingInformation: string[] = [];

  // 1. Check for actual measured file size in repo siblings matching the evaluated format
  const siblings = metadata.siblings ?? [];
  const ggufFiles = siblings.filter(
    (s) =>
      typeof s.size === "number" &&
      s.size > 0 &&
      s.rfilename.toLowerCase().endsWith(".gguf") &&
      !/mmproj|imatrix/i.test(s.rfilename)
  );
  const safetensorsBytes = siblings
    .filter(
      (s) =>
        typeof s.size === "number" &&
        s.size > 0 &&
        s.rfilename.toLowerCase().endsWith(".safetensors") &&
        !s.rfilename.toLowerCase().includes("consolidated")
    )
    .reduce((acc, s) => acc + (s.size ?? 0), 0);

  let measuredFileBytes: number | null = null;
  let fileSource = "Estimated from parameter count & quantization bits-per-weight";
  let fileStatus: VerificationStatus = "Estimated";

  if (ggufFiles.length > 0 && (quantizationId === "int4" || quantizationId === "int8" || quantizationId === "bitnet_1_58")) {
    const preferred =
      quantizationId === "int8"
        ? ggufFiles.find((f) => /q8_0/i.test(f.rfilename))
        : quantizationId === "bitnet_1_58"
          ? ggufFiles.find((f) => /i2_s|tl[12]|tq/i.test(f.rfilename))
          : ggufFiles.find((f) => /q4_k_m/i.test(f.rfilename));
    const chosenFile = preferred ?? ggufFiles[0]!;
    measuredFileBytes = chosenFile.size ?? null;
    fileSource = `Measured HF sibling file (${chosenFile.rfilename})`;
    fileStatus = "Verified";
  } else if (safetensorsBytes > 0 && (quantizationId === "fp16" || quantizationId === "fp32" || quantizationId === "mxfp4")) {
    measuredFileBytes = safetensorsBytes;
    fileSource = "Measured HF safetensors shard sum";
    fileStatus = "Verified";
  }

  // If BOTH parameter count AND measured file size are missing -> Unverified!
  if (
    (parameterBillions === null || parameterBillions <= 0) &&
    measuredFileBytes === null
  ) {
    missingInformation.push(
      "Parameter count and checkpoint file sizes are missing from repository metadata."
    );
    return {
      classification: "Unverified",
      verificationStatus: "Unverified",
      contextTokensAssumed: contextTokens,
      kvPrecisionAssumed: kvPrecision,
      modelFileSizeGb: {
        value: null,
        source: "Missing from HF metadata",
        status: "Unknown",
      },
      weightMemoryGb: {
        value: null,
        source: "Cannot calculate without parameter count or measured checkpoint bytes",
        status: "Unknown",
      },
      kvCacheGb: {
        value: null,
        source: "Cannot calculate without model geometry",
        status: "Unknown",
      },
      computeBuffersGb: {
        value: null,
        source: "Cannot calculate without model geometry",
        status: "Unknown",
      },
      runtimeOverheadGb: {
        value: null,
        source: "Runtime overhead depends on verified backend",
        status: "Unknown",
      },
      totalInferenceMemoryGb: {
        value: null,
        source: "Incomplete model metadata",
        status: "Unverified",
      },
      usableDeviceRamGb: {
        value: roundTwo(usableDeviceRamGb),
        source: usableRamSource,
        status: "Estimated",
      },
      totalDeviceRamGb: {
        value: roundTwo(totalDeviceRamGb),
        source: "User / Hardware Profile",
        status: "Verified",
      },
      remainingHeadroomGb: null,
      marginsApplied,
      missingInformation,
      explanation:
        "Memory feasibility is Unverified because parameter count and checkpoint file sizes are unavailable.",
    };
  }

  // 2. Model File Size vs. In-Memory Weight Footprint
  // Real block-quant bytes/param:
  // - Q4_K_M: 4.85 bpw = 0.60625 B/param
  // - Q8_0: 8.5 bpw = 1.0625 B/param
  // - Native 1.58-bit BitNet: ternary linear layers (~0.22 B/param) PLUS unquantized FP16/BF16 embeddings & lm_head (~0.18 B/param on 2B models -> ~0.40 B/param effective resident memory; on-disk packed GGUF ~0.55-0.60 B/param incl. FP16 token_embd/output)
  const bppDisk: Record<typeof quantizationId, number> = {
    fp32: 4.0,
    fp16: 2.0,
    int8: 1.0625,
    int4: 0.60625,
    mxfp4: 0.60625,
    bitnet_1_58: 0.49, // Packed ternary linear weights (~0.20 B/param) + unquantized FP16/BF16 token embeddings & lm_head (~0.29 B/param on 2.4B models -> ~1.18 GB ggml-model-i2_s.gguf)
  };

  const estimatedFileBytes =
    measuredFileBytes ??
    Math.round((parameterBillions ?? 1) * 1e9 * bppDisk[quantizationId]);

  // In-memory weights: exact file bytes when measured, plus small tensor alignment/dequant LUT tables for ternary/quantized weights
  const weightAlignmentBytes =
    quantizationId === "bitnet_1_58"
      ? 64 * BYTES_PER_MIB // bitnet.cpp LUT & unquantized head buffers
      : 32 * BYTES_PER_MIB;
  const weightMemoryBytes = estimatedFileBytes + weightAlignmentBytes;

  // 3. Context-Dependent KV Cache (architecture-dispatched when config.json exists)
  const dispatch = extractLayerArchitectureDispatch(config, null, repoId);
  const txt = (config?.text_config ?? config?.language_config ?? config ?? {}) as Record<
    string,
    unknown
  >;
  const hiddenSize =
    typeof txt.hidden_size === "number"
      ? txt.hidden_size
      : typeof config?.hidden_size === "number"
        ? config.hidden_size
        : null;
  const numAttnHeads =
    typeof txt.num_attention_heads === "number"
      ? txt.num_attention_heads
      : typeof config?.num_attention_heads === "number"
        ? config.num_attention_heads
        : null;
  const numKvHeads =
    typeof txt.num_key_value_heads === "number"
      ? txt.num_key_value_heads
      : typeof config?.num_key_value_heads === "number"
        ? config.num_key_value_heads
        : numAttnHeads;
  const headDim =
    typeof txt.head_dim === "number"
      ? txt.head_dim
      : typeof config?.head_dim === "number"
        ? config.head_dim
        : hiddenSize && numAttnHeads
          ? Math.floor(hiddenSize / numAttnHeads)
          : null;

  let kvCacheBytes = 0;
  let kvStatus: VerificationStatus = "Estimated";
  let kvSource = "Estimated from parameter scale & context length (config.json absent)";
  let kvMethod: string | null = null;

  if (workloadFamily === "llm") {
    if (dispatch.totalLayers > 0 && numKvHeads !== null && headDim !== null) {
      const kvCalc = calculateDispatchedKvAndState({
        dispatch,
        workloadFamily,
        numKeyValueHeads: numKvHeads,
        headDim,
        hiddenSize,
        contextTokens,
        batchSize: 1,
        kvPrecision,
        backend,
      });
      if (kvCalc.totalStateBytes !== null) {
        kvCacheBytes = kvCalc.totalStateBytes;
        kvStatus = "Verified";
        kvSource = "Calculated from config.json attention/hybrid geometry";
        kvMethod = kvCalc.kvFormula;
      }
    }

    if (kvCacheBytes === 0) {
      missingInformation.push(
        "config.json attention geometry unavailable; KV cache is estimated from typical GQA scaling at the target context length."
      );
      // Conservative GQA KV scaling proportional to contextTokens (e.g. ~0.045 GiB per B params per 4K ctx at FP16)
      const kvPrecisionFactor =
        kvPrecision === "q8" ? 0.53125 : kvPrecision === "q4" || kvPrecision === "nvfp4" ? 0.28125 : 1.0;
      const ctxFactor = Math.max(512, contextTokens) / 4096;
      const paramsB = Math.max(0.5, parameterBillions ?? bytesToGiB(estimatedFileBytes, 2) / 0.6);
      kvCacheBytes = Math.max(
        64 * BYTES_PER_MIB,
        Math.round(gibToBytes(paramsB * 0.065 * ctxFactor * kvPrecisionFactor))
      );
      kvMethod = `~65 MiB/B-param × (${contextTokens} / 4096 ctx) × ${kvPrecisionFactor} (${kvPrecision.toUpperCase()})`;
    }
  }

  // 4. Compute Scratchpad / Activation Buffers (scales with hiddenSize & contextTokens)
  const computeBuf = calculateComputeBufferBytes({
    workloadFamily,
    hiddenSize,
    numAttentionHeads: numAttnHeads,
    isMultimodal: Boolean(config?.vision_config),
    batchSize: 1,
    contextTokens,
    hasGrowingAttention: workloadFamily === "llm",
  });
  const computeBuffersBytes = computeBuf.totalComputeBufferBytes;

  // 5. Inference Runtime + Tokenizer + Application Overhead (realistic non-zero floor)
  // Mobile apps (PocketPal / Termux + llama.cpp / bitnet.cpp + tokenizer vocab + Metal/Vulkan buffers): ~350 MiB
  // Desktop CPU / Apple Silicon runtime: ~384–450 MiB
  // Discrete / Cloud GPU CUDA runtime context: ~512 MiB
  const runtimeOverheadBytes = isMobile
    ? backend === "bitnet.cpp"
      ? 384 * BYTES_PER_MIB // Termux + proot Debian + bitnet.cpp + tokenizer
      : 350 * BYTES_PER_MIB // Mobile llama.cpp + tokenizer + app shell
    : backend === "vllm" || backend === "sglang"
      ? 512 * BYTES_PER_MIB
      : 384 * BYTES_PER_MIB;

  const fileSizeGb = roundTwo(estimatedFileBytes / BYTES_PER_GIB);
  const weightMemGb = roundTwo(weightMemoryBytes / BYTES_PER_GIB);
  const kvGb = roundTwo(kvCacheBytes / BYTES_PER_GIB);
  const computeGb = roundTwo(computeBuffersBytes / BYTES_PER_GIB);
  const runtimeGb = roundTwo(runtimeOverheadBytes / BYTES_PER_GIB);
  // Sum the exact rounded buckets so the displayed breakdown ALWAYS adds up cleanly
  const totalRuntimeGb = roundTwo(weightMemGb + kvGb + computeGb + runtimeGb);
  const remainingHeadroomGb = roundTwo(usableDeviceRamGb - totalRuntimeGb);

  // Classify strictly against usableDeviceRamGb and safety margins
  let classification: MemoryCompatibilityClass;
  let explanation: string;

  if (totalRuntimeGb > usableDeviceRamGb) {
    classification = "Incompatible";
    const deficit = roundTwo(totalRuntimeGb - usableDeviceRamGb);
    explanation = `Estimated runtime RAM (${totalRuntimeGb} GB at ${contextTokens.toLocaleString("en-US")} ctx: ${weightMemGb} GB weights + ${kvGb} GB KV + ${computeGb} GB compute buffers + ${runtimeGb} GB runtime) exceeds the ${roundTwo(usableDeviceRamGb)} GB usable memory limit by ${deficit} GB, even though the model file is ~${fileSizeGb} GB.`;
  } else if (remainingHeadroomGb < marginsApplied.tightMinFreeGiB) {
    classification = "High risk";
    explanation = `Estimated runtime RAM (${totalRuntimeGb} GB) leaves only ${remainingHeadroomGb} GB free (< ${marginsApplied.tightMinFreeGiB} GB safety margin) out of ${roundTwo(usableDeviceRamGb)} GB usable — high risk of OS OOM/Jetsam termination or swap thrashing.`;
  } else if (remainingHeadroomGb < marginsApplied.comfortableMinFreeGiB) {
    classification = "Tight fit";
    explanation = `Estimated runtime RAM (${totalRuntimeGb} GB) fits within ${roundTwo(usableDeviceRamGb)} GB usable with ${remainingHeadroomGb} GB free headroom (close background apps; keep context <= ${contextTokens.toLocaleString("en-US")} tokens).`;
  } else {
    classification = "Comfortable";
    explanation = `Estimated runtime RAM (${totalRuntimeGb} GB) fits comfortably within ${roundTwo(usableDeviceRamGb)} GB usable with ${remainingHeadroomGb} GB free headroom.`;
  }

  const overallVerification: VerificationStatus =
    classification === "Incompatible"
      ? "Incompatible"
      : fileStatus === "Verified" && kvStatus === "Verified"
        ? "Estimated" // Runtime buffers & OS overhead are always runtime-dependent estimates
        : "Estimated";

  return {
    classification,
    verificationStatus: overallVerification,
    contextTokensAssumed: contextTokens,
    kvPrecisionAssumed: kvPrecision,
    modelFileSizeGb: {
      value: fileSizeGb,
      source: fileSource,
      status: fileStatus,
      estimationMethod:
        fileStatus === "Estimated"
          ? `${parameterBillions?.toFixed(2)}B params × ${bppDisk[quantizationId]} B/param`
          : null,
    },
    weightMemoryGb: {
      value: weightMemGb,
      source:
        fileStatus === "Verified"
          ? `${fileSource} + tensor alignment`
          : "Estimated resident weight footprint",
      status: fileStatus === "Verified" ? "Estimated" : "Estimated",
      estimationMethod: `${fileSizeGb} GB weights + ${Math.round(weightAlignmentBytes / BYTES_PER_MIB)} MiB alignment/LUT`,
    },
    kvCacheGb: {
      value: kvGb,
      source: kvSource,
      status: kvStatus,
      estimationMethod: kvMethod,
    },
    computeBuffersGb: {
      value: computeGb,
      source: "Sizing-engine activation & prefill workspace model",
      status: "Estimated",
      estimationMethod: computeBuf.formulaText,
    },
    runtimeOverheadGb: {
      value: runtimeGb,
      source: `${backend} runtime + tokenizer + ${isMobile ? "mobile app container" : "OS host process"}`,
      status: "Estimated",
      estimationMethod: `${Math.round(runtimeOverheadBytes / BYTES_PER_MIB)} MiB baseline allocation`,
    },
    totalInferenceMemoryGb: {
      value: totalRuntimeGb,
      source: "Sum of weights + KV cache + compute buffers + runtime overhead",
      status: overallVerification,
      estimationMethod: `${weightMemGb} + ${kvGb} + ${computeGb} + ${runtimeGb} = ${totalRuntimeGb} GB`,
    },
    usableDeviceRamGb: {
      value: roundTwo(usableDeviceRamGb),
      source: usableRamSource,
      status: usableRamSource.toLowerCase().includes("user")
        ? "Verified"
        : "Estimated",
    },
    totalDeviceRamGb: {
      value: roundTwo(totalDeviceRamGb),
      source: "Hardware profile",
      status: "Verified",
    },
    remainingHeadroomGb,
    marginsApplied,
    missingInformation,
    explanation,
  };
}

// ============================================================================
// STAGE 5: PERFORMANCE EVIDENCE (MEASURED vs DOCUMENTED ESTIMATE vs UNKNOWN)
// ============================================================================

export type PerformanceEvidenceKind =
  | "measured_benchmark"
  | "documented_estimate"
  | "unknown";

export interface MeasuredBenchmarkRecord {
  readonly repoId: string;
  readonly hardwarePlatform: string;
  readonly backend: InferenceBackendId;
  readonly quantization: string;
  readonly tokPerSec: number;
  readonly source: string;
  readonly verifiedAt?: string;
}

export interface PerformanceEvidenceEvaluation {
  readonly kind: PerformanceEvidenceKind;
  readonly verificationStatus: VerificationStatus;
  readonly tokPerSecRange: readonly [number, number] | null;
  readonly displayText: string;
  readonly badgeLabel: "Benchmark verified" | "Estimated" | "Not available";
  readonly methodNote: string;
  readonly formulaText: string | null;
}

export const PERFORMANCE_UNAVAILABLE_TEXT =
  "Performance data unavailable for this hardware configuration.";

/**
 * Stage 5: Honest, evidence-gated performance evaluation.
 * - Never fabricates tok/s for mobile/edge devices without measured device benchmarks.
 * - Never fabricates tok/s for generic unknown CPU RAM tiers (DDR4-DDR5 is not a measured benchmark).
 * - Never assumes native 1.58-bit BitNet scales linearly with memory bandwidth.
 * - Never transfers a benchmark from a different hardware platform (e.g. H100/M3 Max) onto a mobile device.
 */
export function evaluatePerformanceEvidence(params: {
  readonly repoId: string;
  readonly hardwarePlatformId: string;
  readonly computeMode:
    | "cpu-only"
    | "apple-silicon"
    | "dedicated-gpu"
    | "cloud-gpu"
    | "mobile-edge";
  readonly backend: InferenceBackendId;
  readonly quantization: string;
  readonly isNative1Bit: boolean;
  readonly hasExactHardwareBandwidth: boolean;
  readonly bandwidthGBpsMin: number | null;
  readonly bandwidthGBpsMax: number | null;
  readonly efficiencyFactorRange: readonly [number, number];
  readonly memoryType: string | null;
  readonly residentWeightBytes: number | null;
  readonly totalParameters: number | null;
  readonly activeParameters: number | null;
  readonly kvCacheBytes: number;
  readonly gpuCount?: number;
  readonly measuredBenchmarks?: readonly MeasuredBenchmarkRecord[];
}): PerformanceEvidenceEvaluation {
  const {
    repoId,
    hardwarePlatformId,
    computeMode,
    backend,
    quantization,
    isNative1Bit,
    hasExactHardwareBandwidth,
    bandwidthGBpsMin,
    bandwidthGBpsMax,
    efficiencyFactorRange,
    memoryType,
    residentWeightBytes,
    totalParameters,
    activeParameters,
    kvCacheBytes,
    gpuCount = 1,
    measuredBenchmarks = [],
  } = params;

  // 1. Check for a genuinely matching measured benchmark (same repo, hardware platform, backend, quantization)
  const matchedBenchmark = measuredBenchmarks.find(
    (b) =>
      b.repoId.toLowerCase() === repoId.toLowerCase() &&
      b.hardwarePlatform.toLowerCase() === hardwarePlatformId.toLowerCase() &&
      b.backend === backend &&
      b.quantization.toLowerCase() === quantization.toLowerCase()
  );

  if (matchedBenchmark) {
    const rounded = Math.round(matchedBenchmark.tokPerSec * 10) / 10;
    return {
      kind: "measured_benchmark",
      verificationStatus: "Verified",
      tokPerSecRange: [rounded, rounded],
      displayText: `${rounded} tok/s (measured)`,
      badgeLabel: "Benchmark verified",
      methodNote: `Measured benchmark on ${matchedBenchmark.hardwarePlatform} (${matchedBenchmark.backend}, ${matchedBenchmark.quantization}) — source: ${matchedBenchmark.source}.`,
      formulaText: `Measured: ${rounded} tok/s (${matchedBenchmark.source})`,
    };
  }

  // 2. Refuse to fabricate tok/s when hardware speed is unverified:
  //    - Mobile / Edge (SoC thermal throttling, unknown LPDDR bus width, NPU/Vulkan driver variance)
  //    - Native 1.58-bit BitNet (compute-bound LUT kernels — memory-bandwidth division is physically invalid!)
  //    - Generic unknown CPU RAM tiers (DDR4-DDR5 generation alone does not establish real decode tok/s)
  if (computeMode === "mobile-edge") {
    return {
      kind: "unknown",
      verificationStatus: "Unknown",
      tokPerSecRange: null,
      displayText: PERFORMANCE_UNAVAILABLE_TEXT,
      badgeLabel: "Not available",
      methodNote:
        "No verified benchmark exists for this specific mobile SoC, thermal envelope, memory bus, and runtime configuration.",
      formulaText: null,
    };
  }

  if (isNative1Bit) {
    return {
      kind: "unknown",
      verificationStatus: "Unknown",
      tokPerSecRange: null,
      displayText: PERFORMANCE_UNAVAILABLE_TEXT,
      badgeLabel: "Not available",
      methodNote:
        "BitNet 1.58-bit uses compute-bound CPU lookup-table kernels (bitnet.cpp) whose throughput cannot be derived from a generic memory-bandwidth formula without device-specific benchmarks.",
      formulaText: null,
    };
  }

  if (
    !hasExactHardwareBandwidth ||
    bandwidthGBpsMin === null ||
    bandwidthGBpsMax === null ||
    residentWeightBytes === null ||
    residentWeightBytes <= 0
  ) {
    return {
      kind: "unknown",
      verificationStatus: "Unknown",
      tokPerSecRange: null,
      displayText: PERFORMANCE_UNAVAILABLE_TEXT,
      badgeLabel: "Not available",
      methodNote:
        "Exact memory bus bandwidth and device benchmark evidence are not established for this generic hardware profile.",
      formulaText: null,
    };
  }

  // 3. Documented bandwidth-bound estimate (ONLY for known GPU / Apple Silicon presets with verified bus specs)
  const range = calculateDecodeSpeedRange({
    bandwidthGBpsMin,
    bandwidthGBpsMax,
    efficiencyFactorRange,
    memoryType,
    isGenericBandwidthRange: false,
    residentWeightBytes,
    totalParameters,
    activeParameters,
    kvCacheBytes,
    backend,
    gpuCount,
  });

  if (!range) {
    return {
      kind: "unknown",
      verificationStatus: "Unknown",
      tokPerSecRange: null,
      displayText: PERFORMANCE_UNAVAILABLE_TEXT,
      badgeLabel: "Not available",
      methodNote: "Insufficient hardware bandwidth or active-weight parameters for an estimate.",
      formulaText: null,
    };
  }

  return {
    kind: "documented_estimate",
    verificationStatus: "Estimated",
    tokPerSecRange: [range.tokPerSecMin, range.tokPerSecMax],
    displayText: range.displayText,
    badgeLabel: "Estimated",
    methodNote:
      "Bandwidth-bound decode ceiling estimated from documented hardware memory bandwidth and active parameter bytes read per token (not a measured benchmark).",
    formulaText: range.formulaText,
  };
}

// ============================================================================
// UNIFIED 5-STAGE COMPATIBILITY PIPELINE RESULT
// ============================================================================

export interface FullCompatibilityEvaluation {
  readonly qualified: boolean;
  readonly disqualificationReasons: readonly string[];
  readonly stage1License: LicenseEvaluation;
  readonly stage2Runtime: RuntimeCompatibilityEvaluation;
  readonly stage3Task: TaskSuitabilityEvaluation;
  readonly stage4Memory: TransparentMemoryEvaluation;
  readonly stage5Performance: PerformanceEvidenceEvaluation;
}

/**
 * Single Source of Truth 5-stage decoupled compatibility pipeline.
 * Evaluates License, Architecture/Runtime, Task Suitability, Memory Feasibility,
 * and Performance Evidence independently so hard incompatibilities can NEVER be masked by scores.
 */
export function runFiveStageCompatibilityPipeline(params: {
  readonly repoId: string;
  readonly metadata: HfModelApiResponse;
  readonly config: HfConfigJson | null;
  readonly workloadFamily: WorkloadFamily;
  readonly parameterBillions: number | null;
  readonly activeParameterBillions: number | null;
  readonly tuningStatus: "instruct" | "base" | "not-applicable";
  readonly baseModel?: string | null;
  readonly isOfficialPublisher?: boolean;
  readonly isDedicatedCoderCatalog?: boolean;
  readonly task: "chat" | "coding" | "speech" | "embeddings" | "image";
  readonly isChatAndCodingHybrid: boolean;
  readonly computeMode:
    | "cpu-only"
    | "apple-silicon"
    | "dedicated-gpu"
    | "cloud-gpu"
    | "mobile-edge";
  readonly targetOs: PresetOsTarget | "unknown";
  readonly requireOffline: boolean;
  readonly licenseAllowlist?: readonly string[] | null;
  readonly requireCommercialPermissive: boolean;
  readonly totalDeviceRamGb: number;
  readonly usableDeviceRamGb: number;
  readonly usableRamSource: string;
  readonly contextTokens: number;
  readonly kvPrecision?: KvQuantizationMode;
  readonly quantizationId: "fp32" | "fp16" | "int8" | "int4" | "mxfp4" | "bitnet_1_58";
  readonly selectedBackend?: InferenceBackendId | null;
  readonly requestedQuantization?: string | null;
  readonly requiresExternalApi?: boolean;
  readonly hardwarePlatformId: string;
  readonly hasExactHardwareBandwidth: boolean;
  readonly bandwidthGBpsMin: number | null;
  readonly bandwidthGBpsMax: number | null;
  readonly efficiencyFactorRange: readonly [number, number];
  readonly memoryType: string | null;
  readonly gpuCount?: number;
  readonly customMemoryMargins?: Partial<MemorySafetyMargins>;
  readonly measuredBenchmarks?: readonly MeasuredBenchmarkRecord[];
}): FullCompatibilityEvaluation {
  const stage1License = evaluateLicenseEligibility({
    metadata: params.metadata,
    allowlist: params.licenseAllowlist,
    requireCommercialPermissive: params.requireCommercialPermissive,
    baseModel: params.baseModel,
    isOfficialPublisher: params.isOfficialPublisher,
  });

  const stage2Runtime = evaluateRuntimeCompatibility({
    repoId: params.repoId,
    metadata: params.metadata,
    config: params.config,
    workloadFamily: params.workloadFamily,
    computeMode: params.computeMode,
    targetOs: params.targetOs,
    requireOffline: params.requireOffline,
    selectedBackend: params.selectedBackend,
    requestedQuantization: params.requestedQuantization,
    requiresExternalApi: params.requiresExternalApi,
  });

  const contextFromConfig =
    params.config?.text_config?.max_position_embeddings ??
    params.config?.language_config?.max_position_embeddings ??
    params.config?.max_position_embeddings ??
    null;

  const stage3Task = evaluateTaskSuitability({
    repoId: params.repoId,
    metadata: params.metadata,
    config: params.config,
    task: params.task,
    isChatAndCodingHybrid: params.isChatAndCodingHybrid,
    parameterBillions: params.parameterBillions,
    isDedicatedCoderCatalog: params.isDedicatedCoderCatalog,
    tuningStatus: params.tuningStatus,
    contextTokens: contextFromConfig,
  });

  const effectiveBackend: InferenceBackendId =
    params.selectedBackend ??
    stage2Runtime.recommendedBackend ??
    (params.computeMode === "mobile-edge" ? "llama.cpp" : "transformers");

  const stage4Memory = evaluateMemoryFeasibility({
    repoId: params.repoId,
    metadata: params.metadata,
    config: params.config,
    workloadFamily: params.workloadFamily,
    parameterBillions: params.parameterBillions,
    quantizationId: params.quantizationId,
    contextTokens: params.contextTokens,
    kvPrecision: params.kvPrecision,
    backend: effectiveBackend,
    totalDeviceRamGb: params.totalDeviceRamGb,
    usableDeviceRamGb: params.usableDeviceRamGb,
    usableRamSource: params.usableRamSource,
    isMobile: params.computeMode === "mobile-edge",
    customMargins: params.customMemoryMargins,
  });

  const stage5Performance = evaluatePerformanceEvidence({
    repoId: params.repoId,
    hardwarePlatformId: params.hardwarePlatformId,
    computeMode: params.computeMode,
    backend: effectiveBackend,
    quantization: stage2Runtime.quantizationFormat,
    isNative1Bit: stage2Runtime.isNative1Bit,
    hasExactHardwareBandwidth: params.hasExactHardwareBandwidth,
    bandwidthGBpsMin: params.bandwidthGBpsMin,
    bandwidthGBpsMax: params.bandwidthGBpsMax,
    efficiencyFactorRange: params.efficiencyFactorRange,
    memoryType: params.memoryType,
    residentWeightBytes:
      stage4Memory.weightMemoryGb.value !== null
        ? gibToBytes(stage4Memory.weightMemoryGb.value)
        : null,
    totalParameters:
      params.parameterBillions !== null
        ? Math.round(params.parameterBillions * 1e9)
        : null,
    activeParameters:
      params.activeParameterBillions !== null
        ? Math.round(params.activeParameterBillions * 1e9)
        : null,
    kvCacheBytes:
      stage4Memory.kvCacheGb.value !== null
        ? gibToBytes(stage4Memory.kvCacheGb.value)
        : 0,
    gpuCount: params.gpuCount,
    measuredBenchmarks: params.measuredBenchmarks,
  });

  const disqualificationReasons: string[] = [];

  if (stage1License.status === "ineligible") {
    disqualificationReasons.push(`License: ${stage1License.reason}`);
  } else if (
    stage1License.status === "unverified" &&
    (params.requireCommercialPermissive ||
      (params.licenseAllowlist && params.licenseAllowlist.length > 0))
  ) {
    disqualificationReasons.push(`License Unverified: ${stage1License.reason}`);
  }

  if (stage2Runtime.overallStatus === "Incompatible") {
    disqualificationReasons.push(`Runtime: ${stage2Runtime.summary}`);
  } else if (
    params.computeMode === "mobile-edge" &&
    stage2Runtime.overallStatus === "Unverified"
  ) {
    disqualificationReasons.push(
      `Mobile Runtime Unverified: ${stage2Runtime.summary}`
    );
  }

  if (params.requireOffline && !stage2Runtime.offlineExecutable) {
    disqualificationReasons.push(
      "Offline Deployment: Repository cannot execute offline without external APIs."
    );
  }

  if (stage4Memory.classification === "Incompatible") {
    disqualificationReasons.push(`Memory: ${stage4Memory.explanation}`);
  } else if (stage4Memory.classification === "Unverified") {
    disqualificationReasons.push(`Memory Unverified: ${stage4Memory.explanation}`);
  }

  if (stage3Task.overallFit === "unsuitable") {
    disqualificationReasons.push(`Task Suitability: ${stage3Task.summary}`);
  }

  return {
    qualified: disqualificationReasons.length === 0,
    disqualificationReasons,
    stage1License,
    stage2Runtime,
    stage3Task,
    stage4Memory,
    stage5Performance,
  };
}

// ============================================================================
// STRICT 7-LEVEL HIERARCHICAL RANKING COMPARATOR
// ============================================================================

const LICENSE_RANK: Record<LicenseEligibilityStatus, number> = {
  eligible: 3,
  unverified: 1,
  ineligible: 0,
};

const RUNTIME_RANK: Record<RuntimeCompatStatus, number> = {
  Verified: 3,
  Unverified: 1,
  Incompatible: 0,
};

const MEMORY_RANK: Record<MemoryCompatibilityClass, number> = {
  Comfortable: 4,
  "Tight fit": 3,
  "High risk": 2,
  Unverified: 1,
  Incompatible: 0,
};

const TASK_RANK: Record<TaskCapabilityLevel, number> = {
  strong: 4,
  capable: 3,
  limited: 2,
  insufficient_evidence: 1,
  unsuitable: 0,
};

const PERF_EVIDENCE_RANK: Record<PerformanceEvidenceKind, number> = {
  measured_benchmark: 3,
  documented_estimate: 2,
  unknown: 0, // Unknown values NEVER receive favourable bonus scores
};

/**
 * Strict hierarchical ranking comparator matching Section 4 evaluation order:
 * 1. License eligibility
 * 2. Runtime & architecture compatibility
 * 3. Offline deployment compatibility
 * 4. Memory feasibility
 * 5. Task suitability
 * 6. Performance evidence (measured > documented estimate > unknown)
 * 7. User optimization preference score
 *
 * Hard incompatibilities can NEVER be compensated by a higher optimization score.
 */
export function compareFiveStageEvaluations(
  a: { readonly eval: FullCompatibilityEvaluation; readonly optimizationScore: number },
  b: { readonly eval: FullCompatibilityEvaluation; readonly optimizationScore: number },
  requireOffline: boolean,
  options?: {
    readonly priority?: "balanced" | "speed" | "quality" | "low-cost";
    readonly isHostedApi?: boolean;
  }
): number {
  const priority = options?.priority ?? "balanced";
  const isHostedApi = Boolean(options?.isHostedApi);

  // 0. Qualified always strictly precedes disqualified
  if (a.eval.qualified !== b.eval.qualified) {
    return a.eval.qualified ? -1 : 1;
  }

  // 1. License eligibility
  const licDiff =
    LICENSE_RANK[b.eval.stage1License.status] -
    LICENSE_RANK[a.eval.stage1License.status];
  if (licDiff !== 0) return licDiff;

  // 2. Runtime & architecture compatibility
  if (!isHostedApi) {
    const rtDiff =
      RUNTIME_RANK[b.eval.stage2Runtime.overallStatus] -
      RUNTIME_RANK[a.eval.stage2Runtime.overallStatus];
    if (rtDiff !== 0) return rtDiff;
  }

  // 3. Offline deployment compatibility
  if (requireOffline) {
    const offA = a.eval.stage2Runtime.offlineExecutable ? 1 : 0;
    const offB = b.eval.stage2Runtime.offlineExecutable ? 1 : 0;
    if (offA !== offB) return offB - offA;
  }

  // 4. Memory feasibility (Comfortable > Tight fit > High risk > Unverified > Incompatible)
  if (!isHostedApi) {
    const memDiff =
      MEMORY_RANK[b.eval.stage4Memory.classification] -
      MEMORY_RANK[a.eval.stage4Memory.classification];
    if (memDiff !== 0) return memDiff;
  }

  // 5. Task suitability:
  //    Always strictly separate verified suitable models (strong|capable|limited)
  //    from insufficient_evidence and unsuitable.
  //    For speed / low-cost priorities, allow compact suitable models (limited/capable)
  //    to compete directly via optimization score instead of forcing largest parameter tier first.
  const taskBand = (fit: TaskCapabilityLevel): number => {
    if (fit === "unsuitable") return 0;
    if (fit === "insufficient_evidence") return 1;
    if (priority === "speed" || priority === "low-cost") return 2;
    return TASK_RANK[fit];
  };
  const taskDiff =
    taskBand(b.eval.stage3Task.overallFit) -
    taskBand(a.eval.stage3Task.overallFit);
  if (taskDiff !== 0) return taskDiff;

  // 6. Performance evidence (unknown gets 0, never bonus)
  if (!isHostedApi) {
    const perfDiff =
      PERF_EVIDENCE_RANK[b.eval.stage5Performance.kind] -
      PERF_EVIDENCE_RANK[a.eval.stage5Performance.kind];
    if (perfDiff !== 0) return perfDiff;
  }

  // 7. User optimization preference tie-breaker
  return b.optimizationScore - a.optimizationScore;
}
