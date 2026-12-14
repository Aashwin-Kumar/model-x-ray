import {
  calculateDecodeSpeedRange,
  calculateDispatchedKvAndState,
  extractLayerArchitectureDispatch,
  findCanonicalDevicePreset,
  gibToBytes,
  resolveTextConfigLayer,
} from "@/core/sizing-engine";
import { extractVerifiedModelMetadata } from "./compatibility-engine";
import type { HfBinaryInspection } from "./hf-client";
import type {
  CompatibilityLevel,
  HardwareAnalysis,
  HardwareTierId,
  HardwareTierVerdict,
  HfConfigJson,
  HfModelApiResponse,
  MemoryFootprint,
  MemoryPrecisionOption,
  ParameterSource,
  WorkloadFamily,
} from "./types";

const BYTES_PER_GB = 1024 ** 3;
const DEFAULT_CONTEXT_TOKENS = 4096;

interface HardwareTierProfile {
  readonly tierId: HardwareTierId;
  readonly canonicalPresetId: string;
  readonly name: string;
  readonly specSummary: string;
  readonly comfortableGb: number;
  readonly maxUsableGb: number;
  readonly heavyLabel: string;
}

const HARDWARE_TIER_PROFILES: readonly HardwareTierProfile[] = [
  {
    tierId: "standard-pc",
    canonicalPresetId: "cpu-intel-core",
    name: "Standard PC / Laptop",
    specSummary: "8–16 GB System RAM, CPU Only",
    comfortableGb: 4.5,
    maxUsableGb: 10.5,
    heavyLabel: "Too Heavy",
  },
  {
    tierId: "apple-silicon",
    canonicalPresetId: "apple-m-pro",
    name: "Apple Silicon Mac",
    specSummary: "16–32 GB Unified Memory",
    comfortableGb: 12.0,
    maxUsableGb: 24.0,
    heavyLabel: "Needs 64GB+ Studio",
  },
  {
    tierId: "gaming-gpu",
    canonicalPresetId: "gpu-rtx-4070-12",
    name: "Gaming / Creator PC",
    specSummary: "8–16 GB Dedicated GPU VRAM",
    comfortableGb: 7.0,
    maxUsableGb: 14.5,
    heavyLabel: "Exceeds Consumer VRAM",
  },
  {
    tierId: "workstation-cloud",
    canonicalPresetId: "cloud-l40s-48",
    name: "Workstation / Cloud GPU",
    specSummary: "24–80 GB VRAM (RTX 4090 / A100)",
    comfortableGb: 22.0,
    maxUsableGb: 72.0,
    heavyLabel: "Multi-GPU Required",
  },
];

const EMBEDDING_PIPELINES = new Set([
  "feature-extraction",
  "sentence-similarity",
]);

const CLASSIFIER_PIPELINES = new Set([
  "text-classification",
  "token-classification",
  "fill-mask",
  "zero-shot-classification",
  "image-classification",
]);

const AUDIO_PIPELINES = new Set([
  "automatic-speech-recognition",
  "text-to-speech",
  "audio-classification",
  "audio-to-audio",
]);

const DIFFUSION_PIPELINES = new Set([
  "text-to-image",
  "image-to-image",
  "text-to-video",
]);

const LLM_PIPELINES = new Set([
  "text-generation",
  "image-text-to-text",
  "text2text-generation",
  "summarization",
  "translation",
]);

function roundToTwo(value: number): number {
  return Math.round(value * 100) / 100;
}

export function classifyWorkloadFamily(
  metadata: HfModelApiResponse,
  config: HfConfigJson | null = null
): WorkloadFamily {
  const tag = (metadata.pipeline_tag ?? metadata.cardData?.pipeline_tag ?? "")
    .toLowerCase()
    .trim();

  if (EMBEDDING_PIPELINES.has(tag)) return "embedding";
  if (CLASSIFIER_PIPELINES.has(tag)) return "classifier";
  if (AUDIO_PIPELINES.has(tag)) return "audio";
  if (DIFFUSION_PIPELINES.has(tag)) return "diffusion";
  if (LLM_PIPELINES.has(tag)) return "llm";

  // Infer from config architecture if pipeline_tag was omitted
  const arch = (
    config?.architectures?.[0] ??
    metadata.config?.architectures?.[0] ??
    ""
  ).toLowerCase();
  if (arch.includes("forcausallm") || arch.includes("lmheadmodel") || arch.includes("forconditionalgeneration")) {
    return arch.includes("whisper") ? "audio" : "llm";
  }
  if (arch.includes("classification") || arch.includes("maskedlm")) {
    return "classifier";
  }
  if (arch.endsWith("model") && (arch.includes("bert") || arch.includes("mpnet"))) {
    return "embedding";
  }

  return "llm";
}

function detectNativePrecision(
  repoId: string,
  metadata: HfModelApiResponse,
  config: HfConfigJson | null
): string | null {
  const quantMethod = config?.quantization_config?.quant_method?.toLowerCase() ?? "";
  if (quantMethod === "mxfp4" || /mxfp4|gpt-oss-(?:20|120)b/i.test(repoId)) {
    return "Native MXFP4";
  }
  if (
    quantMethod === "bitnet" ||
    /bitnet|b1\.58|1\.58-?bit/i.test(repoId)
  ) {
    return "Native 1.58-bit";
  }
  if (config?.quantization_config?.quant_method) {
    const method = config.quantization_config.quant_method.toUpperCase();
    const bits = config.quantization_config.bits;
    return bits ? `${method} (${bits}-bit)` : method;
  }

  const paramMap = metadata.safetensors?.parameters;
  if (paramMap && Object.keys(paramMap).length > 0) {
    // Pick dominant tensor dtype by parameter count
    let bestKey = "";
    let bestCount = -1;
    for (const [dtype, count] of Object.entries(paramMap)) {
      if (typeof count === "number" && count > bestCount) {
        bestCount = count;
        bestKey = dtype;
      }
    }
    const dtypeLabels: Record<string, string> = {
      BF16: "BF16 (16-bit)",
      F16: "FP16 (16-bit)",
      F32: "FP32 (32-bit)",
      F8_E4M3: "FP8 (8-bit)",
      F8_E5M2: "FP8 (8-bit)",
      I8: "INT8 (8-bit)",
      U8: "INT8 / quantized",
      I4: "INT4 (4-bit)",
    };
    if (bestKey) {
      return dtypeLabels[bestKey] ?? bestKey;
    }
  }

  if (/gguf/i.test(repoId)) return "GGUF (Multi-quant)";
  if (/awq/i.test(repoId)) return "AWQ (4-bit)";
  if (/gptq/i.test(repoId)) return "GPTQ (4-bit)";
  if (/fp8/i.test(repoId)) return "FP8 (8-bit)";

  return null;
}

/**
 * Computes realistic 4K-context FP16 KV-cache footprint directly from config.json
 * when transformer dimensions are published (generative LLMs only).
 */
export function calculateKvCache4kGb(
  config: HfConfigJson | null,
  paramsInBillions: number,
  workloadFamily: WorkloadFamily
): number {
  if (workloadFamily !== "llm") {
    return 0;
  }

  const dispatch = extractLayerArchitectureDispatch(config);
  const { primary: txtCfg, fallback: rootCfg } = resolveTextConfigLayer(config);
  const pickPos = (...vals: unknown[]): number | null => {
    for (const v of vals) {
      if (typeof v === "number" && Number.isFinite(v) && v > 0) return v;
    }
    return null;
  };
  const hiddenSize = pickPos(txtCfg.hidden_size, txtCfg.d_model, rootCfg.hidden_size, rootCfg.d_model);
  const attnHeads = pickPos(txtCfg.num_attention_heads, rootCfg.num_attention_heads);
  const kvHeads =
    pickPos(txtCfg.num_key_value_heads, rootCfg.num_key_value_heads) ??
    attnHeads;
  const explicitHeadDim = pickPos(txtCfg.head_dim, rootCfg.head_dim);
  const headDim =
    explicitHeadDim ??
    (hiddenSize && attnHeads ? Math.floor(hiddenSize / attnHeads) : null);

  if (dispatch.totalLayers > 0) {
    const kvRes = calculateDispatchedKvAndState({
      dispatch,
      workloadFamily,
      numKeyValueHeads: kvHeads,
      headDim,
      hiddenSize,
      contextTokens: DEFAULT_CONTEXT_TOKENS,
      batchSize: 1,
      kvPrecision: "fp16",
    });
    if (kvRes.totalStateBytes !== null) {
      return roundToTwo(Math.max(0.05, kvRes.totalStateBytes / BYTES_PER_GB));
    }
  }

  return roundToTwo(Math.max(0.15, paramsInBillions * 0.06));
}

export function parseParameterCountFromName(repoId: string): number | null {
  const modelPart = repoId.includes("/") ? repoId.split("/")[1] ?? repoId : repoId;

  const moeMatch = modelPart.match(
    /(?:^|[-_.\s])(\d+)x(\d+(?:\.\d+)?)\s*([bB])(?:$|[-_.\s])/
  );
  if (moeMatch && moeMatch[1] && moeMatch[2]) {
    const experts = Number.parseFloat(moeMatch[1]);
    const perExpertBillions = Number.parseFloat(moeMatch[2]);
    if (
      Number.isFinite(experts) &&
      Number.isFinite(perExpertBillions) &&
      experts > 0 &&
      perExpertBillions > 0
    ) {
      const sharedFactor = experts > 1 ? 0.835 : 1.0;
      return Math.round(experts * perExpertBillions * sharedFactor * 1e9);
    }
  }

  const billionMatch = modelPart.match(
    /(?:^|[-_.\s])(\d+(?:\.\d+)?)\s*([bB])(?:$|[-_.\s])/
  );
  if (billionMatch && billionMatch[1]) {
    const billions = Number.parseFloat(billionMatch[1]);
    if (Number.isFinite(billions) && billions > 0 && billions <= 5000) {
      return Math.round(billions * 1e9);
    }
  }

  const millionMatch = modelPart.match(
    /(?:^|[-_.\s])(\d+(?:\.\d+)?)\s*([mM])(?:$|[-_.\s])/
  );
  if (millionMatch && millionMatch[1]) {
    const millions = Number.parseFloat(millionMatch[1]);
    if (Number.isFinite(millions) && millions > 0 && millions < 10000) {
      return Math.round(millions * 1e6);
    }
  }

  return null;
}

function estimateParamsFromSiblings(metadata: HfModelApiResponse): number | null {
  const siblings = metadata.siblings;
  if (!siblings || siblings.length === 0) return null;

  let safetensorsBytes = 0;
  let binBytes = 0;

  for (const file of siblings) {
    if (typeof file.size !== "number" || file.size <= 0) continue;
    const name = file.rfilename.toLowerCase();
    if (name.endsWith(".safetensors") && !name.includes("consolidated")) {
      safetensorsBytes += file.size;
    } else if (name.endsWith(".bin") && name.includes("pytorch_model")) {
      binBytes += file.size;
    }
  }

  const weightBytes = safetensorsBytes > 0 ? safetensorsBytes : binBytes;
  if (weightBytes <= 0) return null;

  return Math.round(weightBytes / 2);
}

const KNOWN_MOE_ACTIVE_BILLIONS: ReadonlyArray<{
  readonly pattern: RegExp;
  readonly activeBillions: number;
}> = [
  { pattern: /(?:^|\/)gpt-oss-20b(?:$|[-_])/i, activeBillions: 3.6 },
  { pattern: /(?:^|\/)gpt-oss-120b(?:$|[-_])/i, activeBillions: 5.1 },
  { pattern: /deepseek-(?:coder-)?v2-lite/i, activeBillions: 2.4 },
  { pattern: /mixtral-8x7b/i, activeBillions: 12.9 },
  { pattern: /mixtral-8x22b/i, activeBillions: 39.0 },
  { pattern: /deepseek-(?:v3|r1)(?:$|[-_])/i, activeBillions: 37.0 },
];

function detectActiveParameterBillions(
  repoId: string,
  config: HfConfigJson | null,
  totalBillions: number | null
): { activeBillions: number | null; isMoE: boolean } {
  if (totalBillions === null) {
    return { activeBillions: null, isMoE: false };
  }

  const activeTagMatch = repoId.match(
    /(?:^|[-_.\s])A(\d+(?:\.\d+)?)\s*([bB])(?:$|[-_.\s])/
  );
  if (activeTagMatch && activeTagMatch[1]) {
    const parsed = Number.parseFloat(activeTagMatch[1]);
    if (Number.isFinite(parsed) && parsed > 0 && parsed < totalBillions) {
      return { activeBillions: roundToTwo(parsed), isMoE: true };
    }
  }

  const { primary: txtCfg, fallback: rootCfg } = resolveTextConfigLayer(config);
  const pickPos = (...vals: unknown[]): number | null => {
    for (const v of vals) {
      if (typeof v === "number" && Number.isFinite(v) && v > 0) return v;
    }
    return null;
  };
  const totalExperts = pickPos(
    txtCfg.n_routed_experts,
    txtCfg.num_local_experts,
    txtCfg.num_experts,
    rootCfg.n_routed_experts,
    rootCfg.num_local_experts,
    rootCfg.num_experts
  );
  const activeExperts = pickPos(
    txtCfg.num_experts_per_tok,
    rootCfg.num_experts_per_tok
  );

  if (
    totalExperts &&
    activeExperts &&
    totalExperts > 1 &&
    activeExperts > 0 &&
    activeExperts < totalExperts
  ) {
    const activeRatio = 0.12 + 0.88 * (activeExperts / totalExperts);
    return {
      activeBillions: roundToTwo(totalBillions * activeRatio),
      isMoE: true,
    };
  }

  for (const known of KNOWN_MOE_ACTIVE_BILLIONS) {
    if (known.pattern.test(repoId) && known.activeBillions < totalBillions) {
      return {
        activeBillions: roundToTwo(known.activeBillions),
        isMoE: true,
      };
    }
  }

  return { activeBillions: totalBillions, isMoE: false };
}

export function formatParameterCount(parameterCount: number | null): string {
  if (parameterCount === null || parameterCount <= 0) {
    return "Unknown";
  }
  if (parameterCount >= 1e9) {
    const billions = parameterCount / 1e9;
    return billions >= 100
      ? `${Math.round(billions)}B`
      : `${Number(billions.toFixed(2))}B`;
  }
  if (parameterCount >= 1e6) {
    const millions = parameterCount / 1e6;
    return `${Math.round(millions)}M`;
  }
  return `${Math.round(parameterCount / 1e3)}K`;
}

function buildRelevantPrecisionOptions(
  paramsInBillions: number,
  overhead: number,
  workloadFamily: WorkloadFamily,
  nativePrecision: string | null
): readonly MemoryPrecisionOption[] {
  const fp32Weights = roundToTwo(paramsInBillions * 4.0);
  const fp16Weights = roundToTwo(paramsInBillions * 2.0);
  const int8Weights = roundToTwo(paramsInBillions * 1.05);
  const int4Weights = roundToTwo(paramsInBillions * 0.58);

  const fp32Total = roundToTwo(fp32Weights + overhead);
  const fp16Total = roundToTwo(fp16Weights + overhead);
  const int8Total = roundToTwo(int8Weights + overhead);
  const int4Total = roundToTwo(int4Weights + overhead);

  // Embeddings & classifiers: pros run these in FP16 or FP32, never 4-bit Q4!
  if (workloadFamily === "embedding" || workloadFamily === "classifier") {
    return [
      {
        id: "fp16",
        label: "16-bit (FP16 / BF16)",
        sublabel: "Standard production precision: full retrieval/classification accuracy",
        totalGb: fp16Total,
        weightsGb: fp16Weights,
        recommended: true,
      },
      {
        id: "fp32",
        label: "32-bit (FP32)",
        sublabel: "Default CPU PyTorch precision without half-precision casting",
        totalGb: fp32Total,
        weightsGb: fp32Weights,
        recommended: false,
      },
    ];
  }

  // Speech / Audio (Whisper, TTS): run in FP16 or INT8 (CTranslate2 / faster-whisper)
  if (workloadFamily === "audio") {
    return [
      {
        id: "int8",
        label: "8-bit (faster-whisper / INT8)",
        sublabel: "Halves memory with virtually identical transcription accuracy",
        totalGb: int8Total,
        weightsGb: int8Weights,
        recommended: false,
      },
      {
        id: "fp16",
        label: "16-bit (FP16 Standard)",
        sublabel: "Native half-precision audio inference",
        totalGb: fp16Total,
        weightsGb: fp16Weights,
        recommended: true,
      },
    ];
  }

  // Image / Video Diffusion: FP8 / 8-bit offload vs native FP16/BF16
  if (workloadFamily === "diffusion") {
    return [
      {
        id: "int8",
        label: "FP8 / 8-bit Quantized",
        sublabel: "Fits consumer GPUs with minimal visual quality loss",
        totalGb: int8Total,
        weightsGb: int8Weights,
        recommended: fp16Total > 14,
      },
      {
        id: "fp16",
        label: "16-bit (BF16 / FP16 Native)",
        sublabel: "Full studio quality weights + VAE & text encoder overhead",
        totalGb: fp16Total,
        weightsGb: fp16Weights,
        recommended: fp16Total <= 14,
      },
    ];
  }

  // Native 1.58-bit ternary LLMs (BitNet b1.58): ~0.22 B/param packed weights
  if (nativePrecision && /1\.58-bit/i.test(nativePrecision)) {
    const bitnetWeights = roundToTwo(paramsInBillions * 0.22);
    const bitnetTotal = roundToTwo(bitnetWeights + overhead);
    return [
      {
        id: "int4",
        label: "Native 1.58-bit",
        sublabel: "Published natively as ternary {-1, 0, +1} weights (bitnet.cpp)",
        totalGb: bitnetTotal,
        weightsGb: bitnetWeights,
        recommended: true,
      },
    ];
  }

  // Native MXFP4 / Pre-quantized 4-bit LLM repos (MXFP4 / AWQ / GPTQ): only show native 4-bit!
  if (nativePrecision && /(mxfp4|awq|gptq|4-bit)/i.test(nativePrecision)) {
    return [
      {
        id: "int4",
        label: /mxfp4/i.test(nativePrecision)
          ? "Native MXFP4"
          : `Pre-quantized ${nativePrecision}`,
        sublabel: "Published directly as 4-bit weights + 4K KV cache",
        totalGb: int4Total,
        weightsGb: int4Weights,
        recommended: true,
      },
    ];
  }

  // Standard Generative LLMs / VLMs
  return [
    {
      id: "int4",
      label: "4-bit (Q4_K_M / AWQ)",
      sublabel: "Best memory-to-quality balance for local inference",
      totalGb: int4Total,
      weightsGb: int4Weights,
      recommended: paramsInBillions >= 3,
    },
    {
      id: "int8",
      label: "8-bit (Q8_0 / FP8)",
      sublabel: "Near-lossless quality when you have extra RAM/VRAM",
      totalGb: int8Total,
      weightsGb: int8Weights,
      recommended: paramsInBillions > 0.8 && paramsInBillions < 3,
    },
    {
      id: "fp16",
      label: "16-bit (BF16 / FP16)",
      sublabel: "Uncompressed native weights",
      totalGb: fp16Total,
      weightsGb: fp16Weights,
      recommended: paramsInBillions <= 0.8,
    },
  ];
}

export function calculateMemoryFootprint(
  paramsInBillions: number,
  config: HfConfigJson | null = null,
  workloadFamily: WorkloadFamily = "llm",
  nativePrecision: string | null = null
): MemoryFootprint {
  const kvCache4kGb = calculateKvCache4kGb(config, paramsInBillions, workloadFamily);

  const runtimeOverheadGb =
    workloadFamily === "diffusion"
      ? 2.5
      : workloadFamily === "embedding" || workloadFamily === "classifier" || workloadFamily === "audio"
        ? roundToTwo(Math.max(0.2, paramsInBillions * 0.15))
        : roundToTwo(Math.max(0.25, paramsInBillions * 0.04));

  const overhead = kvCache4kGb + runtimeOverheadGb;
  const relevantOptions = buildRelevantPrecisionOptions(
    paramsInBillions,
    overhead,
    workloadFamily,
    nativePrecision
  );

  return {
    fp16Gb: roundToTwo(paramsInBillions * 2.0 + overhead),
    int8Gb: roundToTwo(paramsInBillions * 1.05 + overhead),
    int4Gb: roundToTwo(paramsInBillions * 0.58 + overhead),
    kvCache4kGb,
    runtimeOverheadGb,
    defaultEvalPrecision: workloadFamily === "llm" ? "INT4 (Q4)" : "FP16",
    relevantOptions,
  };
}

export function evaluateHardwareTiers(
  memory: MemoryFootprint | null,
  activeParamBillions: number | null = null,
  workloadFamily: WorkloadFamily = "llm"
): readonly HardwareTierVerdict[] {
  if (memory === null) {
    return HARDWARE_TIER_PROFILES.map((profile) => ({
      tierId: profile.tierId,
      name: profile.name,
      specSummary: profile.specSummary,
      level: "unknown",
      label: "Size Unknown",
      explanation:
        "Model size was not published in the repository metadata, so memory fit cannot be verified automatically.",
      estimatedTokPerSec: null,
      recommendedPrecision: "Unknown",
    }));
  }

  const useFp16ForEval = memory.defaultEvalPrecision === "FP16";
  const requiredGb = useFp16ForEval ? memory.fp16Gb : memory.int4Gb;

  const activeWeightGb =
    activeParamBillions !== null
      ? Math.max(0.25, activeParamBillions * (useFp16ForEval ? 2.0 : 0.58))
      : Math.max(0.25, requiredGb - memory.kvCache4kGb - memory.runtimeOverheadGb);

  return HARDWARE_TIER_PROFILES.map((profile) => {
    const fitsMax = requiredGb <= profile.maxUsableGb;
    const fitsComfortably = requiredGb <= profile.comfortableGb;

    if (!fitsMax) {
      return {
        tierId: profile.tierId,
        name: profile.name,
        specSummary: profile.specSummary,
        level: "heavy",
        label: profile.heavyLabel,
        explanation: `Needs ~${requiredGb} GB (${memory.defaultEvalPrecision}), exceeding ~${profile.maxUsableGb} GB usable memory on this tier.`,
        estimatedTokPerSec: null,
        recommendedPrecision: "Multi-GPU / Cloud",
      };
    }

    let recommendedPrecision: HardwareTierVerdict["recommendedPrecision"] =
      memory.defaultEvalPrecision;
    if (!useFp16ForEval) {
      if (memory.fp16Gb <= profile.comfortableGb) {
        recommendedPrecision = "FP16";
      } else if (memory.int8Gb <= profile.comfortableGb) {
        recommendedPrecision = "INT8";
      } else {
        recommendedPrecision = "INT4 (Q4)";
      }
    }

    if (workloadFamily !== "llm") {
      const level: CompatibilityLevel = fitsComfortably ? "instant" : "smooth";
      const label =
        profile.tierId === "gaming-gpu" && !fitsComfortably
          ? "Smooth in 16GB VRAM"
          : fitsComfortably
            ? "Instant"
            : "Smooth";
      return {
        tierId: profile.tierId,
        name: profile.name,
        specSummary: profile.specSummary,
        level,
        label,
        explanation: `Requires ~${requiredGb} GB in ${memory.defaultEvalPrecision}, fitting ${
          fitsComfortably ? "easily" : "cleanly"
        } on this tier.`,
        estimatedTokPerSec: null,
        recommendedPrecision,
      };
    }

    const preset = findCanonicalDevicePreset(profile.canonicalPresetId);
    const speedRange =
      preset &&
      preset.bandwidthGBpsMin !== null &&
      preset.bandwidthGBpsMax !== null
        ? calculateDecodeSpeedRange({
            bandwidthGBpsMin: preset.bandwidthGBpsMin,
            bandwidthGBpsMax: preset.bandwidthGBpsMax,
            efficiencyFactorRange: preset.efficiencyFactorRange,
            residentWeightBytes: gibToBytes(activeWeightGb),
            totalParameters: null,
            activeParameters: null,
            kvCacheBytes: gibToBytes(memory.kvCache4kGb),
            isGenericBandwidthRange: Boolean(preset.isGenericBandwidthRange),
            memoryType: preset.memoryType,
          })
        : null;

    const estimatedTokPerSec = speedRange
      ? Math.round((speedRange.tokPerSecMin + speedRange.tokPerSecMax) / 2)
      : 1;
    const speedDisplay = speedRange
      ? speedRange.displayText
      : `est. ${estimatedTokPerSec} tok/s`;

    let level: CompatibilityLevel;
    let label: string;

    if (estimatedTokPerSec >= 35 && fitsComfortably) {
      level = "instant";
      label = "Instant";
    } else if (estimatedTokPerSec >= 15) {
      level = "smooth";
      label =
        profile.tierId === "gaming-gpu" && !fitsComfortably
          ? "Smooth in 16GB VRAM"
          : "Smooth";
    } else {
      level = "usable";
      label = "Usable / Slow";
    }

    return {
      tierId: profile.tierId,
      name: profile.name,
      specSummary: profile.specSummary,
      level,
      label,
      explanation: `Uses ~${requiredGb} GB at 4-bit (${speedDisplay}).`,
      estimatedTokPerSec,
      recommendedPrecision,
    };
  });
}

export function analyzeHardware(
  repoId: string,
  metadata: HfModelApiResponse,
  config: HfConfigJson | null = null,
  binaryInspection?: HfBinaryInspection
): HardwareAnalysis {
  let parameterCount: number | null = null;
  let parameterSource: ParameterSource = "unknown";

  if (
    typeof metadata.safetensors?.total === "number" &&
    metadata.safetensors.total > 0
  ) {
    parameterCount = metadata.safetensors.total;
    parameterSource = "safetensors";
  } else {
    const fromSiblings = estimateParamsFromSiblings(metadata);
    if (fromSiblings !== null) {
      parameterCount = fromSiblings;
      parameterSource = "weight-files";
    } else {
      const parsed = parseParameterCountFromName(repoId);
      if (parsed !== null) {
        parameterCount = parsed;
        parameterSource = "repo-name";
      }
    }
  }

  const parameterBillions =
    parameterCount !== null ? parameterCount / 1e9 : null;
  const workloadFamily = classifyWorkloadFamily(metadata, config);
  const nativePrecision = detectNativePrecision(repoId, metadata, config);
  const embeddingDimension =
    workloadFamily === "embedding" && typeof config?.hidden_size === "number"
      ? config.hidden_size
      : null;

  const { activeBillions, isMoE } = detectActiveParameterBillions(
    repoId,
    config,
    parameterBillions
  );

  const memory =
    parameterBillions !== null
      ? calculateMemoryFootprint(
          parameterBillions,
          config,
          workloadFamily,
          nativePrecision
        )
      : null;

  const verifiedMetadata = extractVerifiedModelMetadata(
    repoId,
    metadata,
    config,
    binaryInspection
  );

  return {
    workloadFamily,
    verifiedMetadata,
    parameterCount,
    parameterBillions:
      parameterBillions !== null ? roundToTwo(parameterBillions) : null,
    activeParameterBillions: activeBillions,
    isMoE,
    nativePrecision,
    embeddingDimension,
    parameterDisplay: formatParameterCount(parameterCount),
    parameterSource,
    memory,
    tiers: evaluateHardwareTiers(memory, activeBillions, workloadFamily),
  };
}
