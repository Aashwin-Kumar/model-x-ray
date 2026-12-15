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

  // 1. Native BF16 gate (advisory caveat on pre-Ampere GPUs like NVIDIA T4 Turing SM 7.5)
  const isBf16Selected =
    /\bBF16\b/.test(fmtUpper) && !/\b(Q4|Q8|INT4|INT8|FP8|NVFP4|MXFP4|1\.58)\b/.test(fmtUpper);
  if (isBf16Selected && isGpuTarget && !preset.capabilities.bf16) {
    const isTuring = preset.architecture === "nvidia-turing";
    warnings.push({
      code: "BF16_UNSUPPORTED",
      severity: "warning",
      title: `HARDWARE DTYPE CAVEAT — NO NATIVE BF16 ON ${preset.name}`,
      detail: isTuring
        ? "Turing (SM 7.5) lacks native BF16 Tensor Cores and FlashAttention-2. Run inference in float16 (or 4-bit/8-bit) with PyTorch SDPA—watch for FP16 NaNs on BF16-trained models. (BF16 mixed-precision training is unsupported on this GPU.)"
        : `${preset.name} (${ccLabel}) lacks native BF16 Tensor Cores. Run inference in float16 (or 4-bit/8-bit) instead of native BF16—watch for FP16 NaNs on BF16-trained models. (BF16 mixed-precision training is unsupported on this GPU.)`,
    });
  }

  // 2. Native FP8 gate (requires Ada SM 8.9 / Hopper SM 9.0 / Blackwell SM 10.0+)
  const isFp8Selected =
    /\b(FP8|F8_E4M3|F8_E5M2|MXFP8)\b/.test(fmtUpper) && !/\b(Q4|Q8)\b/.test(fmtUpper);
  if (isFp8Selected && !preset.capabilities.fp8) {
    warnings.push({
      code: "FP8_UNSUPPORTED",
      severity: "warning",
      title: `HARDWARE DTYPE CAVEAT — NO NATIVE FP8 ON ${preset.name}`,
      detail: `${preset.name} (${ccLabel}) does not support native FP8 tensor cores (requires NVIDIA SM 8.9/9.0+ Ada/Hopper/Blackwell). Running FP8 weights will require software dequantization to FP16/BF16 or fail to load.`,
    });
  }

  // 3. Native NVFP4 gate (requires Blackwell SM 10.0/12.0+)
  const isNvfp4Selected = requiresNvfp4OrDequant || /\bNVFP4\b/.test(fmtUpper);
  if (isNvfp4Selected && !preset.capabilities.nvfp4) {
    warnings.push({
      code: "NVFP4_UNSUPPORTED",
      severity: "warning",
      title: `HARDWARE DTYPE CAVEAT — NO NATIVE NVFP4 ON ${preset.name}`,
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
  readonly recurrentStateBytes?: number;
  readonly backend?: InferenceBackendId;
  readonly architecture?: CanonicalDevicePreset["architecture"];
  readonly hasFlashAttn?: boolean;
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
    recurrentStateBytes = 0,
    backend,
    architecture,
    hasFlashAttn,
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
  const kvReadBytesPerToken = Math.max(0, Math.round(kvCacheBytes));
  const stateReadBytesPerToken = Math.max(0, Math.round(recurrentStateBytes));
  const activeBytesPerToken =
    activeWeightBytes + kvReadBytesPerToken + stateReadBytesPerToken;

  const activeGBPerToken = Math.max(0.1, activeBytesPerToken / 1_000_000_000);
  const activeWeightGiB = Math.max(0.1, bytesToGiB(activeWeightBytes, 2));

  let [effMin, effMax] = efficiencyFactorRange;
  const isPreAmpereNvidia =
    architecture === "nvidia-turing" ||
    (hasFlashAttn === false && Boolean(architecture?.startsWith("nvidia-")));

  if (isCpuOffload) {
    effMin = 0.15;
    effMax = 0.28;
  } else if (requiresSoftwareDequant) {
    effMin = Math.min(effMin, 0.35);
    effMax = Math.min(effMax, 0.52);
  } else if (backend === "transformers") {
    // PyTorch transformers / SDPA achieves lower sustained bandwidth utilization than fused CUDA kernels
    effMin = Math.min(effMin, 0.5);
    effMax = Math.min(effMax, 0.65);
  }

  if (!isCpuOffload && isPreAmpereNvidia) {
    // Additional penalty on pre-Ampere GPUs (e.g., Turing SM 7.5) lacking FlashAttention-2 and native BF16
    effMin = Math.round(effMin * 0.78 * 100) / 100;
    effMax = Math.round(effMax * 0.78 * 100) / 100;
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
      ? ` + ${formatMemoryAuto(kvReadBytesPerToken)} KV`
      : "";
  const statePart =
    stateReadBytesPerToken > 0
      ? ` + ${formatMemoryAuto(stateReadBytesPerToken)} state`
      : "";

  const formulaText =
    `[${bwLabel} × ${effMinPct}–${effMaxPct}% eff.] ÷ (${activeWeightGiB} GiB active weights${kvPart}${statePart}) = ${tokPerSecMin}–${tokPerSecMax} tok/s${isCpuOffload ? " (PCIe/RAM offload penalty)" : ""}${isPreAmpereNvidia ? " (pre-Ampere SM < 8.0 penalty)" : ""}${memoryType ? ` · ${memoryType}` : ""}`;

  return {
    tokPerSecMin,
    tokPerSecMax,
    bandwidthGBpsMin: effBwMin,
    bandwidthGBpsMax: effBwMax,
    efficiencyRange: [effMin, effMax],
    activeWeightBytes,
    kvReadBytesPerToken: kvReadBytesPerToken + stateReadBytesPerToken,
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
 * Realistic CPU Prefill (Time-To-First-Token) Warning.
 * Computes estimated prompt-processing throughput `ppTokPerSec` from active parameters + CPU tier
 * and computes `ttftSeconds = ctxTokens / ppTokPerSec`.
 * Emits the `Slow CPU Prefill` warning ONLY when estimated full-prompt TTFT exceeds 30 seconds.
 */
export function calculateCpuPrefillWarning(params: {
  readonly isCpuOnly: boolean;
  readonly contextTokens: number;
  readonly activeParameterBillions: number | null;
  readonly cpuArchitecture?: "cpu-x86_64" | "cpu-arm64" | "mobile";
}): CpuPrefillWarning | null {
  const {
    isCpuOnly,
    contextTokens,
    activeParameterBillions,
    cpuArchitecture = "cpu-x86_64",
  } = params;

  if (!isCpuOnly) return null;
  if (contextTokens < 1024) return null;
  if (activeParameterBillions === null || activeParameterBillions <= 0) {
    return null;
  }

  // Sustained quantized CPU GEMM throughput (GFLOP/s):
  // - x86-64 desktop/laptop (AVX2/AVX-512): 200 (thin laptop) -> 550 (desktop multi-core)
  // - ARM64 laptop/mobile NEON/SME: 140 -> 380
  const [minGflops, maxGflops] =
    cpuArchitecture === "cpu-arm64" || cpuArchitecture === "mobile"
      ? [140, 380]
      : [200, 550];

  // Prompt processing tokens/sec: ppTokPerSec = sustainedGflops / (2 * activeParamsB)
  const ppTokPerSecMin = Math.max(
    1,
    minGflops / (2 * activeParameterBillions)
  );
  const ppTokPerSecMax = Math.max(
    ppTokPerSecMin,
    maxGflops / (2 * activeParameterBillions)
  );

  const ttftSecondsMin = Math.max(1, Math.round(contextTokens / ppTokPerSecMax));
  const ttftSecondsMax = Math.max(
    ttftSecondsMin + 2,
    Math.round(contextTokens / ppTokPerSecMin)
  );

  // Trigger Slow CPU Prefill ONLY when full-prompt TTFT exceeds 30 seconds
  if (ttftSecondsMax <= 30) {
    return null;
  }

  const ctxShort =
    contextTokens >= 1024
      ? `${Math.round(contextTokens / 1024)}K`
      : `${contextTokens}`;
  const durationLabel = formatTtftDurationRange(ttftSecondsMin, ttftSecondsMax);
  const ppMinFmt = Math.round(ppTokPerSecMin);
  const ppMaxFmt = Math.round(ppTokPerSecMax);

  return {
    promptTokens: contextTokens,
    ttftSecondsMin,
    ttftSecondsMax,
    badgeLabel: "Slow CPU Prefill",
    detail: `${ctxShort} full-prompt prefill estimated at ${durationLabel} on CPU (${ppMinFmt}–${ppMaxFmt} prompt tok/s for ${activeParameterBillions.toFixed(1).replace(/\.0$/, "")}B active params).`,
    formulaText: `${contextTokens.toLocaleString("en-US")} prompt tokens ÷ (${ppMinFmt}–${ppMaxFmt} pp tok/s from ${minGflops}–${maxGflops} GFLOP/s ÷ 2×${activeParameterBillions.toFixed(2)}B active params) = ${ttftSecondsMin}–${ttftSecondsMax}s (${durationLabel})`,
    confidence: "ESTIMATED_RANGE",
  };
}
