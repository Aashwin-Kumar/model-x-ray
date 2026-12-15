import type { HardwareTierId } from "@/lib/analyzer/types";

/**
 * Strict provenance / confidence tag required beside every numeric metric.
 * - MEASURED: Exact bytes parsed from `.safetensors` / `.gguf` binary headers or verified repo file trees.
 * - CALCULATED: Exact architecture-dispatched formulas computed from parsed `config.json` / GGUF metadata.
 * - ESTIMATED_RANGE: Explicit `[min, max]` bounds for runtime-dependent variables (buffers, decode tok/s, prefill TTFT).
 * - ESTIMATED_FALLBACK: Downgraded provenance when live binary header parsing failed, timed out, or could not complete.
 */
export type ConfidenceTag =
  | "MEASURED"
  | "CALCULATED"
  | "ESTIMATED_RANGE"
  | "ESTIMATED_FALLBACK";

export function formatConfidenceLabel(tag: ConfidenceTag): string {
  switch (tag) {
    case "MEASURED":
      return "Measured";
    case "CALCULATED":
      return "Calculated";
    case "ESTIMATED_RANGE":
      return "Estimated range";
    case "ESTIMATED_FALLBACK":
      return "Estimated fallback";
  }
}

export type BinaryInspectionStatus =
  | "verified"
  | "partial"
  | "failed"
  | "not-attempted";

export interface CanonicalMobileProfile {
  readonly ramGb: number;
  readonly usableGb: number;
  readonly reserveGb: number;
  readonly maxParamBillions: number;
  readonly bandwidthGBpsMin: number;
  readonly bandwidthGBpsMax: number;
  readonly efficiencyFactorRange: readonly [number, number];
  /** Midpoint convenience mirror for backward-compatible callers; UI must display ranges. */
  readonly sustainedBandwidthGbPerSec: number;
  readonly targetSummary: string;
}

export type ReserveEnvironment = "headless" | "desktop";

export type PresetOsTarget = "android" | "ios" | "macos" | "windows" | "linux";

export type CanonicalMemoryKind = "vram" | "unified" | "system_ram";

export type GpuVendorStack = "cuda" | "rocm" | "metal" | "cpu" | "mobile";

export type HeadroomTier = "comfortable" | "tight" | "oom_risk";

export interface HeadroomAssessment {
  readonly tier: HeadroomTier;
  readonly freeGiB: number;
  readonly label: string;
}

export interface BackendOsConstraint {
  readonly backend: InferenceBackendId;
  readonly enabled: boolean;
  readonly displayLabel: string;
  readonly mode: "native" | "wsl2-docker" | "metal-beta" | "mobile-app" | "unsupported";
  readonly tooltip: string;
}

export type KvQuantizationMode = "fp16" | "q8" | "q4" | "nvfp4";

export type InferenceBackendId =
  | "llama.cpp"
  | "bitnet.cpp"
  | "ollama"
  | "mlx"
  | "vllm"
  | "transformers"
  | "diffusers"
  | "sglang"
  | "tensorrt-llm"
  | "faster-whisper"
  | "sentence-transformers";

export type GpuArchitectureFamily =
  | "nvidia-blackwell"
  | "nvidia-hopper"
  | "nvidia-ada"
  | "nvidia-ampere"
  | "nvidia-turing"
  | "amd-rdna3"
  | "amd-rdna3.5-apu"
  | "apple-metal"
  | "cpu-x86_64"
  | "cpu-arm64"
  | "unknown";

export interface HardwareCapabilities {
  readonly bf16: boolean;
  readonly fp8: boolean;
  readonly nvfp4: boolean;
  readonly flashAttn: boolean;
  readonly computeCapability?: string;
}

export interface CanonicalDevicePreset {
  readonly id: string;
  readonly platformId: HardwareTierId;
  readonly name: string;
  readonly detail: string;
  readonly architecture: GpuArchitectureFamily;
  /** Default physical memory in exact bytes. */
  readonly totalMemoryBytes: number;
  readonly defaultMemoryGiB: number;
  readonly memoryOptionsGiB: readonly number[];
  readonly memoryKind: "System RAM" | "Unified Memory" | "GPU VRAM";
  /** Machine-readable canonical memory kind driving dynamic form labels (`vram` | `unified` | `system_ram`). */
  readonly memoryKindCode: CanonicalMemoryKind;
  readonly memoryType: string;
  /** Supported operating systems for cascading OS -> Hardware validation. */
  readonly supportedOs: readonly PresetOsTarget[];
  /** True for cloud-hosted VMs (e.g., Google Colab Free) whose target OS locks to Linux (Cloud). */
  readonly isCloud?: boolean;
  /** Accelerator / compute software stack (`cuda`, `rocm`, `metal`, `cpu`, `mobile`). */
  readonly vendorStack: GpuVendorStack;
  /** Realistic memory bus bandwidth bounds in GB/s (null only for generic unknown custom GPU). */
  readonly bandwidthGBpsMin: number | null;
  readonly bandwidthGBpsMax: number | null;
  /** Optional memory-tier-specific bandwidth bounds (e.g., A100 40 GiB PCIe = 1,555 GB/s vs 80 GiB SXM4 = 2,039 GB/s). */
  readonly bandwidthByMemoryGiB?: Readonly<Record<number, readonly [number, number]>>;
  /** Peak/nominal bandwidth in GB/s for quick display badges. */
  readonly peakBandwidthGBps: number | null;
  /** True when the preset represents a generic RAM tier whose bus speed is unknown (e.g. DDR4–DDR5). */
  readonly isGenericBandwidthRange?: boolean;
  /** Sustained memory-bandwidth efficiency range `[min, max]` for decode tok/s. */
  readonly efficiencyFactorRange: readonly [number, number];
  /** Default OS/runtime reserve environment ("headless" for cloud/datacenter GPUs, "desktop" for personal devices). */
  readonly defaultEnvironment: ReserveEnvironment;
  /** Hardware dtype & kernel capabilities evaluated BEFORE memory fit. */
  readonly capabilities: HardwareCapabilities;
  /** Concise chassis / cooling / bus descriptor surfaced in telemetry tags. */
  readonly formFactorTag?: string;
  /** Convenience mirrors kept in sync with `capabilities`. */
  readonly supportsNativeFp8: boolean;
  readonly supportsNativeNvfp4: boolean;
  readonly defaultBackend: InferenceBackendId;
  readonly supportedBackends: readonly InferenceBackendId[];
  readonly supportsMultiGpu: boolean;
  /** Optional ballpark on-demand cloud rental rate in USD per GPU-hour (0 = free tier). */
  readonly cloudHourlyUsd?: number;
}

export interface ParsedTensorEntry {
  readonly name: string;
  readonly dtype: string;
  readonly shape: readonly number[];
  readonly byteLength: number;
  readonly expectedByteLength: number | null;
  readonly shardFilename?: string;
}

export interface StructuralWeightBuckets {
  /** Attention, SSM/DeltaNet, active/routed MoE experts, embeddings, lm_head, norms. */
  readonly residentBackboneBytes: number;
  /** Offloadable N-gram / Engram lookup tables (e.g. Qwen4 Layer-2 20.5B Engram table). */
  readonly offloadableTableBytes: number;
  /** Optional auxiliary modules (vision/audio encoders, MTP speculative drafters). */
  readonly optionalModuleBytes: number;
  /** Exact sum of measured primary checkpoint tensors (residentBackboneBytes + offloadableTableBytes). */
  readonly totalPrimaryMeasuredBytes: number;
  /** Exact sum of all measured tensors including optional modules. */
  readonly totalMeasuredBytes: number;
  readonly backboneTensorCount: number;
  readonly offloadableTensorCount: number;
  readonly optionalTensorCount: number;
  readonly offloadableLabels: readonly string[];
  readonly optionalLabels: readonly string[];
  readonly source:
    | "safetensors-header"
    | "gguf-header"
    | "index-json"
    | "config-derived"
    | "sibling-blobs"
    | "none";
}

export interface GgufQuantDistributionEntry {
  readonly ggmlType: string;
  readonly tensorCount: number;
  readonly paramCount: number;
  readonly bytes: number;
}

export interface ParsedGgufHeader {
  readonly version: number;
  readonly tensorCount: number;
  readonly metadataKvCount: number;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly tensors: readonly ParsedTensorEntry[];
  readonly totalTensorBytes: number;
  readonly totalParamCount: number;
  readonly fileBytes: number | null;
  readonly quantDistribution: readonly GgufQuantDistributionEntry[];
  readonly effectiveBitsPerWeight: number | null;
}

export interface ParsedSafetensorsHeader {
  readonly headerByteLength: number;
  readonly metadata: Readonly<Record<string, string>>;
  readonly tensors: readonly ParsedTensorEntry[];
  readonly totalTensorBytes: number;
  readonly totalParamCount: number;
  readonly dtypeBreakdown: Readonly<Record<string, number>>;
  readonly offsetMismatches: number;
}

export type LinearLayerSubtype = "gated-deltanet" | "mamba" | "rwkv" | "linear-generic";

export interface LayerArchitectureDispatch {
  readonly fullAttentionLayers: number;
  readonly slidingWindowLayers: number;
  readonly linearRecurrentLayers: number;
  readonly mlaLayers: number;
  readonly totalLayers: number;
  readonly linearSubtype: LinearLayerSubtype | null;
  readonly slidingWindowSize: number | null;
  readonly kvLoraRank: number | null;
  readonly qkRopeHeadDim: number | null;
  readonly linearNumKeyHeads: number | null;
  readonly linearNumValueHeads: number | null;
  readonly linearKeyHeadDim: number | null;
  readonly linearValueHeadDim: number | null;
  readonly linearConvKernel: number | null;
  readonly mambaExpand: number | null;
  readonly mambaStateSize: number | null;
  readonly loopPasses: number | null;
  readonly loopCoreLayers: number | null;
  /** Optional QSA / sparse-attention shared indexer head count & dim (e.g., Qwen4-35B-A3B: 1 head × 128 dim in FP8). */
  readonly qsaIndexerHeads?: number | null;
  readonly qsaIndexerHeadDim?: number | null;
  readonly rawLayerTypesSummary: string | null;
}

export interface KvAndStateCalculation {
  /** Growing per-token KV cache bytes (full attn + SWA + MLA + QSA indexer). Null if geometry is unknown. */
  readonly kvCacheBytes: number | null;
  /** Fixed O(1) recurrent + conv1d state bytes (DeltaNet / Mamba / RWKV). */
  readonly recurrentStateBytes: number;
  /** Combined `kvCacheBytes + recurrentStateBytes` (null if kvCacheBytes is null and not pure-SSM). */
  readonly totalStateBytes: number | null;
  readonly fullAttentionKvBytes: number;
  readonly swaKvBytes: number;
  readonly mlaKvBytes: number;
  /** Optional QSA sparse-attention indexer KV cache bytes (FP8). */
  readonly indexerKvBytes: number;
  readonly swaEffectiveCells: number | null;
  readonly kvBytesPerElement: number;
  readonly kvPrecisionLabel: string;
  readonly confidence: ConfidenceTag;
  readonly kvFormula: string;
  readonly recurrentStateFormula: string | null;
  readonly note: string;
}

export interface HardwareCapabilityWarning {
  readonly code:
    | "BF16_UNSUPPORTED"
    | "FP8_UNSUPPORTED"
    | "NVFP4_UNSUPPORTED"
    | "FLASH_ATTN_UNSUPPORTED";
  readonly severity: "critical" | "warning";
  readonly title: string;
  readonly detail: string;
}

export interface DecodeSpeedRange {
  readonly tokPerSecMin: number;
  readonly tokPerSecMax: number;
  readonly bandwidthGBpsMin: number;
  readonly bandwidthGBpsMax: number;
  readonly efficiencyRange: readonly [number, number];
  readonly activeWeightBytes: number;
  readonly kvReadBytesPerToken: number;
  readonly activeBytesPerToken: number;
  readonly activeWeightGiB: number;
  readonly memoryTypeNote: string | null;
  /** Honest range display e.g. `est. 9–16 tok/s (DDR4–DDR5 range)` or `est. 42–53 tok/s`. */
  readonly displayText: string;
  readonly formulaText: string;
  readonly confidence: "ESTIMATED_RANGE";
}

export interface CpuPrefillWarning {
  readonly promptTokens: number;
  readonly ttftSecondsMin: number;
  readonly ttftSecondsMax: number;
  readonly badgeLabel: string;
  readonly detail: string;
  readonly formulaText: string;
  readonly confidence: "ESTIMATED_RANGE";
}

export interface MaxContextAuditBreakdown {
  readonly maxSafeContextTokens: number;
  readonly modelContextCap: number;
  readonly budgetBytes: number;
  readonly fixedResidentBytes: number;
  readonly kvAtMaxCtxBytes: number;
  readonly computeAtMaxCtxBytes: number;
  readonly explanation: string;
}

export interface AuditFormulaRow {
  readonly label: string;
  readonly valueDisplay: string;
  readonly formula: string;
  readonly confidence: ConfidenceTag;
}

export interface AuditProvenanceRecord {
  readonly repoId: string;
  readonly commitSha: string | null;
  readonly inspectedFileCount: number;
  readonly sources: readonly string[];
  readonly headerInspectionStatus?: BinaryInspectionStatus;
  readonly headerInspectionReason?: string | null;
  readonly extractedConfig: {
    readonly architecture: string | null;
    readonly modelType: string | null;
    readonly totalLayers: number | null;
    readonly layerBreakdown: string;
    readonly numKvHeads: number | null;
    readonly headDim: number | null;
    readonly totalParameters: number | null;
    readonly activeParameters: number | null;
    readonly maxContextTokens: number | null;
    readonly residentBackboneBytes: number | null;
    readonly offloadableTableBytes: number;
    readonly optionalModuleBytes: number;
  };
  readonly formulas: readonly AuditFormulaRow[];
  readonly verificationCommands: {
    readonly hfMem: string;
    readonly llamaBench: string | null;
  };
}
