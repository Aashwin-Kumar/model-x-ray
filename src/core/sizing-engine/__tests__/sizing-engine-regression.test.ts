import { describe, expect, it, vi } from "vitest";
import {
  bucketTensorsByStructure,
  calculateCpuPrefillWarning,
  calculateDecodeSpeedRange,
  calculateDispatchedKvAndState,
  classifyCanonicalHeadroom,
  evaluateBackendsForOsAndPreset,
  evaluateHardwareCapabilityGate,
  extractLayerArchitectureDispatch,
  fetchSafetensorsHeaderDetailed,
  findCanonicalDevicePreset,
  formatConfidenceLabel,
  getCanonicalPresetsForOs,
  getKvBytesPerElement,
  getMemoryInputLabels,
  mapWithBoundedConcurrency,
  PERFORMANCE_UNAVAILABLE_TEXT,
  parseGgufHeaderBuffer,
  parseSafetensorsHeaderJson,
  parseSafetensorsHeaderLength,
  resolvePresetBandwidthBounds,
  BYTES_PER_MIB,
  bytesToGiB,
  bytesToMiB,
  type ParsedTensorEntry,
} from "@/core/sizing-engine";
import {
  buildSyncedRunCommand,
  calculateExactKvCacheBytes,
  estimateDownloadTimes,
  evaluateHardwareCompatibility,
  extractVerifiedModelMetadata,
  getVariantDisplayLabel,
} from "@/lib/analyzer/compatibility-engine";
import { resolveVerifiedGgufCounterparts } from "@/lib/analyzer/hf-client";
import { extractContextWindow } from "@/lib/analyzer/taxonomy-engine";
import { resolveMobileProfileForRam } from "@/lib/advisor/mobile-tiers";
import { evaluateAdvisorCandidates } from "@/lib/advisor/advisor-engine";
import type { HfConfigJson, HfModelApiResponse } from "@/lib/analyzer/types";

function buildMockGgufV3Buffer(): Uint8Array {
  // Minimal valid GGUF v3 binary header with 2 metadata KV pairs and 2 mixed-quant tensors (Q4_K + Q6_K)
  const enc = new TextEncoder();
  const chunks: Uint8Array[] = [];

  const pushU32 = (v: number) => {
    const b = new ArrayBuffer(4);
    new DataView(b).setUint32(0, v, true);
    chunks.push(new Uint8Array(b));
  };
  const pushU64 = (v: number) => {
    const b = new ArrayBuffer(8);
    new DataView(b).setBigUint64(0, BigInt(v), true);
    chunks.push(new Uint8Array(b));
  };
  const pushStr = (s: string) => {
    const raw = enc.encode(s);
    pushU64(raw.byteLength);
    chunks.push(raw);
  };

  // Magic "GGUF"
  chunks.push(enc.encode("GGUF"));
  pushU32(3); // version 3
  pushU64(2); // tensor_count = 2
  pushU64(2); // metadata_kv_count = 2

  // KV 1: general.architecture = "qwen3" (type 8 = STRING)
  pushStr("general.architecture");
  pushU32(8);
  pushStr("qwen3");

  // KV 2: qwen3.block_count = 36 (type 4 = UINT32)
  pushStr("qwen3.block_count");
  pushU32(4);
  pushU32(36);

  // Tensor 1: blk.0.attn_q.weight, 2D [4096, 4096], type 12 (Q4_K: 256 elems -> 144 B)
  pushStr("blk.0.attn_q.weight");
  pushU32(2);
  pushU64(4096);
  pushU64(4096);
  pushU32(12); // Q4_K
  pushU64(0);

  // Tensor 2: output.weight, 2D [4096, 151936], type 14 (Q6_K: 256 elems -> 210 B)
  pushStr("output.weight");
  pushU32(2);
  pushU64(4096);
  pushU64(151936);
  pushU32(14); // Q6_K
  pushU64(9_437_184);

  const totalLen = chunks.reduce((s, c) => s + c.byteLength, 0);
  const out = new Uint8Array(totalLen);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

describe("Mandatory Ground-Truth Regression Suite (core/sizing-engine)", () => {
  it("Case 1: Qwen/Qwen3-8B (36 full-attn layers, 8 KV heads, 128 head_dim, 32K ctx, batch 1) -> FP16 KV = 4,608 MiB (4.50 GiB), Q8_0 KV = 2,448 MiB (53.125%)", () => {
    const qwen3Meta: HfModelApiResponse = {
      id: "Qwen/Qwen3-8B",
      author: "Qwen",
      sha: "qwen3-8b-pinned-sha-0001",
      pipeline_tag: "text-generation",
      library_name: "transformers",
      safetensors: {
        total: 8_190_735_360,
        parameters: { BF16: 8_190_735_360 },
      },
      siblings: [
        { rfilename: "model-00001-of-00004.safetensors", size: 4_000_000_000 },
        { rfilename: "model-00002-of-00004.safetensors", size: 4_000_000_000 },
        { rfilename: "model-00003-of-00004.safetensors", size: 4_000_000_000 },
        { rfilename: "model-00004-of-00004.safetensors", size: 4_381_470_720 },
      ],
    };

    const qwen3Config: HfConfigJson = {
      architectures: ["Qwen3ForCausalLM"],
      model_type: "qwen3",
      num_hidden_layers: 36,
      hidden_size: 4096,
      num_attention_heads: 32,
      num_key_value_heads: 8,
      head_dim: 128,
      max_position_embeddings: 40_960,
    };

    const verified = extractVerifiedModelMetadata(
      qwen3Meta.id,
      qwen3Meta,
      qwen3Config
    );

    const fp16Kv = calculateExactKvCacheBytes(verified, "llm", 32_768, 1, "fp16");
    const q8Kv = calculateExactKvCacheBytes(verified, "llm", 32_768, 1, "q8");
    const q4Kv = calculateExactKvCacheBytes(verified, "llm", 32_768, 1, "q4");

    // FP16 KV MUST equal 4,608 MiB (4.50 GiB)
    expect(fp16Kv.kvCacheBytes).toBe(4608 * BYTES_PER_MIB);
    expect(bytesToMiB(fp16Kv.kvCacheBytes!, 2)).toBe(4608);
    expect(bytesToGiB(fp16Kv.kvCacheBytes!, 2)).toBe(4.5);
    expect(fp16Kv.recurrentStateBytes).toBe(0);

    // Q8_0 KV MUST equal 2,448 MiB (exact 53.125% = 34/64 of FP16)
    expect(q8Kv.kvCacheBytes).toBe(2448 * BYTES_PER_MIB);
    expect(bytesToMiB(q8Kv.kvCacheBytes!, 2)).toBe(2448);
    expect(q8Kv.kvCacheBytes! / fp16Kv.kvCacheBytes!).toBeCloseTo(0.53125, 6);

    // Q4_0 KV MUST equal 1,296 MiB (exact 28.125% = 18/64 of FP16)
    expect(q4Kv.kvCacheBytes).toBe(1296 * BYTES_PER_MIB);
    expect(q4Kv.kvCacheBytes! / fp16Kv.kvCacheBytes!).toBeCloseTo(0.28125, 6);
  });

  it("Case 2: Qwen/Qwen3.5-9B (8 full-attn + 24 Gated DeltaNet layers, 4 KV heads, 256 head_dim, 128K ctx) -> growing FP16 KV = 4,096 MiB (NOT 16,384 MiB) + ~50 MiB O(1) DeltaNet state", () => {
    const layerTypes = Array.from({ length: 32 }, (_, idx) =>
      (idx + 1) % 4 === 0 ? "full_attention" : "linear_attention"
    );

    const qwen35Meta: HfModelApiResponse = {
      id: "Qwen/Qwen3.5-9B",
      author: "Qwen",
      sha: "qwen35-9b-pinned-sha-0002",
      pipeline_tag: "text-generation",
      library_name: "transformers",
      safetensors: {
        total: 9_000_000_000,
        parameters: { BF16: 9_000_000_000 },
      },
      siblings: [
        { rfilename: "model-00001-of-00004.safetensors", size: 18_000_000_000 },
      ],
    };

    const qwen35Config: HfConfigJson = {
      architectures: ["Qwen3_5ForCausalLM"],
      model_type: "qwen3_5",
      num_hidden_layers: 32,
      hidden_size: 4096,
      num_attention_heads: 16,
      num_key_value_heads: 4,
      head_dim: 256,
      max_position_embeddings: 262_144,
      layer_types: layerTypes,
      linear_num_key_heads: 16,
      linear_num_value_heads: 32,
      linear_key_head_dim: 128,
      linear_value_head_dim: 128,
      linear_conv_kernel_dim: 4,
    };

    const verified = extractVerifiedModelMetadata(
      qwen35Meta.id,
      qwen35Meta,
      qwen35Config
    );

    expect(verified.layerDispatch?.fullAttentionLayers).toBe(8);
    expect(verified.layerDispatch?.linearRecurrentLayers).toBe(24);
    expect(verified.layerDispatch?.linearSubtype).toBe("gated-deltanet");
    expect(verified.supportsAwqGptq).toBe(false);

    // 128K context (131,072 tokens)
    const kv128k = calculateExactKvCacheBytes(verified, "llm", 131_072, 1, "fp16");
    const kv4k = calculateExactKvCacheBytes(verified, "llm", 4_096, 1, "fp16");

    // Growing FP16 KV MUST equal 4,096 MiB (NOT 16,384 MiB!)
    expect(kv128k.kvCacheBytes).toBe(4096 * BYTES_PER_MIB);
    expect(bytesToMiB(kv128k.kvCacheBytes!, 2)).toBe(4096);
    expect(kv128k.kvCacheBytes).not.toBe(16384 * BYTES_PER_MIB);

    // Constant DeltaNet recurrent state (~50 MiB, O(1) independent of context length!)
    const stateMiB = bytesToMiB(kv128k.recurrentStateBytes, 2);
    expect(stateMiB).toBeGreaterThanOrEqual(48);
    expect(stateMiB).toBeLessThanOrEqual(54);
    expect(kv128k.recurrentStateBytes).toBe(kv4k.recurrentStateBytes);

    // Must be reported as a separate Recurrent state line item in CompatibilityReport
    // On vLLM, prefix caching doubles hybrid DeltaNet recurrent state; on llama.cpp it stays 1x (~50 MiB).
    const reportVllm = evaluateHardwareCompatibility(verified, "llm", {
      platformId: "gaming-gpu",
      devicePresetId: "gpu-rtx-4090-24",
      installedMemoryGiB: 24,
      backend: "vllm",
      variantId: "official-primary",
      contextTokens: 131_072,
    });
    const reportLlama = evaluateHardwareCompatibility(verified, "llm", {
      platformId: "gaming-gpu",
      devicePresetId: "gpu-rtx-4090-24",
      installedMemoryGiB: 24,
      backend: "llama.cpp",
      variantId: "theoretical-q4",
      contextTokens: 131_072,
    });
    expect(reportVllm.memory.kvCacheBytes).toBe(4096 * BYTES_PER_MIB);
    expect(reportVllm.memory.recurrentStateBytes).toBe(kv128k.recurrentStateBytes * 2);
    expect(reportLlama.memory.recurrentStateBytes).toBe(kv128k.recurrentStateBytes);
    expect(
      reportVllm.memory.items.some((item) => /recurrent state/i.test(item.label))
    ).toBe(true);
  });

  it("Case 3: Qwen/Qwen4-35B-A3B on Google Colab Free (T4 15 GiB) -> Headless default, Turing BF16 warning, Engram vs MoE core bucketing, Weights === Measured, 10-layer KV, disabled Copy Run Cmd, no 'Consider a quantized checkpoint'", () => {
    const qwen4LayerTypes = Array.from({ length: 40 }, (_, idx) =>
      (idx + 1) % 4 === 0 ? "full_attention" : "linear_attention"
    );

    const moeBackboneBytes = 70_000_000_000; // ~70 GB MoE core
    const engramTableBytes = 41_000_000_000; // ~41 GB Layer-2 20.5B BF16 Engram lookup table
    const measuredTotalBytes = moeBackboneBytes + engramTableBytes; // 111 GB (~103.38 GiB)

    const measuredTensors: ParsedTensorEntry[] = [
      {
        name: "model.embed_tokens.weight",
        dtype: "BF16",
        shape: [151936, 2048],
        byteLength: 622_329_856,
        expectedByteLength: 622_329_856,
      },
      {
        name: "model.layers.0.mlp.experts.weight",
        dtype: "BF16",
        shape: [1],
        byteLength: moeBackboneBytes - 622_329_856,
        expectedByteLength: null,
      },
      {
        name: "model.layers.2.engram_table.weight",
        dtype: "BF16",
        shape: [10_250_000, 2000],
        byteLength: engramTableBytes,
        expectedByteLength: engramTableBytes,
      },
    ];

    const qwen4Meta: HfModelApiResponse = {
      id: "Qwen/Qwen4-35B-A3B",
      author: "Qwen",
      sha: "qwen4-35b-a3b-commit-sha-0003",
      pipeline_tag: "text-generation",
      library_name: "transformers",
      safetensors: {
        total: 55_500_000_000, // 35B MoE + 20.5B Engram table
        parameters: { BF16: 55_500_000_000 },
      },
      siblings: [
        { rfilename: "model-00001-of-00024.safetensors", size: measuredTotalBytes },
      ],
    };

    const qwen4Config: HfConfigJson = {
      architectures: ["Qwen4MoeForCausalLM"],
      model_type: "qwen4_moe",
      num_hidden_layers: 40,
      hidden_size: 2048,
      num_attention_heads: 16,
      num_key_value_heads: 4,
      head_dim: 256,
      max_position_embeddings: 262_144,
      n_routed_experts: 256,
      num_experts_per_tok: 8,
      layer_types: qwen4LayerTypes,
      linear_num_key_heads: 16,
      linear_num_value_heads: 32,
      linear_key_head_dim: 128,
      linear_value_head_dim: 128,
      linear_conv_kernel_dim: 4,
    };

    const verified = extractVerifiedModelMetadata(
      qwen4Meta.id,
      qwen4Meta,
      qwen4Config,
      {
        safetensorsTensors: measuredTensors,
        ggufHeaders: {},
        inspectedBinaryFiles: 1,
      }
    );

    // Structural Weight Bucketing: ~70 GB MoE core vs ~41 GB offloadable Engram table
    expect(verified.weightBuckets?.residentBackboneBytes).toBe(moeBackboneBytes);
    expect(verified.weightBuckets?.offloadableTableBytes).toBe(engramTableBytes);
    expect(verified.primaryWeightBytes).toBe(measuredTotalBytes);
    expect(verified.activeParameters).toBe(3_000_000_000);
    expect(verified.supportsAwqGptq).toBe(false);

    // Evaluate on Google Colab Free (T4 15 GiB) with default (omitted) reserveMode & official BF16
    const colabT4 = evaluateHardwareCompatibility(verified, "llm", {
      platformId: "workstation-cloud",
      devicePresetId: "cloud-colab-t4-15",
      installedMemoryGiB: 15,
      backend: "transformers",
      variantId: "official-primary",
      contextTokens: 32_768,
    });

    // 1. Must default to Headless reserve (~0.5 GiB CUDA context reserve, NOT desktop!)
    expect(colabT4.reserveMode).toBe("headless");
    expect(bytesToGiB(colabT4.osReservedBytes, 2)).toBeGreaterThanOrEqual(0.4);
    expect(bytesToGiB(colabT4.osReservedBytes, 2)).toBeLessThanOrEqual(0.6);

    // 2. Must trigger Turing BF16 unsupported capability warning
    expect(
      colabT4.capabilityWarnings.some((w) => w.code === "BF16_UNSUPPORTED")
    ).toBe(true);

    // 3. Weights === exact Measured bytes (ZERO secret +3.2 GiB gap!)
    expect(colabT4.memory.weightMemoryBytes).toBe(measuredTotalBytes);
    expect(colabT4.memory.residentBackboneBytes).toBe(moeBackboneBytes);
    expect(colabT4.memory.offloadableTableBytes).toBe(engramTableBytes);

    // 4. Must NOT compute full-attention KV across all 40 layers (only 10 attention layers grow!)
    const expected10LayerKv = 2 * 10 * 4 * 256 * 32_768 * 1 * 2; // 1,280 MiB
    const wrong40LayerKv = 2 * 40 * 4 * 256 * 32_768 * 1 * 2; // 5,120 MiB
    expect(colabT4.memory.kvCacheBytes).toBe(expected10LayerKv);
    expect(colabT4.memory.kvCacheBytes).not.toBe(wrong40LayerKv);

    // 5. Must disable Copy Run Cmd and NEVER append "Consider a quantized checkpoint" when all formats exceed VRAM
    expect(colabT4.diagnosticStatus).toBe("INSUFFICIENT_MEMORY");
    expect(colabT4.capabilities.canCopyRunCmd).toBe(false);
    expect(colabT4.explanation).not.toMatch(/Consider a quantized checkpoint/i);

    // 6. Never suggest AWQ / GPTQ for Qwen4 hybrid architecture
    const q4Var = verified.variants.find((v) => v.id === "theoretical-q4")!;
    expect(
      getVariantDisplayLabel(q4Var, "dedicated_gpu", "vllm", verified.supportsAwqGptq)
    ).not.toMatch(/AWQ|GPTQ/i);

    // 7. Offloading Engram table to Host RAM/SSD on 24 GiB GPU frees the 41 GB table and fits Q4_K_M backbone!
    const rtx4090WithOffload = evaluateHardwareCompatibility(verified, "llm", {
      platformId: "gaming-gpu",
      devicePresetId: "gpu-rtx-4090-24",
      installedMemoryGiB: 24,
      backend: "llama.cpp",
      variantId: "theoretical-q4",
      offloadLookupTables: true,
      contextTokens: 8_192,
    });
    expect(rtx4090WithOffload.offloadLookupTablesActive).toBe(true);
    expect(rtx4090WithOffload.memory.offloadedToHostBytes).toBeGreaterThan(0);
    expect(rtx4090WithOffload.diagnosticStatus).toBe("COMPATIBLE");
    // Theoretical quant MUST still keep Copy Run Cmd disabled!
    expect(rtx4090WithOffload.capabilities.canCopyRunCmd).toBe(false);
  });

  it("Case 4: Format Switching Binding Test — switching Official BF16 -> Q8_0 -> Q4_K_M updates Disk checkpoint size, download ETA, Weights, and speed range together", () => {
    const metaApi: HfModelApiResponse = {
      id: "Qwen/Qwen3-8B",
      author: "Qwen",
      sha: "bind-test-sha-0004",
      pipeline_tag: "text-generation",
      library_name: "transformers",
      safetensors: {
        total: 8_190_735_360,
        parameters: { BF16: 8_190_735_360 },
      },
      siblings: [
        { rfilename: "model-00001-of-00004.safetensors", size: 16_381_470_720 },
      ],
    };
    const cfg: HfConfigJson = {
      architectures: ["Qwen3ForCausalLM"],
      model_type: "qwen3",
      num_hidden_layers: 36,
      hidden_size: 4096,
      num_attention_heads: 32,
      num_key_value_heads: 8,
      head_dim: 128,
      max_position_embeddings: 40_960,
    };

    const verified = extractVerifiedModelMetadata(metaApi.id, metaApi, cfg);

    const bf16 = evaluateHardwareCompatibility(verified, "llm", {
      platformId: "gaming-gpu",
      devicePresetId: "gpu-rtx-4090-24",
      installedMemoryGiB: 24,
      backend: "vllm",
      variantId: "official-primary",
      contextTokens: 4096,
    });
    const q8 = evaluateHardwareCompatibility(verified, "llm", {
      platformId: "gaming-gpu",
      devicePresetId: "gpu-rtx-4090-24",
      installedMemoryGiB: 24,
      backend: "llama.cpp",
      variantId: "theoretical-q8",
      contextTokens: 4096,
    });
    const q4 = evaluateHardwareCompatibility(verified, "llm", {
      platformId: "gaming-gpu",
      devicePresetId: "gpu-rtx-4090-24",
      installedMemoryGiB: 24,
      backend: "llama.cpp",
      variantId: "theoretical-q4",
      contextTokens: 4096,
    });

    // Disk checkpoint size MUST update across BF16 -> Q8_0 -> Q4_K_M
    expect(bf16.memory.checkpointStorageBytes).toBe(16_381_470_720);
    expect(q8.memory.checkpointStorageBytes!).toBeLessThan(
      bf16.memory.checkpointStorageBytes!
    );
    expect(q4.memory.checkpointStorageBytes!).toBeLessThan(
      q8.memory.checkpointStorageBytes!
    );

    // Download ETAs MUST strictly shrink across BF16 -> Q8_0 -> Q4_K_M
    const etaBf16 = estimateDownloadTimes(bf16.memory.checkpointStorageBytes!);
    const etaQ8 = estimateDownloadTimes(q8.memory.checkpointStorageBytes!);
    const etaQ4 = estimateDownloadTimes(q4.memory.checkpointStorageBytes!);
    expect(etaBf16.summary).not.toBe(etaQ8.summary);
    expect(etaQ8.summary).not.toBe(etaQ4.summary);

    // Weights MUST strictly decrease and match each variant
    expect(bf16.memory.weightMemoryBytes!).toBeGreaterThan(
      q8.memory.weightMemoryBytes!
    );
    expect(q8.memory.weightMemoryBytes!).toBeGreaterThan(
      q4.memory.weightMemoryBytes!
    );

    // Decode speed range MUST strictly increase across BF16 -> Q8_0 -> Q4_K_M
    expect(bf16.bandwidthEstimate).not.toBeNull();
    expect(q8.bandwidthEstimate).not.toBeNull();
    expect(q4.bandwidthEstimate).not.toBeNull();
    expect(q8.bandwidthEstimate!.tokPerSecMax).toBeGreaterThan(
      bf16.bandwidthEstimate!.tokPerSecMax
    );
    expect(q4.bandwidthEstimate!.tokPerSecMax).toBeGreaterThan(
      q8.bandwidthEstimate!.tokPerSecMax
    );
  });

  it("Case 5: 12 GB Generic CPU Recommender Test — refuses fabricated DDR4-DDR5 tok/s without benchmarks, aligned 12 GB bar & legend, no duplicate families in Top 3, never picks Q8_0 for 1.7B over Q4_K_M", () => {
    const cpu12Pool: readonly HfModelApiResponse[] = [
      {
        id: "Qwen/Qwen3-4B",
        author: "Qwen",
        pipeline_tag: "text-generation",
        tags: ["conversational", "instruct", "safetensors"],
        downloads: 4_500_000,
        likes: 3800,
        safetensors: { total: 4_020_000_000, parameters: { BF16: 4_020_000_000 } },
        cardData: { license: "apache-2.0" },
        createdAt: "2025-05-01T00:00:00.000Z",
      },
      {
        id: "Qwen/Qwen3-1.7B",
        author: "Qwen",
        pipeline_tag: "text-generation",
        tags: ["conversational", "instruct", "safetensors"],
        downloads: 3_900_000,
        likes: 3400,
        safetensors: { total: 1_720_000_000, parameters: { BF16: 1_720_000_000 } },
        cardData: { license: "apache-2.0" },
        createdAt: "2025-05-01T00:00:00.000Z",
      },
      {
        id: "mistralai/Mistral-7B-Instruct-v0.3",
        author: "mistralai",
        pipeline_tag: "text-generation",
        tags: ["conversational", "instruct", "safetensors"],
        downloads: 3_100_000,
        likes: 2700,
        safetensors: { total: 7_250_000_000, parameters: { BF16: 7_250_000_000 } },
        cardData: { license: "apache-2.0" },
        createdAt: "2024-11-01T00:00:00.000Z",
      },
      {
        id: "HuggingFaceTB/SmolLM2-1.7B-Instruct",
        author: "HuggingFaceTB",
        pipeline_tag: "text-generation",
        tags: ["conversational", "instruct", "safetensors"],
        downloads: 2_600_000,
        likes: 2200,
        safetensors: { total: 1_710_000_000, parameters: { BF16: 1_710_000_000 } },
        cardData: { license: "apache-2.0" },
        createdAt: "2025-02-01T00:00:00.000Z",
      },
      {
        id: "ibm-granite/granite-3.1-8b-instruct",
        author: "ibm-granite",
        pipeline_tag: "text-generation",
        tags: ["conversational", "instruct", "safetensors"],
        downloads: 1_800_000,
        likes: 1500,
        safetensors: { total: 8_170_000_000, parameters: { BF16: 8_170_000_000 } },
        cardData: { license: "apache-2.0" },
        createdAt: "2025-01-15T00:00:00.000Z",
      },
    ];

    const res = evaluateAdvisorCandidates(cpu12Pool, {
      task: "chat",
      deploymentMode: "local-offline",
      computeMode: "cpu-only",
      ramGb: 12,
      dataSensitivity: "internal",
      priority: "balanced",
    });

    expect(res.recommendations).toHaveLength(3);

    // 1. Real compliance filter rule displayed for internal sensitivity
    expect(
      res.appliedConstraints.some((c) =>
        /Permissive commercial licenses only.*Zero external API calls/i.test(c)
      )
    ).toBe(true);

    // 2. Avoid duplicate model families in Top 3 (never Qwen3-4B + Qwen3-1.7B together!)
    const authors = res.recommendations.map((r) => r.author.toLowerCase());
    expect(new Set(authors).size).toBe(3);
    const ids = res.recommendations.map((r) => r.repoId);
    expect(ids.filter((id) => id.startsWith("Qwen/")).length).toBeLessThanOrEqual(1);

    // 3. Generic unknown CPU RAM must NEVER fabricate tok/s ranges without benchmark evidence; aligned 12 GB bar & legend, and Q4_K_M for 1.7B
    for (const rec of res.recommendations) {
      expect(rec.estTokPerSec).toBeNull();
      expect(rec.estTokPerSecRange).toBeNull();
      expect(rec.speedDisplayText).toBe(PERFORMANCE_UNAVAILABLE_TEXT);
      expect(rec.compatibility?.stage5Performance.kind).toBe("unknown");
      expect(rec.compatibility?.stage5Performance.badgeLabel).toBe("Not available");
      if (rec.repoId === "Qwen/Qwen3-4B") {
        expect(rec.cpuPrefillWarning).not.toBeNull();
        expect(rec.cpuPrefillWarning?.badgeLabel).toBe("Slow CPU Prefill");
      }

      // Consistent 12 GB total / 8 GB usable memory accounting
      expect(rec.totalSystemMemoryGb).toBe(12);
      expect(rec.usableMemoryGb).toBe(8);
      expect(rec.hardwareSummary).toContain("of 8 GB usable (12 GB total");

      // Never bump a 1.7B model up to Q8_0 on 12 GB CPU!
      if (rec.repoId.includes("1.7B")) {
        expect(rec.evaluatedFormat.precisionLabel).toBe("GGUF (Q4_K_M)");
        expect(rec.evaluatedFormat.precisionLabel).not.toMatch(/Q8_0/i);
      }
    }

    // Also verify Qwen3-1.7B directly never picks Q8_0 on 12 GB CPU
    const only17b = evaluateAdvisorCandidates([cpu12Pool[1]!], {
      task: "chat",
      deploymentMode: "local-offline",
      computeMode: "cpu-only",
      ramGb: 12,
      dataSensitivity: "internal",
      priority: "balanced",
    });
    expect(only17b.recommendations[0]?.evaluatedFormat.precisionLabel).toBe(
      "GGUF (Q4_K_M)"
    );
  });

  it("Binary Header Parsers & Architecture Dispatch (Safetensors, GGUF v3, MLA, SWA llama.cpp)", () => {
    // 1. Safetensors uint64 LE header length + JSON parser + structural bucketing
    const sampleJson = JSON.stringify({
      __metadata__: { format: "pt" },
      "model.layers.0.self_attn.q_proj.weight": {
        dtype: "BF16",
        shape: [4096, 4096],
        data_offsets: [0, 33_554_432],
      },
      "model.layers.2.engram.lookup_table.weight": {
        dtype: "BF16",
        shape: [1024, 1024],
        data_offsets: [33_554_432, 35_651_584],
      },
      "visual.patch_embed.weight": {
        dtype: "BF16",
        shape: [512, 512],
        data_offsets: [35_651_584, 36_175_872],
      },
    });
    const lenPrefix = new Uint8Array(8);
    new DataView(lenPrefix.buffer).setBigUint64(
      0,
      BigInt(new TextEncoder().encode(sampleJson).byteLength),
      true
    );
    expect(parseSafetensorsHeaderLength(lenPrefix)).toBe(
      new TextEncoder().encode(sampleJson).byteLength
    );

    const parsedSt = parseSafetensorsHeaderJson(sampleJson, "model.safetensors");
    expect(parsedSt.offsetMismatches).toBe(0);
    expect(parsedSt.tensors).toHaveLength(3);
    const buckets = bucketTensorsByStructure(parsedSt.tensors, "safetensors-header");
    expect(buckets.residentBackboneBytes).toBe(33_554_432);
    expect(buckets.offloadableTableBytes).toBe(2_097_152);
    expect(buckets.optionalModuleBytes).toBe(524_288);

    // 2. GGUF v3 binary header parser with mixed Q4_K + Q6_K distribution
    const ggufBuf = buildMockGgufV3Buffer();
    const parsedGguf = parseGgufHeaderBuffer(ggufBuf, 520_000_000);
    expect(parsedGguf.version).toBe(3);
    expect(parsedGguf.tensorCount).toBe(2);
    expect(parsedGguf.metadata["general.architecture"]).toBe("qwen3");
    expect(parsedGguf.metadata["qwen3.block_count"]).toBe(36);
    expect(parsedGguf.quantDistribution.map((d) => d.ggmlType)).toContain("Q4_K");
    expect(parsedGguf.quantDistribution.map((d) => d.ggmlType)).toContain("Q6_K");

    // 3. DeepSeek V3 MLA formula: L_mla * (kv_lora_rank + qk_rope_head_dim) * ctx * batch * kv_bytes
    const mlaDispatch = extractLayerArchitectureDispatch({
      architectures: ["DeepseekV3ForCausalLM"],
      model_type: "deepseek_v3",
      num_hidden_layers: 61,
      hidden_size: 7168,
      kv_lora_rank: 512,
      qk_rope_head_dim: 64,
    });
    const mlaKv = calculateDispatchedKvAndState({
      dispatch: mlaDispatch,
      workloadFamily: "llm",
      numKeyValueHeads: 128,
      headDim: 128,
      hiddenSize: 7168,
      contextTokens: 32_768,
      batchSize: 1,
      kvPrecision: "fp16",
    });
    expect(mlaKv.kvCacheBytes).toBe(61 * (512 + 64) * 32_768 * 1 * 2);

    // 4. SWA llama.cpp cell rounding: ceil((sliding_window + 512) / 256) * 256
    const swaDispatch = extractLayerArchitectureDispatch({
      architectures: ["MistralForCausalLM"],
      num_hidden_layers: 32,
      num_key_value_heads: 8,
      head_dim: 128,
      sliding_window: 4096,
    });
    const swaLlama = calculateDispatchedKvAndState({
      dispatch: swaDispatch,
      workloadFamily: "llm",
      numKeyValueHeads: 8,
      headDim: 128,
      hiddenSize: 4096,
      contextTokens: 32_768,
      batchSize: 1,
      kvPrecision: "fp16",
      backend: "llama.cpp",
      swaFull: false,
    });
    const expectedSwaCells = Math.ceil((4096 + 512) / 256) * 256; // 4608
    expect(swaLlama.swaEffectiveCells).toBe(expectedSwaCells);
    expect(swaLlama.kvCacheBytes).toBe(
      2 * 32 * 8 * 128 * expectedSwaCells * 1 * 2
    );
  });

  it("Gap Audit 1: Multimodal VLM config nesting — reads text_config and language_config BEFORE top-level keys", () => {
    // Case A: text_config supersedes top-level wrapper values (e.g. Gemma 3 / Qwen3.5 VLM)
    const vlmTextCfg: HfConfigJson = {
      architectures: ["Gemma3ForConditionalGeneration"],
      model_type: "gemma3",
      num_hidden_layers: 27, // vision wrapper / misleading top-level value
      max_position_embeddings: 4096,
      text_config: {
        model_type: "gemma3_text",
        num_hidden_layers: 48,
        hidden_size: 3840,
        num_attention_heads: 16,
        num_key_value_heads: 8,
        head_dim: 256,
        max_position_embeddings: 131_072,
        layer_types: Array.from({ length: 48 }, (_, i) =>
          (i + 1) % 6 === 0 ? "full_attention" : "sliding_attention"
        ),
        sliding_window: 1024,
      },
    };

    const dispatchA = extractLayerArchitectureDispatch(vlmTextCfg);
    expect(dispatchA.totalLayers).toBe(48);
    expect(dispatchA.fullAttentionLayers).toBe(8);
    expect(dispatchA.slidingWindowLayers).toBe(40);
    expect(extractContextWindow(vlmTextCfg)?.tokens).toBe(131_072);

    // Case B: language_config supersedes top-level keys (e.g. InternVL / Phi-Vision)
    const vlmLangCfg: HfConfigJson = {
      architectures: ["InternVLChatModel"],
      model_type: "internvl_chat",
      num_hidden_layers: 24,
      language_config: {
        model_type: "qwen3_5",
        num_hidden_layers: 32,
        hidden_size: 4096,
        num_attention_heads: 16,
        num_key_value_heads: 4,
        head_dim: 256,
        full_attention_interval: 4,
        max_position_embeddings: 262_144,
      },
    };
    const dispatchB = extractLayerArchitectureDispatch(vlmLangCfg);
    expect(dispatchB.totalLayers).toBe(32);
    expect(dispatchB.fullAttentionLayers).toBe(8);
    expect(dispatchB.linearRecurrentLayers).toBe(24);
    expect(extractContextWindow(vlmLangCfg)?.tokens).toBe(262_144);
  });

  it("Gap Audit 2: Single-shot 128 KiB safetensors fetch preserves Range across HTTP 302 LFS/Xet redirects, strips cross-origin Auth, and bounds 36-shard concurrency", async () => {
    const headerJson = JSON.stringify({
      "model.layers.0.weight": {
        dtype: "BF16",
        shape: [16, 16],
        data_offsets: [0, 512],
      },
    });
    const headerBytes = new TextEncoder().encode(headerJson);
    const singleShotBuf = new Uint8Array(8 + headerBytes.byteLength);
    new DataView(singleShotBuf.buffer).setBigUint64(
      0,
      BigInt(headerBytes.byteLength),
      true
    );
    singleShotBuf.set(headerBytes, 8);

    const seenRequests: Array<{ url: string; range: string | null; auth: string | null }> = [];
    const mockFetch: typeof fetch = vi.fn(async (input, init) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      seenRequests.push({
        url,
        range: headers.Range ?? headers.range ?? null,
        auth: headers.Authorization ?? headers.authorization ?? null,
      });

      if (url.startsWith("https://huggingface.co/")) {
        return new Response(null, {
          status: 302,
          headers: {
            Location: "https://cas-bridge.xethub.hf.co/blobs/signed-shard?token=xyz",
          },
        });
      }

      return new Response(singleShotBuf, { status: 206 });
    });

    const parsed = await fetchSafetensorsHeaderDetailed(
      "https://huggingface.co/Qwen/Qwen3-8B/resolve/abc123/model-00001-of-00036.safetensors",
      {
        fetchFn: mockFetch,
        headers: { Authorization: "Bearer hf_secret_token" },
        shardFilename: "model-00001-of-00036.safetensors",
      }
    );

    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.header.totalTensorBytes).toBe(512);
    }
    // Single-shot 128 KiB Range request: only 1 Xet request needed when N <= 131064, Range preserved & Auth stripped!
    const xetCalls = seenRequests.filter((r) =>
      r.url.startsWith("https://cas-bridge.xethub.hf.co/")
    );
    expect(xetCalls.length).toBe(1);
    expect(xetCalls[0]?.range).toBe("bytes=0-131071");
    expect(xetCalls[0]?.auth).toBeNull();

    // Verify 36-shard bounded concurrency never exceeds limit of 6
    let active = 0;
    let peak = 0;
    const shards = Array.from({ length: 36 }, (_, i) => i);
    const out = await mapWithBoundedConcurrency(shards, 6, async (idx) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 2));
      active -= 1;
      return idx * 2;
    });
    expect(peak).toBeLessThanOrEqual(6);
    expect(out).toHaveLength(36);
    expect(out[35]).toBe(70);
  });

  it("Gap Audit 3: Live header parse failure downgrades provenance to ESTIMATED_FALLBACK (never fake MEASURED)", () => {
    const metaApi: HfModelApiResponse = {
      id: "Qwen/Qwen3-32B",
      author: "Qwen",
      sha: "fail-test-sha-32b",
      pipeline_tag: "text-generation",
      safetensors: { total: 32_762_123_264, parameters: { BF16: 32_762_123_264 } },
      siblings: [{ rfilename: "model-00001-of-00036.safetensors", size: 65_524_246_528 }],
    };
    const cfg: HfConfigJson = {
      architectures: ["Qwen3ForCausalLM"],
      num_hidden_layers: 64,
      hidden_size: 5120,
      num_attention_heads: 40,
      num_key_value_heads: 8,
      head_dim: 128,
      max_position_embeddings: 40_960,
    };

    const verified = extractVerifiedModelMetadata(metaApi.id, metaApi, cfg, {
      safetensorsTensors: [],
      ggufHeaders: {},
      inspectedBinaryFiles: 0,
      attemptedBinaryFiles: 36,
      headerInspectionStatus: "failed",
      headerInspectionReason:
        "36/36 binary header Range parses failed (model-00001-of-00036.safetensors: Timed out after 4000ms). Downgraded from MEASURED to ESTIMATED_FALLBACK.",
    });

    const evalRes = evaluateHardwareCompatibility(verified, "llm", {
      platformId: "workstation-cloud",
      devicePresetId: "cloud-h100-80",
      installedMemoryGiB: 80,
      backend: "vllm",
      variantId: "official-primary",
      contextTokens: 8192,
    });

    expect(evalRes.audit.headerInspectionStatus).toBe("failed");
    expect(evalRes.audit.headerInspectionReason).toContain("ESTIMATED_FALLBACK");
    expect(evalRes.memory.weightMemoryBasis).toBe("estimated");
    const weightFormula = evalRes.audit.formulas[0];
    expect(weightFormula?.confidence).toBe("ESTIMATED_FALLBACK");
    expect(evalRes.selectedVariant?.provenanceLabel).toContain("ESTIMATED_FALLBACK");
  });

  it("Gap Audit 4: Real GGUF counterpart resolution gives BF16 repos measured Q4_K_M sizes and working Copy Run Cmd", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/models/unsloth/Qwen3-8B-GGUF")) {
        return new Response(
          JSON.stringify({
            id: "unsloth/Qwen3-8B-GGUF",
            sha: "gguf-rev-001",
            siblings: [
              { rfilename: "Qwen3-8B-Q4_K_M.gguf", size: 5_027_784_800 },
              { rfilename: "Qwen3-8B-Q8_0.gguf", size: 8_709_519_008 },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      return new Response("Not Found", { status: 404 });
    });

    try {
      const bf16Meta: HfModelApiResponse = {
        id: "Qwen/Qwen3-8B",
        author: "Qwen",
        sha: "bf16-rev-001",
        pipeline_tag: "text-generation",
        safetensors: { total: 8_190_735_360, parameters: { BF16: 8_190_735_360 } },
        siblings: [{ rfilename: "model-00001-of-00004.safetensors", size: 16_381_470_720 }],
      };
      const resolved = await resolveVerifiedGgufCounterparts("Qwen/Qwen3-8B", bf16Meta);
      expect(resolved).toHaveLength(1);
      expect(resolved[0]?.repoId).toBe("unsloth/Qwen3-8B-GGUF");
      expect(resolved[0]?.files.find((f) => f.quantTag === "Q4_K_M")?.bytes).toBe(
        5_027_784_800
      );

      const cfg: HfConfigJson = {
        architectures: ["Qwen3ForCausalLM"],
        num_hidden_layers: 36,
        hidden_size: 4096,
        num_attention_heads: 32,
        num_key_value_heads: 8,
        head_dim: 128,
        max_position_embeddings: 40_960,
      };
      const verified = extractVerifiedModelMetadata(bf16Meta.id, bf16Meta, cfg, {
        safetensorsTensors: [],
        ggufHeaders: {},
        inspectedBinaryFiles: 0,
        verifiedCommunityGgufRepos: resolved,
      });

      const realQ4 = verified.variants.find(
        (v) => !v.isTheoretical && v.precisionFormat === "Q4_K_M"
      );
      expect(realQ4).toBeDefined();
      expect(realQ4?.checkpointBytes).toBe(5_027_784_800);
      expect(realQ4?.sourceRepoId).toBe("unsloth/Qwen3-8B-GGUF");
      // Theoretical Q4/Q8 MUST be suppressed once verified GGUFs exist
      expect(verified.variants.some((v) => v.id === "theoretical-q4")).toBe(false);
      expect(verified.variants.some((v) => v.id === "theoretical-q8")).toBe(false);

      const compat = evaluateHardwareCompatibility(verified, "llm", {
        platformId: "gaming-gpu",
        devicePresetId: "gpu-rtx-4060-8",
        installedMemoryGiB: 8,
        backend: "llama.cpp",
        variantId: realQ4!.id,
        contextTokens: 4096,
      });
      expect(compat.capabilities.canCopyRunCmd).toBe(true);
      const cmd = buildSyncedRunCommand(verified, compat);
      expect(cmd).toContain("-hf unsloth/Qwen3-8B-GGUF:Q4_K_M");
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("Gap Audit 5: Mobile tiers delegate directly to canonical sizing-engine bandwidth ranges", () => {
    const mobile12 = resolveMobileProfileForRam(12, "android");
    expect(mobile12.bandwidthGBpsMin).toBeGreaterThan(0);
    expect(mobile12.bandwidthGBpsMax).toBeGreaterThan(mobile12.bandwidthGBpsMin);
    expect(mobile12.usableGb).toBeLessThan(12);
    expect(mobile12.usableGb + mobile12.reserveGb).toBeCloseTo(12, 1);
  });

  it("Hardware Spec & Cascade 1: Android & iOS return ONLY mobile Unified RAM presets, use 'Device Unified Memory (GiB)', auto-select llama.cpp, and reject transformers & vllm", () => {
    for (const mobileOs of ["android", "ios"] as const) {
      const presets = getCanonicalPresetsForOs(mobileOs);
      expect(presets.length).toBeGreaterThanOrEqual(2);
      for (const p of presets) {
        expect(p.supportedOs).toEqual([mobileOs]);
        expect(p.memoryKindCode).toBe("unified");
        expect(getMemoryInputLabels(p.memoryKindCode).installedLabel).toBe(
          "Device Unified Memory (GiB)"
        );
        const backendEval = evaluateBackendsForOsAndPreset(mobileOs, p, [
          "llama.cpp",
          "transformers",
          "vllm",
        ]);
        expect(backendEval.recommendedDefault).toBe("llama.cpp");
        expect(backendEval.enabledBackends).toContain("llama.cpp");
        expect(backendEval.enabledBackends).not.toContain("transformers");
        expect(backendEval.enabledBackends).not.toContain("vllm");
        const tfOpt = backendEval.options.find((o) => o.backend === "transformers");
        const vllmOpt = backendEval.options.find((o) => o.backend === "vllm");
        expect(tfOpt?.enabled).toBe(false);
        expect(vllmOpt?.enabled).toBe(false);
        expect(tfOpt?.tooltip).toMatch(/not supported natively on mobile OS/i);
      }
    }

    // Windows excludes DGX Spark, Colab Free, H200, B200, and MI300X; labels vllm as WSL2/Docker only
    const winWorkstation = getCanonicalPresetsForOs("windows", "workstation-cloud");
    const winIds = new Set(winWorkstation.map((p) => p.id));
    expect(winIds.has("cloud-dgx-spark-128")).toBe(false);
    expect(winIds.has("cloud-colab-t4-15")).toBe(false);
    expect(winIds.has("cloud-h200-141")).toBe(false);
    expect(winIds.has("cloud-b200-192")).toBe(false);
    expect(winIds.has("cloud-mi300x-192")).toBe(false);
    const l40s = findCanonicalDevicePreset("cloud-l40s-48")!;
    const winBackends = evaluateBackendsForOsAndPreset("windows", l40s);
    const winVllm = winBackends.options.find((o) => o.backend === "vllm");
    expect(winVllm?.enabled).toBe(false);
    expect(winVllm?.displayLabel).toBe("vllm (WSL2 / Docker Only)");

    // macOS labels vllm as vllm (vllm-metal · macOS 15+)
    const mPro = findCanonicalDevicePreset("apple-m-pro")!;
    const macBackends = evaluateBackendsForOsAndPreset("macos", mPro);
    const macVllm = macBackends.options.find((o) => o.backend === "vllm");
    expect(macVllm?.enabled).toBe(true);
    expect(macVllm?.displayLabel).toBe("vllm (vllm-metal · macOS 15+)");
  });

  it("Hardware Spec & Cascade 2: NVIDIA DGX Spark locks OS to Linux and uses Unified Memory (NOT VRAM)", () => {
    const spark = findCanonicalDevicePreset("cloud-dgx-spark-128")!;
    expect(spark).toBeDefined();
    expect(spark.supportedOs).toEqual(["linux"]);
    expect(spark.memoryKindCode).toBe("unified");
    expect(spark.memoryKind).toBe("Unified Memory");
    expect(spark.bandwidthGBpsMax).toBe(273);
    expect(getMemoryInputLabels(spark.memoryKindCode).installedLabel).toBe(
      "Device Unified Memory (GiB)"
    );
  });

  it("Hardware Spec & Cascade 3: Split GPU cards (L4 vs A10G, RTX PRO 6000 Blackwell, MI300X vs B200, A100 40G vs 80G) produce distinct speeds & capability gates", () => {
    const l4 = findCanonicalDevicePreset("cloud-l4-24")!;
    const a10g = findCanonicalDevicePreset("cloud-a10g-24")!;
    const rtxPro6000 = findCanonicalDevicePreset("cloud-rtx-pro-6000-96")!;
    const mi300x = findCanonicalDevicePreset("cloud-mi300x-192")!;
    const b200 = findCanonicalDevicePreset("cloud-b200-192")!;
    const a100 = findCanonicalDevicePreset("cloud-a100-80")!;

    // L4 (300 GB/s, fp8: true) vs A10G (600 GB/s, fp8: false)
    expect(l4.bandwidthGBpsMax).toBe(300);
    expect(l4.capabilities.fp8).toBe(true);
    expect(a10g.bandwidthGBpsMax).toBe(600);
    expect(a10g.capabilities.fp8).toBe(false);

    // FP8 gate triggers on A10G but NOT on L4
    const l4Fp8Gate = evaluateHardwareCapabilityGate({
      preset: l4,
      precisionFormat: "FP8",
      nativeWeightFormat: "FP8",
      isOfficialCheckpoint: true,
      requiresNvfp4OrDequant: false,
      backend: "vllm",
    });
    const a10gFp8Gate = evaluateHardwareCapabilityGate({
      preset: a10g,
      precisionFormat: "FP8",
      nativeWeightFormat: "FP8",
      isOfficialCheckpoint: true,
      requiresNvfp4OrDequant: false,
      backend: "vllm",
    });
    expect(l4Fp8Gate.some((w) => w.code === "FP8_UNSUPPORTED")).toBe(false);
    expect(a10gFp8Gate.some((w) => w.code === "FP8_UNSUPPORTED")).toBe(true);

    // RTX PRO 6000 Blackwell (1,597–1,792 GB/s, nvfp4: true)
    expect(rtxPro6000.bandwidthGBpsMax).toBe(1792);
    expect(rtxPro6000.capabilities.nvfp4).toBe(true);

    // MI300X (5,300 GB/s, ROCm, nvfp4: false) vs B200 (8,000 GB/s, CUDA, nvfp4: true)
    expect(mi300x.bandwidthGBpsMax).toBe(5300);
    expect(mi300x.vendorStack).toBe("rocm");
    expect(mi300x.capabilities.nvfp4).toBe(false);
    expect(b200.bandwidthGBpsMax).toBe(8000);
    expect(b200.vendorStack).toBe("cuda");
    expect(b200.capabilities.nvfp4).toBe(true);

    const mi300xNvfp4Gate = evaluateHardwareCapabilityGate({
      preset: mi300x,
      precisionFormat: "NVFP4",
      nativeWeightFormat: "NVFP4",
      isOfficialCheckpoint: true,
      requiresNvfp4OrDequant: true,
      backend: "vllm",
    });
    const b200Nvfp4Gate = evaluateHardwareCapabilityGate({
      preset: b200,
      precisionFormat: "NVFP4",
      nativeWeightFormat: "NVFP4",
      isOfficialCheckpoint: true,
      requiresNvfp4OrDequant: true,
      backend: "vllm",
    });
    expect(mi300xNvfp4Gate.some((w) => w.code === "NVFP4_UNSUPPORTED")).toBe(true);
    expect(b200Nvfp4Gate.some((w) => w.code === "NVFP4_UNSUPPORTED")).toBe(false);

    // A100 per-VRAM bandwidth resolution: 40 GiB PCIe = 1,555 GB/s vs 80 GiB SXM4 = 2,039 GB/s
    expect(resolvePresetBandwidthBounds(a100, 40)).toEqual([1555, 1555]);
    expect(resolvePresetBandwidthBounds(a100, 80)).toEqual([2039, 2039]);

    // Compare distinct decode speeds: L4 vs A10G and MI300X vs B200
    const meta8b = extractVerifiedModelMetadata(
      "Qwen/Qwen3-8B",
      {
        id: "Qwen/Qwen3-8B",
        pipeline_tag: "text-generation",
        safetensors: { total: 8_190_735_360, parameters: { BF16: 8_190_735_360 } },
        siblings: [{ rfilename: "model.safetensors", size: 16_381_470_720 }],
      },
      {
        num_hidden_layers: 36,
        hidden_size: 4096,
        num_attention_heads: 32,
        num_key_value_heads: 8,
        head_dim: 128,
        max_position_embeddings: 40_960,
      }
    );
    const l4Eval = evaluateHardwareCompatibility(meta8b, "llm", {
      platformId: "workstation-cloud",
      devicePresetId: "cloud-l4-24",
      installedMemoryGiB: 24,
      backend: "vllm",
      variantId: "official-primary",
      contextTokens: 4096,
    });
    const a10gEval = evaluateHardwareCompatibility(meta8b, "llm", {
      platformId: "workstation-cloud",
      devicePresetId: "cloud-a10g-24",
      installedMemoryGiB: 24,
      backend: "vllm",
      variantId: "official-primary",
      contextTokens: 4096,
    });
    expect(a10gEval.bandwidthEstimate!.tokPerSecMax).toBeGreaterThan(
      l4Eval.bandwidthEstimate!.tokPerSecMax
    );
  });

  it("Hardware Spec & Cascade 4: Exact NVFP4 = 0.5625 B/elem, llama.cpp vs vllm SWA & hybrid prefix-caching state, QSA indexer KV, TTFT > 30s gate, and unified headroom policy", () => {
    // 1. Exact NVFP4 = 9 / 16 = 0.5625 bytes/elem
    expect(getKvBytesPerElement("nvfp4")).toBe(0.5625);

    // 2. llama.cpp vs vllm SWA produce distinct memory allocations
    const swaDispatch = extractLayerArchitectureDispatch({
      architectures: ["MistralForCausalLM"],
      num_hidden_layers: 32,
      num_key_value_heads: 8,
      head_dim: 128,
      sliding_window: 4096,
    });
    const llamaSwa = calculateDispatchedKvAndState({
      dispatch: swaDispatch,
      workloadFamily: "llm",
      numKeyValueHeads: 8,
      headDim: 128,
      hiddenSize: 4096,
      contextTokens: 32_768,
      kvPrecision: "fp16",
      backend: "llama.cpp",
    });
    const vllmSwa = calculateDispatchedKvAndState({
      dispatch: swaDispatch,
      workloadFamily: "llm",
      numKeyValueHeads: 8,
      headDim: 128,
      hiddenSize: 4096,
      contextTokens: 32_768,
      kvPrecision: "fp16",
      backend: "vllm",
      maxNumBatchedTokens: 2048,
    });
    // llama.cpp: ceil((4096 + 512) / 256) * 256 = 4608 cells; vLLM: 4096 + 2 * 2048 = 8192 cells
    expect(llamaSwa.swaEffectiveCells).toBe(4608);
    expect(vllmSwa.swaEffectiveCells).toBe(8192);
    expect(vllmSwa.kvCacheBytes!).toBeGreaterThan(llamaSwa.kvCacheBytes!);

    // 3. vLLM prefix caching doubles DeltaNet recurrent state vs llama.cpp + optional QSA indexer FP8 KV
    const qsaHybridDispatch = extractLayerArchitectureDispatch({
      architectures: ["Qwen4MoeForCausalLM"],
      text_config: {
        num_hidden_layers: 40,
        hidden_size: 2048,
        num_attention_heads: 16,
        num_key_value_heads: 4,
        head_dim: 256,
        layer_types: Array.from({ length: 40 }, (_, i) =>
          (i + 1) % 4 === 0 ? "full_attention" : "linear_attention"
        ),
        linear_num_key_heads: 16,
        linear_num_value_heads: 32,
        linear_key_head_dim: 128,
        linear_value_head_dim: 128,
        linear_conv_kernel_dim: 4,
        qsa_config: { num_heads: 1, head_dim: 128 },
      },
    } as HfConfigJson);
    const hybridLlama = calculateDispatchedKvAndState({
      dispatch: qsaHybridDispatch,
      workloadFamily: "llm",
      numKeyValueHeads: 4,
      headDim: 256,
      hiddenSize: 2048,
      contextTokens: 32_768,
      backend: "llama.cpp",
    });
    const hybridVllm = calculateDispatchedKvAndState({
      dispatch: qsaHybridDispatch,
      workloadFamily: "llm",
      numKeyValueHeads: 4,
      headDim: 256,
      hiddenSize: 2048,
      contextTokens: 32_768,
      backend: "vllm",
      vllmPrefixCaching: true,
    });
    expect(hybridVllm.recurrentStateBytes).toBe(hybridLlama.recurrentStateBytes * 2);
    // QSA indexer KV = 10 full_attn layers * 1 head * 128 dim * 32768 ctx * 1B FP8 = 41,943,040 bytes (40 MiB)
    expect(hybridLlama.indexerKvBytes).toBe(10 * 1 * 128 * 32_768 * 1);

    // 4. CPU Prefill warning triggers ONLY when full-prompt TTFT > 30s
    const fastSmallPrompt = calculateCpuPrefillWarning({
      isCpuOnly: true,
      contextTokens: 1024,
      activeParameterBillions: 1.5,
    });
    expect(fastSmallPrompt).toBeNull();
    const slowLongPrompt = calculateCpuPrefillWarning({
      isCpuOnly: true,
      contextTokens: 4096,
      activeParameterBillions: 8.0,
    });
    expect(slowLongPrompt).not.toBeNull();
    expect(slowLongPrompt!.ttftSecondsMax).toBeGreaterThan(30);

    // 5. Unified headroom policy table: >= 4.0 Comfortable, 2.0–4.0 Tight, < 2.0 Swap / OOM Risk
    expect(classifyCanonicalHeadroom(4.2, "desktop").tier).toBe("comfortable");
    expect(classifyCanonicalHeadroom(2.8, "desktop").tier).toBe("tight");
    expect(classifyCanonicalHeadroom(1.4, "desktop").tier).toBe("oom_risk");
  });

  it("Severity & Verdict Synchronization: Turing T4 fitting BF16 -> amber caveat + COMPATIBLE_WITH_CAVEATS, OOM -> red INSUFFICIENT_MEMORY (Incompatible), Ampere+ -> green COMPATIBLE", () => {
    // Small 4B BF16 model (~7.5 GiB weights) that fits on T4 (15 GiB) and L4 (24 GiB)
    const qwen4bMeta: HfModelApiResponse = {
      id: "Qwen/Qwen3-4B",
      author: "Qwen",
      sha: "t4-severity-sha-001",
      pipeline_tag: "text-generation",
      library_name: "transformers",
      safetensors: {
        total: 4_022_000_000,
        parameters: { BF16: 4_022_000_000 },
      },
      siblings: [
        { rfilename: "model-00001-of-00002.safetensors", size: 8_044_000_000 },
      ],
    };
    const qwen4bConfig: HfConfigJson = {
      architectures: ["Qwen3ForCausalLM"],
      model_type: "qwen3",
      num_hidden_layers: 36,
      hidden_size: 2560,
      num_attention_heads: 32,
      num_key_value_heads: 8,
      head_dim: 128,
      max_position_embeddings: 40_960,
    };
    const qwen4bVerified = extractVerifiedModelMetadata(
      qwen4bMeta.id,
      qwen4bMeta,
      qwen4bConfig
    );

    // 1. NVIDIA T4 (SM 7.5) with fitting BF16 model -> amber warning + COMPATIBLE_WITH_CAVEATS (never red banner + green COMPATIBLE!)
    const t4Fit = evaluateHardwareCompatibility(qwen4bVerified, "llm", {
      platformId: "workstation-cloud",
      devicePresetId: "cloud-colab-t4-15",
      installedMemoryGiB: 15,
      backend: "transformers",
      variantId: "official-primary",
      contextTokens: 4096,
    });
    const bf16Warn = t4Fit.capabilityWarnings.find(
      (w) => w.code === "BF16_UNSUPPORTED"
    );
    expect(bf16Warn).toBeDefined();
    expect(bf16Warn!.severity).toBe("warning");
    expect(bf16Warn!.title).toMatch(/^HARDWARE DTYPE CAVEAT — NO NATIVE BF16 ON /);
    expect(bf16Warn!.detail).toBe(
      "Turing (SM 7.5) lacks native BF16 Tensor Cores and FlashAttention-2. Run inference in float16 (or 4-bit/8-bit) with PyTorch SDPA—watch for FP16 NaNs on BF16-trained models. (BF16 mixed-precision training is unsupported on this GPU.)"
    );
    expect(t4Fit.diagnosticStatus).toBe("COMPATIBLE_WITH_CAVEATS");
    expect(t4Fit.outcome).toBe("limited");
    expect(t4Fit.outcomeLabel).toBe("Compatible (With Caveats)");

    // 2. OOM on the same NVIDIA T4 (e.g., 32B BF16 ~64 GB) -> escalates to INSUFFICIENT_MEMORY ("Incompatible")
    const qwen32bMeta: HfModelApiResponse = {
      id: "Qwen/Qwen3-32B",
      author: "Qwen",
      sha: "t4-oom-sha-002",
      pipeline_tag: "text-generation",
      library_name: "transformers",
      safetensors: {
        total: 32_760_000_000,
        parameters: { BF16: 32_760_000_000 },
      },
      siblings: [
        { rfilename: "model-00001-of-00017.safetensors", size: 65_520_000_000 },
      ],
    };
    const qwen32bConfig: HfConfigJson = {
      architectures: ["Qwen3ForCausalLM"],
      model_type: "qwen3",
      num_hidden_layers: 64,
      hidden_size: 5120,
      num_attention_heads: 64,
      num_key_value_heads: 8,
      head_dim: 128,
      max_position_embeddings: 40_960,
    };
    const qwen32bVerified = extractVerifiedModelMetadata(
      qwen32bMeta.id,
      qwen32bMeta,
      qwen32bConfig
    );
    const t4Oom = evaluateHardwareCompatibility(qwen32bVerified, "llm", {
      platformId: "workstation-cloud",
      devicePresetId: "cloud-colab-t4-15",
      installedMemoryGiB: 15,
      backend: "transformers",
      variantId: "official-primary",
      contextTokens: 4096,
    });
    expect(t4Oom.diagnosticStatus).toBe("INSUFFICIENT_MEMORY");
    expect(t4Oom.outcome).toBe("not-recommended");
    expect(t4Oom.outcomeLabel).toBe("Incompatible");

    // 3. Ampere/Ada GPU (NVIDIA L4 24 GiB, native BF16) with fitting BF16 model -> no dtype warning, green COMPATIBLE
    const l4Fit = evaluateHardwareCompatibility(qwen4bVerified, "llm", {
      platformId: "workstation-cloud",
      devicePresetId: "cloud-l4-24",
      installedMemoryGiB: 24,
      backend: "transformers",
      variantId: "official-primary",
      contextTokens: 4096,
    });
    expect(
      l4Fit.capabilityWarnings.some((w) => w.code === "BF16_UNSUPPORTED")
    ).toBe(false);
    expect(l4Fit.diagnosticStatus).toBe("COMPATIBLE");
    expect(l4Fit.outcome).toBe("compatible");
    expect(l4Fit.outcomeLabel).toBe("Compatible");
  });

  it("Decode Speed at High Context & KV Toggles + Human-Readable Confidence Labels", () => {
    // 1. NVIDIA T4 (320 GB/s, transformers, Turing SM 7.5) with 1.4 GiB weights + 1.51 GiB KV/state:
    //    Theoretical 100% ceiling = 320 / ((1.4 + 1.51) * 1.07374) ≈ 102.4 tok/s.
    //    With full KV + state read and transformers + Turing SM 7.5 penalty, speed MUST be significantly below ~102 tok/s!
    const weightsBytes = Math.round(1.4 * 1024 ** 3);
    const kvBytes = Math.round(1.45 * 1024 ** 3);
    const stateBytes = Math.round(0.06 * 1024 ** 3);

    const t4Speed = calculateDecodeSpeedRange({
      bandwidthGBpsMin: 320,
      bandwidthGBpsMax: 320,
      efficiencyFactorRange: [0.65, 0.82],
      memoryType: "GDDR6",
      residentWeightBytes: weightsBytes,
      totalParameters: 1_500_000_000,
      activeParameters: 1_500_000_000,
      kvCacheBytes: kvBytes,
      recurrentStateBytes: stateBytes,
      backend: "transformers",
      architecture: "nvidia-turing",
      hasFlashAttn: false,
    });
    expect(t4Speed).not.toBeNull();
    expect(t4Speed!.activeBytesPerToken).toBe(weightsBytes + kvBytes + stateBytes);
    expect(t4Speed!.tokPerSecMax).toBeLessThan(65);
    expect(t4Speed!.tokPerSecMin).toBeGreaterThanOrEqual(30);
    expect(t4Speed!.formulaText).toContain("pre-Ampere SM < 8.0 penalty");

    // 2. Switching KV precision (FP16 -> Q8 -> Q4) at high context updates BOTH KV memory and decode speed range
    const qwen3Meta: HfModelApiResponse = {
      id: "Qwen/Qwen3-4B",
      author: "Qwen",
      sha: "kv-speed-toggle-sha",
      pipeline_tag: "text-generation",
      library_name: "transformers",
      safetensors: {
        total: 4_022_000_000,
        parameters: { BF16: 4_022_000_000 },
      },
      siblings: [
        { rfilename: "model-00001-of-00002.safetensors", size: 8_044_000_000 },
      ],
    };
    const qwen3Config: HfConfigJson = {
      architectures: ["Qwen3ForCausalLM"],
      model_type: "qwen3",
      num_hidden_layers: 36,
      hidden_size: 2560,
      num_attention_heads: 32,
      num_key_value_heads: 8,
      head_dim: 128,
      max_position_embeddings: 131_072,
    };
    const verified = extractVerifiedModelMetadata(qwen3Meta.id, qwen3Meta, qwen3Config);

    const fp16Run = evaluateHardwareCompatibility(verified, "llm", {
      platformId: "workstation-cloud",
      devicePresetId: "cloud-l4-24",
      installedMemoryGiB: 24,
      backend: "llama.cpp",
      variantId: "theoretical-q4",
      contextTokens: 65_536,
      kvPrecision: "fp16",
    });
    const q8Run = evaluateHardwareCompatibility(verified, "llm", {
      platformId: "workstation-cloud",
      devicePresetId: "cloud-l4-24",
      installedMemoryGiB: 24,
      backend: "llama.cpp",
      variantId: "theoretical-q4",
      contextTokens: 65_536,
      kvPrecision: "q8",
    });
    const q4Run = evaluateHardwareCompatibility(verified, "llm", {
      platformId: "workstation-cloud",
      devicePresetId: "cloud-l4-24",
      installedMemoryGiB: 24,
      backend: "llama.cpp",
      variantId: "theoretical-q4",
      contextTokens: 65_536,
      kvPrecision: "q4",
    });

    expect(fp16Run.memory.kvCacheBytes!).toBeGreaterThan(q8Run.memory.kvCacheBytes!);
    expect(q8Run.memory.kvCacheBytes!).toBeGreaterThan(q4Run.memory.kvCacheBytes!);
    expect(q8Run.bandwidthEstimate!.tokPerSecMax).toBeGreaterThan(
      fp16Run.bandwidthEstimate!.tokPerSecMax
    );
    expect(q4Run.bandwidthEstimate!.tokPerSecMax).toBeGreaterThan(
      q8Run.bandwidthEstimate!.tokPerSecMax
    );

    // 3. Confidence enum formatting produces human-readable UI labels
    expect(formatConfidenceLabel("ESTIMATED_RANGE")).toBe("Estimated range");
    expect(formatConfidenceLabel("MEASURED")).toBe("Measured");
    expect(formatConfidenceLabel("CALCULATED")).toBe("Calculated");
    expect(formatConfidenceLabel("ESTIMATED_FALLBACK")).toBe("Estimated fallback");
  });
});
