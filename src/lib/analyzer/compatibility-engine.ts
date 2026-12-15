import {
  bucketTensorsByStructure,
  calculateComputeBufferBytes,
  calculateCpuPrefillWarning,
  calculateDecodeSpeedRange,
  calculateDispatchedKvAndState,
  classifyCanonicalHeadroom,
  computeCanonicalOsReserveGiB,
  deriveStructuralBucketsFromMetadata,
  estimateCanonicalDownloadTimes,
  evaluateHardwareCapabilityGate,
  extractLayerArchitectureDispatch,
  getDefaultEnvironmentForPreset,
  getKvPrecisionLabel,
  isMobilePresetId as canonicalIsMobilePresetId,
  resolvePresetBandwidthBounds,
  resolveTextConfigLayer,
  solveMaxSafeContextTokens,
  supportsVerifiedAwqGptq,
  type AuditFormulaRow,
  type AuditProvenanceRecord,
  type CanonicalDevicePreset,
  type ConfidenceTag,
  type CpuPrefillWarning,
  type DecodeSpeedRange,
  type HardwareCapabilityWarning,
  type HeadroomAssessment,
  type KvQuantizationMode,
  type LayerArchitectureDispatch,
  type MaxContextAuditBreakdown,
  type StructuralWeightBuckets,
} from "@/core/sizing-engine";
import {
  findDevicePreset,
  type InferenceBackendId,
  type RealDevicePreset,
} from "./hardware-catalog";
import { classifyWorkloadFamily } from "./hardware-engine";
import type { HfBinaryInspection } from "./hf-client";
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
  formatMemoryAuto,
  gibToBytes,
} from "./units";

export type ReserveMode = "desktop" | "headless";
export type KvCachePrecision = KvQuantizationMode;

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
  | "COMPATIBLE_WITH_CAVEATS"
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
  /** Advice used when even the smallest supported quant exceeds memory (NEVER suggests quantization). */
  readonly noFittingQuantAdvice: string;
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
    noFittingQuantAdvice:
      "Consider a smaller model or a system with more System RAM.",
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
      "Consider a smaller model, a quantized checkpoint, or more Unified Memory.",
    noFittingQuantAdvice:
      "Consider a smaller model or a machine with more Unified Memory.",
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
    noFittingQuantAdvice:
      "Consider a smaller model or a larger GPU / multi-GPU setup (more VRAM).",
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
    noFittingQuantAdvice:
      "Consider a smaller model or running on a desktop/remote server.",
  },
};

export function isMobilePresetId(presetId: string | null | undefined): boolean {
  return canonicalIsMobilePresetId(presetId);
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
      reason:
        "ARM / Apple Silicon lookup-table kernel (TL1) optimized for NEON SIMD.",
    };
  }
  if (typeof installedMemoryGiB === "number" && installedMemoryGiB <= 8) {
    return {
      kernel: "TL2",
      reason:
        "Maximum-compression lookup-table kernel (TL2) for tight RAM budgets (<= 8 GiB).",
    };
  }
  return {
    kernel: "I2_S",
    reason:
      "Multi-core x86-64 2-bit packed + scale kernel (I2_S) optimized for AVX2/AVX-512.",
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
 * Guarantees GPU-only formats (FP8, AWQ, GPTQ) NEVER leak onto `cpu_only`, `mobile_arm`,
 * or architectures lacking verified AWQ/GPTQ kernels (e.g. DeltaNet/SSM/Engram hybrids).
 */
export function getVariantDisplayLabel(
  variant: Pick<QuantizationVariant, "id" | "label" | "precisionFormat">,
  deviceClass: DeviceClass,
  backend: InferenceBackendId,
  supportsAwqGptq: boolean = true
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
    if (
      supportsAwqGptq &&
      supported.includes("AWQ") &&
      !supported.includes("Q4_K_M")
    ) {
      return "4-bit (AWQ / GPTQ)";
    }
    if (supported.includes("Q4_K_M")) return "4-bit (Q4_K_M)";
    return "4-bit (Q4_K_M / GGUF)";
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
    .filter(
      (t) =>
        t.length > 0 &&
        t !== "—" &&
        t !== "-" &&
        t.toLowerCase() !== "unknown"
    );

  if (cleanTokens.length === 0) return null;
  const joined = cleanTokens.join(", ");
  const cleanSuffix = suffix?.trim();
  return cleanSuffix
    ? `Detected: ${joined} — ${cleanSuffix}`
    : `Detected: ${joined}`;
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
  /** KV-cache quantization precision: fp16 (2.0B), q8 (34/32 B), q4 (18/32 B), or nvfp4 (~0.55B). */
  readonly kvPrecision?: KvCachePrecision;
  /** Target inference batch size (default 1). */
  readonly batchSize?: number;
  /** Selected inference backend (defaults to device's primary backend). */
  readonly backend?: InferenceBackendId;
  /** Selected quantization variant ID (defaults to first official checkpoint or best fitting). */
  readonly variantId?: string;
  /** Power-user override for macOS Metal / Unified APU wired memory limit (~88-90% ceiling). */
  readonly unlockWiredLimit?: boolean;
  /** OS/driver reserve assumption: defaults to preset.defaultEnvironment ("headless" on cloud GPUs). */
  readonly reserveMode?: ReserveMode;
  /** Offload Engram / N-gram lookup tables to Host RAM / NVMe SSD instead of GPU VRAM. */
  readonly offloadLookupTables?: boolean;
  /** llama.cpp `--swa-full` override (disables sliding-window KV cell capping). */
  readonly swaFull?: boolean;
  /** Optional operating system family (detected or user-overridden). */
  readonly osFamily?: ClientOsFamily;
}

export interface MemoryBreakdownItem {
  readonly label: string;
  readonly bytes: number | null;
  readonly basis: DataBasis;
  readonly confidence: ConfidenceTag;
  readonly detail: string;
}

export interface MemoryCalculationResult {
  readonly checkpointStorageBytes: number | null;
  readonly checkpointStorageBasis: DataBasis;
  /** Exact weight memory resident on primary accelerator (equals Measured bytes for official checkpoints). */
  readonly weightMemoryBytes: number | null;
  readonly weightMemoryBasis: DataBasis;
  readonly residentBackboneBytes: number | null;
  readonly offloadableTableBytes: number;
  readonly offloadedToHostBytes: number;
  readonly optionalModuleBytes: number;
  /** Growing per-token KV cache bytes (full attn + SWA + MLA). */
  readonly kvCacheBytes: number | null;
  readonly kvCacheBasis: DataBasis;
  readonly kvCacheFormulaNote: string;
  /** Fixed O(1) recurrent state bytes (DeltaNet / Mamba / RWKV), reported separately from KV. */
  readonly recurrentStateBytes: number;
  readonly recurrentStateFormula: string | null;
  readonly computeBufferBytes: number;
  readonly runtimeOverheadBytes: number;
  readonly totalInferenceBytes: number | null;
  readonly totalInferenceBasis: DataBasis;
  readonly gpuResidentBytes: number | null;
  readonly cpuResidentBytes: number | null;
  readonly maxContextAudit: MaxContextAuditBreakdown | null;
  readonly items: readonly MemoryBreakdownItem[];
}

export interface OperationalCapabilities {
  readonly canDownload: boolean;
  readonly canLoad: boolean;
  readonly canRunInference: boolean;
  readonly canRunAtRequestedContext: boolean;
  /** False when OOM, unsupported backend, or unverified THEORETICAL checkpoint. */
  readonly canCopyRunCmd: boolean;
}

export interface BenchmarkPerformanceResult {
  readonly available: boolean;
  readonly displayText: string;
  readonly provenance: string | null;
}

export interface BandwidthThroughputEstimate extends DecodeSpeedRange {
  /** Midpoint integer retained for backward compatibility; UI/exports display `[tokPerSecMin, tokPerSecMax]`. */
  readonly estimatedTokPerSec: number;
  readonly bandwidthGBps: number;
  readonly efficiencyFactor: number;
}

export interface CompatibilityReport {
  readonly outcome: CompatibilityOutcome;
  readonly outcomeLabel: string;
  /** Structured SSOT diagnostic status enum. */
  readonly diagnosticStatus: DiagnosticStatus;
  /** Classified hardware target for dynamic copy & capability rules. */
  readonly deviceClass: DeviceClass;
  /** Hardware Capability Gate warnings (e.g. Turing BF16 unsupported, FP8/NVFP4 unsupported). */
  readonly capabilityWarnings: readonly HardwareCapabilityWarning[];
  /** CPU Prefill (TTFT) latency warning when CPU-only + ctx >= 2048 + activeParams >= 3B. */
  readonly cpuPrefillWarning: CpuPrefillWarning | null;
  /** Validated atomic recommendations guaranteed to transition directly to COMPATIBLE. */
  readonly recommendations: readonly AtomicRecommendation[];
  /** Proactive runtime warning when current backend is non-optimal for deviceClass. */
  readonly backendGuardrail: BackendGuardrailWarning | null;
  readonly headline: string;
  readonly explanation: string;
  readonly deviceName: string;
  readonly platformId: HardwareTierId;
  readonly deviceBandwidthGBps: number | null;
  readonly deviceBandwidthRangeGBps: readonly [number, number] | null;
  readonly deviceMemoryType: string;
  readonly deviceFormFactorTag: string | null;
  readonly backend: InferenceBackendId;
  readonly backendSupported: boolean;
  readonly backendNote: string | null;
  readonly selectedVariant: QuantizationVariant | null;
  readonly offloadLookupTablesActive: boolean;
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
  readonly headroomAssessment?: HeadroomAssessment | null;
  readonly memory: MemoryCalculationResult;
  readonly capabilities: OperationalCapabilities;
  readonly performance: BenchmarkPerformanceResult;
  readonly bandwidthEstimate: BandwidthThroughputEstimate | null;
  /** Full deterministic Audit Math & Provenance shield record. */
  readonly audit: AuditProvenanceRecord;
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
  nativeBytesPerParam: number;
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
      nativeBytesPerParam: isNvfp4 ? 0.55 : isFp8 ? 1.0 : 0.6,
    };
  }

  if (
    /gguf/i.test(repoId) ||
    (metadata.tags ?? []).some((t) => t.toLowerCase() === "gguf")
  ) {
    return {
      formatLabel: "GGUF",
      isPreQuantized: true,
      isNvfp4: false,
      isFp8: false,
      isGgufRepo: true,
      nativeBytesPerParam: 0.61,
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
        nativeBytesPerParam: 1.0,
      };
    }
    if (hasF8 && !dtypeKeys.includes("BF16")) {
      return {
        formatLabel: "FP8",
        isPreQuantized: true,
        isNvfp4: false,
        isFp8: true,
        isGgufRepo: false,
        nativeBytesPerParam: 1.0,
      };
    }
    if (dtypeKeys.includes("BF16")) {
      return {
        formatLabel: "BF16 (16-bit)",
        isPreQuantized: false,
        isNvfp4: false,
        isFp8: false,
        isGgufRepo: false,
        nativeBytesPerParam: 2.0,
      };
    }
    if (dtypeKeys.includes("F16")) {
      return {
        formatLabel: "FP16 (16-bit)",
        isPreQuantized: false,
        isNvfp4: false,
        isFp8: false,
        isGgufRepo: false,
        nativeBytesPerParam: 2.0,
      };
    }
    if (dtypeKeys.includes("F32")) {
      return {
        formatLabel: "FP32 (32-bit)",
        isPreQuantized: false,
        isNvfp4: false,
        isFp8: false,
        isGgufRepo: false,
        nativeBytesPerParam: 4.0,
      };
    }
  }

  return {
    formatLabel: null,
    isPreQuantized: false,
    isNvfp4: false,
    isFp8: false,
    isGgufRepo: false,
    nativeBytesPerParam: 2.0,
  };
}

/**
 * Extracts verified, provenance-tracked architectural and checkpoint metadata from
 * authoritative Hugging Face Hub API + config.json + binary safetensors/GGUF headers.
 * Zero hidden weight inflation: `weightMemoryBytes === Measured` bytes on official checkpoints.
 */
export function extractVerifiedModelMetadata(
  repoId: string,
  metadata: HfModelApiResponse,
  config: HfConfigJson | null,
  binaryInspection?: HfBinaryInspection
): VerifiedModelMetadata {
  const sources: string[] = ["Official Hugging Face Model API"];
  const missingFields: string[] = [];

  if (config) sources.push("Official config.json");
  else missingFields.push("config.json not published in repository");

  if (metadata.safetensors?.total) {
    sources.push("Official safetensors tensor index");
  }
  if ((metadata.siblings?.length ?? 0) > 0) {
    sources.push("Actual weight file blobs");
  }
  const headerInspectionStatus =
    binaryInspection?.headerInspectionStatus ?? "not-attempted";
  const headerInspectionReason = binaryInspection?.headerInspectionReason ?? null;

  if (binaryInspection && binaryInspection.inspectedBinaryFiles > 0) {
    sources.push(
      `Binary header inspection (${binaryInspection.inspectedBinaryFiles} file${binaryInspection.inspectedBinaryFiles === 1 ? "" : "s"} via HTTP Range${headerInspectionStatus === "partial" ? " — partial" : ""})`
    );
  }
  if (headerInspectionReason) {
    missingFields.push(headerInspectionReason);
  }

  const { primaryBytes: blobPrimaryBytes, primaryShardCount, auxiliaryBytes, ggufFiles } =
    sumPrimaryCheckpointWeights(metadata);

  const nativeInfo = describeNativeWeightFormat(repoId, metadata, config);

  // Structural Weight Bucketing: prefer real parsed safetensors headers over blob fallback
  let weightBuckets: StructuralWeightBuckets;
  let primaryBytes = blobPrimaryBytes;

  if (binaryInspection && binaryInspection.safetensorsTensors.length > 0) {
    weightBuckets = bucketTensorsByStructure(
      binaryInspection.safetensorsTensors,
      "safetensors-header",
      auxiliaryBytes
    );
    if (weightBuckets.totalPrimaryMeasuredBytes > 0) {
      primaryBytes = weightBuckets.totalPrimaryMeasuredBytes;
    }
  } else {
    weightBuckets = deriveStructuralBucketsFromMetadata({
      primaryWeightBytes: blobPrimaryBytes,
      auxiliaryWeightBytes: auxiliaryBytes,
      config: config as Record<string, unknown> | null,
      siblingFiles: metadata.siblings,
      nativeBytesPerParam: nativeInfo.nativeBytesPerParam,
    });
  }

  const totalParameters =
    typeof metadata.safetensors?.total === "number" &&
      metadata.safetensors.total > 0
      ? metadata.safetensors.total
      : null;

  if (
    totalParameters === null &&
    primaryBytes === null &&
    ggufFiles.length === 0
  ) {
    missingFields.push(
      "Total parameter count and weight file sizes are unavailable"
    );
  }

  // Prefer nested `text_config` / `language_config` (VLMs like Qwen3.5, Qwen4, Gemma 3, InternVL)
  // BEFORE falling back to top-level keys.
  const { primary: txtCfg, fallback: rootCfg } = resolveTextConfigLayer(config);
  const pickPosNum = (...vals: unknown[]): number | null => {
    for (const v of vals) {
      if (typeof v === "number" && Number.isFinite(v) && v > 0) return v;
    }
    return null;
  };
  const numLayers = pickPosNum(
    txtCfg.num_hidden_layers,
    txtCfg.n_layer,
    rootCfg.num_hidden_layers,
    rootCfg.n_layer
  );
  const hiddenSize = pickPosNum(
    txtCfg.hidden_size,
    txtCfg.d_model,
    rootCfg.hidden_size,
    rootCfg.d_model
  );
  const numAttentionHeads = pickPosNum(
    txtCfg.num_attention_heads,
    rootCfg.num_attention_heads
  );
  const numKeyValueHeads =
    pickPosNum(txtCfg.num_key_value_heads, rootCfg.num_key_value_heads) ??
    numAttentionHeads;
  const headDim =
    pickPosNum(txtCfg.head_dim, rootCfg.head_dim) ??
    (hiddenSize && numAttentionHeads
      ? Math.floor(hiddenSize / numAttentionHeads)
      : null);

  const architectureName =
    config?.architectures?.[0] ?? metadata.config?.architectures?.[0] ?? null;
  const modelType =
    (typeof txtCfg.model_type === "string" ? txtCfg.model_type : null) ??
    config?.model_type ??
    metadata.config?.model_type ??
    null;

  const layerDispatch = extractLayerArchitectureDispatch(
    config,
    architectureName,
    repoId
  );

  const slidingWindowSize = layerDispatch.slidingWindowSize;
  const localLayerCount =
    layerDispatch.slidingWindowLayers > 0
      ? layerDispatch.slidingWindowLayers
      : null;
  const loopPasses = layerDispatch.loopPasses;
  const loopCoreLayers = layerDispatch.loopCoreLayers;

  const totalExperts = pickPosNum(
    txtCfg.n_routed_experts,
    txtCfg.num_local_experts,
    txtCfg.num_experts,
    rootCfg.n_routed_experts,
    rootCfg.num_local_experts,
    rootCfg.num_experts
  );
  const activeExperts = pickPosNum(
    txtCfg.num_experts_per_tok,
    rootCfg.num_experts_per_tok
  );

  const maxContextTokens = pickPosNum(
    txtCfg.max_position_embeddings,
    txtCfg.model_max_length,
    txtCfg.seq_length,
    txtCfg.max_seq_len,
    txtCfg.n_positions,
    rootCfg.max_position_embeddings,
    rootCfg.model_max_length,
    rootCfg.seq_length,
    rootCfg.max_seq_len,
    rootCfg.n_positions
  );

  const workloadFamily = classifyWorkloadFamily(metadata, config);

  let architectureClass: VerifiedModelMetadata["architectureClass"] = "Unknown";
  if (
    (totalExperts && totalExperts > 1) ||
    /(?:^|[-_.\s])A\d+(?:\.\d+)?[bB](?:$|[-_.\s])/.test(repoId)
  ) {
    architectureClass = "MoE";
  } else if (workloadFamily === "embedding" || workloadFamily === "classifier") {
    architectureClass = "Encoder";
  } else if (config?.max_source_positions && config?.max_target_positions) {
    architectureClass = "Encoder-Decoder";
  } else if (architectureName || numLayers) {
    architectureClass = "Dense";
  }

  let activeParameters: number | null = null;
  const activeTagMatch = repoId.match(
    /(?:^|[-_.\s])A(\d+(?:\.\d+)?)\s*([bB])(?:$|[-_.\s])/
  );
  if (activeTagMatch?.[1]) {
    const parsedB = Number.parseFloat(activeTagMatch[1]);
    if (
      Number.isFinite(parsedB) &&
      parsedB > 0 &&
      (totalParameters === null || parsedB * 1e9 < totalParameters)
    ) {
      activeParameters = Math.round(parsedB * 1e9);
    }
  }
  if (activeParameters === null && totalParameters !== null) {
    if (
      totalExperts &&
      activeExperts &&
      totalExperts > 1 &&
      activeExperts < totalExperts
    ) {
      const ratio = 0.12 + 0.88 * (activeExperts / totalExperts);
      activeParameters = Math.round(totalParameters * ratio);
    } else if (architectureClass !== "Unknown") {
      activeParameters = totalParameters;
    }
  }

  const archLower = (architectureName ?? "").toLowerCase();
  const repoLower = repoId.toLowerCase();
  const tagsLower = (metadata.tags ?? []).map((t) => t.toLowerCase());
  const libLower = (metadata.library_name ?? "").toLowerCase();
  const modelTypeLower = (modelType ?? "").toLowerCase();

  const quantMethodLower = (
    config?.quantization_config?.quant_method ?? ""
  ).toLowerCase();
  const isNative1Bit =
    /bitnet|b1\.58|1\.58-?bit|ternary/i.test(
      `${repoLower} ${archLower} ${modelTypeLower}`
    ) || /bitnet/i.test(quantMethodLower);

  const ssmStateSize = layerDispatch.mambaStateSize;
  const ssmConvKernel = layerDispatch.linearConvKernel;
  const ssmExpand = layerDispatch.mambaExpand;

  const attnCount =
    layerDispatch.fullAttentionLayers +
    layerDispatch.slidingWindowLayers +
    layerDispatch.mlaLayers;
  const linCount = layerDispatch.linearRecurrentLayers;

  const isHybridSsm = !isNative1Bit && linCount > 0 && attnCount > 0;
  const isPureSsm = !isNative1Bit && linCount > 0 && attnCount === 0;

  const ssmLayers = linCount > 0 ? linCount : null;
  const attentionLayers = linCount > 0 ? attnCount : null;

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
  } else if (isHybridSsm) {
    paradigm = "hybrid-ssm";
    const totalHybrid = linCount + attnCount;
    const ssmPct =
      totalHybrid > 0 ? Math.round((linCount / totalHybrid) * 100) : 0;
    const isDeltaNet = layerDispatch.linearSubtype === "gated-deltanet";
    paradigmLabel = isDeltaNet
      ? "Hybrid DeltaNet + Attention"
      : "Hybrid SSM + Attention";
    paradigmNote = isDeltaNet
      ? `${linCount} Gated DeltaNet linear layers + ${attnCount} Attention layers (${ssmPct}% linear O(1) state) — KV cache scales only across the ${attnCount} attention layers.`
      : `${linCount} Mamba SSM layers + ${attnCount} Attention layers (${ssmPct}% SSM) — KV cache scales only across the ${attnCount} attention layers.`;
  }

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

  const supportsAwqGptq = supportsVerifiedAwqGptq({
    dispatch: layerDispatch,
    hasOffloadableTables: weightBuckets.offloadableTableBytes > 0,
    isNative1Bit,
    architectureName,
    modelType,
    repoId,
  });

  const variants: QuantizationVariant[] = [];

  // 1. Official GGUF files (exact on-disk bytes, real mixed-quant distribution when parsed!)
  if (ggufFiles.length > 0) {
    const sortedGguf = [...ggufFiles].sort((a, b) => a.bytes - b.bytes);
    for (const file of sortedGguf.slice(0, 8)) {
      const quantMatch = file.filename.match(
        /(Q[2-8]_[A-Z0-9_]+|F16|BF16|IQ[1-4]_[A-Z0-9_]+|TQ[12]_[0-9]+|I2_S|TL1|TL2)/i
      );
      const quantLabel = quantMatch?.[1]?.toUpperCase() ?? "GGUF";
      const isBitNetGguf =
        isNative1Bit || /i2_s|tl1|tl2|tq[12]_/i.test(file.filename);
      const parsedGguf = binaryInspection?.ggufHeaders[file.filename];
      const distSummary =
        parsedGguf && parsedGguf.quantDistribution.length > 0
          ? ` Mixed tensors: ${parsedGguf.quantDistribution
            .slice(0, 3)
            .map((d) => `${d.ggmlType} (${formatMemoryAuto(d.bytes)})`)
            .join(", ")}.`
          : "";

      variants.push({
        id: `gguf-${file.filename}`,
        label: `Official ${quantLabel} (${file.filename})`,
        precisionFormat: isBitNetGguf ? `1.58-bit (${quantLabel})` : quantLabel,
        provenance: "official-checkpoint",
        provenanceLabel: "MEASURED · Official GGUF in repository",
        isTheoretical: false,
        checkpointBytes: file.bytes,
        // ZERO secret weight inflation: Weights === exact Measured bytes!
        weightMemoryBytes: file.bytes,
        quantizationOverheadBytes: 0,
        ggufQuantDistribution: parsedGguf?.quantDistribution,
        bitsPerWeight: parsedGguf?.effectiveBitsPerWeight ?? null,
        sourceRepoId: repoId,
        supportedBackends: isBitNetGguf
          ? ["bitnet.cpp"]
          : ["llama.cpp", "ollama"],
        requiresNvfp4OrDequant: false,
        note: isBitNetGguf
          ? `Measured ${formatGiB(file.bytes)} BitNet ternary GGUF (${formatGBDecimal(file.bytes)}) — requires bitnet.cpp (not compatible with LM Studio / Ollama / standard llama.cpp).`
          : `Measured ${formatGiB(file.bytes)} GGUF file (${formatGBDecimal(file.bytes)}).${distSummary}`,
      });
    }
  }

  // 2. Verified Published GGUF Counterpart Repos (official publisher, unsloth, bartowski)
  if (binaryInspection?.verifiedCommunityGgufRepos) {
    for (const commRepo of binaryInspection.verifiedCommunityGgufRepos) {
      for (const file of commRepo.files.slice(0, 4)) {
        const quantLabel = file.quantTag.toUpperCase();
        const parsedGguf = commRepo.ggufHeaders?.[file.filename];
        const distSummary =
          parsedGguf && parsedGguf.quantDistribution.length > 0
            ? ` Mixed tensors: ${parsedGguf.quantDistribution
                .slice(0, 3)
                .map((d) => `${d.ggmlType} (${formatMemoryAuto(d.bytes)})`)
                .join(", ")}.`
            : "";
        variants.push({
          id: `community-gguf-${commRepo.repoId}-${quantLabel}`,
          label: commRepo.isOfficialPublisher
            ? `Official ${quantLabel} (${commRepo.repoId})`
            : `${quantLabel} (${commRepo.repoId})`,
          precisionFormat: quantLabel,
          provenance: commRepo.isOfficialPublisher
            ? "official-checkpoint"
            : "third-party-quant",
          provenanceLabel: commRepo.isOfficialPublisher
            ? `MEASURED · Official GGUF (${commRepo.repoId})`
            : `MEASURED · Verified community GGUF (${commRepo.repoId})`,
          isTheoretical: false,
          checkpointBytes: file.bytes,
          weightMemoryBytes: file.bytes,
          quantizationOverheadBytes: 0,
          ggufQuantDistribution: parsedGguf?.quantDistribution,
          bitsPerWeight: parsedGguf?.effectiveBitsPerWeight ?? null,
          sourceRepoId: commRepo.repoId,
          supportedBackends: ["llama.cpp", "ollama"],
          requiresNvfp4OrDequant: false,
          note: `Measured ${formatGiB(file.bytes)} (${formatGBDecimal(file.bytes)}) verified GGUF from ${commRepo.repoId}.${distSummary}`,
        });
      }
    }
  }

  // 3. Official Safetensors / PyTorch Checkpoint (EXACT measured bytes — zero hidden padding!)
  if (primaryBytes !== null) {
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

    const bucketDetail =
      weightBuckets.offloadableTableBytes > 0
        ? ` (${formatGiB(weightBuckets.residentBackboneBytes)} backbone + ${formatGiB(weightBuckets.offloadableTableBytes)} offloadable lookup table)`
        : "";

    variants.push({
      id: "official-primary",
      label: isNative1Bit
        ? "Official 1.58-bit Ternary (W1.58A8)"
        : `Official ${nativeInfo.formatLabel ?? "Published Checkpoint"}`,
      precisionFormat: isNative1Bit
        ? "1.58-bit (W1.58A8)"
        : nativeInfo.formatLabel ?? "Native",
      provenance: "official-checkpoint",
      provenanceLabel:
        headerInspectionStatus === "failed" || headerInspectionStatus === "partial"
          ? "ESTIMATED_FALLBACK · Header Range parse incomplete (blob size fallback)"
          : "MEASURED · Official checkpoint in repository",
      isTheoretical: false,
      checkpointBytes: primaryBytes,
      // ZERO secret weight inflation: Weights === exact Measured disk tensor bytes!
      weightMemoryBytes: primaryBytes,
      quantizationOverheadBytes: 0,
      offloadableTableBytes: weightBuckets.offloadableTableBytes,
      sourceRepoId: repoId,
      supportedBackends: backends,
      requiresNvfp4OrDequant: nativeInfo.isNvfp4,
      note: `Measured ${formatGiB(primaryBytes)} (${formatGBDecimal(primaryBytes)})${bucketDetail} across ${primaryShardCount} shard${primaryShardCount === 1 ? "" : "s"}${weightBuckets.optionalModuleBytes > 0
          ? ` (+ ${formatGiB(weightBuckets.optionalModuleBytes)} optional module)`
          : ""
        }.`,
    });
  }

  // 4. Theoretical Quantization Estimates (ONLY for uncompressed LLMs when real quant isn't already published)
  // Realistic block-quant overhead: Q8_0 = 8.5 bpw (1.0625 B/param); Q4_K_M = 4.85 bpw (0.60625 B/param).
  const hasRealQ8 = variants.some(
    (v) => !v.isTheoretical && /Q8_0/i.test(v.precisionFormat)
  );
  const hasRealQ4 = variants.some(
    (v) => !v.isTheoretical && /Q4_K_M/i.test(v.precisionFormat)
  );

  if (
    workloadFamily === "llm" &&
    !nativeInfo.isPreQuantized &&
    !isNative1Bit &&
    !isCustomVisionOrEncoderDecoder &&
    !isMlxRepo &&
    totalParameters !== null &&
    totalParameters >= 500_000_000
  ) {
    const offloadRatio =
      primaryBytes !== null &&
        primaryBytes > 0 &&
        weightBuckets.offloadableTableBytes > 0
        ? weightBuckets.offloadableTableBytes / primaryBytes
        : 0;

    if (!hasRealQ8) {
      // Q8_0: 8.5 bits per weight = 1.0625 B/param (34 bytes per 32 weights)
      const q8Raw = Math.round(totalParameters * 1.0);
      const q8Meta = Math.round(totalParameters * 0.0625);
      const q8Total = q8Raw + q8Meta;
      const q8Backends: InferenceBackendId[] = supportsAwqGptq
        ? ["llama.cpp", "ollama", "mlx", "vllm", "sglang"]
        : ["llama.cpp", "ollama", "mlx"];

      variants.push({
        id: "theoretical-q8",
        label: "8-bit Quantized (Q8_0)",
        precisionFormat: "Q8_0 (8.5 bpw)",
        provenance: "theoretical-estimate",
        provenanceLabel: "THEORETICAL (Unverified — Not Published)",
        isTheoretical: true,
        checkpointBytes: null,
        weightMemoryBytes: q8Total,
        quantizationOverheadBytes: q8Meta,
        offloadableTableBytes: Math.round(q8Total * offloadRatio),
        bitsPerWeight: 8.5,
        supportedBackends: q8Backends,
        requiresNvfp4OrDequant: false,
        note: "THEORETICAL (Unverified — Not Published): estimated at 8.5 bpw (1.0625 B/param incl. Q8_0 block scales). Requires a verified community or local conversion.",
      });
    }

    if (!hasRealQ4) {
      // Q4_K_M: 4.85 bits per weight = 0.60625 B/param (realistic mixed Q4_K/Q6_K super-block overhead)
      const q4Raw = Math.round(totalParameters * 0.5);
      const q4Meta = Math.round(totalParameters * 0.10625);
      const q4Total = q4Raw + q4Meta;
      const q4Backends: InferenceBackendId[] = supportsAwqGptq
        ? ["llama.cpp", "ollama", "mlx", "vllm"]
        : ["llama.cpp", "ollama", "mlx"];

      variants.push({
        id: "theoretical-q4",
        label: "4-bit Quantized (Q4_K_M)",
        precisionFormat: "Q4_K_M (~4.85 bpw)",
        provenance: "theoretical-estimate",
        provenanceLabel: "THEORETICAL (Unverified — Not Published)",
        isTheoretical: true,
        checkpointBytes: null,
        weightMemoryBytes: q4Total,
        quantizationOverheadBytes: q4Meta,
        offloadableTableBytes: Math.round(q4Total * offloadRatio),
        bitsPerWeight: 4.85,
        supportedBackends: q4Backends,
        requiresNvfp4OrDequant: false,
        note: "THEORETICAL (Unverified — Not Published): estimated at ~4.85 bpw (0.606 B/param incl. Q4_K_M super-block scales & mixed-quant tensors). Requires a verified community or local conversion.",
      });
    }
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

  const inspectedFileCount =
    (config ? 1 : 0) +
    (binaryInspection?.inspectedBinaryFiles ?? 0) +
    primaryShardCount +
    ggufFiles.length;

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
    modelType,
    layerDispatch,
    weightBuckets,
    inspectedFileCount,
    headerInspectionStatus,
    headerInspectionReason,
    supportsAwqGptq,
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
    auxiliaryWeightBytes: weightBuckets.optionalModuleBytes,
    totalCheckpointBytes:
      primaryBytes !== null
        ? primaryBytes + weightBuckets.optionalModuleBytes
        : null,
    variants,
    missingFields,
  };
}

function buildFallbackLayerDispatch(
  meta: VerifiedModelMetadata
): LayerArchitectureDispatch {
  if (meta.layerDispatch) return meta.layerDispatch;
  const totalLayers = meta.numLayers ?? 0;
  if (meta.paradigm === "pure-ssm") {
    return {
      fullAttentionLayers: 0,
      slidingWindowLayers: 0,
      linearRecurrentLayers: meta.ssmLayers ?? totalLayers,
      mlaLayers: 0,
      totalLayers,
      linearSubtype: "mamba",
      slidingWindowSize: null,
      kvLoraRank: null,
      qkRopeHeadDim: null,
      linearNumKeyHeads: null,
      linearNumValueHeads: null,
      linearKeyHeadDim: null,
      linearValueHeadDim: null,
      linearConvKernel: meta.ssmConvKernel ?? 4,
      mambaExpand: meta.ssmExpand ?? 2,
      mambaStateSize: meta.ssmStateSize ?? 16,
      loopPasses: meta.loopPasses,
      loopCoreLayers: meta.loopCoreLayers,
      rawLayerTypesSummary: `${meta.ssmLayers ?? totalLayers} mamba_ssm`,
    };
  }
  if (
    meta.paradigm === "hybrid-ssm" &&
    typeof meta.attentionLayers === "number" &&
    typeof meta.ssmLayers === "number"
  ) {
    return {
      fullAttentionLayers: meta.attentionLayers,
      slidingWindowLayers: 0,
      linearRecurrentLayers: meta.ssmLayers,
      mlaLayers: 0,
      totalLayers: Math.max(totalLayers, meta.attentionLayers + meta.ssmLayers),
      linearSubtype: "mamba",
      slidingWindowSize: meta.slidingWindowSize,
      kvLoraRank: null,
      qkRopeHeadDim: null,
      linearNumKeyHeads: null,
      linearNumValueHeads: null,
      linearKeyHeadDim: null,
      linearValueHeadDim: null,
      linearConvKernel: meta.ssmConvKernel ?? 4,
      mambaExpand: meta.ssmExpand ?? 2,
      mambaStateSize: meta.ssmStateSize ?? 16,
      loopPasses: meta.loopPasses,
      loopCoreLayers: meta.loopCoreLayers,
      rawLayerTypesSummary: `${meta.attentionLayers} full_attention + ${meta.ssmLayers} mamba_ssm`,
    };
  }
  if (meta.slidingWindowSize !== null && meta.slidingWindowSize > 0 && totalLayers > 0) {
    const swaCount =
      meta.localLayerCount !== null
        ? Math.min(totalLayers, meta.localLayerCount)
        : totalLayers;
    const fullCount = Math.max(0, totalLayers - swaCount);
    return {
      fullAttentionLayers: fullCount,
      slidingWindowLayers: swaCount,
      linearRecurrentLayers: 0,
      mlaLayers: 0,
      totalLayers,
      linearSubtype: null,
      slidingWindowSize: meta.slidingWindowSize,
      kvLoraRank: null,
      qkRopeHeadDim: null,
      linearNumKeyHeads: null,
      linearNumValueHeads: null,
      linearKeyHeadDim: null,
      linearValueHeadDim: null,
      linearConvKernel: null,
      mambaExpand: null,
      mambaStateSize: null,
      loopPasses: meta.loopPasses,
      loopCoreLayers: meta.loopCoreLayers,
      rawLayerTypesSummary:
        fullCount > 0
          ? `${fullCount} full_attention + ${swaCount} sliding_window`
          : `${swaCount} sliding_window`,
    };
  }
  return {
    fullAttentionLayers: totalLayers,
    slidingWindowLayers: 0,
    linearRecurrentLayers: 0,
    mlaLayers: 0,
    totalLayers,
    linearSubtype: null,
    slidingWindowSize: null,
    kvLoraRank: null,
    qkRopeHeadDim: null,
    linearNumKeyHeads: null,
    linearNumValueHeads: null,
    linearKeyHeadDim: null,
    linearValueHeadDim: null,
    linearConvKernel: null,
    mambaExpand: null,
    mambaStateSize: null,
    loopPasses: meta.loopPasses,
    loopCoreLayers: meta.loopCoreLayers,
    rawLayerTypesSummary: totalLayers > 0 ? `${totalLayers} full_attention` : null,
  };
}

/**
 * Architecture-dispatched KV-cache + fixed recurrent state calculation backed by `@/core/sizing-engine`.
 * - `kvCacheBytes`: strictly growing per-token KV cache (full attn + SWA + MLA)
 * - `recurrentStateBytes`: strictly fixed O(1) recurrent state (DeltaNet / Mamba / RWKV)
 * - `bytes`: combined `totalStateBytes` (`kvCacheBytes + recurrentStateBytes`)
 */
export function calculateExactKvCacheBytes(
  meta: VerifiedModelMetadata,
  workloadFamily: WorkloadFamily,
  contextTokens: number,
  batchSize: number = 1,
  kvPrecision: KvCachePrecision = "fp16",
  backend?: InferenceBackendId,
  swaFull: boolean = false
): {
  bytes: number | null;
  kvCacheBytes: number | null;
  recurrentStateBytes: number;
  basis: DataBasis;
  confidence: ConfidenceTag;
  formula: string;
  recurrentStateFormula: string | null;
  note: string;
} {
  const dispatch = buildFallbackLayerDispatch(meta);
  const res = calculateDispatchedKvAndState({
    dispatch,
    workloadFamily,
    numKeyValueHeads: meta.numKeyValueHeads,
    headDim: meta.headDim,
    hiddenSize: meta.hiddenSize,
    contextTokens,
    batchSize,
    kvPrecision,
    backend,
    swaFull,
  });

  const basis: DataBasis = res.totalStateBytes === null ? "unknown" : "sourced";

  return {
    bytes: res.totalStateBytes,
    kvCacheBytes: res.kvCacheBytes,
    recurrentStateBytes: res.recurrentStateBytes,
    basis,
    confidence: res.confidence,
    formula: res.kvFormula,
    recurrentStateFormula: res.recurrentStateFormula,
    note: res.note,
  };
}

/**
 * Computes conservative available memory budget in bytes from canonical hardware rules.
 * Cloud presets (like Google Colab Free T4) default to `"headless"` (~0.5 GiB reserve).
 */
function resolveMemoryBudget(
  preset: CanonicalDevicePreset,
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
  // Default to the canonical preset's environment ("headless" for Colab T4 & cloud GPUs!)
  const reserveMode: ReserveMode =
    input.reserveMode ?? getDefaultEnvironmentForPreset(preset);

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
      note: `Using your measured available ${preset.memoryKind} (${formatGiB(measuredBytes)} of ${formatGiB(installedBytes)} total).`,
    };
  }

  const canUnlockUnified =
    Boolean(input.unlockWiredLimit) &&
    !isMobilePresetId(preset.id) &&
    (input.platformId === "apple-silicon" ||
      preset.memoryKind === "Unified Memory");

  const reserveGiB = computeCanonicalOsReserveGiB({
    presetId: preset.id,
    platformId: input.platformId,
    memoryKind: preset.memoryKind,
    totalInstalledGiB,
    gpuCount,
    reserveMode,
    unlockWiredLimit: canUnlockUnified,
  });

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
        ? `Headless / dedicated reserve active: reserving ~${reserveGiB.toFixed(1)} GiB minimal OS/CUDA context baseline from ${formatGiB(installedBytes)} total ${preset.memoryKind}.`
        : canUnlockUnified
          ? `Raised unified wired-memory ceiling active: reserving ~${reserveGiB.toFixed(1)} GiB for core OS kernel from ${formatGiB(installedBytes)} total ${preset.memoryKind}.`
          : `Conservative desktop estimate reserving ~${reserveGiB.toFixed(1)} GiB for OS/driver overhead from ${formatGiB(installedBytes)} total ${preset.memoryKind}.`,
  };
}

export interface CompatibleBackendsResult {
  readonly compatible: readonly InferenceBackendId[];
  readonly defaultBackend: InferenceBackendId;
  readonly excludedDeviceBackends: readonly {
    readonly backend: InferenceBackendId;
    readonly reason: string;
  }[];
  readonly noSupportedBackendOnDevice: boolean;
}

function getDeviceCapableBackends(
  preset: RealDevicePreset
): readonly InferenceBackendId[] {
  const ordered: InferenceBackendId[] = [...preset.supportedBackends];
  const isMobile = isMobilePresetId(preset.id);

  const addIfMissing = (b: InferenceBackendId) => {
    if (!ordered.includes(b)) ordered.push(b);
  };

  addIfMissing("bitnet.cpp");

  if (!isMobile) {
    addIfMissing("transformers");
    addIfMissing("sentence-transformers");
    addIfMissing("faster-whisper");
    if (preset.platformId !== "standard-pc") {
      addIfMissing("diffusers");
    }
  }

  return ordered;
}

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

  let defaultBackend: InferenceBackendId = compatible[0]!;
  if (meta.isNative1Bit && compatible.includes("bitnet.cpp")) {
    defaultBackend = "bitnet.cpp";
  } else if (
    workloadFamily === "embedding" &&
    compatible.includes("sentence-transformers")
  ) {
    defaultBackend = "sentence-transformers";
  } else if (
    workloadFamily === "diffusion" &&
    compatible.includes("diffusers")
  ) {
    defaultBackend = "diffusers";
  } else if (
    workloadFamily === "audio" &&
    compatible.includes("faster-whisper")
  ) {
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

function buildAuditRecord(params: {
  readonly meta: VerifiedModelMetadata;
  readonly dispatch: LayerArchitectureDispatch;
  readonly formulas: readonly AuditFormulaRow[];
  readonly selectedVariant: QuantizationVariant | null;
  readonly backend: InferenceBackendId;
}): AuditProvenanceRecord {
  const { meta, dispatch, formulas, selectedVariant, backend } = params;
  const buckets = meta.weightBuckets;
  const ggufName =
    selectedVariant?.id.startsWith("gguf-")
      ? selectedVariant.id.slice("gguf-".length)
      : null;

  return {
    repoId: meta.repoId,
    commitSha: meta.revision,
    inspectedFileCount: meta.inspectedFileCount ?? meta.primaryShardCount,
    sources: meta.sources,
    headerInspectionStatus: meta.headerInspectionStatus ?? "not-attempted",
    headerInspectionReason: meta.headerInspectionReason ?? null,
    extractedConfig: {
      architecture: meta.architectureName,
      modelType: meta.modelType ?? null,
      totalLayers: meta.numLayers,
      layerBreakdown:
        dispatch.rawLayerTypesSummary ??
        (meta.numLayers !== null ? `${meta.numLayers} layers` : "Unavailable"),
      numKvHeads: meta.numKeyValueHeads,
      headDim: meta.headDim,
      totalParameters: meta.totalParameters,
      activeParameters: meta.activeParameters,
      maxContextTokens: meta.maxContextTokens,
      residentBackboneBytes:
        buckets?.residentBackboneBytes ?? meta.primaryWeightBytes,
      offloadableTableBytes: buckets?.offloadableTableBytes ?? 0,
      optionalModuleBytes:
        buckets?.optionalModuleBytes ?? meta.auxiliaryWeightBytes,
    },
    formulas,
    verificationCommands: {
      hfMem: `uvx hf-mem ${meta.repoId}`,
      llamaBench:
        ggufName
          ? `llama-bench -m ./models/${ggufName} -p 512 -n 128`
          : backend === "llama.cpp"
            ? `llama-bench -m ./models/${meta.modelName}.gguf -p 512 -n 128`
            : null,
    },
  };
}

/**
 * Full, transparent, deterministic SSOT compatibility engine backed by `@/core/sizing-engine`.
 */
export function evaluateHardwareCompatibility(
  meta: VerifiedModelMetadata,
  workloadFamily: WorkloadFamily,
  input: HardwareCheckInput,
  gated: boolean = false,
  _skipRecommendations: boolean = false
): CompatibilityReport {
  const preset: CanonicalDevicePreset = findDevicePreset(input.devicePresetId) ?? {
    id: input.devicePresetId,
    platformId: input.platformId,
    name: "Custom Hardware",
    detail: "User-specified memory",
    architecture: "unknown",
    totalMemoryBytes: gibToBytes(input.installedMemoryGiB),
    defaultMemoryGiB: input.installedMemoryGiB,
    memoryOptionsGiB: [input.installedMemoryGiB],
    memoryKind:
      input.platformId === "standard-pc"
        ? "System RAM"
        : input.platformId === "apple-silicon"
          ? "Unified Memory"
          : "GPU VRAM",
    memoryKindCode:
      input.platformId === "standard-pc"
        ? "system_ram"
        : input.platformId === "apple-silicon"
          ? "unified"
          : "vram",
    memoryType:
      input.platformId === "standard-pc"
        ? "DDR4 / DDR5"
        : input.platformId === "apple-silicon"
          ? "Unified LPDDR5X"
          : "GDDR6",
    supportedOs:
      input.platformId === "apple-silicon"
        ? ["macos"]
        : input.platformId === "workstation-cloud"
          ? ["linux"]
          : ["windows", "linux"],
    vendorStack:
      input.platformId === "apple-silicon"
        ? "metal"
        : input.platformId === "standard-pc"
          ? "cpu"
          : "cuda",
    bandwidthGBpsMin: null,
    bandwidthGBpsMax: null,
    peakBandwidthGBps: null,
    efficiencyFactorRange:
      input.platformId === "standard-pc" ? [0.45, 0.65] : [0.65, 0.82],
    defaultEnvironment:
      input.platformId === "workstation-cloud" ? "headless" : "desktop",
    capabilities: {
      bf16: input.platformId !== "standard-pc",
      fp8: false,
      nvfp4: false,
      flashAttn: input.platformId !== "standard-pc",
    },
    supportsNativeFp8: false,
    supportsNativeNvfp4: false,
    defaultBackend: input.backend ?? "llama.cpp",
    supportedBackends: [input.backend ?? "llama.cpp"],
    supportsMultiGpu:
      input.platformId !== "standard-pc" && input.platformId !== "apple-silicon",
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
  const resolvedBwBounds = resolvePresetBandwidthBounds(
    preset,
    input.installedMemoryGiB
  );
  const bwMinBase = resolvedBwBounds?.[0] ?? preset.bandwidthGBpsMin;
  const bwMaxBase = resolvedBwBounds?.[1] ?? preset.bandwidthGBpsMax;
  const effectiveBandwidthGBps =
    bwMaxBase !== null
      ? Math.round(bwMaxBase * (gpuCount > 1 ? gpuCount * 0.85 : 1))
      : preset.peakBandwidthGBps !== null
        ? Math.round(preset.peakBandwidthGBps * (gpuCount > 1 ? gpuCount * 0.85 : 1))
        : null;
  const effectiveBandwidthRangeGBps: readonly [number, number] | null =
    bwMinBase !== null && bwMaxBase !== null
      ? [
        Math.round(bwMinBase * (gpuCount > 1 ? gpuCount * 0.85 : 1)),
        Math.round(bwMaxBase * (gpuCount > 1 ? gpuCount * 0.85 : 1)),
      ]
      : null;

  const contextTokens = Math.max(512, input.contextTokens ?? 4096);
  const kvPrecision: KvCachePrecision =
    input.kvPrecision === "q8" ||
      input.kvPrecision === "q4" ||
      input.kvPrecision === "nvfp4"
      ? input.kvPrecision
      : "fp16";
  const batchSize = Math.max(1, input.batchSize ?? 1);
  const swaFull = Boolean(input.swaFull);
  const dispatch = buildFallbackLayerDispatch(meta);
  const supportsAwqGptq = meta.supportsAwqGptq ?? true;

  const budget = resolveMemoryBudget(preset, input);
  const assumptions: string[] = [budget.note];
  const missingInformation: string[] = [...meta.missingFields];

  // Runtime framework context overhead (CUDA/Metal/CPU runtime + alignment workspace)
  const runtimeOverheadBytes =
    input.platformId === "standard-pc"
      ? 384 * BYTES_PER_MIB
      : input.platformId === "apple-silicon"
        ? 512 * BYTES_PER_MIB
        : Math.round(512 * BYTES_PER_MIB * gpuCount);

  const hasGrowingAttention =
    dispatch.fullAttentionLayers > 0 ||
    dispatch.slidingWindowLayers > 0 ||
    dispatch.mlaLayers > 0;

  const computeBuf = calculateComputeBufferBytes({
    workloadFamily,
    hiddenSize: meta.hiddenSize,
    numAttentionHeads: meta.numAttentionHeads,
    isMultimodal: meta.isMultimodal,
    batchSize,
    contextTokens,
    hasGrowingAttention,
  });
  const computeBufferBytes = computeBuf.totalComputeBufferBytes;

  // Select variant: honor explicit choice when valid; else pick highest-fidelity fitting variant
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
      kvPrecision,
      backend,
      swaFull
    );
    const estOverheadWithoutWeights =
      (preKv.bytes ?? 0) + computeBufferBytes + runtimeOverheadBytes;

    const backendMatched = meta.variants.filter((v) =>
      v.supportedBackends.includes(backend)
    );
    const pool = backendMatched.length > 0 ? backendMatched : meta.variants;
    const knownPool = pool.filter((v) => v.weightMemoryBytes !== null);

    if (knownPool.length > 0) {
      const effectiveWeightsFor = (v: QuantizationVariant): number => {
        const w = v.weightMemoryBytes ?? 0;
        const off = v.offloadableTableBytes ?? 0;
        return input.offloadLookupTables && off > 0 ? Math.max(0, w - off) : w;
      };
      const fitting = knownPool.filter(
        (v) =>
          effectiveWeightsFor(v) + estOverheadWithoutWeights <=
          budget.budgetBytes
      );
      if (fitting.length > 0) {
        fitting.sort((a, b) => {
          const aOff = a.provenance === "official-checkpoint" ? 1 : 0;
          const bOff = b.provenance === "official-checkpoint" ? 1 : 0;
          if (aOff !== bOff) return bOff - aOff;
          return effectiveWeightsFor(b) - effectiveWeightsFor(a);
        });
        selectedVariant = fitting[0] ?? null;
      } else {
        knownPool.sort(
          (a, b) => effectiveWeightsFor(a) - effectiveWeightsFor(b)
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
      capabilityWarnings: [],
      cpuPrefillWarning: null,
      recommendations: [],
      backendGuardrail,
      headline: "Cannot verify compatibility: weight size unavailable",
      explanation:
        "This repository does not publish verifiable weight file sizes or parameter counts. We do not guess compatibility without primary model metadata.",
      deviceName: gpuCount > 1 ? `${gpuCount}× ${preset.name}` : preset.name,
      platformId: input.platformId,
      deviceBandwidthGBps: effectiveBandwidthGBps,
      deviceBandwidthRangeGBps: effectiveBandwidthRangeGBps,
      deviceMemoryType: preset.memoryType,
      deviceFormFactorTag: preset.formFactorTag ?? null,
      backend,
      backendSupported: true,
      backendNote: null,
      selectedVariant: null,
      offloadLookupTablesActive: false,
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
        residentBackboneBytes: null,
        offloadableTableBytes: 0,
        offloadedToHostBytes: 0,
        optionalModuleBytes: meta.auxiliaryWeightBytes,
        kvCacheBytes: null,
        kvCacheBasis: "unknown",
        kvCacheFormulaNote: "Insufficient metadata.",
        recurrentStateBytes: 0,
        recurrentStateFormula: null,
        computeBufferBytes: 0,
        runtimeOverheadBytes: 0,
        totalInferenceBytes: null,
        totalInferenceBasis: "unknown",
        gpuResidentBytes: null,
        cpuResidentBytes: null,
        maxContextAudit: null,
        items: [],
      },
      capabilities: {
        canDownload: !gated,
        canLoad: false,
        canRunInference: false,
        canRunAtRequestedContext: false,
        canCopyRunCmd: false,
      },
      performance,
      bandwidthEstimate: null,
      audit: buildAuditRecord({
        meta,
        dispatch,
        formulas: [],
        selectedVariant: null,
        backend,
      }),
      assumptions,
      missingInformation,
    };
  }

  // =========================================================================
  // HARDWARE CAPABILITY GATE (RUNS BEFORE MEMORY FIT)
  // =========================================================================
  const capabilityWarnings = evaluateHardwareCapabilityGate({
    preset,
    precisionFormat: selectedVariant.precisionFormat,
    nativeWeightFormat: meta.nativeWeightFormat,
    isOfficialCheckpoint: selectedVariant.provenance === "official-checkpoint",
    requiresNvfp4OrDequant: selectedVariant.requiresNvfp4OrDequant,
    backend,
  });

  // Backend & Architecture format compatibility check
  let backendSupported = selectedVariant.supportedBackends.includes(backend);
  let backendNote: string | null = null;
  let requiresSoftwareDequant = false;

  const selectedVariantLabel = getVariantDisplayLabel(
    selectedVariant,
    deviceClass,
    backend,
    supportsAwqGptq
  );
  if (selectedVariant.requiresNvfp4OrDequant) {
    if (backend === "llama.cpp" || backend === "mlx") {
      backendSupported = false;
      backendNote = `The official ${selectedVariant.precisionFormat} checkpoint is not natively supported by ${backend} without converting to a GGUF/MLX checkpoint.`;
    } else if (!preset.capabilities.nvfp4) {
      requiresSoftwareDequant = true;
      backendNote = `${preset.name} does not have native Blackwell NVFP4 tensor cores; ${backend} requires software dequantization or an alternative quantized release.`;
    }
  } else if (!backendSupported) {
    backendNote = `${backend} does not directly support the selected "${selectedVariantLabel}" format.`;
  }

  // Structural Weight Bucketing + Optional Engram/N-gram Host RAM/SSD Offload
  const totalVariantWeightBytes = selectedVariant.weightMemoryBytes;
  const variantOffloadableBytes =
    selectedVariant.offloadableTableBytes ??
    (selectedVariant.id === "official-primary"
      ? meta.weightBuckets?.offloadableTableBytes ?? 0
      : 0);
  const residentBackboneBytes = Math.max(
    0,
    totalVariantWeightBytes - variantOffloadableBytes
  );
  const offloadLookupTablesActive =
    Boolean(input.offloadLookupTables) && variantOffloadableBytes > 0;
  const offloadedToHostBytes = offloadLookupTablesActive
    ? variantOffloadableBytes
    : 0;
  const weightBytes = offloadLookupTablesActive
    ? residentBackboneBytes
    : totalVariantWeightBytes;

  const optionalModuleBytes =
    meta.weightBuckets?.optionalModuleBytes ?? meta.auxiliaryWeightBytes;

  const kv = calculateExactKvCacheBytes(
    meta,
    workloadFamily,
    contextTokens,
    batchSize,
    kvPrecision,
    backend,
    swaFull
  );
  if (kv.bytes === null) {
    missingInformation.push(kv.note);
  }

  const totalStateBytesForSum = kv.bytes ?? 0;
  const totalInferenceBytes =
    weightBytes + totalStateBytesForSum + computeBufferBytes + runtimeOverheadBytes;

  const isMeasuredWeights =
    selectedVariant.provenance === "official-checkpoint" ||
    selectedVariant.provenance === "third-party-quant";
  const isOfficialPrimaryWithFailedHeaderParse =
    selectedVariant.id === "official-primary" &&
    (meta.headerInspectionStatus === "failed" ||
      meta.headerInspectionStatus === "partial");
  const weightConfidence: ConfidenceTag = isOfficialPrimaryWithFailedHeaderParse
    ? "ESTIMATED_FALLBACK"
    : isMeasuredWeights
      ? "MEASURED"
      : "ESTIMATED_RANGE";
  const weightBasis: DataBasis =
    isMeasuredWeights && !isOfficialPrimaryWithFailedHeaderParse
      ? "measured"
      : "estimated";

  const items: MemoryBreakdownItem[] = [];

  if (variantOffloadableBytes > 0) {
    items.push({
      label: "Resident backbone weights",
      bytes: residentBackboneBytes,
      basis: weightBasis,
      confidence: weightConfidence,
      detail: `Attention, linear/SSM, active/routed MoE experts, embeddings & lm_head (${selectedVariant.provenanceLabel}).`,
    });
    items.push({
      label: offloadLookupTablesActive
        ? "Offloadable Engram / N-gram tables (Host RAM/SSD)"
        : "Offloadable Engram / N-gram tables (Resident)",
      bytes: variantOffloadableBytes,
      basis: weightBasis,
      confidence: weightConfidence,
      detail: offloadLookupTablesActive
        ? `Offloaded to Host RAM / NVMe SSD (excluded from primary ${preset.memoryKind} footprint).`
        : `Included in primary ${preset.memoryKind}. Enable "Offload Engram / N-gram tables to Host RAM/SSD" to free ${formatMemoryAuto(variantOffloadableBytes)}.`,
    });
  } else {
    items.push({
      label: "Model weights",
      bytes: weightBytes,
      basis: weightBasis,
      confidence: weightConfidence,
      detail: isMeasuredWeights
        ? `${selectedVariant.note} Exact measured tensor bytes (zero hidden weight padding).`
        : `${selectedVariant.note} Includes ${formatMemoryAuto(selectedVariant.quantizationOverheadBytes)} block scale metadata.`,
    });
  }

  if (meta.paradigm === "pure-ssm") {
    items.push({
      label: `SSM recurrent state (O(1), batch ${batchSize})`,
      bytes: kv.recurrentStateBytes,
      basis: kv.basis,
      confidence: "CALCULATED",
      detail: kv.recurrentStateFormula ?? kv.note,
    });
  } else {
    items.push({
      label: `KV cache (${contextTokens.toLocaleString("en-US")} tokens, ${getKvPrecisionLabel(kvPrecision)}, batch ${batchSize})`,
      bytes: kv.kvCacheBytes,
      basis: kv.basis,
      confidence: "CALCULATED",
      detail: kv.formula,
    });
    if (kv.recurrentStateBytes > 0) {
      items.push({
        label: `Recurrent state (O(1), batch ${batchSize})`,
        bytes: kv.recurrentStateBytes,
        basis: "sourced",
        confidence: "CALCULATED",
        detail:
          kv.recurrentStateFormula ??
          `Fixed O(1) recurrent state for ${dispatch.linearRecurrentLayers} linear/SSM layers (independent of context length).`,
      });
    }
  }

  items.push({
    label: meta.isMultimodal
      ? "Compute & vision activation buffers"
      : "Compute & activation buffers",
    bytes: computeBufferBytes,
    basis: "estimated",
    confidence: "ESTIMATED_RANGE",
    detail: `Intermediate layer activations & attention workspace (${computeBuf.formulaText}).`,
  });

  items.push({
    label: `${backend} runtime & alignment buffers`,
    bytes: runtimeOverheadBytes,
    basis: "estimated",
    confidence: "ESTIMATED_RANGE",
    detail: `Framework context, tensor alignment & allocator workspace${gpuCount > 1 ? ` across ${gpuCount} GPUs` : ""}.`,
  });

  // Max safe context solver accounting for BOTH KV growth AND scaling compute buffers
  const maxContextAudit = solveMaxSafeContextTokens({
    dispatch,
    workloadFamily,
    numKeyValueHeads: meta.numKeyValueHeads,
    numAttentionHeads: meta.numAttentionHeads,
    headDim: meta.headDim,
    hiddenSize: meta.hiddenSize,
    isMultimodal: meta.isMultimodal,
    batchSize,
    kvPrecision,
    backend,
    budgetBytes: budget.budgetBytes,
    weightBytes,
    runtimeOverheadBytes,
    modelMaxContextTokens: meta.maxContextTokens,
  });
  const maxSafeContextTokens = maxContextAudit?.maxSafeContextTokens ?? null;

  // Evaluate fit: Primary memory vs Reduced Context vs CPU Offloading (zero double counting!)
  const fitsPrimaryAtRequestedCtx = totalInferenceBytes <= budget.budgetBytes;
  const minCtxKv = calculateExactKvCacheBytes(
    meta,
    workloadFamily,
    1024,
    1,
    kvPrecision,
    backend,
    swaFull
  );
  const minCtxCompute = calculateComputeBufferBytes({
    workloadFamily,
    hiddenSize: meta.hiddenSize,
    numAttentionHeads: meta.numAttentionHeads,
    isMultimodal: meta.isMultimodal,
    batchSize: 1,
    contextTokens: 1024,
    hasGrowingAttention,
  }).totalComputeBufferBytes;
  const minTotalBytes =
    weightBytes + (minCtxKv.bytes ?? 0) + minCtxCompute + runtimeOverheadBytes;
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
    (backend === "llama.cpp" ||
      backend === "ollama" ||
      backend === "transformers")
  ) {
    const sysReserve = computeCanonicalOsReserveGiB({
      presetId: "cpu-intel-core",
      platformId: "standard-pc",
      memoryKind: "System RAM",
      totalInstalledGiB: input.pcSystemRamGiB,
      gpuCount: 1,
      reserveMode: budget.reserveMode,
    });
    const usableSystemRamBytes = Math.max(
      0,
      gibToBytes(input.pcSystemRamGiB) - gibToBytes(sysReserve)
    );
    const gpuPart = Math.max(0, budget.budgetBytes - 256 * BYTES_PER_MIB);
    const cpuPart = Math.max(0, totalInferenceBytes - gpuPart);
    if (gpuPart >= gibToBytes(2) && cpuPart <= usableSystemRamBytes) {
      canCpuOffload = true;
      gpuResidentBytes = gpuPart;
      cpuResidentBytes = cpuPart;
    }
  }

  // CPU Prefill (TTFT) Warning
  const activeParamBillions =
    meta.activeParameters !== null
      ? meta.activeParameters / 1e9
      : meta.totalParameters !== null
        ? meta.totalParameters / 1e9
        : null;
  const cpuPrefillWarning =
    workloadFamily === "llm"
      ? calculateCpuPrefillWarning({
        isCpuOnly: deviceClass === "cpu_only" || deviceClass === "mobile_arm",
        contextTokens,
        activeParameterBillions: activeParamBillions,
        cpuArchitecture:
          deviceClass === "mobile_arm"
            ? "mobile"
            : preset.architecture === "cpu-arm64"
              ? "cpu-arm64"
              : "cpu-x86_64",
      })
      : null;

  // Determine Structured DiagnosticStatus + Validated Atomic Recommendations
  const canDownload = true;
  const canLoad =
    fitsPrimaryAtRequestedCtx || fitsOnlyWithReducedContext || canCpuOffload;
  const canRunInference = backendSupported && canLoad;
  const canRunAtRequestedContext =
    backendSupported && (fitsPrimaryAtRequestedCtx || canCpuOffload);

  const isAlreadyCompatible =
    canLoad &&
    backendSupported &&
    fitsPrimaryAtRequestedCtx &&
    !requiresSoftwareDequant;

  const recommendations: AtomicRecommendation[] = [];
  if (!_skipRecommendations && !isAlreadyCompatible && meta.variants.length > 0) {
    const capEntry = CAPABILITY_MATRIX[deviceClass];
    const candidateBackends: InferenceBackendId[] = [];
    const pushUniqueBackend = (b: InferenceBackendId) => {
      if (resolvedBackends.compatible.includes(b) && !candidateBackends.includes(b)) {
        candidateBackends.push(b);
      }
    };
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
          candBackend,
          supportsAwqGptq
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

  const capEntry = CAPABILITY_MATRIX[deviceClass];
  const memoryKindDisplay = preset.memoryKind;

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
      headline = `Exceeds Usable ${memoryKindDisplay} Budget by ${formatGiB(shortage)}`;
      explanation = `Estimated inference memory (${formatGiB(totalInferenceBytes)}) exceeds your ${formatGiB(budget.budgetBytes)} Usable ${memoryKindDisplay} Budget (${formatGiB(budget.installedBytes)} Total ${memoryKindDisplay}).${!backendSupported && backendNote ? ` In addition, ${backendNote}` : ""} ${capEntry.upgradeAdvice}`;
    } else {
      diagnosticStatus = "INSUFFICIENT_MEMORY";
      outcomeLabel = "Incompatible";
      headline = `Exceeds Usable ${memoryKindDisplay} Budget by ${formatGiB(shortage)}`;
      // HARD RULE: NEVER append "Consider a quantized checkpoint" when even the smallest supported quant exceeds memory!
      explanation = `Estimated inference memory (${formatGiB(totalInferenceBytes)}) exceeds your ${formatGiB(budget.budgetBytes)} Usable ${memoryKindDisplay} Budget (${formatGiB(budget.installedBytes)} Total ${memoryKindDisplay}) even at the lowest supported quantization.${!backendSupported && backendNote ? ` In addition, ${backendNote}` : ""} ${capEntry.noFittingQuantAdvice}`;
    }
  } else if (!backendSupported) {
    outcome = "not-recommended";
    diagnosticStatus = "BACKEND_UNSUPPORTED";
    outcomeLabel = "Incompatible";
    headline = `Selected backend (${backend}) does not support this format`;
    explanation =
      backendNote ??
      `Switch to a supported inference backend (${selectedVariant.supportedBackends.join(", ")}) or use a converted checkpoint.`;
  } else if (fitsPrimaryAtRequestedCtx && !requiresSoftwareDequant) {
    if (capabilityWarnings.length > 0) {
      outcome = "limited";
      diagnosticStatus = "COMPATIBLE_WITH_CAVEATS";
      outcomeLabel = cpuPrefillWarning
        ? "Compatible (With Caveats) · Slow CPU Prefill"
        : "Compatible (With Caveats)";
      headline = `Fits VRAM on ${gpuCount > 1 ? `${gpuCount}× ` : ""}${preset.name}, with dtype caveats`;
      explanation = `Estimated inference memory (${formatGiB(totalInferenceBytes)}) fits within your ${formatGiB(budget.budgetBytes)} Usable ${memoryKindDisplay} Budget (${formatGiB(budget.installedBytes)} Total ${memoryKindDisplay}) with ${formatGiB(budget.budgetBytes - totalInferenceBytes)} remaining. ${capabilityWarnings[0]!.detail}`;
    } else {
      outcome = "compatible";
      diagnosticStatus = "COMPATIBLE";
      outcomeLabel = cpuPrefillWarning
        ? "Compatible · Slow CPU Prefill"
        : "Compatible";
      headline = `Compatible with ${gpuCount > 1 ? `${gpuCount}× ` : ""}${preset.name}`;
      explanation = `Estimated inference memory (${formatGiB(totalInferenceBytes)}) fits within your ${formatGiB(budget.budgetBytes)} Usable ${memoryKindDisplay} Budget (${formatGiB(budget.installedBytes)} Total ${memoryKindDisplay}) with ${formatGiB(budget.budgetBytes - totalInferenceBytes)} remaining.${cpuPrefillWarning ? ` Note: ${cpuPrefillWarning.detail}` : ""}`;
    }
  } else if (fitsPrimaryAtRequestedCtx && requiresSoftwareDequant) {
    outcome = "limited";
    diagnosticStatus = "SLOW_ON_HARDWARE";
    outcomeLabel = "Slow on Hardware";
    headline = `Fits in memory, but ${preset.name} lacks native NVFP4 hardware`;
    explanation = `${backendNote ?? ""} Estimated memory (${formatGiB(totalInferenceBytes)}) fits within ${formatGiB(budget.budgetBytes)} Usable ${memoryKindDisplay} Budget, but running without native FP4 tensor cores reduces throughput.`;
  } else if (fitsOnlyWithReducedContext) {
    outcome = "limited";
    diagnosticStatus = "SLOW_ON_HARDWARE";
    outcomeLabel = "Limited Performance";
    headline = `Fits only with reduced context length`;
    explanation = `At ${contextTokens.toLocaleString("en-US")} tokens, total memory (${formatGiB(totalInferenceBytes)}) exceeds your ${formatGiB(budget.budgetBytes)} Usable ${memoryKindDisplay} Budget. Reducing context to ~${(maxSafeContextTokens ?? 1024).toLocaleString("en-US")} tokens allows it to fit.`;
  } else if (
    canCpuOffload &&
    gpuResidentBytes !== null &&
    cpuResidentBytes !== null
  ) {
    outcome = "limited";
    diagnosticStatus = "SLOW_ON_HARDWARE";
    outcomeLabel = "Slow on Hardware";
    headline = `Requires CPU + GPU offloading`;
    explanation = `Total inference memory (${formatGiB(totalInferenceBytes)}) exceeds ${formatGiB(budget.budgetBytes)} Usable GPU VRAM Budget. Splitting ~${formatGiB(gpuResidentBytes)} on GPU and ~${formatGiB(cpuResidentBytes)} in System RAM allows execution at reduced speed.`;
  } else {
    outcome = "not-recommended";
    diagnosticStatus = "INSUFFICIENT_MEMORY";
    outcomeLabel = "Incompatible";
    const shortage = totalInferenceBytes - budget.budgetBytes;
    headline = `Exceeds Usable ${memoryKindDisplay} Budget by ${formatGiB(shortage)}`;
    explanation = `Estimated inference memory (${formatGiB(totalInferenceBytes)}) exceeds your ${formatGiB(budget.budgetBytes)} Usable ${memoryKindDisplay} Budget. ${capEntry.noFittingQuantAdvice}`;
  }

  if (selectedVariant.provenance === "theoretical-estimate") {
    assumptions.push(
      `The selected ${selectedVariant.precisionFormat} option is THEORETICAL (Unverified — Not Published in this repository).`
    );
  }
  if (offloadLookupTablesActive) {
    assumptions.push(
      `Offload Engram / N-gram lookup tables active: ${formatMemoryAuto(offloadedToHostBytes)} mapped to Host RAM / NVMe SSD with minimal throughput penalty.`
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

  // Physics-based bandwidth-bound decode speed range `[min, max]` using ACTIVE parameters
  let bandwidthEstimate: BandwidthThroughputEstimate | null = null;
  if (
    workloadFamily === "llm" &&
    canRunInference &&
    bwMinBase !== null &&
    bwMaxBase !== null &&
    weightBytes > 0
  ) {
    const range = calculateDecodeSpeedRange({
      bandwidthGBpsMin: bwMinBase,
      bandwidthGBpsMax: bwMaxBase,
      efficiencyFactorRange: preset.efficiencyFactorRange,
      memoryType: preset.memoryType,
      isGenericBandwidthRange: preset.isGenericBandwidthRange,
      residentWeightBytes: weightBytes,
      totalParameters: meta.totalParameters,
      activeParameters: meta.activeParameters,
      kvCacheBytes: kv.kvCacheBytes ?? 0,
      recurrentStateBytes: kv.recurrentStateBytes,
      backend,
      architecture: preset.architecture,
      hasFlashAttn: preset.capabilities.flashAttn,
      gpuCount,
      isCpuOffload: canCpuOffload,
      requiresSoftwareDequant,
    });
    if (range) {
      const midpoint = Math.round((range.tokPerSecMin + range.tokPerSecMax) / 2);
      const midEff =
        Math.round(
          ((range.efficiencyRange[0] + range.efficiencyRange[1]) / 2) * 100
        ) / 100;
      bandwidthEstimate = {
        ...range,
        estimatedTokPerSec: midpoint,
        bandwidthGBps: range.bandwidthGBpsMax,
        efficiencyFactor: midEff,
      };
    }
  }

  // Dynamic Disk Checkpoint Binding: updates reactively when switching variants!
  const checkpointStorageBytes =
    selectedVariant.checkpointBytes ?? selectedVariant.weightMemoryBytes;
  const checkpointStorageBasis: DataBasis =
    selectedVariant.checkpointBytes !== null ? "measured" : "estimated";

  // Disable Copy Run Cmd for OOM, unsupported backend, or unverified THEORETICAL quant
  const canCopyRunCmd =
    canRunInference &&
    backendSupported &&
    diagnosticStatus !== "INSUFFICIENT_MEMORY" &&
    selectedVariant.provenance !== "theoretical-estimate";

  // Build Audit Math & Provenance formulas
  const auditFormulas: AuditFormulaRow[] = [
    {
      label:
        variantOffloadableBytes > 0
          ? "Resident Backbone Weights"
          : "Model Weights",
      valueDisplay: formatMemoryAuto(
        variantOffloadableBytes > 0 ? residentBackboneBytes : weightBytes
      ),
      formula: isOfficialPrimaryWithFailedHeaderParse
        ? `Fallback from repository file blobs (${meta.headerInspectionReason ?? "live binary header Range parse failed"})`
        : isMeasuredWeights
          ? `Exact sum of measured tensor bytes from repository shards (${selectedVariant.precisionFormat})`
          : `${meta.totalParameters ? (meta.totalParameters / 1e9).toFixed(2) : "?"}B params × ${selectedVariant.bitsPerWeight ?? "?"} bpw ÷ 8 = ${formatMemoryAuto(totalVariantWeightBytes)} (theoretical)`,
      confidence: weightConfidence,
    },
  ];
  if (variantOffloadableBytes > 0) {
    auditFormulas.push({
      label: "Offloadable Lookup Tables (Engram / N-gram)",
      valueDisplay: formatMemoryAuto(variantOffloadableBytes),
      formula: offloadLookupTablesActive
        ? `Bucketed from tensor names; offloaded to Host RAM / NVMe SSD (0 B GPU VRAM)`
        : `Bucketed from tensor names; currently resident in ${preset.memoryKind}`,
      confidence: weightConfidence,
    });
  }
  if (kv.kvCacheBytes !== null) {
    auditFormulas.push({
      label: `KV Cache (${getKvPrecisionLabel(kvPrecision)} @ ${contextTokens.toLocaleString("en-US")} ctx)`,
      valueDisplay: formatMemoryAuto(kv.kvCacheBytes),
      formula: kv.formula,
      confidence: "CALCULATED",
    });
  }
  if (kv.recurrentStateBytes > 0) {
    auditFormulas.push({
      label: "Recurrent State (O(1))",
      valueDisplay: formatMemoryAuto(kv.recurrentStateBytes),
      formula: kv.recurrentStateFormula ?? kv.note,
      confidence: "CALCULATED",
    });
  }
  auditFormulas.push({
    label: "Compute & Runtime Buffers",
    valueDisplay: formatMemoryAuto(computeBufferBytes + runtimeOverheadBytes),
    formula: `${computeBuf.formulaText} + ${formatMemoryAuto(runtimeOverheadBytes)} ${backend} runtime/alignment`,
    confidence: "ESTIMATED_RANGE",
  });
  if (bandwidthEstimate) {
    auditFormulas.push({
      label: "Decode Speed Range",
      valueDisplay: bandwidthEstimate.displayText,
      formula: bandwidthEstimate.formulaText,
      confidence: "ESTIMATED_RANGE",
    });
  }
  if (cpuPrefillWarning) {
    auditFormulas.push({
      label: "CPU Prefill Latency (TTFT)",
      valueDisplay: cpuPrefillWarning.badgeLabel,
      formula: cpuPrefillWarning.formulaText,
      confidence: "ESTIMATED_RANGE",
    });
  }

  const audit = buildAuditRecord({
    meta,
    dispatch,
    formulas: auditFormulas,
    selectedVariant,
    backend,
  });

  return {
    outcome,
    outcomeLabel,
    diagnosticStatus,
    deviceClass,
    capabilityWarnings,
    cpuPrefillWarning,
    recommendations,
    backendGuardrail,
    headline,
    explanation,
    deviceName: gpuCount > 1 ? `${gpuCount}× ${preset.name}` : preset.name,
    platformId: input.platformId,
    deviceBandwidthGBps: effectiveBandwidthGBps,
    deviceBandwidthRangeGBps: effectiveBandwidthRangeGBps,
    deviceMemoryType: preset.memoryType,
    deviceFormFactorTag: preset.formFactorTag ?? null,
    backend,
    backendSupported,
    backendNote,
    selectedVariant,
    offloadLookupTablesActive,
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
    headroomAssessment: classifyCanonicalHeadroom(
      bytesToGiB(Math.max(0, budget.budgetBytes - totalInferenceBytes), 2),
      deviceClass === "mobile_arm"
        ? "mobile"
        : budget.reserveMode === "headless" && input.platformId === "workstation-cloud"
          ? "private_cloud"
          : "desktop"
    ),
    memory: {
      checkpointStorageBytes,
      checkpointStorageBasis,
      weightMemoryBytes: weightBytes,
      weightMemoryBasis: weightBasis,
      residentBackboneBytes,
      offloadableTableBytes: variantOffloadableBytes,
      offloadedToHostBytes,
      optionalModuleBytes,
      kvCacheBytes: kv.kvCacheBytes,
      kvCacheBasis: kv.basis,
      kvCacheFormulaNote: kv.note,
      recurrentStateBytes: kv.recurrentStateBytes,
      recurrentStateFormula: kv.recurrentStateFormula,
      computeBufferBytes,
      runtimeOverheadBytes,
      totalInferenceBytes,
      totalInferenceBasis:
        isMeasuredWeights && kv.bytes !== null ? "sourced" : "estimated",
      gpuResidentBytes,
      cpuResidentBytes,
      maxContextAudit,
      items,
    },
    capabilities: {
      canDownload,
      canLoad,
      canRunInference,
      canRunAtRequestedContext,
      canCopyRunCmd,
    },
    performance,
    bandwidthEstimate,
    audit,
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
    const kvFlags =
      kvPrecisionUsed === "q8"
        ? " -ctk q8_0 -ctv q8_0"
        : kvPrecisionUsed === "q4"
          ? " -ctk q4_0 -ctv q4_0"
          : "";
    const parallelFlag = batchSizeUsed > 1 ? ` -np ${batchSizeUsed}` : "";
    const totalCtx = contextTokensUsed * Math.max(1, batchSizeUsed);

    if (
      selectedVariant?.id.startsWith("community-gguf-") &&
      selectedVariant.sourceRepoId
    ) {
      return `llama-server -hf ${selectedVariant.sourceRepoId}:${selectedVariant.precisionFormat} -c ${totalCtx}${kvFlags}${parallelFlag} --host 127.0.0.1 --port 8080`;
    }

    const ggufFile =
      selectedVariant?.id.startsWith("gguf-")
        ? selectedVariant.id.slice("gguf-".length)
        : selectedVariant?.id === "theoretical-q8"
          ? `${meta.modelName}-Q8_0.gguf`
          : `${meta.modelName}-Q4_K_M.gguf`;

    return `llama-server -m ./models/${ggufFile} -c ${totalCtx}${kvFlags}${parallelFlag} --host 127.0.0.1 --port 8080`;
  }

  if (backend === "ollama") {
    const slug = meta.modelName.toLowerCase();
    if (
      selectedVariant?.id.startsWith("community-gguf-") &&
      selectedVariant.sourceRepoId
    ) {
      return `OLLAMA_NUM_PARALLEL=${batchSizeUsed} ollama run hf.co/${selectedVariant.sourceRepoId}:${selectedVariant.precisionFormat} # ctx ${contextTokensUsed}`;
    }
    return `OLLAMA_NUM_PARALLEL=${batchSizeUsed} ollama run hf.co/${meta.repoId} # ctx ${contextTokensUsed} (${slug})`;
  }

  if (backend === "mlx") {
    return `python -m mlx_lm.server --model ${meta.repoId} --host 127.0.0.1 --port 8080`;
  }

  if (backend === "vllm" || backend === "sglang") {
    const tpFlag = gpuCount > 1 ? ` --tensor-parallel-size ${gpuCount}` : "";
    const kvFlag = kvPrecisionUsed !== "fp16" ? " --kv-cache-dtype fp8" : "";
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

/**
 * Computes realistic wall-clock download times from checkpoint byte size
 * at 100 Mbps (home broadband) and 1 Gbps (fiber/datacenter) assuming ~85% TCP goodput.
 * Delegates to canonical `@/core/sizing-engine`.
 */
export function estimateDownloadTimes(bytes: number): {
  readonly at100Mbps: string;
  readonly at1Gbps: string;
  readonly summary: string;
} {
  const res = estimateCanonicalDownloadTimes(bytes);
  return {
    at100Mbps: res.at100Mbps,
    at1Gbps: res.at1Gbps,
    summary: res.summary,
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
      : compatibility.diagnosticStatus === "INSUFFICIENT_MEMORY" ||
          compatibility.diagnosticStatus === "BACKEND_UNSUPPORTED"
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
