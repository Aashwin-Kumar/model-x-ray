import type {
  CanonicalDevicePreset,
  CpuPrefillWarning,
  DecodeSpeedRange,
  HardwareCapabilityWarning,
  InferenceBackendId,
  LayerArchitectureDispatch,
} from "./types";
import { bytesToGiB, formatMemoryAuto } from "./units";

/**
 * Hardware Capability Gate — runs BEFORE memory fit.
 * Detects native BF16, FP8, and NVFP4 incompatibilities on the target accelerator
 * (e.g., NVIDIA T4 Turing SM 7.5 has `bf16: false`, `fp8: false`, `nvfp4: false`).
 */
export function evaluateHardwareCapabilityGate(params: {
  readonly preset: CanonicalDevicePreset;
  readonly precisionFormat: string;
  readonly nativeWeightFormat: string | null;
  readonly isOfficialCheckpoint: boolean;
  readonly requiresNvfp4OrDequant: boolean;
  readonly backend: InferenceBackendId;
}): readonly HardwareCapabilityWarning[] {
  const {
    preset,
    precisionFormat,
    nativeWeightFormat,
    isOfficialCheckpoint,
    requiresNvfp4OrDequant,
    backend,
  } = params;

  const warnings: HardwareCapabilityWarning[] = [];
  const fmtUpper = `${precisionFormat} ${isOfficialCheckpoint ? nativeWeightFormat ?? "" : ""}`.toUpperCase();
  const isGpuTarget =
    preset.memoryKind === "GPU VRAM" ||
    preset.architecture.startsWith("nvidia-") ||
    preset.architecture.startsWith("amd-");
  const ccLabel = preset.capabilities.computeCapability ?? preset.architecture;

  // 1. Native BF16 gate (critical on Turing GPUs like NVIDIA T4 SM 7.5)
  const isBf16Selected =
    /\bBF16\b/.test(fmtUpper) && !/\b(Q4|Q8|INT4|INT8|FP8|NVFP4|MXFP4|1\.58)\b/.test(fmtUpper);
  if (isBf16Selected && isGpuTarget && !preset.capabilities.bf16) {
    warnings.push({
      code: "BF16_UNSUPPORTED",
      severity: "critical",
      title: `HARDWARE DTYPE WARNING — Native BF16 Unsupported on ${preset.name}`,
      detail: `${preset.name} (${ccLabel}) lacks native BFloat16 tensor cores. Loading a BF16 checkpoint in ${backend} will either fail, silently upcast weights to FP32 (2× VRAM), or force FP16 conversion (risking overflow/NaNs). Use a quantized GGUF (Q4_K_M / Q8_0) or verified FP16 checkpoint instead.`,
    });
  }

  // 2. Native FP8 gate (requires Ada SM 8.9 / Hopper SM 9.0 / Blackwell SM 10.0+)
  const isFp8Selected =
    /\b(FP8|F8_E4M3|F8_E5M2|MXFP8)\b/.test(fmtUpper) && !/\b(Q4|Q8)\b/.test(fmtUpper);
  if (isFp8Selected && !preset.capabilities.fp8) {
    warnings.push({
      code: "FP8_UNSUPPORTED",
      severity: "warning",
      title: `HARDWARE DTYPE WARNING — Native FP8 Unsupported on ${preset.name}`,
      detail: `${preset.name} (${ccLabel}) does not support native FP8 tensor cores (requires NVIDIA SM 8.9/9.0+ Ada/Hopper/Blackwell). Running FP8 weights will require software dequantization to FP16/BF16 or fail to load.`,
    });
  }

  // 3. Native NVFP4 gate (requires Blackwell SM 10.0/12.0+)
  const isNvfp4Selected = requiresNvfp4OrDequant || /\bNVFP4\b/.test(fmtUpper);
  if (isNvfp4Selected && !preset.capabilities.nvfp4) {
    warnings.push({
      code: "NVFP4_UNSUPPORTED",
      severity: "warning",
      title: `HARDWARE DTYPE WARNING — Native NVFP4 Unsupported on ${preset.name}`,
      detail: `${preset.name} (${ccLabel}) lacks native Blackwell NVFP4 tensor cores (SM 10.0+). Inference requires software dequantization with reduced throughput or an alternative quantized build.`,
    });
  }

  return warnings;
}

/**
 * Determines whether a model architecture has verified AWQ / GPTQ kernel support.
 * Architectures with hybrid Gated DeltaNet, SSM/Mamba, Engram/N-gram lookup tables,
 * BitNet 1.58-bit, or custom vision/encoder-decoder blocks must NEVER be suggested
 * as AWQ/GPTQ theoretical targets.
 */
export function supportsVerifiedAwqGptq(params: {
  readonly dispatch: LayerArchitectureDispatch;
  readonly hasOffloadableTables: boolean;
  readonly isNative1Bit: boolean;
  readonly architectureName: string | null;
  readonly modelType: string | null;
  readonly repoId: string;
}): boolean {
  const {
    dispatch,
    hasOffloadableTables,
    isNative1Bit,
    architectureName,
    modelType,
    repoId,
  } = params;

  if (isNative1Bit) return false;
  if (dispatch.linearRecurrentLayers > 0) return false;
  if (hasOffloadableTables) return false;

  const combined = `${repoId} ${architectureName ?? ""} ${modelType ?? ""}`.toLowerCase();
  if (/qwen3[._-]?5|qwen3[._-]?next|qwen4|mamba|rwkv|jamba|zamba|deltanet|engram|xlstm|griffin/.test(combined)) {
    return false;
  }

  return true;
}

/**
 * Physics-based bandwidth-bound autoregressive decode speed range `[min, max]`.
 * - Uses ACTIVE parameters (`activeWeightBytes + kvReadBytesPerToken`), never total MoE weights.
 * - Always produces an explicit `[tokPerSecMin, tokPerSecMax]` range with underlying
 *   bandwidth and efficiency assumptions exposed.
 */
export function calculateDecodeSpeedRange(params: {
  readonly bandwidthGBpsMin: number | null;
  readonly bandwidthGBpsMax: number | null;
  readonly efficiencyFactorRange: readonly [number, number];
  readonly memoryType?: string | null;
  readonly isGenericBandwidthRange?: boolean;
  readonly residentWeightBytes: number;
  readonly totalParameters: number | null;
  readonly activeParameters: number | null;
  readonly kvCacheBytes: number;
  readonly gpuCount?: number;
  readonly isCpuOffload?: boolean;
  readonly requiresSoftwareDequant?: boolean;
}): DecodeSpeedRange | null {
  const {
    bandwidthGBpsMin,
    bandwidthGBpsMax,
    efficiencyFactorRange,
    memoryType = null,
    isGenericBandwidthRange = false,
    residentWeightBytes,
    totalParameters,
    activeParameters,
    kvCacheBytes,
    gpuCount = 1,
    isCpuOffload = false,
    requiresSoftwareDequant = false,
  } = params;

  if (
    bandwidthGBpsMin === null ||
    bandwidthGBpsMax === null ||
    bandwidthGBpsMin <= 0 ||
    bandwidthGBpsMax <= 0 ||
    residentWeightBytes <= 0
  ) {
    return null;
  }

  const multiGpuScale = gpuCount > 1 ? gpuCount * 0.85 : 1;
  const effBwMin = Math.round(bandwidthGBpsMin * multiGpuScale);
  const effBwMax = Math.round(bandwidthGBpsMax * multiGpuScale);

  const activeRatio =
    activeParameters !== null &&
    totalParameters !== null &&
    totalParameters > 0 &&
    activeParameters > 0 &&
    activeParameters < totalParameters
      ? activeParameters / totalParameters
      : 1;

  const activeWeightBytes = Math.max(100_000_000, Math.round(residentWeightBytes * activeRatio));
  // Conservative per-token KV read at ~50% of active context window
  const kvReadBytesPerToken = Math.max(0, Math.round(kvCacheBytes * 0.5));
  const activeBytesPerToken = activeWeightBytes + kvReadBytesPerToken;

  const activeGBPerToken = Math.max(0.1, activeBytesPerToken / 1_000_000_000);
  const activeWeightGiB = Math.max(0.1, bytesToGiB(activeWeightBytes, 2));

  let [effMin, effMax] = efficiencyFactorRange;
  if (isCpuOffload) {
    effMin = 0.15;
    effMax = 0.28;
  } else if (requiresSoftwareDequant) {
    effMin = Math.min(effMin, 0.35);
    effMax = Math.min(effMax, 0.52);
  }

  const rawMin = (effBwMin * effMin) / activeGBPerToken;
  const rawMax = (effBwMax * effMax) / activeGBPerToken;

  const tokPerSecMin = Math.min(280, Math.max(1, Math.floor(rawMin)));
  const tokPerSecMax = Math.min(320, Math.max(tokPerSecMin, Math.ceil(rawMax)));

  const rangeTag = isGenericBandwidthRange ? " (DDR4–DDR5 range)" : "";
  const displayText =
    tokPerSecMin === tokPerSecMax
      ? `est. ${tokPerSecMin}–${tokPerSecMax + 1} tok/s${rangeTag}`
      : `est. ${tokPerSecMin}–${tokPerSecMax} tok/s${rangeTag}`;

  const effMinPct = Math.round(effMin * 100);
  const effMaxPct = Math.round(effMax * 100);
  const bwLabel =
    effBwMin === effBwMax ? `${effBwMax} GB/s` : `${effBwMin}–${effBwMax} GB/s`;
  const kvPart =
    kvReadBytesPerToken > 0
      ? ` + ${formatMemoryAuto(kvReadBytesPerToken)} KV read`
      : "";

  const formulaText =
    `[${bwLabel} × ${effMinPct}–${effMaxPct}% eff.] ÷ (${activeWeightGiB} GiB active weights${kvPart}) = ${tokPerSecMin}–${tokPerSecMax} tok/s${isCpuOffload ? " (PCIe/RAM offload penalty)" : ""}${memoryType ? ` · ${memoryType}` : ""}`;

  return {
    tokPerSecMin,
    tokPerSecMax,
    bandwidthGBpsMin: effBwMin,
    bandwidthGBpsMax: effBwMax,
    efficiencyRange: [effMin, effMax],
    activeWeightBytes,
    kvReadBytesPerToken,
    activeBytesPerToken,
    activeWeightGiB,
    memoryTypeNote: isGenericBandwidthRange ? "DDR4–DDR5 range" : memoryType,
    displayText,
    formulaText,
    confidence: "ESTIMATED_RANGE",
  };
}

function formatTtftDurationRange(minSec: number, maxSec: number): string {
  if (maxSec < 60) {
    return `~${Math.max(1, Math.round(minSec))}–${Math.max(2, Math.round(maxSec))} sec`;
  }
  const minMins = Math.max(1, Math.round(minSec / 60));
  const maxMins = Math.max(minMins + 1, Math.round(maxSec / 60));
  return `~${minMins}–${maxMins} min`;
}

/**
 * CPU Prefill (Time-To-First-Token) Warning.
 * Triggered whenever running on CPU-only with `ctx >= 2048` and `activeParams >= 3B`.
 * Compute-bound prefill: `FLOPs ≈ 2 * activeParams * promptTokens`, evaluated over
 * realistic consumer x86 quantized GEMM throughput (`150–450 GFLOP/s`).
 */
export function calculateCpuPrefillWarning(params: {
  readonly isCpuOnly: boolean;
  readonly contextTokens: number;
  readonly activeParameterBillions: number | null;
}): CpuPrefillWarning | null {
  const { isCpuOnly, contextTokens, activeParameterBillions } = params;

  if (!isCpuOnly) return null;
  if (contextTokens < 2048) return null;
  if (activeParameterBillions === null || activeParameterBillions < 3.0) {
    return null;
  }

  // Prefill FLOPs ≈ 2 * N_active * L_prompt
  const totalFlops = 2 * (activeParameterBillions * 1e9) * contextTokens;
  // Realistic sustained x86 CPU GEMM throughput for quantized llama.cpp (150 GFLOP/s thin laptop -> 450 GFLOP/s modern multi-core desktop)
  const minGflops = 150;
  const maxGflops = 450;

  const ttftSecondsMin = Math.max(5, Math.round(totalFlops / (maxGflops * 1e9)));
  const ttftSecondsMax = Math.max(
    ttftSecondsMin + 10,
    Math.round(totalFlops / (minGflops * 1e9))
  );

  const ctxShort =
    contextTokens >= 1024
      ? `${Math.round(contextTokens / 1024)}K`
      : `${contextTokens}`;
  const durationLabel = formatTtftDurationRange(ttftSecondsMin, ttftSecondsMax);

  return {
    promptTokens: contextTokens,
    ttftSecondsMin,
    ttftSecondsMax,
    badgeLabel: "Slow CPU Prefill",
    detail: `${ctxShort} prompt prefill may take ${durationLabel} on CPU (compute-bound TTFT for ${activeParameterBillions.toFixed(1).replace(/\.0$/, "")}B active params).`,
    formulaText: `2 × ${activeParameterBillions.toFixed(2)}B active params × ${contextTokens.toLocaleString("en-US")} tokens ÷ (150–450 GFLOP/s CPU GEMM) = ${ttftSecondsMin}–${ttftSecondsMax}s (${durationLabel})`,
    confidence: "ESTIMATED_RANGE",
  };
}
