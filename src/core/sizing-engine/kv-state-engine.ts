import type { HfConfigJson, WorkloadFamily } from "@/lib/analyzer/types";
import type {
  InferenceBackendId,
  KvAndStateCalculation,
  KvQuantizationMode,
  LayerArchitectureDispatch,
  LinearLayerSubtype,
  MaxContextAuditBreakdown,
} from "./types";
import { BYTES_PER_MIB, formatMemoryAuto, formatMiB, gibToBytes } from "./units";

/**
 * Exact KV-cache storage bytes per scalar element (K or V).
 * - FP16 / BF16: 2.0 bytes/elem
 * - Q8_0 (GGML block of 32 int8 + 2B fp16 scale = 34B / 32): 1.0625 bytes/elem (53.125% of FP16)
 * - Q4_0 (GGML block of 32 int4 + 2B fp16 scale = 18B / 32): 0.5625 bytes/elem (28.125% of FP16)
 * - NVFP4 (16 × 4-bit E2M1 + 1 × 8-bit FP8 scale = 9B / 16): 0.5625 bytes/elem
 */
export function getKvBytesPerElement(kvMode: KvQuantizationMode): number {
  switch (kvMode) {
    case "fp16":
      return 2.0;
    case "q8":
      return 34 / 32; // 1.0625
    case "q4":
      return 18 / 32; // 0.5625
    case "nvfp4":
      return 9 / 16; // 0.5625 (exact NVFP4 block: 16x E2M1 + 1x FP8 scale)
  }
}

export function getKvPrecisionLabel(kvMode: KvQuantizationMode): string {
  switch (kvMode) {
    case "fp16":
      return "FP16";
    case "q8":
      return "Q8_0";
    case "q4":
      return "Q4_0";
    case "nvfp4":
      return "NVFP4";
  }
}

function readNum(...candidates: unknown[]): number | null {
  for (const candidate of candidates) {
    if (typeof candidate === "number" && Number.isFinite(candidate) && candidate > 0) {
      return candidate;
    }
  }
  return null;
}

/**
 * Resolves the primary text/language decoder config object for multimodal VLMs
 * (e.g., Qwen3.5, Qwen4, Gemma 3, InternVL, Phi-Vision) by checking nested
 * `config.text_config` and `config.language_config` BEFORE falling back to top-level keys.
 */
export function resolveTextConfigLayer(
  config: HfConfigJson | Record<string, unknown> | null | undefined
): {
  readonly primary: Record<string, unknown>;
  readonly fallback: Record<string, unknown>;
} {
  const root = (config ?? {}) as Record<string, unknown>;
  const textCfg =
    root.text_config && typeof root.text_config === "object"
      ? (root.text_config as Record<string, unknown>)
      : null;
  const langCfg =
    root.language_config && typeof root.language_config === "object"
      ? (root.language_config as Record<string, unknown>)
      : null;
  const nested = textCfg ?? langCfg;
  return {
    primary: nested ?? root,
    fallback: root,
  };
}

/**
 * Parses `config.json` (preferring nested `text_config` / `language_config` for VLMs
 * before falling back to top-level keys) into an explicit per-layer dispatch table across
 * Full Attention, Sliding Window, Linear/Recurrent Hybrid (DeltaNet / Mamba / RWKV), and MLA layers.
 */
export function extractLayerArchitectureDispatch(
  config: HfConfigJson | null,
  architectureName: string | null = null,
  repoId: string = ""
): LayerArchitectureDispatch {
  const { primary: txt, fallback: cfg } = resolveTextConfigLayer(config);

  const totalLayers =
    readNum(
      txt.num_hidden_layers,
      txt.n_layer,
      cfg.num_hidden_layers,
      cfg.n_layer
    ) ?? 0;

  const modelTypeLower = String(
    txt.model_type ?? cfg.model_type ?? ""
  ).toLowerCase();
  const archLower = String(
    architectureName ??
      (Array.isArray(cfg.architectures) ? cfg.architectures[0] : "") ??
      (Array.isArray(txt.architectures) ? txt.architectures[0] : "") ??
      ""
  ).toLowerCase();
  const combinedId = `${repoId.toLowerCase()} ${archLower} ${modelTypeLower}`;

  const kvLoraRank = readNum(txt.kv_lora_rank, cfg.kv_lora_rank);
  const qkRopeHeadDim = readNum(txt.qk_rope_head_dim, cfg.qk_rope_head_dim);

  const slidingWindowSize = readNum(
    txt.sliding_window_size,
    txt.sliding_window,
    cfg.sliding_window_size,
    cfg.sliding_window
  );

  const linearNumKeyHeads = readNum(
    txt.linear_num_key_heads,
    cfg.linear_num_key_heads
  );
  const linearNumValueHeads = readNum(
    txt.linear_num_value_heads,
    cfg.linear_num_value_heads
  );
  const linearKeyHeadDim = readNum(
    txt.linear_key_head_dim,
    cfg.linear_key_head_dim
  );
  const linearValueHeadDim = readNum(
    txt.linear_value_head_dim,
    cfg.linear_value_head_dim
  );
  const linearConvKernel = readNum(
    txt.linear_conv_kernel_dim,
    txt.conv_kernel,
    txt.d_conv,
    txt.mamba_d_conv,
    cfg.linear_conv_kernel_dim,
    cfg.conv_kernel,
    cfg.d_conv,
    cfg.mamba_d_conv
  );
  const mambaExpand = readNum(
    txt.expand,
    txt.mamba_expand,
    cfg.expand,
    cfg.mamba_expand
  );
  const mambaStateSize = readNum(
    txt.d_state,
    txt.state_size,
    txt.mamba_d_state,
    cfg.d_state,
    cfg.state_size,
    cfg.mamba_d_state
  );

  const loopCfg = (txt.loop_config ?? cfg.loop_config) as
    | { core_start?: number; core_end?: number; num_passes?: number }
    | undefined;
  const loopPasses =
    typeof loopCfg?.num_passes === "number" && loopCfg.num_passes > 1
      ? loopCfg.num_passes
      : null;
  const loopCoreLayers =
    typeof loopCfg?.core_start === "number" &&
    typeof loopCfg?.core_end === "number"
      ? Math.max(0, loopCfg.core_end - loopCfg.core_start)
      : null;

  // Optional QSA / sparse-attention Indexer head (e.g., Qwen4-35B-A3B: 1 shared head, head_dim = 128, FP8)
  const qsaCfg = (txt.qsa_config ?? cfg.qsa_config ?? txt.indexer_config ?? cfg.indexer_config) as
    | { num_heads?: number; n_heads?: number; head_dim?: number; indexer_head_dim?: number }
    | undefined;
  const qsaIndexerHeadDim = readNum(
    qsaCfg?.head_dim,
    qsaCfg?.indexer_head_dim,
    txt.qsa_indexer_head_dim,
    txt.indexer_head_dim,
    cfg.qsa_indexer_head_dim,
    cfg.indexer_head_dim
  );
  const qsaIndexerHeads =
    readNum(
      qsaCfg?.num_heads,
      qsaCfg?.n_heads,
      txt.qsa_indexer_n_heads,
      txt.indexer_n_heads,
      cfg.qsa_indexer_n_heads,
      cfg.indexer_n_heads
    ) ?? (qsaIndexerHeadDim !== null ? 1 : null);

  const isDeltaNetHint =
    linearNumValueHeads !== null ||
    linearKeyHeadDim !== null ||
    /qwen3[._-]?5|qwen3[._-]?next|qwen4|deltanet|gated_delta/i.test(combinedId);

  const detectLinearSubtype = (token?: string): LinearLayerSubtype => {
    const t = (token ?? "").toLowerCase();
    if (t.includes("delta") || t.includes("linear") || isDeltaNetHint) {
      return "gated-deltanet";
    }
    if (t.includes("rwkv") || /\brwkv\b/.test(combinedId)) {
      return "rwkv";
    }
    if (t.includes("mamba") || t.includes("ssm") || /mamba|jamba|zamba|nemotron|granite/.test(combinedId)) {
      return "mamba";
    }
    return "linear-generic";
  };

  // 1. Explicit `layer_types` array (preferring nested text_config/language_config for VLMs)
  const rawLayerTypes = Array.isArray(txt.layer_types)
    ? (txt.layer_types as unknown[]).filter((v): v is string => typeof v === "string")
    : Array.isArray(cfg.layer_types)
      ? (cfg.layer_types as unknown[]).filter((v): v is string => typeof v === "string")
      : null;

  if (rawLayerTypes && rawLayerTypes.length > 0) {
    let full = 0;
    let swa = 0;
    let linear = 0;
    let mla = 0;
    let linearSubtype: LinearLayerSubtype | null = null;

    for (const raw of rawLayerTypes) {
      const t = raw.toLowerCase().trim();
      if (
        /linear|delta|mamba|ssm|recurrent|rwkv|gla|retnet/.test(t)
      ) {
        linear++;
        linearSubtype = linearSubtype ?? detectLinearSubtype(t);
      } else if (/sliding|local|swa/.test(t)) {
        swa++;
      } else if (/mla|latent/.test(t)) {
        mla++;
      } else if (/full|global|attention|attn/.test(t)) {
        if (kvLoraRank !== null) mla++;
        else full++;
      } else {
        full++;
      }
    }

    const effectiveTotal = Math.max(totalLayers, rawLayerTypes.length);
    const parts: string[] = [];
    if (full > 0) parts.push(`${full} full_attention`);
    if (swa > 0) parts.push(`${swa} sliding_attention`);
    if (linear > 0) {
      parts.push(
        `${linear} ${linearSubtype === "gated-deltanet" ? "linear_attention (Gated DeltaNet)" : linearSubtype === "mamba" ? "mamba_ssm" : "linear_recurrent"}`
      );
    }
    if (mla > 0) parts.push(`${mla} mla`);

    return {
      fullAttentionLayers: full,
      slidingWindowLayers: swa,
      linearRecurrentLayers: linear,
      mlaLayers: mla,
      totalLayers: effectiveTotal,
      linearSubtype,
      slidingWindowSize,
      kvLoraRank,
      qkRopeHeadDim,
      linearNumKeyHeads,
      linearNumValueHeads,
      linearKeyHeadDim,
      linearValueHeadDim,
      linearConvKernel,
      mambaExpand,
      mambaStateSize,
      loopPasses,
      loopCoreLayers,
      qsaIndexerHeads,
      qsaIndexerHeadDim,
      rawLayerTypesSummary: parts.join(" + "),
    };
  }

  // 2. Multi-Head Latent Attention (DeepSeek V2 / V3 / R1)
  if (kvLoraRank !== null && totalLayers > 0) {
    return {
      fullAttentionLayers: 0,
      slidingWindowLayers: 0,
      linearRecurrentLayers: 0,
      mlaLayers: totalLayers,
      totalLayers,
      linearSubtype: null,
      slidingWindowSize,
      kvLoraRank,
      qkRopeHeadDim: qkRopeHeadDim ?? 64,
      linearNumKeyHeads,
      linearNumValueHeads,
      linearKeyHeadDim,
      linearValueHeadDim,
      linearConvKernel,
      mambaExpand,
      mambaStateSize,
      loopPasses,
      loopCoreLayers,
      rawLayerTypesSummary: `${totalLayers} MLA (kv_lora_rank=${kvLoraRank}, qk_rope_head_dim=${qkRopeHeadDim ?? 64})`,
    };
  }

  // 3. `hybrid_override_pattern` (Nemotron-H)
  const hybridPattern =
    typeof txt.hybrid_override_pattern === "string"
      ? txt.hybrid_override_pattern
      : typeof cfg.hybrid_override_pattern === "string"
        ? cfg.hybrid_override_pattern
        : null;
  if (hybridPattern && hybridPattern.length > 0) {
    const attnCount = (hybridPattern.match(/\*/g) ?? []).length;
    const mambaCount = (hybridPattern.match(/M/g) ?? []).length;
    if (mambaCount > 0 && attnCount > 0) {
      return {
        fullAttentionLayers: attnCount,
        slidingWindowLayers: 0,
        linearRecurrentLayers: mambaCount,
        mlaLayers: 0,
        totalLayers: Math.max(totalLayers, attnCount + mambaCount),
        linearSubtype: "mamba",
        slidingWindowSize,
        kvLoraRank,
        qkRopeHeadDim,
        linearNumKeyHeads,
        linearNumValueHeads,
        linearKeyHeadDim,
        linearValueHeadDim,
        linearConvKernel,
        mambaExpand,
        mambaStateSize,
        loopPasses,
        loopCoreLayers,
        rawLayerTypesSummary: `${attnCount} full_attention + ${mambaCount} mamba_ssm`,
      };
    }
  }

  // 4. `full_attention_interval` (Qwen3.5 / Qwen3-Next / Qwen4)
  const fullAttnInterval = readNum(
    txt.full_attention_interval,
    cfg.full_attention_interval
  );
  if (fullAttnInterval !== null && fullAttnInterval > 1 && totalLayers > 0) {
    const attnCount = Math.floor(totalLayers / fullAttnInterval);
    const linCount = Math.max(0, totalLayers - attnCount);
    const subtype = detectLinearSubtype("linear");
    return {
      fullAttentionLayers: attnCount,
      slidingWindowLayers: 0,
      linearRecurrentLayers: linCount,
      mlaLayers: 0,
      totalLayers,
      linearSubtype: subtype,
      slidingWindowSize,
      kvLoraRank,
      qkRopeHeadDim,
      linearNumKeyHeads,
      linearNumValueHeads,
      linearKeyHeadDim,
      linearValueHeadDim,
      linearConvKernel,
      mambaExpand,
      mambaStateSize,
      loopPasses,
      loopCoreLayers,
      qsaIndexerHeads,
      qsaIndexerHeadDim,
      rawLayerTypesSummary: `${attnCount} full_attention + ${linCount} ${subtype === "gated-deltanet" ? "linear_attention (Gated DeltaNet)" : "linear_recurrent"}`,
    };
  }

  // 5. `attn_layer_period` / `attn_layer_offset` (Jamba)
  const attnPeriod = readNum(txt.attn_layer_period, cfg.attn_layer_period);
  if (attnPeriod !== null && attnPeriod > 1 && totalLayers > 0) {
    const offset =
      typeof txt.attn_layer_offset === "number"
        ? txt.attn_layer_offset
        : typeof cfg.attn_layer_offset === "number"
          ? cfg.attn_layer_offset
          : 0;
    let attnCount = 0;
    for (let i = 0; i < totalLayers; i++) {
      if (i % attnPeriod === offset) attnCount++;
    }
    const ssmCount = Math.max(0, totalLayers - attnCount);
    if (ssmCount > 0 && attnCount > 0) {
      return {
        fullAttentionLayers: attnCount,
        slidingWindowLayers: 0,
        linearRecurrentLayers: ssmCount,
        mlaLayers: 0,
        totalLayers,
        linearSubtype: "mamba",
        slidingWindowSize,
        kvLoraRank,
        qkRopeHeadDim,
        linearNumKeyHeads,
        linearNumValueHeads,
        linearKeyHeadDim,
        linearValueHeadDim,
        linearConvKernel,
        mambaExpand,
        mambaStateSize,
        loopPasses,
        loopCoreLayers,
        rawLayerTypesSummary: `${attnCount} full_attention + ${ssmCount} mamba_ssm`,
      };
    }
  }

  // 6. Pure SSM / RWKV
  const isPureSsm =
    (/\b(mamba|mamba2|falcon_mamba|rwkv|rwkv\d|xlstm|griffin)\b/i.test(
      `${archLower} ${modelTypeLower}`
    ) ||
      (/mamba/i.test(archLower) &&
        !/jamba|zamba|bamba|hymba|nemotron|granite/i.test(
          `${archLower} ${modelTypeLower}`
        ))) &&
    !/bitnet|b1\.58|1\.58-?bit/i.test(combinedId);

  if (isPureSsm && totalLayers > 0) {
    const subtype: LinearLayerSubtype = /rwkv/i.test(`${archLower} ${modelTypeLower}`)
      ? "rwkv"
      : "mamba";
    return {
      fullAttentionLayers: 0,
      slidingWindowLayers: 0,
      linearRecurrentLayers: totalLayers,
      mlaLayers: 0,
      totalLayers,
      linearSubtype: subtype,
      slidingWindowSize,
      kvLoraRank,
      qkRopeHeadDim,
      linearNumKeyHeads,
      linearNumValueHeads,
      linearKeyHeadDim,
      linearValueHeadDim,
      linearConvKernel,
      mambaExpand,
      mambaStateSize,
      loopPasses,
      loopCoreLayers,
      rawLayerTypesSummary: `${totalLayers} ${subtype === "rwkv" ? "rwkv_recurrent" : "mamba_ssm"}`,
    };
  }

  // 7. Hybrid Sliding-Window + Global Attention (`local_layer_ids` or `sliding_window`)
  const localLayerIds = Array.isArray(txt.local_layer_ids)
    ? txt.local_layer_ids
    : Array.isArray(cfg.local_layer_ids)
      ? cfg.local_layer_ids
      : null;

  if (slidingWindowSize !== null && slidingWindowSize > 0 && totalLayers > 0) {
    const swaCount = localLayerIds
      ? Math.min(totalLayers, localLayerIds.length)
      : totalLayers;
    const fullCount = Math.max(0, totalLayers - swaCount);
    return {
      fullAttentionLayers: fullCount,
      slidingWindowLayers: swaCount,
      linearRecurrentLayers: 0,
      mlaLayers: 0,
      totalLayers,
      linearSubtype: null,
      slidingWindowSize,
      kvLoraRank,
      qkRopeHeadDim,
      linearNumKeyHeads,
      linearNumValueHeads,
      linearKeyHeadDim,
      linearValueHeadDim,
      linearConvKernel,
      mambaExpand,
      mambaStateSize,
      loopPasses,
      loopCoreLayers,
      qsaIndexerHeads,
      qsaIndexerHeadDim,
      rawLayerTypesSummary:
        fullCount > 0
          ? `${fullCount} full_attention + ${swaCount} sliding_window (${slidingWindowSize})`
          : `${swaCount} sliding_window (${slidingWindowSize})`,
    };
  }

  // 8. Standard Dense / GQA Full-Attention Transformer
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
    linearNumKeyHeads,
    linearNumValueHeads,
    linearKeyHeadDim,
    linearValueHeadDim,
    linearConvKernel,
    mambaExpand,
    mambaStateSize,
    loopPasses,
    loopCoreLayers,
    qsaIndexerHeads,
    qsaIndexerHeadDim,
    rawLayerTypesSummary:
      totalLayers > 0 ? `${totalLayers} full_attention` : null,
  };
}

export interface KvCalculationParams {
  readonly dispatch: LayerArchitectureDispatch;
  readonly workloadFamily: WorkloadFamily;
  readonly numKeyValueHeads: number | null;
  readonly headDim: number | null;
  readonly hiddenSize: number | null;
  readonly contextTokens: number;
  readonly batchSize?: number;
  readonly kvPrecision?: KvQuantizationMode;
  readonly backend?: InferenceBackendId;
  /** When true on llama.cpp, disables SWA cell capping (`--swa-full`). */
  readonly swaFull?: boolean;
  /** vLLM `max_num_batched_tokens` for SWA ring sizing (default 2048). */
  readonly maxNumBatchedTokens?: number;
  /** vLLM prefix caching enabled (adds ~2x hybrid recurrent state reserve on DeltaNet/Mamba). */
  readonly vllmPrefixCaching?: boolean;
}

/**
 * Exact architecture-dispatched KV cache + fixed recurrent state calculation.
 * Never assumes every layer is dense full-attention GQA.
 */
export function calculateDispatchedKvAndState(
  params: KvCalculationParams
): KvAndStateCalculation {
  const {
    dispatch,
    workloadFamily,
    numKeyValueHeads,
    headDim,
    hiddenSize,
    contextTokens,
    batchSize = 1,
    kvPrecision = "fp16",
    backend,
    swaFull = false,
    maxNumBatchedTokens = 2048,
    vllmPrefixCaching = true,
  } = params;

  const kvBytesPerElement = getKvBytesPerElement(kvPrecision);
  const kvPrecisionLabel = getKvPrecisionLabel(kvPrecision);
  const isVllmRuntime = backend === "vllm" || backend === "sglang";

  if (workloadFamily !== "llm") {
    return {
      kvCacheBytes: 0,
      recurrentStateBytes: 0,
      totalStateBytes: 0,
      fullAttentionKvBytes: 0,
      swaKvBytes: 0,
      mlaKvBytes: 0,
      indexerKvBytes: 0,
      swaEffectiveCells: null,
      kvBytesPerElement,
      kvPrecisionLabel,
      confidence: "CALCULATED",
      kvFormula: "0 B (non-autoregressive workload)",
      recurrentStateFormula: null,
      note: "Non-autoregressive workload does not maintain a decoder KV cache.",
    };
  }

  const effectiveCtx = Math.max(1, Math.round(contextTokens));
  const safeBatch = Math.max(1, Math.round(batchSize));

  // 1. Fixed O(1) recurrent state for Linear / Hybrid layers (DeltaNet / Mamba / RWKV)
  // On vLLM with prefix caching enabled, hybrid DeltaNet/Mamba allocates ~2x recurrent state slots.
  const hybridStateMultiplier =
    isVllmRuntime && vllmPrefixCaching ? 2 : 1;
  const hybridPrefixNote =
    hybridStateMultiplier > 1 ? " × 2 (vLLM prefix-caching state reserve)" : "";

  let recurrentStateBytes = 0;
  let recurrentStateFormula: string | null = null;

  if (dispatch.linearRecurrentLayers > 0) {
    const Llin = dispatch.linearRecurrentLayers;
    if (dispatch.linearSubtype === "gated-deltanet") {
      const vHeads =
        dispatch.linearNumValueHeads ??
        (hiddenSize !== null ? Math.max(8, Math.round(hiddenSize / 128)) : 32);
      const kHeads =
        dispatch.linearNumKeyHeads ?? Math.max(1, Math.floor(vHeads / 2));
      const kDim = dispatch.linearKeyHeadDim ?? 128;
      const vDim = dispatch.linearValueHeadDim ?? 128;
      const convKernel = dispatch.linearConvKernel ?? 4;

      // Per-layer DeltaNet state matrix (FP32 = 4B) + conv1d rolling history (convKernel - 1 frames, FP32)
      const stateMatrixBytes = Llin * safeBatch * vHeads * kDim * vDim * 4;
      const convChannels = 2 * kHeads * kDim + vHeads * vDim;
      const convStateBytes =
        Llin * safeBatch * convChannels * Math.max(1, convKernel - 1) * 4;
      recurrentStateBytes = Math.round(
        (stateMatrixBytes + convStateBytes) * hybridStateMultiplier
      );
      recurrentStateFormula =
        `${Llin} DeltaNet layers × batch ${safeBatch} × [(${vHeads} v_heads × ${kDim}×${vDim} × 4B FP32 state) + (${convChannels} conv_ch × ${Math.max(1, convKernel - 1)} × 4B conv1d)]${hybridPrefixNote} = ${formatMiB(recurrentStateBytes, 1)}`;
    } else if (dispatch.linearSubtype === "rwkv") {
      if (hiddenSize !== null) {
        const dHead = headDim ?? 64;
        recurrentStateBytes = Math.round(
          Llin * safeBatch * hiddenSize * (dHead + 2) * 2 * hybridStateMultiplier
        );
        recurrentStateFormula =
          `${Llin} RWKV layers × batch ${safeBatch} × ${hiddenSize} hidden × (${dHead} + 2) × 2B${hybridPrefixNote} = ${formatMiB(recurrentStateBytes, 1)}`;
      }
    } else {
      // Mamba / SSM exact per-request state: L * B * (D * expand) * (d_conv + d_state) * 2
      if (hiddenSize !== null) {
        const expand = dispatch.mambaExpand ?? 2;
        const dState = dispatch.mambaStateSize ?? 16;
        const dConv = dispatch.linearConvKernel ?? 4;
        const dInner = hiddenSize * expand;
        recurrentStateBytes = Math.round(
          Llin * safeBatch * dInner * (dConv + dState) * 2 * hybridStateMultiplier
        );
        recurrentStateFormula =
          `${Llin} Mamba layers × batch ${safeBatch} × (${hiddenSize}×${expand}) × (${dConv} conv + ${dState} state) × 2B${hybridPrefixNote} = ${formatMiB(recurrentStateBytes, 1)}`;
      }
    }
  }

  // Pure SSM / Linear model (0 attention & 0 MLA layers)
  const hasAnyAttention =
    dispatch.fullAttentionLayers > 0 ||
    dispatch.slidingWindowLayers > 0 ||
    dispatch.mlaLayers > 0;

  if (!hasAnyAttention && dispatch.linearRecurrentLayers > 0) {
    if (recurrentStateBytes <= 0) {
      return {
        kvCacheBytes: null,
        recurrentStateBytes: 0,
        totalStateBytes: null,
        fullAttentionKvBytes: 0,
        swaKvBytes: 0,
        mlaKvBytes: 0,
        indexerKvBytes: 0,
        swaEffectiveCells: null,
        kvBytesPerElement,
        kvPrecisionLabel,
        confidence: "CALCULATED",
        kvFormula: "Unknown (hidden_size missing from config.json)",
        recurrentStateFormula: null,
        note: "SSM recurrent state cannot be calculated because hidden_size/d_model is missing from config.json.",
      };
    }

    return {
      kvCacheBytes: 0,
      recurrentStateBytes,
      totalStateBytes: recurrentStateBytes,
      fullAttentionKvBytes: 0,
      swaKvBytes: 0,
      mlaKvBytes: 0,
      indexerKvBytes: 0,
      swaEffectiveCells: null,
      kvBytesPerElement,
      kvPrecisionLabel,
      confidence: "CALCULATED",
      kvFormula: "0 MiB (0 attention layers — zero per-token KV growth)",
      recurrentStateFormula,
      note: `Constant O(1) recurrent state: ${recurrentStateFormula}. Does not grow with context length.`,
    };
  }

  // 2. Multi-Head Latent Attention (MLA)
  let mlaKvBytes = 0;
  const formulaParts: string[] = [];

  if (dispatch.mlaLayers > 0 && dispatch.kvLoraRank !== null) {
    const ropeDim = dispatch.qkRopeHeadDim ?? 64;
    const latentDim = dispatch.kvLoraRank + ropeDim;
    mlaKvBytes = Math.round(
      dispatch.mlaLayers * latentDim * effectiveCtx * safeBatch * kvBytesPerElement
    );
    formulaParts.push(
      `MLA: ${dispatch.mlaLayers} layers × (${dispatch.kvLoraRank} + ${ropeDim}) × ${effectiveCtx.toLocaleString("en-US")} ctx × ${safeBatch} batch × ${kvBytesPerElement}B (${kvPrecisionLabel}) = ${formatMemoryAuto(mlaKvBytes)}`
    );
  }

  // 3. Full Attention + Sliding Window Attention (Runtime-Branched)
  let fullAttentionKvBytes = 0;
  let swaKvBytes = 0;
  let indexerKvBytes = 0;
  let swaEffectiveCells: number | null = null;

  if (dispatch.fullAttentionLayers > 0 || dispatch.slidingWindowLayers > 0) {
    if (numKeyValueHeads === null || headDim === null) {
      return {
        kvCacheBytes: null,
        recurrentStateBytes,
        totalStateBytes: null,
        fullAttentionKvBytes: 0,
        swaKvBytes: 0,
        mlaKvBytes,
        indexerKvBytes: 0,
        swaEffectiveCells: null,
        kvBytesPerElement,
        kvPrecisionLabel,
        confidence: "CALCULATED",
        kvFormula: "Missing num_key_value_heads or head_dim in config.json",
        recurrentStateFormula,
        note: "KV cache cannot be calculated accurately because layer count, KV heads, or head dimension is missing from config.json.",
      };
    }

    if (dispatch.fullAttentionLayers > 0) {
      fullAttentionKvBytes = Math.round(
        2 *
          dispatch.fullAttentionLayers *
          numKeyValueHeads *
          headDim *
          effectiveCtx *
          safeBatch *
          kvBytesPerElement
      );
      formulaParts.push(
        `Full Attn: 2 × ${dispatch.fullAttentionLayers}L × ${numKeyValueHeads} kv_heads × ${headDim} head_dim × ${effectiveCtx.toLocaleString("en-US")} ctx × ${safeBatch} batch × ${kvBytesPerElement}B (${kvPrecisionLabel}) = ${formatMemoryAuto(fullAttentionKvBytes)}`
      );

      // Optional QSA Sparse-Attention Indexer KV cache (1 shared head, head_dim = 128, FP8 = 1B/elem)
      if (
        dispatch.qsaIndexerHeads &&
        dispatch.qsaIndexerHeadDim &&
        dispatch.qsaIndexerHeads > 0 &&
        dispatch.qsaIndexerHeadDim > 0
      ) {
        indexerKvBytes = Math.round(
          dispatch.fullAttentionLayers *
            dispatch.qsaIndexerHeads *
            dispatch.qsaIndexerHeadDim *
            effectiveCtx *
            safeBatch *
            1.0
        );
        formulaParts.push(
          `QSA Indexer (FP8): ${dispatch.fullAttentionLayers}L × ${dispatch.qsaIndexerHeads} head × ${dispatch.qsaIndexerHeadDim} dim × ${effectiveCtx.toLocaleString("en-US")} ctx × ${safeBatch} batch × 1B = ${formatMemoryAuto(indexerKvBytes)}`
        );
      }
    }

    if (dispatch.slidingWindowLayers > 0) {
      const sw = dispatch.slidingWindowSize ?? effectiveCtx;
      const isLlamaCpp = backend === "llama.cpp" || backend === "ollama";
      if (!swaFull) {
        if (isLlamaCpp) {
          swaEffectiveCells = Math.ceil((sw + 512) / 256) * 256;
        } else if (isVllmRuntime) {
          swaEffectiveCells = sw + 2 * Math.max(256, maxNumBatchedTokens);
        } else {
          swaEffectiveCells = sw;
        }
      } else {
        swaEffectiveCells = effectiveCtx;
      }
      const cappedCtx = Math.min(effectiveCtx, swaEffectiveCells);
      swaKvBytes = Math.round(
        2 *
          dispatch.slidingWindowLayers *
          numKeyValueHeads *
          headDim *
          cappedCtx *
          safeBatch *
          kvBytesPerElement
      );
      const swaRuntimeTag = isLlamaCpp
        ? "llama.cpp SWA"
        : isVllmRuntime
          ? "vLLM SWA"
          : "SWA";
      formulaParts.push(
        `${swaRuntimeTag}: 2 × ${dispatch.slidingWindowLayers}L × ${numKeyValueHeads} kv_heads × ${headDim} head_dim × min(${effectiveCtx.toLocaleString("en-US")}, ${swaEffectiveCells.toLocaleString("en-US")}) × ${safeBatch} batch × ${kvBytesPerElement}B (${kvPrecisionLabel}) = ${formatMemoryAuto(swaKvBytes)}`
      );
    }
  }

  let kvCacheBytes =
    fullAttentionKvBytes + swaKvBytes + mlaKvBytes + indexerKvBytes;

  // Looped transformer core pass multiplier (e.g., Inkling-2-Mini)
  if (
    dispatch.loopPasses !== null &&
    dispatch.loopPasses > 1 &&
    dispatch.loopCoreLayers !== null &&
    dispatch.totalLayers > 0
  ) {
    kvCacheBytes = Math.round(
      kvCacheBytes *
        (1 +
          ((dispatch.loopPasses - 1) * dispatch.loopCoreLayers) /
            Math.max(1, dispatch.totalLayers))
    );
    formulaParts.push(`× ${dispatch.loopPasses} looped core passes`);
  }

  if (dispatch.totalLayers === 0) {
    return {
      kvCacheBytes: null,
      recurrentStateBytes: 0,
      totalStateBytes: null,
      fullAttentionKvBytes: 0,
      swaKvBytes: 0,
      mlaKvBytes: 0,
      indexerKvBytes: 0,
      swaEffectiveCells: null,
      kvBytesPerElement,
      kvPrecisionLabel,
      confidence: "CALCULATED",
      kvFormula: "Missing num_hidden_layers in config.json",
      recurrentStateFormula: null,
      note: "KV cache cannot be calculated accurately because layer count, KV heads, or head dimension is missing from config.json.",
    };
  }

  const kvFormula = formulaParts.join(" + ");
  const totalStateBytes = kvCacheBytes + recurrentStateBytes;

  let note = kvFormula;
  if (dispatch.linearRecurrentLayers > 0) {
    const linearLabel =
      dispatch.linearSubtype === "gated-deltanet"
        ? "Gated DeltaNet"
        : dispatch.linearSubtype === "mamba"
          ? "Mamba SSM"
          : "Linear Recurrent";
    const totalHybrid =
      dispatch.fullAttentionLayers +
      dispatch.slidingWindowLayers +
      dispatch.mlaLayers +
      dispatch.linearRecurrentLayers;
    const reductionPct =
      totalHybrid > 0
        ? Math.round((dispatch.linearRecurrentLayers / totalHybrid) * 100)
        : 0;
    note = `Hybrid architecture: ${dispatch.fullAttentionLayers + dispatch.slidingWindowLayers} Attention layers (${formatMemoryAuto(kvCacheBytes)} ${kvPrecisionLabel} KV at ${effectiveCtx.toLocaleString("en-US")} ctx) + ${dispatch.linearRecurrentLayers} ${linearLabel} layers (${formatMemoryAuto(recurrentStateBytes)} O(1) recurrent state${hybridPrefixNote}, ~${reductionPct}% KV reduction vs. dense Transformer; batch ${safeBatch}).`;
  }

  return {
    kvCacheBytes,
    recurrentStateBytes,
    totalStateBytes,
    fullAttentionKvBytes,
    swaKvBytes,
    mlaKvBytes,
    indexerKvBytes,
    swaEffectiveCells,
    kvBytesPerElement,
    kvPrecisionLabel,
    confidence: "CALCULATED",
    kvFormula,
    recurrentStateFormula,
    note,
  };
}

/**
 * Computes activation/compute scratchpad buffers including context-dependent workspace growth
 * (attention score tiles, prefill chunk activations, and multimodal vision buffers).
 */
export function calculateComputeBufferBytes(params: {
  readonly workloadFamily: WorkloadFamily;
  readonly hiddenSize: number | null;
  readonly numAttentionHeads?: number | null;
  readonly isMultimodal: boolean;
  readonly batchSize: number;
  readonly contextTokens: number;
  readonly hasGrowingAttention: boolean;
}): {
  readonly baseComputeBytes: number;
  readonly contextWorkspaceBytes: number;
  readonly visionBufferBytes: number;
  readonly totalComputeBufferBytes: number;
  readonly formulaText: string;
} {
  const {
    workloadFamily,
    hiddenSize,
    numAttentionHeads = null,
    isMultimodal,
    batchSize,
    contextTokens,
    hasGrowingAttention,
  } = params;

  const safeBatch = Math.max(1, batchSize);
  const baseComputeBytes =
    workloadFamily === "diffusion"
      ? gibToBytes(2.2)
      : hiddenSize
        ? Math.max(
            256 * BYTES_PER_MIB,
            Math.round(hiddenSize * 80 * 1024 * safeBatch)
          )
        : 512 * BYTES_PER_MIB;

  const visionBufferBytes = isMultimodal ? 512 * BYTES_PER_MIB : 0;

  // Above 4K context, attention/prefill chunk activations and RoPE/mask tables grow modestly with context length.
  let contextWorkspaceBytes = 0;
  if (
    workloadFamily === "llm" &&
    hasGrowingAttention &&
    contextTokens > 4096
  ) {
    const extraTokens = contextTokens - 4096;
    const heads = numAttentionHeads ?? (hiddenSize ? Math.max(8, Math.floor(hiddenSize / 128)) : 32);
    // ~24 bytes per attention head per extra token (flash-attention workspace + causal mask / paged block tables)
    contextWorkspaceBytes = Math.round(extraTokens * heads * 24 * safeBatch);
  }

  const totalComputeBufferBytes =
    baseComputeBytes + contextWorkspaceBytes + visionBufferBytes;

  const parts: string[] = [`base ${formatMemoryAuto(baseComputeBytes)}`];
  if (contextWorkspaceBytes > 0) {
    parts.push(`ctx workspace ${formatMemoryAuto(contextWorkspaceBytes)}`);
  }
  if (visionBufferBytes > 0) {
    parts.push(`vision encoder ${formatMemoryAuto(visionBufferBytes)}`);
  }

  return {
    baseComputeBytes,
    contextWorkspaceBytes,
    visionBufferBytes,
    totalComputeBufferBytes,
    formulaText: `${parts.join(" + ")} = ${formatMemoryAuto(totalComputeBufferBytes)}`,
  };
}

/**
 * Solves exact maximum safe context tokens accounting for BOTH KV cache growth
 * AND context-scaling compute/activation buffers. Exposes exact breakdown for audit/hover.
 */
export function solveMaxSafeContextTokens(params: {
  readonly dispatch: LayerArchitectureDispatch;
  readonly workloadFamily: WorkloadFamily;
  readonly numKeyValueHeads: number | null;
  readonly numAttentionHeads: number | null;
  readonly headDim: number | null;
  readonly hiddenSize: number | null;
  readonly isMultimodal: boolean;
  readonly batchSize: number;
  readonly kvPrecision: KvQuantizationMode;
  readonly backend: InferenceBackendId;
  readonly budgetBytes: number;
  readonly weightBytes: number;
  readonly runtimeOverheadBytes: number;
  readonly modelMaxContextTokens: number | null;
}): MaxContextAuditBreakdown | null {
  const {
    dispatch,
    workloadFamily,
    numKeyValueHeads,
    numAttentionHeads,
    headDim,
    hiddenSize,
    isMultimodal,
    batchSize,
    kvPrecision,
    backend,
    budgetBytes,
    weightBytes,
    runtimeOverheadBytes,
    modelMaxContextTokens,
  } = params;

  if (workloadFamily !== "llm") return null;

  const cap = modelMaxContextTokens ?? 131_072;
  const hasGrowingAttention =
    dispatch.fullAttentionLayers > 0 ||
    dispatch.slidingWindowLayers > 0 ||
    dispatch.mlaLayers > 0;

  const probeAt = (ctx: number) => {
    const kvRes = calculateDispatchedKvAndState({
      dispatch,
      workloadFamily,
      numKeyValueHeads,
      headDim,
      hiddenSize,
      contextTokens: ctx,
      batchSize,
      kvPrecision,
      backend,
    });
    const comp = calculateComputeBufferBytes({
      workloadFamily,
      hiddenSize,
      numAttentionHeads,
      isMultimodal,
      batchSize,
      contextTokens: ctx,
      hasGrowingAttention,
    });
    const totalState = kvRes.totalStateBytes;
    if (totalState === null) return null;
    const total =
      weightBytes + totalState + comp.totalComputeBufferBytes + runtimeOverheadBytes;
    return { kvRes, comp, total };
  };

  // Pure SSM (O(1) state): either fits up to model context cap or does not fit
  if (!hasGrowingAttention && dispatch.linearRecurrentLayers > 0) {
    const atCap = probeAt(cap);
    if (!atCap) return null;
    const fits = atCap.total <= budgetBytes;
    const maxSafe = fits ? cap : 0;
    return {
      maxSafeContextTokens: maxSafe,
      modelContextCap: cap,
      budgetBytes,
      fixedResidentBytes: weightBytes + atCap.kvRes.recurrentStateBytes + runtimeOverheadBytes,
      kvAtMaxCtxBytes: 0,
      computeAtMaxCtxBytes: atCap.comp.totalComputeBufferBytes,
      explanation: fits
        ? `Pure O(1) recurrent state (${formatMemoryAuto(atCap.kvRes.recurrentStateBytes)}) does not grow with context; safe up to model max (${cap.toLocaleString("en-US")} tokens).`
        : `Fixed weights + O(1) state + runtime buffers exceed usable budget.`,
    };
  }

  const atMin = probeAt(1);
  if (!atMin) return null;
  if (atMin.total > budgetBytes) {
    return {
      maxSafeContextTokens: 0,
      modelContextCap: cap,
      budgetBytes,
      fixedResidentBytes:
        weightBytes + atMin.kvRes.recurrentStateBytes + runtimeOverheadBytes,
      kvAtMaxCtxBytes: 0,
      computeAtMaxCtxBytes: atMin.comp.totalComputeBufferBytes,
      explanation: `Weights (${formatMemoryAuto(weightBytes)}) + fixed buffers exceed usable budget (${formatMemoryAuto(budgetBytes)}) even at minimal context.`,
    };
  }

  const atCap = probeAt(cap);
  if (atCap && atCap.total <= budgetBytes) {
    return {
      maxSafeContextTokens: cap,
      modelContextCap: cap,
      budgetBytes,
      fixedResidentBytes:
        weightBytes + atCap.kvRes.recurrentStateBytes + runtimeOverheadBytes,
      kvAtMaxCtxBytes: atCap.kvRes.kvCacheBytes ?? 0,
      computeAtMaxCtxBytes: atCap.comp.totalComputeBufferBytes,
      explanation: `Fits up to full model ceiling (${cap.toLocaleString("en-US")} tokens): KV ${formatMemoryAuto(atCap.kvRes.kvCacheBytes ?? 0)} + scaling compute buffers ${formatMemoryAuto(atCap.comp.totalComputeBufferBytes)}.`,
    };
  }

  // Monotonic binary search over [1, cap] accounting for BOTH KV growth and compute buffer growth
  let lo = 1;
  let hi = cap;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const probe = probeAt(mid);
    if (probe && probe.total <= budgetBytes) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }

  const finalProbe = probeAt(lo)!;
  return {
    maxSafeContextTokens: lo,
    modelContextCap: cap,
    budgetBytes,
    fixedResidentBytes:
      weightBytes + finalProbe.kvRes.recurrentStateBytes + runtimeOverheadBytes,
    kvAtMaxCtxBytes: finalProbe.kvRes.kvCacheBytes ?? 0,
    computeAtMaxCtxBytes: finalProbe.comp.totalComputeBufferBytes,
    explanation: `At ${lo.toLocaleString("en-US")} tokens: Weights ${formatMemoryAuto(weightBytes)} + KV ${formatMemoryAuto(finalProbe.kvRes.kvCacheBytes ?? 0)}${finalProbe.kvRes.recurrentStateBytes > 0 ? ` + Recurrent State ${formatMemoryAuto(finalProbe.kvRes.recurrentStateBytes)}` : ""} + Compute/Activation ${formatMemoryAuto(finalProbe.comp.totalComputeBufferBytes)} + Runtime ${formatMemoryAuto(runtimeOverheadBytes)} ≤ ${formatMemoryAuto(budgetBytes)} usable budget.`,
  };
}
