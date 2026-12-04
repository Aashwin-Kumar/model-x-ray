import {
  findDevicePreset,
  type InferenceBackendId,
  type RealDevicePreset,
} from "./hardware-catalog";
import { classifyWorkloadFamily } from "./hardware-engine";
import type { ClientOsFamily } from "./platform-detection";
import type {
  ArchitectureParadigm,
  CompatibilityOutcome,
  DataBasis,
  HardwareTierId,
  HfConfigJson,
  HfModelApiResponse,
  QuantizationVariant,
  VerifiedModelMetadata,
  WorkloadFamily,
} from "./types";
import {
  BYTES_PER_GIB,
  BYTES_PER_MIB,
  bytesToGiB,
  formatGBDecimal,
  formatGiB,
  gibToBytes,
} from "./units";

export type ReserveMode = "desktop" | "headless";
export type KvCachePrecision = "fp16" | "q8" | "q4";

export type DeviceClass =
  | "cpu_only"
  | "dedicated_gpu"
  | "unified_memory"
  | "mobile_arm";

export type QuantFormat =
  | "F16"
  | "BF16"
  | "Q8_0"
  | "Q4_K_M"
  | "FP8"
  | "AWQ"
  | "GPTQ"
  | "NVFP4"
  | "MLX_8BIT"
  | "MLX_4BIT"
  | "BITNET_1_58";

export type DiagnosticStatus =
  | "COMPATIBLE"
  | "NEEDS_QUANTIZATION"
  | "BACKEND_UNSUPPORTED"
  | "SLOW_ON_HARDWARE"
  | "INSUFFICIENT_MEMORY"
  | "INSUFFICIENT_METADATA";

export interface BackendGuardrailWarning {
  readonly message: string;
  readonly recommendedBackend: InferenceBackendId;
}

export interface DeviceCapabilityEntry {
  readonly defaultBackend: InferenceBackendId;
  readonly optimalBackends: readonly InferenceBackendId[];
  readonly nonOptimalBackends: Partial<Record<InferenceBackendId, string>>;
  readonly supportedQuantFormats: Partial<
    Record<InferenceBackendId, readonly QuantFormat[]>
  >;
  readonly upgradeAdvice: string;
}

/**
 * Single Source of Truth (SSOT) Capability Matrix mapping DeviceClass -> Backends -> QuantFormats.
 * Hard rule: GPU-only formats (FP8, AWQ, GPTQ, NVFP4) are strictly excluded from `cpu_only` and `mobile_arm`.
 */
export const CAPABILITY_MATRIX: Readonly<
  Record<DeviceClass, DeviceCapabilityEntry>
> = {
  cpu_only: {
    defaultBackend: "llama.cpp",
    optimalBackends: ["llama.cpp", "ollama", "bitnet.cpp"],
    nonOptimalBackends: {
      transformers:
        "PyTorch transformers loads full-precision weights and runs poorly on CPU. Switch to llama.cpp for quantized CPU inference.",
    },
    supportedQuantFormats: {
      "llama.cpp": ["Q8_0", "Q4_K_M", "F16"],
      ollama: ["Q8_0", "Q4_K_M", "F16"],
      "bitnet.cpp": ["BITNET_1_58"],
      transformers: ["F16", "BF16"],
    },
    upgradeAdvice:
      "Consider a smaller model, a quantized checkpoint, or more System RAM.",
  },
  unified_memory: {
    defaultBackend: "mlx",
    optimalBackends: ["mlx", "llama.cpp", "ollama", "bitnet.cpp"],
    nonOptimalBackends: {
      transformers:
        "PyTorch transformers loads full-precision weights without Metal/GGUF quantization. Use MLX or llama.cpp for faster local inference.",
    },
    supportedQuantFormats: {
      mlx: ["MLX_8BIT", "MLX_4BIT", "BF16", "F16"],
      "llama.cpp": ["Q8_0", "Q4_K_M", "F16"],
      ollama: ["Q8_0", "Q4_K_M", "F16"],
      "bitnet.cpp": ["BITNET_1_58"],
      transformers: ["BF16", "F16"],
    },
    upgradeAdvice:
      "Consider a smaller model, a quantized checkpoint, or more System RAM.",
  },
  dedicated_gpu: {
    defaultBackend: "vllm",
    optimalBackends: ["vllm", "sglang", "tensorrt-llm", "llama.cpp", "ollama"],
    nonOptimalBackends: {},
    supportedQuantFormats: {
      vllm: ["BF16", "F16", "FP8", "AWQ", "GPTQ", "NVFP4"],
      sglang: ["BF16", "F16", "FP8", "AWQ", "GPTQ", "NVFP4"],
      "tensorrt-llm": ["BF16", "F16", "FP8", "NVFP4"],
      "llama.cpp": ["Q8_0", "Q4_K_M", "F16"],
      ollama: ["Q8_0", "Q4_K_M", "F16"],
      "bitnet.cpp": ["BITNET_1_58"],
      transformers: ["BF16", "F16", "AWQ", "GPTQ"],
    },
    upgradeAdvice:
      "Consider a smaller model, a quantized checkpoint, or a larger GPU (more VRAM).",
  },
  mobile_arm: {
    defaultBackend: "llama.cpp",
    optimalBackends: ["llama.cpp", "bitnet.cpp"],
    nonOptimalBackends: {},
    supportedQuantFormats: {
      "llama.cpp": ["Q4_K_M", "Q8_0"],
      "bitnet.cpp": ["BITNET_1_58"],
    },
    upgradeAdvice:
      "Consider a smaller model, a lighter quantization (such as Q4_K_M), or running on a desktop/remote server.",
  },
};

export function isMobilePresetId(presetId: string | null | undefined): boolean {
  return presetId === "apple-iphone-pro" || presetId === "android-mobile";
}

export function resolveDeviceClass(
  platformId: HardwareTierId,
  preset?: Pick<RealDevicePreset, "id" | "memoryKind"> | null
): DeviceClass {
  if (isMobilePresetId(preset?.id)) return "mobile_arm";
  if (platformId === "apple-silicon" || preset?.memoryKind === "Unified Memory") {
    return "unified_memory";
  }
  if (platformId === "standard-pc") return "cpu_only";
  return "dedicated_gpu";
}

/**
 * Selects the optimal bitnet.cpp ternary CPU lookup-table kernel for the user's hardware.
 * - TL1: ARM / Apple Silicon / mobile NEON SIMD lookup tables
 * - TL2: Maximum compression on tight x86 RAM budgets (<= 8 GiB)
 * - I2_S: Multi-core x86-64 2-bit packed + scale kernel (AVX2 / AVX-512)
 */
export function getBitNetRecommendedKernel(
  deviceClass: DeviceClass,
  deviceName: string,
  installedMemoryGiB?: number
): { readonly kernel: "TL1" | "I2_S" | "TL2"; readonly reason: string } {
  if (
    deviceClass === "unified_memory" ||
    deviceClass === "mobile_arm" ||
    /apple|arm|snapdragon|iphone|\bm[1-5]\b/i.test(deviceName)
  ) {
    return {
      kernel: "TL1",
      reason: "ARM / Apple Silicon lookup-table kernel (TL1) optimized for NEON SIMD.",
    };
  }
  if (typeof installedMemoryGiB === "number" && installedMemoryGiB <= 8) {
    return {
      kernel: "TL2",
      reason: "Maximum-compression lookup-table kernel (TL2) for tight RAM budgets (<= 8 GiB).",
    };
  }
  return {
    kernel: "I2_S",
    reason: "Multi-core x86-64 2-bit packed + scale kernel (I2_S) optimized for AVX2/AVX-512.",
  };
}

/**
 * Returns a proactive inline runtime warning when a user manually selects a non-optimal
 * backend for their DeviceClass (e.g. `transformers` on `cpu_only` for an LLM).
 */
export function getBackendGuardrailWarning(
  deviceClass: DeviceClass,
  backend: InferenceBackendId,
  compatibleBackends: readonly InferenceBackendId[],
  workloadFamily: WorkloadFamily = "llm",
  isNative1Bit: boolean = false
): BackendGuardrailWarning | null {
  if (workloadFamily !== "llm") return null;
  if (
    isNative1Bit &&
    backend === "transformers" &&
    compatibleBackends.includes("bitnet.cpp")
  ) {
    return {
      message:
        "PyTorch transformers dequantizes 1.58-bit ternary weights to FP16/BF16, losing the 6.5× memory and 70–80% energy savings. Switch to bitnet.cpp for native ternary kernels.",
      recommendedBackend: "bitnet.cpp",
    };
  }
  const entry = CAPABILITY_MATRIX[deviceClass];
  const message = entry.nonOptimalBackends[backend];
  if (!message) return null;

  const recommended =
    entry.optimalBackends.find((b) => compatibleBackends.includes(b)) ?? null;
  if (!recommended || recommended === backend) return null;

  return {
    message,
    recommendedBackend: recommended,
  };
}

/**
 * Dynamically derives a hardware-and-backend-accurate quantization label from CAPABILITY_MATRIX.
 * Guarantees GPU-only formats (FP8, AWQ, GPTQ) NEVER leak onto `cpu_only` or `mobile_arm` targets.
 */
export function getVariantDisplayLabel(
  variant: Pick<QuantizationVariant, "id" | "label" | "precisionFormat">,
  deviceClass: DeviceClass,
  backend: InferenceBackendId
): string {
  const supported =
    CAPABILITY_MATRIX[deviceClass].supportedQuantFormats[backend] ?? [];

  if (variant.id === "theoretical-q8") {
    if (deviceClass === "cpu_only" || deviceClass === "mobile_arm") {
      return "8-bit (Q8_0)";
    }
    if (supported.includes("MLX_8BIT")) return "8-bit (MLX)";
    if (supported.includes("FP8") && !supported.includes("Q8_0")) {
      return "8-bit (FP8)";
    }
    if (supported.includes("Q8_0")) return "8-bit (Q8_0)";
    return "8-bit Quantized";
  }

  if (variant.id === "theoretical-q4") {
    if (deviceClass === "cpu_only" || deviceClass === "mobile_arm") {
      return "4-bit (Q4_K_M)";
    }
    if (supported.includes("MLX_4BIT")) return "4-bit (MLX)";
    if (supported.includes("AWQ") && !supported.includes("Q4_K_M")) {
      return "4-bit (AWQ / GPTQ)";
    }
    if (supported.includes("Q4_K_M")) return "4-bit (Q4_K_M)";
    return "4-bit Quantized";
  }

  return variant.label;
}

/**
 * Sanitizes hardware detection banner tokens so missing/empty/dash fields never produce
 * stray commas or punctuation like `Detected: Mali-G68, —`.
 */
export function formatDetectionBanner(
  tokens: readonly (string | null | undefined)[],
  suffix?: string
): string | null {
  const cleanTokens = tokens
    .map((t) => (typeof t === "string" ? t.trim() : ""))
    .filter((t) => t.length > 0 && t !== "—" && t !== "-" && t.toLowerCase() !== "unknown");

  if (cleanTokens.length === 0) return null;
  const joined = cleanTokens.join(", ");
  const cleanSuffix = suffix?.trim();
  return cleanSuffix ? `Detected: ${joined} — ${cleanSuffix}` : `Detected: ${joined}`;
}

export interface AtomicRecommendation {
  readonly backend: InferenceBackendId;
  readonly variantId: string;
  readonly quantLabel: string;
  readonly headroomBytes: number;
  readonly ctaLabel: string;
  readonly switchesBackend: boolean;
}

export interface DiagnosticState {
  readonly meta: VerifiedModelMetadata;
  readonly workloadFamily: WorkloadFamily;
  readonly input: HardwareCheckInput;
  readonly gated?: boolean;
}

export interface HardwareCheckInput {
  readonly platformId: HardwareTierId;
  readonly devicePresetId: string;
  readonly installedMemoryGiB: number;
  /** Optional user-measured currently available RAM/VRAM in GiB (never conflated with installed). */
  readonly measuredAvailableGiB?: number | null;
  /** Dedicated GPU PC only: installed System RAM in GiB for CPU offloading evaluation. */
  readonly pcSystemRamGiB?: number | null;
  /** Multi-GPU count (1 for single GPU / CPU / Apple Silicon). */
  readonly gpuCount?: number;
  /** Target inference context length in tokens (e.g. 4096, 8192, 16384, 32768). */
  readonly contextTokens?: number;
  /** KV-cache quantization precision: fp16 (2B), q8 (1B), or q4 (0.5B). Defaults to fp16. */
  readonly kvPrecision?: KvCachePrecision;
  /** Target inference batch size (default 1). */
  readonly batchSize?: number;
  /** Selected inference backend (defaults to device's primary backend). */
  readonly backend?: InferenceBackendId;
  /** Selected quantization variant ID (defaults to first official checkpoint or best fitting). */
  readonly variantId?: string;
  /** Power-user override for macOS Metal / Unified APU wired memory limit (~88-90% ceiling). */
  readonly unlockWiredLimit?: boolean;
  /** OS/driver reserve assumption: desktop (GUI/compositor) vs headless/dedicated server baseline. */
  readonly reserveMode?: ReserveMode;
  /** Optional operating system family (detected or user-overridden). */
  readonly osFamily?: ClientOsFamily;
}

export interface MemoryBreakdownItem {
  readonly label: string;
  readonly bytes: number | null;
  readonly basis: DataBasis;
  readonly detail: string;
}

export interface MemoryCalculationResult {
  readonly checkpointStorageBytes: number | null;
  readonly checkpointStorageBasis: DataBasis;
  readonly weightMemoryBytes: number | null;
  readonly weightMemoryBasis: DataBasis;
  readonly kvCacheBytes: number | null;
  readonly kvCacheBasis: DataBasis;
  readonly kvCacheFormulaNote: string;
  readonly computeBufferBytes: number;
  readonly runtimeOverheadBytes: number;
  readonly totalInferenceBytes: number | null;
  readonly totalInferenceBasis: DataBasis;
  readonly gpuResidentBytes: number | null;
  readonly cpuResidentBytes: number | null;
  readonly items: readonly MemoryBreakdownItem[];
}

export interface OperationalCapabilities {
  readonly canDownload: boolean;
  readonly canLoad: boolean;
  readonly canRunInference: boolean;
  readonly canRunAtRequestedContext: boolean;
}

export interface BenchmarkPerformanceResult {
  readonly available: boolean;
  readonly displayText: string;
  readonly provenance: string | null;
}

export interface BandwidthThroughputEstimate {
  readonly estimatedTokPerSec: number;
  readonly bandwidthGBps: number;
  readonly activeWeightGiB: number;
  readonly efficiencyFactor: number;
  readonly formulaText: string;
}

export interface CompatibilityReport {
  readonly outcome: CompatibilityOutcome;
  readonly outcomeLabel: string;
  /** Structured SSOT diagnostic status enum (replaces generic NOT RECOMMENDED). */
  readonly diagnosticStatus: DiagnosticStatus;
  /** Classified hardware target for dynamic copy & capability rules. */
  readonly deviceClass: DeviceClass;
  /** Validated atomic recommendations guaranteed to transition directly to COMPATIBLE. */
  readonly recommendations: readonly AtomicRecommendation[];
  /** Proactive runtime warning when current backend is non-optimal for deviceClass. */
  readonly backendGuardrail: BackendGuardrailWarning | null;
  readonly headline: string;
  readonly explanation: string;
  readonly deviceName: string;
  readonly platformId: HardwareTierId;
  readonly deviceBandwidthGBps: number | null;
  readonly deviceFormFactorTag: string | null;
  readonly backend: InferenceBackendId;
  readonly backendSupported: boolean;
  readonly backendNote: string | null;
  readonly selectedVariant: QuantizationVariant | null;
  readonly contextTokensUsed: number;
  readonly kvPrecisionUsed: KvCachePrecision;
  readonly maxSafeContextTokens: number | null;
  readonly batchSizeUsed: number;
  /** Memory pool accounting (explicitly separated, in exact bytes). */
  readonly memoryKindLabel: "System RAM" | "Unified Memory" | "GPU VRAM";
  readonly installedMemoryBytes: number;
  readonly measuredAvailableBytes: number | null;
  readonly memoryBudgetBytes: number;
  readonly osReservedBytes: number;
  readonly reserveMode: ReserveMode;
  readonly wiredLimitUnlocked: boolean;
  readonly memoryBudgetSource: "user-measured" | "conservative-estimate";
  readonly memoryBudgetNote: string;
  readonly headroomBytes: number | null;
  readonly memory: MemoryCalculationResult;
  readonly capabilities: OperationalCapabilities;
  readonly performance: BenchmarkPerformanceResult;
  readonly bandwidthEstimate: BandwidthThroughputEstimate | null;
  readonly assumptions: readonly string[];
  readonly missingInformation: readonly string[];
}

const AUXILIARY_WEIGHT_REGEX =
  /(?:^|\/)(mtp|medusa|eagle|draft|speculative|projector_only)[^/]*\.safetensors$/i;

function sumPrimaryCheckpointWeights(metadata: HfModelApiResponse): {
  primaryBytes: number | null;
  primaryShardCount: number;
  auxiliaryBytes: number;
  ggufFiles: readonly { filename: string; bytes: number }[];
} {
  const siblings = metadata.siblings ?? [];
  if (siblings.length === 0) {
    return {
      primaryBytes: null,
      primaryShardCount: 0,
      auxiliaryBytes: 0,
      ggufFiles: [],
    };
  }

  let safetensorsPrimary = 0;
  let safetensorsShards = 0;
  let auxiliaryBytes = 0;
  let binPrimary = 0;
  let binShards = 0;
  const ggufFiles: Array<{ filename: string; bytes: number }> = [];

  for (const file of siblings) {
    if (typeof file.size !== "number" || file.size <= 0) continue;
    const lower = file.rfilename.toLowerCase();

    if (lower.endsWith(".gguf")) {
      ggufFiles.push({ filename: file.rfilename, bytes: file.size });
      continue;
    }

    if (lower.endsWith(".safetensors")) {
      // Avoid double-counting consolidated copies alongside sharded safetensors
      if (lower.includes("consolidated")) continue;
      if (AUXILIARY_WEIGHT_REGEX.test(lower)) {
        auxiliaryBytes += file.size;
      } else {
        safetensorsPrimary += file.size;
        safetensorsShards += 1;
      }
      continue;
    }

    if (lower.endsWith(".bin") && lower.includes("pytorch_model")) {
      binPrimary += file.size;
      binShards += 1;
    }
  }

  if (safetensorsPrimary > 0) {
    return {
      primaryBytes: safetensorsPrimary,
      primaryShardCount: safetensorsShards,
      auxiliaryBytes,
      ggufFiles,
    };
  }

  if (binPrimary > 0) {
    return {
      primaryBytes: binPrimary,
      primaryShardCount: binShards,
      auxiliaryBytes,
      ggufFiles,
    };
  }

  return {
    primaryBytes: null,
    primaryShardCount: 0,
    auxiliaryBytes: 0,
    ggufFiles,
  };
}

function describeNativeWeightFormat(
  repoId: string,
  metadata: HfModelApiResponse,
  config: HfConfigJson | null
): {
  formatLabel: string | null;
  isPreQuantized: boolean;
  isNvfp4: boolean;
  isFp8: boolean;
  isGgufRepo: boolean;
} {
  const qCfg = config?.quantization_config;
  const dtypes = metadata.safetensors?.parameters ?? null;
  const dtypeKeys = dtypes ? Object.keys(dtypes) : [];

  if (qCfg?.quant_algo || qCfg?.quant_method) {
    const algo = (qCfg.quant_algo ?? qCfg.quant_method ?? "").toUpperCase();
    const isNvfp4 = algo.includes("NVFP4") || algo.includes("FP4");
    const isFp8 =
      algo.includes("FP8") ||
      dtypeKeys.some((k) => k.toUpperCase().startsWith("F8"));
    const extraDtypes: string[] = [];
    if (isNvfp4) extraDtypes.push("NVFP4");
    if (isFp8 && !extraDtypes.includes("FP8")) extraDtypes.push("FP8 / MXFP8");
    if (dtypeKeys.includes("BF16")) extraDtypes.push("BF16");

    const label =
      extraDtypes.length > 1
        ? `Mixed ${extraDtypes.join(" + ")} (${qCfg.quant_method ?? algo})`
        : `${algo}${qCfg.bits ? ` (${qCfg.bits}-bit)` : ""}`;

    return {
      formatLabel: label,
      isPreQuantized: true,
      isNvfp4,
      isFp8,
      isGgufRepo: false,
    };
  }

  if (/gguf/i.test(repoId) || (metadata.tags ?? []).some((t) => t.toLowerCase() === "gguf")) {
    return {
      formatLabel: "GGUF",
      isPreQuantized: true,
      isNvfp4: false,
      isFp8: false,
      isGgufRepo: true,
    };
  }

  if (dtypeKeys.length > 0) {
    const hasF8 = dtypeKeys.some((k) => k.toUpperCase().startsWith("F8"));
    const hasU8OrI4 = dtypeKeys.some((k) => /^(U8|I8|I4)$/i.test(k));
    if (hasF8 && hasU8OrI4) {
      return {
        formatLabel: `Mixed (${dtypeKeys.join(" + ")})`,
        isPreQuantized: true,
        isNvfp4: false,
        isFp8: true,
        isGgufRepo: false,
      };
    }
    if (hasF8 && !dtypeKeys.includes("BF16")) {
      return {
        formatLabel: "FP8",
        isPreQuantized: true,
        isNvfp4: false,
        isFp8: true,
        isGgufRepo: false,
      };
    }
    if (dtypeKeys.includes("BF16")) {
      return {
        formatLabel: "BF16 (16-bit)",
        isPreQuantized: false,
        isNvfp4: false,
        isFp8: false,
        isGgufRepo: false,
      };
    }
    if (dtypeKeys.includes("F16")) {
      return {
        formatLabel: "FP16 (16-bit)",
        isPreQuantized: false,
        isNvfp4: false,
        isFp8: false,
        isGgufRepo: false,
      };
    }
    if (dtypeKeys.includes("F32")) {
      return {
        formatLabel: "FP32 (32-bit)",
        isPreQuantized: false,
        isNvfp4: false,
        isFp8: false,
        isGgufRepo: false,
      };
    }
  }

  return {
    formatLabel: null,
    isPreQuantized: false,
    isNvfp4: false,
    isFp8: false,
    isGgufRepo: false,
  };
}

/**
 * Extracts verified, provenance-tracked architectural and checkpoint metadata from
 * authoritative Hugging Face Hub API + config.json + blob sizes. Never invents missing fields.
 */
export function extractVerifiedModelMetadata(
  repoId: string,
  metadata: HfModelApiResponse,
  config: HfConfigJson | null
): VerifiedModelMetadata {
  const sources: string[] = ["Official Hugging Face Model API"];
  const missingFields: string[] = [];

  if (config) sources.push("Official config.json");
  else missingFields.push("config.json not published in repository");

  if (metadata.safetensors?.total) sources.push("Official safetensors tensor index");
  if ((metadata.siblings?.length ?? 0) > 0) sources.push("Actual weight file blobs");

  const { primaryBytes, primaryShardCount, auxiliaryBytes, ggufFiles } =
    sumPrimaryCheckpointWeights(metadata);

  const totalParameters =
    typeof metadata.safetensors?.total === "number" &&
      metadata.safetensors.total > 0
      ? metadata.safetensors.total
      : null;

  if (totalParameters === null && primaryBytes === null && ggufFiles.length === 0) {
    missingFields.push("Total parameter count and weight file sizes are unavailable");
  }

  const txt = config?.text_config;
  const numLayers =
    config?.num_hidden_layers ?? config?.n_layer ?? txt?.num_hidden_layers ?? null;
  const hiddenSize =
    config?.hidden_size ?? config?.d_model ?? txt?.hidden_size ?? null;
  const numAttentionHeads =
    config?.num_attention_heads ?? txt?.num_attention_heads ?? null;
  const numKeyValueHeads =
    config?.num_key_value_heads ??
    txt?.num_key_value_heads ??
    numAttentionHeads;
  const headDim =
    config?.head_dim ??
    txt?.head_dim ??
    (hiddenSize && numAttentionHeads
      ? Math.floor(hiddenSize / numAttentionHeads)
      : null);

  const slidingWindowSize =
    config?.sliding_window_size ??
    config?.sliding_window ??
    txt?.sliding_window_size ??
    txt?.sliding_window ??
    null;

  const localLayerIds = config?.local_layer_ids ?? txt?.local_layer_ids ?? null;
  const localLayerCount = localLayerIds ? localLayerIds.length : null;

  const loopCfg = config?.loop_config ?? txt?.loop_config ?? null;
  const loopPasses = loopCfg?.num_passes ?? null;
  const loopCoreLayers =
    loopCfg?.core_start !== undefined && loopCfg?.core_end !== undefined
      ? Math.max(0, loopCfg.core_end - loopCfg.core_start)
      : null;

  const totalExperts =
    config?.n_routed_experts ??
    config?.num_local_experts ??
    config?.num_experts ??
    txt?.n_routed_experts ??
    txt?.num_local_experts ??
    txt?.num_experts ??
    null;
  const activeExperts =
    config?.num_experts_per_tok ?? txt?.num_experts_per_tok ?? null;

  const maxContextTokens =
    txt?.model_max_length ??
    txt?.max_position_embeddings ??
    config?.max_position_embeddings ??
    config?.model_max_length ??
    config?.seq_length ??
    config?.max_seq_len ??
    config?.n_positions ??
    null;

  const architectureName =
    config?.architectures?.[0] ?? metadata.config?.architectures?.[0] ?? null;

  const workloadFamily = classifyWorkloadFamily(metadata, config);

  let architectureClass: VerifiedModelMetadata["architectureClass"] = "Unknown";
  if (totalExperts && totalExperts > 1) {
    architectureClass = "MoE";
  } else if (workloadFamily === "embedding" || workloadFamily === "classifier") {
    architectureClass = "Encoder";
  } else if (config?.max_source_positions && config?.max_target_positions) {
    architectureClass = "Encoder-Decoder";
  } else if (architectureName || numLayers) {
    architectureClass = "Dense";
  }

  let activeParameters: number | null = null;
  if (totalParameters !== null) {
    if (totalExperts && activeExperts && totalExperts > 1 && activeExperts < totalExperts) {
      const ratio = 0.12 + 0.88 * (activeExperts / totalExperts);
      activeParameters = Math.round(totalParameters * ratio);
    } else if (architectureClass !== "Unknown") {
      activeParameters = totalParameters;
    }
  }

  const nativeInfo = describeNativeWeightFormat(repoId, metadata, config);
  const archLower = (architectureName ?? "").toLowerCase();
  const repoLower = repoId.toLowerCase();
  const tagsLower = (metadata.tags ?? []).map((t) => t.toLowerCase());
  const libLower = (metadata.library_name ?? "").toLowerCase();
  const modelTypeLower = (config?.model_type ?? "").toLowerCase();

  // Detect Architecture Paradigm (100% additive: traditional Transformers remain untouched)
  const quantMethodLower = (
    config?.quantization_config?.quant_method ?? ""
  ).toLowerCase();
  const isNative1Bit =
    /bitnet|b1\.58|1\.58-?bit|ternary/i.test(`${repoLower} ${archLower} ${modelTypeLower}`) ||
    /bitnet/i.test(quantMethodLower);

  const variants: QuantizationVariant[] = [];

  // 1. Official GGUF files (listed individually, never summed together!)
  // Map compatibility strictly by architecture/quantization, NOT bare `.gguf` extension:
  // custom i2_s / TL1 / TL2 ternary BitNet files require bitnet.cpp and crash standard llama.cpp/Ollama.
  if (ggufFiles.length > 0) {
    const sortedGguf = [...ggufFiles].sort((a, b) => a.bytes - b.bytes);
    for (const file of sortedGguf.slice(0, 6)) {
      const quantMatch = file.filename.match(
        /(Q[2-8]_[A-Z0-9_]+|F16|BF16|IQ[1-4]_[A-Z0-9_]+|TQ[12]_[0-9]+|I2_S|TL1|TL2)/i
      );
      const quantLabel = quantMatch?.[1]?.toUpperCase() ?? "GGUF";
      const isBitNetGguf =
        isNative1Bit || /i2_s|tl1|tl2|tq[12]_/i.test(file.filename);
      const overheadBytes = Math.round(file.bytes * 0.03);
      variants.push({
        id: `gguf-${file.filename}`,
        label: `Official ${quantLabel} (${file.filename})`,
        precisionFormat: isBitNetGguf ? `1.58-bit (${quantLabel})` : quantLabel,
        provenance: "official-checkpoint",
        provenanceLabel: "Official checkpoint in repository",
        checkpointBytes: file.bytes,
        weightMemoryBytes: file.bytes + overheadBytes,
        quantizationOverheadBytes: overheadBytes,
        supportedBackends: isBitNetGguf ? ["bitnet.cpp"] : ["llama.cpp", "ollama"],
        requiresNvfp4OrDequant: false,
        note: isBitNetGguf
          ? `Measured ${formatGiB(file.bytes)} BitNet ternary GGUF (${formatGBDecimal(file.bytes)}) — requires bitnet.cpp (not compatible with LM Studio / Ollama / standard llama.cpp).`
          : `Measured ${formatGiB(file.bytes)} GGUF file (${formatGBDecimal(file.bytes)}).`,
      });
    }
  }

  const ssmStateSize =
    config?.d_state ?? config?.state_size ?? config?.mamba_d_state ?? null;
  const ssmConvKernel =
    config?.d_conv ?? config?.conv_kernel ?? config?.mamba_d_conv ?? null;
  const ssmExpand = config?.expand ?? config?.mamba_expand ?? null;

  let ssmLayers: number | null = null;
  let attentionLayers: number | null = null;

  if (
    typeof config?.hybrid_override_pattern === "string" &&
    config.hybrid_override_pattern.length > 0
  ) {
    const pattern = config.hybrid_override_pattern;
    const attnCount = (pattern.match(/\*/g) ?? []).length;
    const mambaCount = (pattern.match(/M/g) ?? []).length;
    if (mambaCount > 0 && attnCount > 0) {
      ssmLayers = mambaCount;
      attentionLayers = attnCount;
    }
  } else if (Array.isArray(config?.layer_types) && config.layer_types.length > 0) {
    const attnCount = config.layer_types.filter((t) =>
      /attention|attn/i.test(t)
    ).length;
    const mambaCount = config.layer_types.filter((t) =>
      /mamba|ssm|recurrent/i.test(t)
    ).length;
    if (mambaCount > 0 && attnCount > 0) {
      ssmLayers = mambaCount;
      attentionLayers = attnCount;
    }
  } else if (
    typeof config?.attn_layer_period === "number" &&
    config.attn_layer_period > 1 &&
    numLayers !== null &&
    numLayers > 0
  ) {
    const period = config.attn_layer_period;
    const offset = config.attn_layer_offset ?? 0;
    let attnCount = 0;
    for (let i = 0; i < numLayers; i++) {
      if (i % period === offset) attnCount++;
    }
    const mambaCount = Math.max(0, numLayers - attnCount);
    if (mambaCount > 0 && attnCount > 0) {
      ssmLayers = mambaCount;
      attentionLayers = attnCount;
    }
  }

  const isHybridSsm =
    ssmLayers !== null && attentionLayers !== null && ssmLayers > 0 && attentionLayers > 0;
  const isPureSsm =
    !isHybridSsm &&
    !isNative1Bit &&
    (/\b(mamba|mamba2|falcon_mamba|rwkv|rwkv\d|xlstm|griffin)\b/i.test(
      `${archLower} ${modelTypeLower}`
    ) ||
      (/mamba/i.test(archLower) &&
        !/jamba|zamba|bamba|hymba|nemotron|granite/i.test(
          `${archLower} ${modelTypeLower}`
        )));

  if (isPureSsm && numLayers !== null) {
    ssmLayers = numLayers;
    attentionLayers = 0;
  }

  let paradigm: ArchitectureParadigm = "transformer";
  let paradigmLabel: string | undefined;
  let paradigmNote: string | undefined;

  if (isNative1Bit) {
    paradigm = "native-1bit";
    paradigmLabel = "Native 1.58-Bit (Ternary)";
    paradigmNote =
      "Trained natively with ternary {-1, 0, +1} BitLinear weights (W1.58A8). Uses bitnet.cpp CPU lookup-table kernels for ~6.5× smaller footprint and 70–80% lower energy per token.";
  } else if (isPureSsm) {
    paradigm = "pure-ssm";
    paradigmLabel = "Pure SSM (O(1) State)";
    paradigmNote =
      "State-Space Model with no Transformer KV cache. Recurrent state memory stays constant (O(1)) regardless of context length.";
  } else if (isHybridSsm && ssmLayers !== null && attentionLayers !== null) {
    paradigm = "hybrid-ssm";
    const totalHybrid = ssmLayers + attentionLayers;
    const ssmPct = totalHybrid > 0 ? Math.round((ssmLayers / totalHybrid) * 100) : 0;
    paradigmLabel = "Hybrid SSM + Attention";
    paradigmNote = `${ssmLayers} Mamba SSM layers + ${attentionLayers} Attention layers (${ssmPct}% SSM) — KV cache scales only across the ${attentionLayers} attention layers.`;
  }

  // Detect specialized vision/OCR/encoder-decoder architectures (e.g. Florence-2, BLIP, TrOCR,
  // Donut, Pix2Struct, LayoutLM) that require Python `transformers` and are NOT natively
  // supported by llama.cpp, ollama, vLLM, SGLang, or MLX.
  const isCustomVisionOrEncoderDecoder =
    /florence|blip|trocr|donut|pix2struct|nougat|layoutlm|visionencoderdecoder|kosmos|gotocr|got-ocr|swin|vitfor|deit|detr|sammodel/i.test(
      `${archLower} ${repoLower}`
    ) ||
    (archLower.includes("encoderdecoder") && !archLower.includes("whisper"));

  const isWhisperAudio =
    workloadFamily === "audio" &&
    (/whisper/i.test(repoLower) ||
      /whisper/i.test(archLower) ||
      tagsLower.includes("whisper"));

  const isMlxRepo =
    libLower === "mlx" ||
    tagsLower.includes("mlx") ||
    /(?:^|\/|[-_])mlx(?:$|[-_])/i.test(repoLower);

  // 2. Official Safetensors / PyTorch Checkpoint (exact measured bytes!)
  if (primaryBytes !== null) {
    // Packed safetensors weights require ~4% alignment/scale metadata overhead when loaded into GPU/RAM tensors
    const quantOverhead = nativeInfo.isPreQuantized
      ? Math.round(primaryBytes * 0.05)
      : Math.round(primaryBytes * 0.03);

    const backends: InferenceBackendId[] = isNative1Bit
      ? ["bitnet.cpp", "transformers"]
      : nativeInfo.isNvfp4
        ? ["vllm", "sglang", "tensorrt-llm", "transformers"]
        : isMlxRepo
          ? ["mlx"]
          : workloadFamily === "diffusion" || libLower === "diffusers"
            ? ["diffusers", "transformers"]
            : workloadFamily === "embedding"
              ? ["sentence-transformers", "transformers"]
              : workloadFamily === "classifier"
                ? ["transformers"]
                : workloadFamily === "audio"
                  ? isWhisperAudio
                    ? ["faster-whisper", "transformers"]
                    : ["transformers"]
                  : isCustomVisionOrEncoderDecoder
                    ? ["transformers"]
                    : ["vllm", "sglang", "transformers", "mlx"];

    variants.push({
      id: "official-primary",
      label: isNative1Bit
        ? "Official 1.58-bit Ternary (W1.58A8)"
        : `Official ${nativeInfo.formatLabel ?? "Published Checkpoint"}`,
      precisionFormat: isNative1Bit
        ? "1.58-bit (W1.58A8)"
        : nativeInfo.formatLabel ?? "Native",
      provenance: "official-checkpoint",
      provenanceLabel: "Official checkpoint in repository",
      checkpointBytes: primaryBytes,
      weightMemoryBytes: primaryBytes + quantOverhead,
      quantizationOverheadBytes: quantOverhead,
      supportedBackends: backends,
      requiresNvfp4OrDequant: nativeInfo.isNvfp4,
      note: `Measured ${formatGiB(primaryBytes)} (${formatGBDecimal(primaryBytes)}) across ${primaryShardCount} shard${primaryShardCount === 1 ? "" : "s"}${auxiliaryBytes > 0
        ? ` (+ ${formatGiB(auxiliaryBytes)} optional auxiliary head)`
        : ""
        }.`,
    });
  }

  // 3. Theoretical Quantization Estimates (ONLY for standard uncompressed autoregressive LLMs
  //    where GGUF/AWQ/MLX conversion is standard — NEVER for Florence-2 / custom encoder-decoders,
  //    native 1.58-bit ternary models, or already-quantized MLX/GGUF repos! Explicitly labeled as NOT officially published.)
  if (
    workloadFamily === "llm" &&
    !nativeInfo.isPreQuantized &&
    !isNative1Bit &&
    !isCustomVisionOrEncoderDecoder &&
    !isMlxRepo &&
    totalParameters !== null &&
    totalParameters >= 500_000_000
  ) {
    // Q8_0: 1.0 byte/param + ~6.25% block scale metadata = 1.0625 B/param
    const q8Raw = Math.round(totalParameters * 1.0);
    const q8Meta = Math.round(totalParameters * 0.0625);
    variants.push({
      id: "theoretical-q8",
      label: "8-bit Quantized (Q8_0)",
      precisionFormat: "8-bit",
      provenance: "theoretical-estimate",
      provenanceLabel: "Theoretical estimate (not published in this repo)",
      checkpointBytes: null,
      weightMemoryBytes: q8Raw + q8Meta,
      quantizationOverheadBytes: q8Meta,
      supportedBackends: ["llama.cpp", "ollama", "mlx", "vllm", "sglang"],
      requiresNvfp4OrDequant: false,
      note: "Estimated 8-bit conversion (1.0 B/param + ~6.25% scale metadata). Requires a third-party or converted checkpoint.",
    });

    // Q4_K_M: 0.5 byte/param + ~12.5% super-block scale/min metadata = 0.5625 B/param
    const q4Raw = Math.round(totalParameters * 0.5);
    const q4Meta = Math.round(totalParameters * 0.0625);
    variants.push({
      id: "theoretical-q4",
      label: "4-bit Quantized (Q4_K_M)",
      precisionFormat: "4-bit",
      provenance: "theoretical-estimate",
      provenanceLabel: "Theoretical estimate (not published in this repo)",
      checkpointBytes: null,
      weightMemoryBytes: q4Raw + q4Meta,
      quantizationOverheadBytes: q4Meta,
      supportedBackends: ["llama.cpp", "ollama", "mlx", "vllm"],
      requiresNvfp4OrDequant: false,
      note: "Estimated 4-bit conversion (0.5 B/param + ~12.5% quantization scales/metadata). Requires a third-party or converted checkpoint.",
    });
  }

  const confidence: VerifiedModelMetadata["confidence"] =
    config && (primaryBytes !== null || ggufFiles.length > 0)
      ? "high"
      : totalParameters !== null || primaryBytes !== null
        ? "medium"
        : "low";

  const [publisherPart, modelPart] = repoId.includes("/")
    ? [repoId.split("/")[0]!, repoId.split("/")[1]!]
    : [metadata.author ?? "huggingface", repoId];

  return {
    repoId,
    publisher: metadata.author ?? publisherPart,
    modelName: modelPart,
    revision: metadata.sha ?? null,
    verifiedAt: new Date().toISOString(),
    confidence,
    sources,
    totalParameters,
    activeParameters,
    architectureClass,
    architectureName,
    paradigm,
    paradigmLabel,
    paradigmNote,
    ssmLayers,
    attentionLayers,
    ssmStateSize,
    ssmConvKernel,
    ssmExpand,
    isNative1Bit,
    isMultimodal: Boolean(config?.vision_config),
    numLayers,
    hiddenSize,
    numAttentionHeads,
    numKeyValueHeads,
    headDim,
    slidingWindowSize,
    localLayerCount,
    loopPasses,
    loopCoreLayers,
    totalExperts,
    activeExperts,
    maxContextTokens,
    nativeWeightFormat: nativeInfo.formatLabel,
    nativeDtypeBreakdown: metadata.safetensors?.parameters ?? null,
    primaryWeightBytes: primaryBytes,
    primaryShardCount,
    auxiliaryWeightBytes: auxiliaryBytes,
    totalCheckpointBytes:
      primaryBytes !== null ? primaryBytes + auxiliaryBytes : null,
    variants,
    missingFields,
  };
}

/**
 * Architecture-aware KV-cache byte calculation (FP16 K+V = 2 * 2 bytes per element).
 * Handles:
 * - Standard MHA / GQA transformers
 * - Hybrid Sliding-Window Attention (local layers capped at slidingWindowSize, global layers full context)
 * - Looped Transformers (accounts for repeated pass states across core looped layers)
 * - Non-autoregressive encoders / ASR / diffusion (0 bytes)
 * - Missing config geometry -> returns null (`basis: "unknown"`) rather than fabricating a percentage!
 */
export function calculateExactKvCacheBytes(
  meta: VerifiedModelMetadata,
  workloadFamily: WorkloadFamily,
  contextTokens: number,
  batchSize: number = 1,
  kvPrecision: KvCachePrecision = "fp16"
): { bytes: number | null; basis: DataBasis; note: string } {
  if (workloadFamily !== "llm") {
    return {
      bytes: 0,
      basis: "sourced",
      note: "Non-autoregressive workload does not maintain a decoder KV cache.",
    };
  }

  const effectiveCtx = Math.max(1, contextTokens);
  const safeBatch = Math.max(1, batchSize);

  // Pure SSM / Mamba (O(1) constant recurrent state, completely independent of contextTokens)
  if (meta.paradigm === "pure-ssm") {
    const mambaLayers = meta.ssmLayers ?? meta.numLayers;
    if (mambaLayers === null || meta.hiddenSize === null) {
      return {
        bytes: null,
        basis: "unknown",
        note: "SSM recurrent state cannot be calculated because layer count or hidden_size/d_model is missing from config.json.",
      };
    }
    const expand = meta.ssmExpand ?? 2;
    const dState = meta.ssmStateSize ?? 16;
    const dConv = meta.ssmConvKernel ?? 4;
    const dInner = meta.hiddenSize * expand;
    // Exact per-request Mamba state (FP16 conv buffer + FP16 SSM state): L * B * (D * expand) * (d_conv + d_state) * 2
    const bytes = Math.round(
      mambaLayers * safeBatch * dInner * (dConv + dState) * 2
    );
    return {
      bytes,
      basis: "sourced",
      note: `Constant O(1) SSM recurrent state: ${mambaLayers} Mamba layers × (${meta.hiddenSize}×${expand}) inner dim × (${dConv} conv + ${dState} state) × 2B (FP16, batch ${safeBatch}). Does not grow with context length.`,
    };
  }

  if (
    meta.numLayers === null ||
    meta.numKeyValueHeads === null ||
    meta.headDim === null
  ) {
    return {
      bytes: null,
      basis: "unknown",
      note: "KV cache cannot be calculated accurately because layer count, KV heads, or head dimension is missing from config.json.",
    };
  }

  const bytesPerElem =
    kvPrecision === "q4" ? 0.5 : kvPrecision === "q8" ? 1 : 2;
  const kvPrecisionLabel =
    kvPrecision === "q4" ? "Q4" : kvPrecision === "q8" ? "Q8" : "FP16";
  const bytesPerTokenPerLayer =
    2 * meta.numKeyValueHeads * meta.headDim * bytesPerElem; // K+V

  // Hybrid SSM + Attention (Jamba 1.5, NVIDIA Nemotron-H, IBM Granite 4, Zamba2)
  // KV cache scales ONLY across attentionLayers; ssmLayers maintain O(1) recurrent state.
  if (
    meta.paradigm === "hybrid-ssm" &&
    typeof meta.attentionLayers === "number" &&
    typeof meta.ssmLayers === "number" &&
    meta.hiddenSize !== null
  ) {
    const attnKvBytes = Math.round(
      meta.attentionLayers * bytesPerTokenPerLayer * effectiveCtx * safeBatch
    );
    const expand = meta.ssmExpand ?? 2;
    const dState = meta.ssmStateSize ?? 16;
    const dConv = meta.ssmConvKernel ?? 4;
    const mambaStateBytes = Math.round(
      meta.ssmLayers * safeBatch * (meta.hiddenSize * expand) * (dConv + dState) * 2
    );
    const totalBytes = attnKvBytes + mambaStateBytes;
    const totalHybrid = meta.attentionLayers + meta.ssmLayers;
    const reductionPct =
      totalHybrid > 0 ? Math.round((meta.ssmLayers / totalHybrid) * 100) : 0;
    return {
      bytes: totalBytes,
      basis: "sourced",
      note: `Hybrid state: ${meta.attentionLayers} Attention layers (${formatGiB(attnKvBytes)} ${kvPrecisionLabel} KV at ${effectiveCtx.toLocaleString("en-US")} ctx) + ${meta.ssmLayers} Mamba SSM layers (${formatGiB(mambaStateBytes)} O(1) state, ~${reductionPct}% KV reduction vs. dense Transformer; batch ${safeBatch}).`,
    };
  }

  // Hybrid sliding-window + global attention (e.g., Inkling-2-Mini, Gemma 2/3, Mistral SWA)
  if (meta.slidingWindowSize !== null && meta.slidingWindowSize > 0) {
    const localLayers =
      meta.localLayerCount !== null
        ? Math.min(meta.numLayers, meta.localLayerCount)
        : meta.numLayers;
    const globalLayers = Math.max(0, meta.numLayers - localLayers);

    const localCtx = Math.min(effectiveCtx, meta.slidingWindowSize);
    const baseBytes = Math.round(
      (localLayers * localCtx + globalLayers * effectiveCtx) *
      bytesPerTokenPerLayer *
      safeBatch
    );

    // Looped transformer: core layers execute multiple passes per token
    const passMultiplier =
      meta.loopPasses && meta.loopPasses > 1 ? meta.loopPasses : 1;
    const loopedBytes =
      passMultiplier > 1 && meta.loopCoreLayers
        ? Math.round(
          baseBytes *
          (1 +
            ((passMultiplier - 1) * meta.loopCoreLayers) /
            Math.max(1, meta.numLayers))
        )
        : baseBytes;

    return {
      bytes: loopedBytes,
      basis: "estimated",
      note: `Hybrid sliding-window attention (${localLayers} local layers capped at ${meta.slidingWindowSize.toLocaleString()} tokens, ${globalLayers} global layers at ${effectiveCtx.toLocaleString()} tokens${passMultiplier > 1 ? `, ${passMultiplier}× looped core passes` : ""
        }; ${kvPrecisionLabel} KV, batch ${safeBatch}).`,
    };
  }

  // Standard Transformer / GQA
  const bytes = Math.round(
    meta.numLayers * bytesPerTokenPerLayer * effectiveCtx * safeBatch
  );
  return {
    bytes,
    basis: "sourced",
    note: `Calculated from config.json: ${meta.numLayers} layers × ${meta.numKeyValueHeads} KV heads × ${meta.headDim} head_dim × 2 (K/V) × ${bytesPerElem}B (${kvPrecisionLabel}) × ${effectiveCtx.toLocaleString()} tokens (batch ${safeBatch}).`,
  };
}

/**
 * Computes conservative available memory budget in bytes while keeping Installed RAM/VRAM
 * and User-Measured Available RAM/VRAM strictly separate.
 */
function resolveMemoryBudget(
  preset: RealDevicePreset,
  input: HardwareCheckInput
): {
  installedBytes: number;
  measuredAvailableBytes: number | null;
  budgetBytes: number;
  osReservedBytes: number;
  reserveMode: ReserveMode;
  wiredLimitUnlocked: boolean;
  source: "user-measured" | "conservative-estimate";
  note: string;
} {
  const gpuCount =
    preset.supportsMultiGpu && input.gpuCount && input.gpuCount > 1
      ? input.gpuCount
      : 1;
  const totalInstalledGiB = input.installedMemoryGiB * gpuCount;
  const installedBytes = gibToBytes(totalInstalledGiB);
  const reserveMode: ReserveMode =
    input.reserveMode === "headless" ? "headless" : "desktop";

  if (
    typeof input.measuredAvailableGiB === "number" &&
    Number.isFinite(input.measuredAvailableGiB) &&
    input.measuredAvailableGiB > 0
  ) {
    const capped = Math.min(totalInstalledGiB, input.measuredAvailableGiB);
    const measuredBytes = gibToBytes(capped);
    return {
      installedBytes,
      measuredAvailableBytes: measuredBytes,
      budgetBytes: measuredBytes,
      osReservedBytes: Math.max(0, installedBytes - measuredBytes),
      reserveMode,
      wiredLimitUnlocked: false,
      source: "user-measured",
      note: `Using your measured available ${preset.memoryKind} (${formatGiB(measuredBytes)} of ${formatGiB(installedBytes)} installed).`,
    };
  }

  const canUnlockUnified =
    Boolean(input.unlockWiredLimit) &&
    !isMobilePresetId(preset.id) &&
    (input.platformId === "apple-silicon" ||
      preset.memoryKind === "Unified Memory");

  // Conservative estimate when OS/free memory cannot be measured from browser
  let reserveGiB: number;
  if (preset.id === "apple-iphone-pro") {
    // Device-dependent conservative iOS memory reserve (varies by iPhone/iPad model & iOS version)
    reserveGiB = Math.max(3.4, totalInstalledGiB * 0.44);
  } else if (preset.id === "android-mobile") {
    // Device-dependent Android OS & background reserve (varies by SoC, OEM & Android version)
    reserveGiB = Math.max(2.6, totalInstalledGiB * 0.42);
  } else if (reserveMode === "headless") {
    // Minimal headless/dedicated runtime baseline (no desktop compositor / display buffers)
    if (input.platformId === "standard-pc") {
      reserveGiB = Math.max(1.0, Math.min(1.8, totalInstalledGiB * 0.08));
    } else if (
      input.platformId === "apple-silicon" ||
      preset.memoryKind === "Unified Memory"
    ) {
      reserveGiB = Math.max(1.2, Math.min(3.0, totalInstalledGiB * 0.08));
    } else if (input.platformId === "gaming-gpu") {
      reserveGiB = 0.35 * gpuCount;
    } else {
      reserveGiB = 0.5 * gpuCount;
    }
  } else if (canUnlockUnified) {
    // Raised wired limit (macOS sysctl iogpu.wired_limit_mb / Linux GTT UMA ~89-90% ceiling)
    reserveGiB = Math.max(1.8, Math.min(6.0, totalInstalledGiB * 0.1));
  } else if (input.platformId === "standard-pc") {
    reserveGiB = totalInstalledGiB <= 8 ? 3.5 : totalInstalledGiB <= 16 ? 4.5 : 6.0;
  } else if (
    input.platformId === "apple-silicon" ||
    preset.memoryKind === "Unified Memory"
  ) {
    // macOS Metal / Unified APU default wired limit (~75% on <=24 GiB, ~82% on 36+ GiB)
    reserveGiB =
      totalInstalledGiB <= 24
        ? Math.max(2.5, totalInstalledGiB * 0.25)
        : Math.min(12, totalInstalledGiB * 0.18);
  } else if (input.platformId === "gaming-gpu") {
    reserveGiB = (totalInstalledGiB <= 6 ? 0.8 : 1.0) * gpuCount;
  } else {
    reserveGiB = 1.2 * gpuCount;
  }

  const budgetBytes = Math.max(
    gibToBytes(1),
    installedBytes - gibToBytes(reserveGiB)
  );
  const osReservedBytes = Math.max(0, installedBytes - budgetBytes);

  return {
    installedBytes,
    measuredAvailableBytes: null,
    budgetBytes,
    osReservedBytes,
    reserveMode,
    wiredLimitUnlocked: canUnlockUnified,
    source: "conservative-estimate",
    note:
      reserveMode === "headless"
        ? `Headless / dedicated reserve active: reserving ~${reserveGiB.toFixed(1)} GiB minimal OS/driver baseline from ${formatGiB(installedBytes)} installed.`
        : canUnlockUnified
          ? `Raised unified wired-memory ceiling active: reserving ~${reserveGiB.toFixed(1)} GiB for core OS kernel from ${formatGiB(installedBytes)} installed.`
          : `Conservative estimate reserving ~${reserveGiB.toFixed(1)} GiB for OS/driver overhead from ${formatGiB(installedBytes)} installed. Enter your actual available ${preset.memoryKind} for an exact check.`,
  };
}

export interface CompatibleBackendsResult {
  readonly compatible: readonly InferenceBackendId[];
  readonly defaultBackend: InferenceBackendId;
  readonly excludedDeviceBackends: readonly {
    readonly backend: InferenceBackendId;
    readonly reason: string;
  }[];
  /** True when the device hardware itself has zero runtimes capable of running this model (e.g. mobile iPhone for Python-only Florence-2). */
  readonly noSupportedBackendOnDevice: boolean;
}

/**
 * Returns the complete set of runtimes the hardware device is physically capable of running
 * (extending the preset's primary LLM backends with Python runtimes for non-mobile desktop/cloud hosts).
 */
function getDeviceCapableBackends(
  preset: RealDevicePreset
): readonly InferenceBackendId[] {
  const ordered: InferenceBackendId[] = [...preset.supportedBackends];
  const isMobile = isMobilePresetId(preset.id);

  const addIfMissing = (b: InferenceBackendId) => {
    if (!ordered.includes(b)) ordered.push(b);
  };

  // bitnet.cpp runs native 1.58-bit ternary LUT kernels on x86, Apple Silicon, and ARM mobile.
  // Strict intersection in resolveCompatibleBackends ensures it ONLY appears for native 1-bit models.
  addIfMissing("bitnet.cpp");

  if (!isMobile) {
    addIfMissing("transformers");
    addIfMissing("sentence-transformers");
    addIfMissing("faster-whisper");
    // Diffusion requires GPU/Apple Silicon acceleration; exclude CPU-only desktop presets
    if (preset.platformId !== "standard-pc") {
      addIfMissing("diffusers");
    }
  }

  return ordered;
}

/**
 * Computes the exact intersection of model-supported backends × device-capable backends
 * BEFORE presenting backend choices to the user. Prevents offering impossible combinations
 * such as `llama.cpp` on Florence-2-base, `vllm` on GGUF-only repos, or `faster-whisper` on LLMs.
 */
export function resolveCompatibleBackends(
  meta: VerifiedModelMetadata,
  workloadFamily: WorkloadFamily,
  preset: RealDevicePreset
): CompatibleBackendsResult {
  const modelBackends = new Set<InferenceBackendId>();
  for (const variant of meta.variants) {
    for (const b of variant.supportedBackends) {
      modelBackends.add(b as InferenceBackendId);
    }
  }

  // Fallback when repository publishes zero weight blobs (insufficient metadata)
  if (modelBackends.size === 0) {
    if (workloadFamily === "embedding") {
      modelBackends.add("sentence-transformers");
      modelBackends.add("transformers");
    } else if (workloadFamily === "diffusion") {
      modelBackends.add("diffusers");
      modelBackends.add("transformers");
    } else if (workloadFamily === "audio") {
      modelBackends.add("transformers");
    } else if (workloadFamily === "classifier") {
      modelBackends.add("transformers");
    } else {
      for (const b of preset.supportedBackends) modelBackends.add(b);
    }
  }

  const deviceCapable = getDeviceCapableBackends(preset);
  const compatible = deviceCapable.filter((b) => modelBackends.has(b));

  const formatLabel = meta.nativeWeightFormat ?? "published checkpoint";
  const excludedDeviceBackends = preset.supportedBackends
    .filter((b) => !modelBackends.has(b))
    .map((b) => ({
      backend: b,
      reason: `${b} does not support ${meta.modelName}'s ${formatLabel} architecture/format.`,
    }));

  if (compatible.length === 0) {
    return {
      compatible: [],
      defaultBackend: preset.defaultBackend,
      excludedDeviceBackends,
      noSupportedBackendOnDevice: true,
    };
  }

  // Pick the smartest default backend for this device × model:
  // 1. Specialized native runtime for non-LLM workloads & native 1.58-bit ternary models
  let defaultBackend: InferenceBackendId = compatible[0]!;
  if (meta.isNative1Bit && compatible.includes("bitnet.cpp")) {
    defaultBackend = "bitnet.cpp";
  } else if (workloadFamily === "embedding" && compatible.includes("sentence-transformers")) {
    defaultBackend = "sentence-transformers";
  } else if (workloadFamily === "diffusion" && compatible.includes("diffusers")) {
    defaultBackend = "diffusers";
  } else if (workloadFamily === "audio" && compatible.includes("faster-whisper")) {
    defaultBackend = "faster-whisper";
  } else if (compatible.includes(preset.defaultBackend)) {
    defaultBackend = preset.defaultBackend;
  }

  return {
    compatible,
    defaultBackend,
    excludedDeviceBackends,
    noSupportedBackendOnDevice: false,
  };
}

/**
 * Normalizes a persisted or shared HardwareCheckInput for a specific model so a saved
 * backend (e.g. `llama.cpp` from an LLM check) never falsely invalidates a model whose
 * architecture/format requires a different runtime (e.g. `transformers` for Florence-2).
 */
export function normalizeHardwareInputForModel(
  meta: VerifiedModelMetadata,
  workloadFamily: WorkloadFamily,
  input: HardwareCheckInput
): HardwareCheckInput {
  const preset = findDevicePreset(input.devicePresetId);
  if (!preset) return input;
  const resolved = resolveCompatibleBackends(meta, workloadFamily, preset);
  if (resolved.compatible.length === 0) return input;
  if (input.backend && resolved.compatible.includes(input.backend)) {
    return input;
  }
  return {
    ...input,
    backend: resolved.defaultBackend,
    variantId: undefined,
  };
}

/**
 * Full, transparent, byte-exact SSOT compatibility engine producing structured
 * `DiagnosticStatus` verdicts + validated atomic `{ backend, variantId }` recommendations.
 */
export function evaluateHardwareCompatibility(
  meta: VerifiedModelMetadata,
  workloadFamily: WorkloadFamily,
  input: HardwareCheckInput,
  gated: boolean = false,
  _skipRecommendations: boolean = false
): CompatibilityReport {
  const preset: RealDevicePreset = findDevicePreset(input.devicePresetId) ?? {
    id: input.devicePresetId,
    platformId: input.platformId,
    name: "Custom Hardware",
    detail: "User-specified memory",
    architecture: "unknown",
    defaultMemoryGiB: input.installedMemoryGiB,
    memoryOptionsGiB: [input.installedMemoryGiB],
    memoryKind:
      input.platformId === "standard-pc"
        ? "System RAM"
        : input.platformId === "apple-silicon"
          ? "Unified Memory"
          : "GPU VRAM",
    peakBandwidthGBps: null,
    supportsNativeFp8: false,
    supportsNativeNvfp4: false,
    defaultBackend: input.backend ?? "llama.cpp",
    supportedBackends: [input.backend ?? "llama.cpp"],
    supportsMultiGpu: input.platformId !== "standard-pc" && input.platformId !== "apple-silicon",
  };

  const deviceClass = resolveDeviceClass(input.platformId, preset);
  const resolvedBackends = resolveCompatibleBackends(meta, workloadFamily, preset);
  const backend: InferenceBackendId =
    input.backend ?? resolvedBackends.defaultBackend;
  const backendGuardrail = getBackendGuardrailWarning(
    deviceClass,
    backend,
    resolvedBackends.compatible,
    workloadFamily,
    Boolean(meta.isNative1Bit)
  );
  const gpuCount =
    preset.supportsMultiGpu && input.gpuCount && input.gpuCount > 1
      ? input.gpuCount
      : 1;
  const effectiveBandwidthGBps =
    preset.peakBandwidthGBps !== null
      ? Math.round(preset.peakBandwidthGBps * (gpuCount > 1 ? gpuCount * 0.85 : 1))
      : null;
  const contextTokens = Math.max(512, input.contextTokens ?? 4096);
  const kvPrecision: KvCachePrecision =
    input.kvPrecision === "q8" || input.kvPrecision === "q4"
      ? input.kvPrecision
      : "fp16";
  const batchSize = Math.max(1, input.batchSize ?? 1);

  const budget = resolveMemoryBudget(preset, input);
  const assumptions: string[] = [budget.note];
  const missingInformation: string[] = [...meta.missingFields];

  // Select variant: honor explicit user/test choice when valid; otherwise pick the smartest
  // backend-compatible format that fits the user's memory budget (falling back to smallest).
  const explicitVariant = input.variantId
    ? meta.variants.find((v) => v.id === input.variantId)
    : undefined;

  let selectedVariant: QuantizationVariant | null = explicitVariant ?? null;
  if (!selectedVariant && meta.variants.length > 0) {
    const preKv = calculateExactKvCacheBytes(
      meta,
      workloadFamily,
      contextTokens,
      batchSize,
      kvPrecision
    );
    const estOverheadWithoutWeights =
      (preKv.bytes ?? 0) +
      (workloadFamily === "diffusion"
        ? gibToBytes(2.2)
        : meta.hiddenSize
          ? Math.max(256 * BYTES_PER_MIB, Math.round(meta.hiddenSize * 80 * 1024 * batchSize))
          : 512 * BYTES_PER_MIB) +
      (meta.isMultimodal ? 512 * BYTES_PER_MIB : 0) +
      (input.platformId === "standard-pc"
        ? 384 * BYTES_PER_MIB
        : input.platformId === "apple-silicon"
          ? 512 * BYTES_PER_MIB
          : Math.round(640 * BYTES_PER_MIB * gpuCount));

    const backendMatched = meta.variants.filter((v) =>
      v.supportedBackends.includes(backend)
    );
    const pool = backendMatched.length > 0 ? backendMatched : meta.variants;
    const knownPool = pool.filter((v) => v.weightMemoryBytes !== null);

    if (knownPool.length > 0) {
      const fitting = knownPool.filter(
        (v) =>
          (v.weightMemoryBytes ?? 0) + estOverheadWithoutWeights <=
          budget.budgetBytes
      );
      if (fitting.length > 0) {
        // Highest fidelity that still fits cleanly (prefer official checkpoints first, then larger bit-width)
        fitting.sort((a, b) => {
          const aOff = a.provenance === "official-checkpoint" ? 1 : 0;
          const bOff = b.provenance === "official-checkpoint" ? 1 : 0;
          if (aOff !== bOff) return bOff - aOff;
          return (b.weightMemoryBytes ?? 0) - (a.weightMemoryBytes ?? 0);
        });
        selectedVariant = fitting[0] ?? null;
      } else {
        // None fit in VRAM/RAM alone -> choose the lightest variant for offload or minimum shortage
        knownPool.sort(
          (a, b) => (a.weightMemoryBytes ?? 0) - (b.weightMemoryBytes ?? 0)
        );
        selectedVariant = knownPool[0] ?? null;
      }
    } else {
      selectedVariant = pool[0] ?? null;
    }
  }

  const performance: BenchmarkPerformanceResult = {
    available: false,
    displayText: "Performance estimate unavailable for this configuration.",
    provenance: null,
  };

  // Insufficient metadata guard: NEVER fabricate a false compatibility verdict!
  if (!selectedVariant || selectedVariant.weightMemoryBytes === null) {
    return {
      outcome: "insufficient-metadata",
      outcomeLabel: "Insufficient Metadata",
      diagnosticStatus: "INSUFFICIENT_METADATA",
      deviceClass,
      recommendations: [],
      backendGuardrail,
      headline: "Cannot verify compatibility: weight size unavailable",
      explanation:
        "This repository does not publish verifiable weight file sizes or parameter counts. We do not guess compatibility without primary model metadata.",
      deviceName:
        gpuCount > 1 ? `${gpuCount}× ${preset.name}` : preset.name,
      platformId: input.platformId,
      deviceBandwidthGBps: effectiveBandwidthGBps,
      deviceFormFactorTag: preset.formFactorTag ?? null,
      backend,
      backendSupported: true,
      backendNote: null,
      selectedVariant: null,
      contextTokensUsed: contextTokens,
      kvPrecisionUsed: kvPrecision,
      maxSafeContextTokens: null,
      batchSizeUsed: batchSize,
      memoryKindLabel: preset.memoryKind,
      installedMemoryBytes: budget.installedBytes,
      measuredAvailableBytes: budget.measuredAvailableBytes,
      memoryBudgetBytes: budget.budgetBytes,
      osReservedBytes: budget.osReservedBytes,
      reserveMode: budget.reserveMode,
      wiredLimitUnlocked: budget.wiredLimitUnlocked,
      memoryBudgetSource: budget.source,
      memoryBudgetNote: budget.note,
      headroomBytes: null,
      memory: {
        checkpointStorageBytes: meta.primaryWeightBytes,
        checkpointStorageBasis:
          meta.primaryWeightBytes !== null ? "measured" : "unknown",
        weightMemoryBytes: null,
        weightMemoryBasis: "unknown",
        kvCacheBytes: null,
        kvCacheBasis: "unknown",
        kvCacheFormulaNote: "Insufficient metadata.",
        computeBufferBytes: 0,
        runtimeOverheadBytes: 0,
        totalInferenceBytes: null,
        totalInferenceBasis: "unknown",
        gpuResidentBytes: null,
        cpuResidentBytes: null,
        items: [],
      },
      capabilities: {
        canDownload: !gated,
        canLoad: false,
        canRunInference: false,
        canRunAtRequestedContext: false,
      },
      performance,
      bandwidthEstimate: null,
      assumptions,
      missingInformation,
    };
  }

  // Backend & Architecture format compatibility check
  let backendSupported = selectedVariant.supportedBackends.includes(backend);
  let backendNote: string | null = null;
  let requiresSoftwareDequant = false;

  const selectedVariantLabel = getVariantDisplayLabel(
    selectedVariant,
    deviceClass,
    backend
  );
  if (selectedVariant.requiresNvfp4OrDequant) {
    if (backend === "llama.cpp" || backend === "mlx") {
      backendSupported = false;
      backendNote = `The official ${selectedVariant.precisionFormat} checkpoint is not natively supported by ${backend} without converting to a GGUF/MLX checkpoint.`;
    } else if (!preset.supportsNativeNvfp4) {
      requiresSoftwareDequant = true;
      backendNote = `${preset.name} does not have native Blackwell NVFP4 tensor cores; ${backend} requires software dequantization or an alternative quantized release.`;
    }
  } else if (!backendSupported) {
    backendNote = `${backend} does not directly support the selected "${selectedVariantLabel}" format.`;
  }

  // Exact byte components
  const weightBytes = selectedVariant.weightMemoryBytes;
  const kv = calculateExactKvCacheBytes(
    meta,
    workloadFamily,
    contextTokens,
    batchSize,
    kvPrecision
  );
  if (kv.bytes === null) {
    missingInformation.push(kv.note);
  }

  // Compute / activation scratchpad buffers (scales with hidden size + vision encoder if multimodal)
  const baseComputeBytes =
    workloadFamily === "diffusion"
      ? gibToBytes(2.2)
      : meta.hiddenSize
        ? Math.max(256 * BYTES_PER_MIB, Math.round(meta.hiddenSize * 80 * 1024 * batchSize))
        : 512 * BYTES_PER_MIB;
  const visionBufferBytes = meta.isMultimodal ? 512 * BYTES_PER_MIB : 0;
  const computeBufferBytes = baseComputeBytes + visionBufferBytes;

  // Inference runtime framework context overhead (CUDA/Metal/CPU runtime per device)
  const runtimeOverheadBytes =
    input.platformId === "standard-pc"
      ? 384 * BYTES_PER_MIB
      : input.platformId === "apple-silicon"
        ? 512 * BYTES_PER_MIB
        : Math.round(640 * BYTES_PER_MIB * gpuCount);

  const kvBytesForSum = kv.bytes ?? 0;
  const totalInferenceBytes =
    weightBytes + kvBytesForSum + computeBufferBytes + runtimeOverheadBytes;

  const items: MemoryBreakdownItem[] = [
    {
      label: "Model weights",
      bytes: weightBytes,
      basis:
        selectedVariant.provenance === "official-checkpoint"
          ? "sourced"
          : "estimated",
      detail: `${selectedVariant.note} Includes ${formatGiB(selectedVariant.quantizationOverheadBytes)} alignment/quantization metadata overhead.`,
    },
    {
      label:
        meta.paradigm === "pure-ssm"
          ? `SSM recurrent state (O(1), batch ${batchSize})`
          : meta.paradigm === "hybrid-ssm"
            ? `Hybrid Attn KV + SSM (${contextTokens.toLocaleString()} tokens, batch ${batchSize})`
            : `KV cache (${contextTokens.toLocaleString()} tokens, batch ${batchSize})`,
      bytes: kv.bytes,
      basis: kv.basis,
      detail: kv.note,
    },
    {
      label: meta.isMultimodal
        ? "Compute & vision activation buffers"
        : "Compute & activation buffers",
      bytes: computeBufferBytes,
      basis: "estimated",
      detail: meta.isMultimodal
        ? "Intermediate layer activations plus multimodal image encoder scratchpad."
        : "Intermediate layer activations and attention scratchpad.",
    },
    {
      label: `${backend} runtime overhead`,
      bytes: runtimeOverheadBytes,
      basis: "estimated",
      detail: `Framework context and temporary allocations${gpuCount > 1 ? ` across ${gpuCount} GPUs` : ""}.`,
    },
  ];

  // Calculate max safe context tokens that fit in budget
  let maxSafeContextTokens: number | null = null;
  if (workloadFamily === "llm" && kv.bytes !== null && kv.bytes > 0) {
    const remainingForKv =
      budget.budgetBytes - weightBytes - computeBufferBytes - runtimeOverheadBytes;
    const cap = meta.maxContextTokens ?? 131_072;
    if (meta.paradigm === "pure-ssm") {
      // Pure SSM state is O(1) independent of sequence length — no context-length OOM cliff
      maxSafeContextTokens = remainingForKv >= kv.bytes ? cap : 0;
    } else if (
      meta.paradigm === "hybrid-ssm" &&
      typeof meta.attentionLayers === "number" &&
      meta.attentionLayers > 0 &&
      typeof meta.ssmLayers === "number" &&
      meta.numKeyValueHeads !== null &&
      meta.headDim !== null &&
      meta.hiddenSize !== null
    ) {
      const expand = meta.ssmExpand ?? 2;
      const dState = meta.ssmStateSize ?? 16;
      const dConv = meta.ssmConvKernel ?? 4;
      const fixedMambaBytes =
        meta.ssmLayers * batchSize * (meta.hiddenSize * expand) * (dConv + dState) * 2;
      const remainingForAttnKv = remainingForKv - fixedMambaBytes;
      if (remainingForAttnKv > 0) {
        const bytesPerElem = kvPrecision === "q4" ? 0.5 : kvPrecision === "q8" ? 1 : 2;
        const attnBytesPerToken =
          meta.attentionLayers * 2 * meta.numKeyValueHeads * meta.headDim * bytesPerElem * batchSize;
        const estimatedMax = Math.floor(remainingForAttnKv / attnBytesPerToken);
        maxSafeContextTokens = Math.min(cap, Math.max(0, estimatedMax));
      } else {
        maxSafeContextTokens = 0;
      }
    } else if (remainingForKv > 0) {
      const bytesPerToken = kv.bytes / contextTokens;
      const estimatedMax = Math.floor(remainingForKv / bytesPerToken);
      maxSafeContextTokens = Math.min(cap, Math.max(0, estimatedMax));
    } else {
      maxSafeContextTokens = 0;
    }
  }

  // Evaluate fit: Primary memory vs Reduced Context vs CPU Offloading (no double counting!)
  const fitsPrimaryAtRequestedCtx = totalInferenceBytes <= budget.budgetBytes;
  const minCtxKv = calculateExactKvCacheBytes(
    meta,
    workloadFamily,
    1024,
    1,
    kvPrecision
  );
  const minTotalBytes =
    weightBytes + (minCtxKv.bytes ?? 0) + computeBufferBytes + runtimeOverheadBytes;
  const fitsOnlyWithReducedContext =
    !fitsPrimaryAtRequestedCtx &&
    workloadFamily === "llm" &&
    minTotalBytes <= budget.budgetBytes;

  // Dedicated GPU PC CPU-offloading check (avoiding double-counting weights!)
  let canCpuOffload = false;
  let gpuResidentBytes: number | null =
    input.platformId === "gaming-gpu" || input.platformId === "workstation-cloud"
      ? Math.min(totalInferenceBytes, budget.budgetBytes)
      : null;
  let cpuResidentBytes: number | null =
    input.platformId === "standard-pc" ? totalInferenceBytes : null;

  if (
    !fitsPrimaryAtRequestedCtx &&
    !fitsOnlyWithReducedContext &&
    input.platformId === "gaming-gpu" &&
    preset.memoryKind !== "Unified Memory" &&
    typeof input.pcSystemRamGiB === "number" &&
    input.pcSystemRamGiB > 0 &&
    (backend === "llama.cpp" || backend === "ollama" || backend === "transformers")
  ) {
    const sysReserve =
      input.pcSystemRamGiB <= 8 ? 3.5 : input.pcSystemRamGiB <= 16 ? 4.5 : 6.0;
    const usableSystemRamBytes = Math.max(
      0,
      gibToBytes(input.pcSystemRamGiB) - gibToBytes(sysReserve)
    );
    // Split totalInferenceBytes into GPU-resident + CPU-resident with ZERO double-counting:
    // gpuPart + cpuPart === totalInferenceBytes
    const gpuPart = Math.max(0, budget.budgetBytes - 256 * BYTES_PER_MIB);
    const cpuPart = Math.max(0, totalInferenceBytes - gpuPart);
    if (gpuPart >= gibToBytes(2) && cpuPart <= usableSystemRamBytes) {
      canCpuOffload = true;
      gpuResidentBytes = gpuPart;
      cpuResidentBytes = cpuPart;
    }
  }

  // Determine Structured DiagnosticStatus + Validated Atomic Recommendations
  const canDownload = true; // Public or authenticated download always possible
  const canLoad = fitsPrimaryAtRequestedCtx || fitsOnlyWithReducedContext || canCpuOffload;
  const canRunInference = backendSupported && canLoad;
  const canRunAtRequestedContext =
    backendSupported && (fitsPrimaryAtRequestedCtx || canCpuOffload);

  const isAlreadyCompatible =
    canLoad && backendSupported && fitsPrimaryAtRequestedCtx && !requiresSoftwareDequant;

  // Generate & simulate atomic `{ backend, variantId }` recommendations whenever not COMPATIBLE.
  // INVARIANT: A candidate CTA is returned ONLY if simulating `{ ...input, backend, variantId }`
  // produces `diagnosticStatus === "COMPATIBLE"`. Self-contradicting CTAs are impossible.
  const recommendations: AtomicRecommendation[] = [];
  if (!_skipRecommendations && !isAlreadyCompatible && meta.variants.length > 0) {
    const capEntry = CAPABILITY_MATRIX[deviceClass];
    const candidateBackends: InferenceBackendId[] = [];
    const pushUniqueBackend = (b: InferenceBackendId) => {
      if (resolvedBackends.compatible.includes(b) && !candidateBackends.includes(b)) {
        candidateBackends.push(b);
      }
    };
    // Prefer optimal device backends first (e.g. llama.cpp on cpu_only), then current backend
    for (const opt of capEntry.optimalBackends) pushUniqueBackend(opt);
    pushUniqueBackend(backend);
    for (const c of resolvedBackends.compatible) pushUniqueBackend(c);

    const validated: Array<{
      readonly rec: AtomicRecommendation;
      readonly priority: number;
      readonly isOfficial: number;
      readonly weightBytes: number;
    }> = [];

    const seenVariants = new Set<string>();

    for (const candBackend of candidateBackends) {
      for (const candVariant of meta.variants) {
        if (candVariant.weightMemoryBytes === null) continue;
        if (candBackend === backend && candVariant.id === selectedVariant.id) {
          continue;
        }
        if (!candVariant.supportedBackends.includes(candBackend)) continue;

        const simulated = evaluateHardwareCompatibility(
          meta,
          workloadFamily,
          {
            ...input,
            backend: candBackend,
            variantId: candVariant.id,
          },
          gated,
          true
        );

        // HARD INVARIANT: Discard any candidate that does not land cleanly on COMPATIBLE
        if (
          simulated.diagnosticStatus !== "COMPATIBLE" ||
          simulated.headroomBytes === null ||
          simulated.headroomBytes < 0
        ) {
          continue;
        }

        const dedupKey = `${candVariant.id}`;
        if (seenVariants.has(dedupKey)) continue;
        seenVariants.add(dedupKey);

        const quantLabel = getVariantDisplayLabel(
          candVariant,
          deviceClass,
          candBackend
        );
        const switchesBackend = candBackend !== backend;
        const ctaLabel = switchesBackend
          ? `Switch to ${candBackend} + ${quantLabel} (fits with ${formatGiB(simulated.headroomBytes)} free)`
          : `Switch to ${quantLabel} (fits with ${formatGiB(simulated.headroomBytes)} free)`;

        const isOptimalBackend = capEntry.optimalBackends.includes(candBackend);
        const priority =
          (candBackend === backend && isOptimalBackend ? 3 : 0) +
          (candBackend === capEntry.defaultBackend ? 2 : 0) +
          (isOptimalBackend ? 1 : 0);

        validated.push({
          rec: {
            backend: candBackend,
            variantId: candVariant.id,
            quantLabel,
            headroomBytes: simulated.headroomBytes,
            ctaLabel,
            switchesBackend,
          },
          priority,
          isOfficial: candVariant.provenance === "official-checkpoint" ? 1 : 0,
          weightBytes: candVariant.weightMemoryBytes,
        });
      }
    }

    validated.sort(
      (a, b) =>
        b.priority - a.priority ||
        b.isOfficial - a.isOfficial ||
        b.weightBytes - a.weightBytes
    );

    for (const entry of validated.slice(0, 3)) {
      recommendations.push(entry.rec);
    }
  }

  const upgradeAdvice = CAPABILITY_MATRIX[deviceClass].upgradeAdvice;
  const memoryKindDisplay = preset.memoryKind; // Standardized: "System RAM" | "Unified Memory" | "GPU VRAM"

  let outcome: CompatibilityOutcome;
  let outcomeLabel: string;
  let diagnosticStatus: DiagnosticStatus;
  let headline: string;
  let explanation: string;

  if (!canLoad) {
    outcome = "not-recommended";
    const shortage = totalInferenceBytes - budget.budgetBytes;
    if (recommendations.length > 0) {
      diagnosticStatus = "NEEDS_QUANTIZATION";
      outcomeLabel = "Needs Quantization";
      headline = `Exceeds available ${memoryKindDisplay} by ${formatGiB(shortage)}`;
      explanation = `Estimated inference memory (${formatGiB(totalInferenceBytes)}) exceeds your ${formatGiB(budget.budgetBytes)} ${memoryKindDisplay} budget.${!backendSupported && backendNote ? ` In addition, ${backendNote}` : ""} ${upgradeAdvice}`;
    } else {
      diagnosticStatus = "INSUFFICIENT_MEMORY";
      outcomeLabel = "Insufficient Memory";
      headline = `Exceeds available ${memoryKindDisplay} by ${formatGiB(shortage)}`;
      explanation = `Estimated inference memory (${formatGiB(totalInferenceBytes)}) exceeds your ${formatGiB(budget.budgetBytes)} ${memoryKindDisplay} budget even at the lowest supported quantization.${!backendSupported && backendNote ? ` In addition, ${backendNote}` : ""} ${upgradeAdvice}`;
    }
  } else if (!backendSupported) {
    outcome = "not-recommended";
    diagnosticStatus = "BACKEND_UNSUPPORTED";
    outcomeLabel = "Backend Unsupported";
    headline = `Selected backend (${backend}) does not support this format`;
    explanation =
      backendNote ??
      `Switch to a supported inference backend (${selectedVariant.supportedBackends.join(", ")}) or use a converted checkpoint.`;
  } else if (fitsPrimaryAtRequestedCtx && !requiresSoftwareDequant) {
    outcome = "compatible";
    diagnosticStatus = "COMPATIBLE";
    outcomeLabel = "Compatible";
    headline = `Compatible with ${gpuCount > 1 ? `${gpuCount}× ` : ""}${preset.name}`;
    explanation = `Estimated inference memory (${formatGiB(totalInferenceBytes)}) fits within your ${formatGiB(budget.budgetBytes)} ${memoryKindDisplay} budget with ${formatGiB(budget.budgetBytes - totalInferenceBytes)} remaining.`;
  } else if (fitsPrimaryAtRequestedCtx && requiresSoftwareDequant) {
    outcome = "limited";
    diagnosticStatus = "SLOW_ON_HARDWARE";
    outcomeLabel = "Slow on Hardware";
    headline = `Fits in memory, but ${preset.name} lacks native NVFP4 hardware`;
    explanation = `${backendNote ?? ""} Estimated memory (${formatGiB(totalInferenceBytes)}) fits within ${formatGiB(budget.budgetBytes)}, but running without native FP4 tensor cores reduces throughput.`;
  } else if (fitsOnlyWithReducedContext) {
    outcome = "limited";
    diagnosticStatus = "SLOW_ON_HARDWARE";
    outcomeLabel = "Limited Performance";
    headline = `Fits only with reduced context length`;
    explanation = `At ${contextTokens.toLocaleString()} tokens, total memory (${formatGiB(totalInferenceBytes)}) exceeds your ${formatGiB(budget.budgetBytes)} ${memoryKindDisplay} budget. Reducing context to ~${(maxSafeContextTokens ?? 1024).toLocaleString()} tokens allows it to fit.`;
  } else if (canCpuOffload && gpuResidentBytes !== null && cpuResidentBytes !== null) {
    outcome = "limited";
    diagnosticStatus = "SLOW_ON_HARDWARE";
    outcomeLabel = "Slow on Hardware";
    headline = `Requires CPU + GPU offloading`;
    explanation = `Total inference memory (${formatGiB(totalInferenceBytes)}) exceeds ${formatGiB(budget.budgetBytes)} GPU VRAM. Splitting ~${formatGiB(gpuResidentBytes)} on GPU and ~${formatGiB(cpuResidentBytes)} in System RAM allows execution at reduced speed.`;
  } else {
    outcome = "not-recommended";
    diagnosticStatus = "INSUFFICIENT_MEMORY";
    outcomeLabel = "Insufficient Memory";
    const shortage = totalInferenceBytes - budget.budgetBytes;
    headline = `Exceeds available ${memoryKindDisplay} by ${formatGiB(shortage)}`;
    explanation = `Estimated inference memory (${formatGiB(totalInferenceBytes)}) exceeds your ${formatGiB(budget.budgetBytes)} ${memoryKindDisplay} budget. ${upgradeAdvice}`;
  }

  if (selectedVariant.provenance === "theoretical-estimate") {
    assumptions.push(
      `The selected ${selectedVariant.precisionFormat} option is a theoretical conversion estimate: it is not officially published in this repository.`
    );
  }
  if (input.platformId === "apple-silicon") {
    assumptions.push(
      "Apple Silicon uses a single Unified Memory pool shared by CPU and GPU (never counted as two separate pools)."
    );
  }
  if (gated) {
    assumptions.push(
      "Repository is gated on Hugging Face; downloading requires accepting publisher terms and authenticating."
    );
  }

  let bandwidthEstimate: BandwidthThroughputEstimate | null = null;
  if (
    workloadFamily === "llm" &&
    canRunInference &&
    effectiveBandwidthGBps !== null &&
    weightBytes > 0
  ) {
    const activeRatio =
      meta.activeParameters &&
        meta.totalParameters &&
        meta.activeParameters < meta.totalParameters
        ? meta.activeParameters / meta.totalParameters
        : 1;
    const activeWeightBytes = weightBytes * activeRatio;
    const activeWeightGiB = Math.max(0.1, bytesToGiB(activeWeightBytes, 1));
    const activeWeightGB = Math.max(0.1, activeWeightBytes / 1_000_000_000);
    const efficiencyFactor = canCpuOffload
      ? 0.25
      : requiresSoftwareDequant
        ? 0.45
        : 0.72;
    const estimatedTokPerSec = Math.max(
      1,
      Math.round((effectiveBandwidthGBps / activeWeightGB) * efficiencyFactor)
    );
    const effPct = Math.round(efficiencyFactor * 100);
    bandwidthEstimate = {
      estimatedTokPerSec,
      bandwidthGBps: effectiveBandwidthGBps,
      activeWeightGiB,
      efficiencyFactor,
      formulaText: `${effectiveBandwidthGBps} GB/s ÷ ${activeWeightGiB} GiB active weights × ~${effPct}% bus efficiency ≈ ${estimatedTokPerSec} tok/s (bandwidth-bound memory reads per token${canCpuOffload ? ", reduced by PCIe/RAM offload" : ""}).`,
    };
  }

  return {
    outcome,
    outcomeLabel,
    diagnosticStatus,
    deviceClass,
    recommendations,
    backendGuardrail,
    headline,
    explanation,
    deviceName: gpuCount > 1 ? `${gpuCount}× ${preset.name}` : preset.name,
    platformId: input.platformId,
    deviceBandwidthGBps: effectiveBandwidthGBps,
    deviceFormFactorTag: preset.formFactorTag ?? null,
    backend,
    backendSupported,
    backendNote,
    selectedVariant,
    contextTokensUsed: contextTokens,
    kvPrecisionUsed: kvPrecision,
    maxSafeContextTokens,
    batchSizeUsed: batchSize,
    memoryKindLabel: preset.memoryKind,
    installedMemoryBytes: budget.installedBytes,
    measuredAvailableBytes: budget.measuredAvailableBytes,
    memoryBudgetBytes: budget.budgetBytes,
    osReservedBytes: budget.osReservedBytes,
    reserveMode: budget.reserveMode,
    wiredLimitUnlocked: budget.wiredLimitUnlocked,
    memoryBudgetSource: budget.source,
    memoryBudgetNote: budget.note,
    headroomBytes: budget.budgetBytes - totalInferenceBytes,
    memory: {
      checkpointStorageBytes: selectedVariant.checkpointBytes ?? meta.primaryWeightBytes,
      checkpointStorageBasis:
        (selectedVariant.checkpointBytes ?? meta.primaryWeightBytes) !== null
          ? "measured"
          : "unknown",
      weightMemoryBytes: weightBytes,
      weightMemoryBasis:
        selectedVariant.provenance === "official-checkpoint"
          ? "sourced"
          : "estimated",
      kvCacheBytes: kv.bytes,
      kvCacheBasis: kv.basis,
      kvCacheFormulaNote: kv.note,
      computeBufferBytes,
      runtimeOverheadBytes,
      totalInferenceBytes,
      totalInferenceBasis: kv.bytes === null ? "estimated" : "estimated",
      gpuResidentBytes,
      cpuResidentBytes,
      items,
    },
    capabilities: {
      canDownload,
      canLoad,
      canRunInference,
      canRunAtRequestedContext,
    },
    performance,
    bandwidthEstimate,
    assumptions,
    missingInformation,
  };
}

/**
 * Unified SSOT entry point for evaluating any DiagnosticState into a structured CompatibilityReport.
 */
export function evaluateState(state: DiagnosticState): CompatibilityReport {
  return evaluateHardwareCompatibility(
    state.meta,
    state.workloadFamily,
    state.input,
    state.gated ?? false
  );
}

/**
 * Generates an exact, copy-paste-ready run command synced live to the user's
 * selected backend, checkpoint format, context length, KV precision, batch concurrency,
 * and GPU count. Pure SSOT — zero UI hardcoding.
 */
export function buildSyncedRunCommand(
  meta: Pick<VerifiedModelMetadata, "repoId" | "modelName">,
  compatibility: Pick<
    CompatibilityReport,
    | "backend"
    | "selectedVariant"
    | "contextTokensUsed"
    | "kvPrecisionUsed"
    | "batchSizeUsed"
    | "deviceName"
  > & {
    readonly deviceClass?: DeviceClass;
    readonly installedMemoryBytes?: number;
  }
): string {
  const {
    backend,
    selectedVariant,
    contextTokensUsed,
    kvPrecisionUsed,
    batchSizeUsed,
    deviceName,
  } = compatibility;

  const gpuMatch = /^(\d+)×\s+/.exec(deviceName);
  const gpuCount = gpuMatch ? Math.max(1, Number.parseInt(gpuMatch[1]!, 10)) : 1;

  if (backend === "bitnet.cpp") {
    const installedGiB =
      typeof compatibility.installedMemoryBytes === "number"
        ? Math.round(compatibility.installedMemoryBytes / BYTES_PER_GIB)
        : undefined;
    const kernelRec = getBitNetRecommendedKernel(
      compatibility.deviceClass ?? "cpu_only",
      deviceName,
      installedGiB
    );
    const kernelLower = kernelRec.kernel.toLowerCase();
    return `python run_inference.py -m models/${meta.modelName}/ggml-model-${kernelLower}.gguf -p "Hello!" -n 256 -c ${contextTokensUsed} # kernel: ${kernelRec.kernel}`;
  }

  if (backend === "llama.cpp") {
    const ggufFile =
      selectedVariant?.id.startsWith("gguf-")
        ? selectedVariant.id.slice("gguf-".length)
        : selectedVariant?.id === "theoretical-q8"
          ? `${meta.modelName}-Q8_0.gguf`
          : `${meta.modelName}-Q4_K_M.gguf`;

    const kvFlags =
      kvPrecisionUsed === "q8"
        ? " -ctk q8_0 -ctv q8_0"
        : kvPrecisionUsed === "q4"
          ? " -ctk q4_0 -ctv q4_0"
          : "";
    const parallelFlag = batchSizeUsed > 1 ? ` -np ${batchSizeUsed}` : "";
    const totalCtx = contextTokensUsed * Math.max(1, batchSizeUsed);
    return `llama-server -m ./models/${ggufFile} -c ${totalCtx}${kvFlags}${parallelFlag} --host 127.0.0.1 --port 8080`;
  }

  if (backend === "ollama") {
    const slug = meta.modelName.toLowerCase();
    return `OLLAMA_NUM_PARALLEL=${batchSizeUsed} ollama run hf.co/${meta.repoId} # ctx ${contextTokensUsed} (${slug})`;
  }

  if (backend === "mlx") {
    return `python -m mlx_lm.server --model ${meta.repoId} --host 127.0.0.1 --port 8080`;
  }

  if (backend === "vllm" || backend === "sglang") {
    const tpFlag = gpuCount > 1 ? ` --tensor-parallel-size ${gpuCount}` : "";
    const kvFlag =
      kvPrecisionUsed !== "fp16" ? " --kv-cache-dtype fp8" : "";
    const seqFlag = batchSizeUsed > 1 ? ` --max-num-seqs ${batchSizeUsed}` : "";
    const quantFlag =
      selectedVariant?.id === "theoretical-q4"
        ? " --quantization bitsandbytes"
        : "";
    if (backend === "sglang") {
      return `python -m sglang.launch_server --model-path ${meta.repoId} --context-length ${contextTokensUsed}${tpFlag}${kvFlag} --port 8080`;
    }
    return `vllm serve ${meta.repoId} --max-model-len ${contextTokensUsed}${tpFlag}${kvFlag}${seqFlag}${quantFlag} --port 8080`;
  }

  if (backend === "faster-whisper") {
    return `python -c "from faster_whisper import WhisperModel; m = WhisperModel('${meta.repoId}'); print(list(m.transcribe('audio.mp3')[0]))"`;
  }

  if (backend === "sentence-transformers") {
    return `python -c "from sentence_transformers import SentenceTransformer; m = SentenceTransformer('${meta.repoId}'); print(m.encode(['hello']).shape)"`;
  }

  if (backend === "diffusers") {
    return `python -c "from diffusers import DiffusionPipeline; pipe = DiffusionPipeline.from_pretrained('${meta.repoId}'); pipe('a mountain sunrise').images[0].save('out.png')"`;
  }

  return `python -c "from transformers import pipeline; p = pipeline(model='${meta.repoId}'); print(p('Hello!'))"`;
}

function formatDurationShort(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return "<1s";
  if (seconds < 60) return `~${Math.max(1, Math.round(seconds))}s`;
  const mins = Math.round(seconds / 60);
  if (mins < 60) return `~${mins} min`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `~${hrs}h ${remMins}m` : `~${hrs}h`;
}

/**
 * Computes realistic wall-clock download times from checkpoint byte size
 * at 100 Mbps (home broadband) and 1 Gbps (fiber/datacenter) assuming ~85% TCP goodput.
 */
export function estimateDownloadTimes(bytes: number): {
  readonly at100Mbps: string;
  readonly at1Gbps: string;
  readonly summary: string;
} {
  const bits = Math.max(0, bytes) * 8;
  const sec100 = bits / (100_000_000 * 0.85);
  const sec1000 = bits / (1_000_000_000 * 0.85);
  const at100Mbps = formatDurationShort(sec100);
  const at1Gbps = formatDurationShort(sec1000);
  return {
    at100Mbps,
    at1Gbps,
    summary: `${at100Mbps} @ 100 Mbps · ${at1Gbps} @ 1 Gbps`,
  };
}

/**
 * Returns ballpark on-demand cloud GPU hourly & 24/7 monthly burn rate for Cloud GPU presets.
 */
export function estimateCloudGpuCost(
  devicePresetId: string,
  gpuCount: number = 1
): {
  readonly hourlyUsd: number;
  readonly monthly24x7Usd: number;
  readonly label: string;
} | null {
  const preset = findDevicePreset(devicePresetId);
  if (!preset || preset.cloudHourlyUsd === undefined) return null;

  const count = Math.max(1, gpuCount);
  if (preset.cloudHourlyUsd === 0) {
    return {
      hourlyUsd: 0,
      monthly24x7Usd: 0,
      label: "$0/hr (Colab Free Tier)",
    };
  }

  const hourlyUsd = Math.round(preset.cloudHourlyUsd * count * 100) / 100;
  const monthly24x7Usd = Math.round(hourlyUsd * 730);
  const hrText = `$${hourlyUsd.toFixed(2).replace(/\.00$/, "")}/hr`;
  const moText = `$${monthly24x7Usd.toLocaleString("en-US")}/mo`;
  return {
    hourlyUsd,
    monthly24x7Usd,
    label: `~${hrText} · ~${moText} 24/7`,
  };
}

/**
 * Generates a copy-pasteable GitHub README Markdown compatibility badge linking
 * directly back to the model's MODELXRAY report page.
 */
export function buildReadmeCompatibilityBadge(
  meta: Pick<VerifiedModelMetadata, "repoId">,
  compatibility: Pick<
    CompatibilityReport,
    "memory" | "selectedVariant" | "deviceClass" | "backend" | "diagnosticStatus"
  >,
  siteOrigin: string = "https://modelxray.com"
): string {
  const memText =
    compatibility.memory.totalInferenceBytes !== null
      ? formatGiB(compatibility.memory.totalInferenceBytes)
      : "Specs";
  const formatText = compatibility.selectedVariant
    ? getVariantDisplayLabel(
      compatibility.selectedVariant,
      compatibility.deviceClass,
      compatibility.backend
    )
    : compatibility.backend;

  const message = `${memText} (${formatText})`;
  const encodedMsg = encodeURIComponent(
    message.replaceAll("-", "--").replaceAll("_", "__")
  );
  const color =
    compatibility.diagnosticStatus === "COMPATIBLE"
      ? "10b981"
      : compatibility.diagnosticStatus === "INSUFFICIENT_MEMORY"
        ? "ef4444"
        : "f59e0b";

  const encodedRepo = meta.repoId
    .split("/")
    .map((p) => encodeURIComponent(p))
    .join("/");
  const reportUrl = `${siteOrigin.replace(/\/+$/, "")}/models/${encodedRepo}`;
  const badgeUrl = `https://img.shields.io/badge/MODELXRAY-${encodedMsg}-${color}?style=flat-square`;

  return `[![MODELXRAY: ${message}](${badgeUrl})](${reportUrl})`;
}
