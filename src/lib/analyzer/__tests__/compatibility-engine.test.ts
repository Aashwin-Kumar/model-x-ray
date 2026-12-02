import { describe, expect, it } from "vitest";
import {
  calculateExactKvCacheBytes,
  evaluateHardwareCompatibility,
  extractVerifiedModelMetadata,
} from "../compatibility-engine";
import type { HfConfigJson, HfModelApiResponse } from "../types";
import {
  BYTES_PER_GB_DECIMAL,
  BYTES_PER_GIB,
  bytesToGBDecimal,
  bytesToGiB,
  gibToBytes,
} from "../units";

// Verified fixture directly from thinkingmachines/Inkling-2-Mini (sha c9d02830...)
const INKLING_META: HfModelApiResponse = {
  id: "thinkingmachines/Inkling-2-Mini",
  author: "thinkingmachines",
  sha: "c9d028302cd0f035fdf8e7e91f089a4ce94d2195",
  pipeline_tag: "image-text-to-text",
  library_name: "transformers",
  safetensors: {
    total: 26_388_646_440,
    parameters: {
      F32: 247_848,
      BF16: 1_927_217_664,
      F8_E4M3: 4_076_863_488,
      U8: 20_384_317_440,
    },
  },
  siblings: [
    { rfilename: "model-00001-of-00001.safetensors", size: 19_526_019_168 },
    { rfilename: "mtp.safetensors", size: 635_801_416 },
  ],
};

const INKLING_CONFIG: HfConfigJson = {
  architectures: ["Inkling2LoopForConditionalGeneration"],
  model_type: "inkling2_loop",
  quantization_config: { quant_method: "modelopt", quant_algo: "NVFP4" },
  vision_config: { hidden_size: 1024, num_hidden_layers: 23 },
  text_config: {
    model_max_length: 1_048_576,
    hidden_size: 2304,
    num_hidden_layers: 24,
    num_attention_heads: 24,
    num_key_value_heads: 8,
    head_dim: 128,
    sliding_window_size: 1024,
    local_layer_ids: [0, 1, 2, 3, 4, 6, 7, 8, 9, 10, 12, 13, 14, 15, 16, 18, 19, 20, 21, 22],
    n_routed_experts: 128,
    num_experts_per_tok: 8,
    loop_config: { core_start: 6, core_end: 18, num_passes: 3 },
  },
};

// Verified fixture for standard dense BF16 7B LLM (Mistral-7B-Instruct-v0.3)
const MISTRAL_7B_META: HfModelApiResponse = {
  id: "mistralai/Mistral-7B-Instruct-v0.3",
  author: "mistralai",
  pipeline_tag: "text-generation",
  safetensors: {
    total: 7_248_023_552,
    parameters: { BF16: 7_248_023_552 },
  },
  siblings: [
    { rfilename: "model-00001-of-00003.safetensors", size: 4_950_000_000 },
    { rfilename: "model-00002-of-00003.safetensors", size: 5_000_000_000 },
    { rfilename: "model-00003-of-00003.safetensors", size: 4_546_000_000 },
    // Duplicate consolidated copy MUST NOT be double-counted!
    { rfilename: "consolidated.safetensors", size: 14_496_000_000 },
  ],
};

const MISTRAL_7B_CONFIG: HfConfigJson = {
  architectures: ["MistralForCausalLM"],
  num_hidden_layers: 32,
  hidden_size: 4096,
  num_attention_heads: 32,
  num_key_value_heads: 8,
  head_dim: 128,
  max_position_embeddings: 32_768,
};

describe("compatibility-engine (15 required engineering scenarios)", () => {
  it("1. Model fits within available RAM (CPU)", () => {
    const meta = extractVerifiedModelMetadata(
      MISTRAL_7B_META.id,
      MISTRAL_7B_META,
      MISTRAL_7B_CONFIG
    );
    const res = evaluateHardwareCompatibility(meta, "llm", {
      platformId: "standard-pc",
      devicePresetId: "cpu-amd-ryzen",
      installedMemoryGiB: 16,
      measuredAvailableGiB: 10,
      backend: "llama.cpp",
      variantId: "theoretical-q4",
      contextTokens: 4096,
    });
    expect(res.outcome).toBe("compatible");
    expect(res.capabilities.canLoad).toBe(true);
    expect(res.capabilities.canRunInference).toBe(true);
    expect(res.memoryBudgetSource).toBe("user-measured");
  });

  it("2. Model exceeds available RAM", () => {
    const meta = extractVerifiedModelMetadata(
      INKLING_META.id,
      INKLING_META,
      INKLING_CONFIG
    );
    const res = evaluateHardwareCompatibility(meta, "llm", {
      platformId: "standard-pc",
      devicePresetId: "cpu-intel-core",
      installedMemoryGiB: 16,
      measuredAvailableGiB: 12,
      backend: "transformers",
      contextTokens: 4096,
    });
    expect(res.outcome).toBe("not-recommended");
    expect(res.capabilities.canLoad).toBe(false);
    expect(res.headroomBytes).toBeLessThan(0);
  });

  it("3. Model fits only with reduced context length", () => {
    const meta = extractVerifiedModelMetadata(
      MISTRAL_7B_META.id,
      MISTRAL_7B_META,
      MISTRAL_7B_CONFIG
    );
    // Official BF16 checkpoint is ~13.5 GiB + overhead ~1.2 GiB = ~14.7 GiB;
    // At 32K context, KV cache is 4 GiB -> ~18.7 GiB > 16 GiB budget,
    // whereas at 1K context KV is 0.125 GiB -> ~14.9 GiB <= 16 GiB!
    const res = evaluateHardwareCompatibility(meta, "llm", {
      platformId: "gaming-gpu",
      devicePresetId: "gpu-rtx-4080-16",
      installedMemoryGiB: 16,
      measuredAvailableGiB: 16,
      backend: "vllm",
      variantId: "official-primary",
      contextTokens: 32_768,
    });
    expect(res.outcome).toBe("limited");
    expect(res.capabilities.canLoad).toBe(true);
    expect(res.capabilities.canRunAtRequestedContext).toBe(false);
    expect(res.maxSafeContextTokens).toBeGreaterThan(1024);
    expect(res.maxSafeContextTokens).toBeLessThan(32_768);
  });

  it("4. Model requires CPU offloading on Dedicated GPU (no double-counting)", () => {
    const meta = extractVerifiedModelMetadata(
      MISTRAL_7B_META.id,
      MISTRAL_7B_META,
      MISTRAL_7B_CONFIG
    );
    const res = evaluateHardwareCompatibility(meta, "llm", {
      platformId: "gaming-gpu",
      devicePresetId: "gpu-rtx-4060-8",
      installedMemoryGiB: 8,
      pcSystemRamGiB: 32,
      backend: "transformers",
      variantId: "official-primary",
      contextTokens: 4096,
    });
    expect(res.outcome).toBe("limited");
    expect(res.memory.gpuResidentBytes).not.toBeNull();
    expect(res.memory.cpuResidentBytes).not.toBeNull();
    // Crucial invariant: GPU + CPU resident bytes MUST equal totalInferenceBytes (zero double-counting!)
    expect(
      (res.memory.gpuResidentBytes ?? 0) + (res.memory.cpuResidentBytes ?? 0)
    ).toBe(res.memory.totalInferenceBytes);
  });

  it("5. Model requires GPU memory exceeding available VRAM without sufficient RAM offload", () => {
    const meta = extractVerifiedModelMetadata(
      MISTRAL_7B_META.id,
      MISTRAL_7B_META,
      MISTRAL_7B_CONFIG
    );
    const res = evaluateHardwareCompatibility(meta, "llm", {
      platformId: "gaming-gpu",
      devicePresetId: "gpu-rtx-4060-8",
      installedMemoryGiB: 8,
      pcSystemRamGiB: 8, // Only ~3.5 GiB usable RAM -> cannot hold ~8.5 GiB overflow
      backend: "vllm",
      variantId: "official-primary",
      contextTokens: 4096,
    });
    expect(res.outcome).toBe("not-recommended");
    expect(res.capabilities.canRunInference).toBe(false);
  });

  it("6. Apple Silicon unified memory (single shared pool, never added twice)", () => {
    const meta = extractVerifiedModelMetadata(
      MISTRAL_7B_META.id,
      MISTRAL_7B_META,
      MISTRAL_7B_CONFIG
    );
    const res = evaluateHardwareCompatibility(meta, "llm", {
      platformId: "apple-silicon",
      devicePresetId: "apple-m-pro",
      installedMemoryGiB: 36,
      backend: "mlx",
      variantId: "official-primary",
      contextTokens: 8192,
    });
    expect(res.outcome).toBe("compatible");
    expect(res.memoryKindLabel).toBe("Unified Memory");
    expect(res.installedMemoryBytes).toBe(gibToBytes(36));
    expect(res.assumptions.some((a) => a.includes("single Unified Memory pool"))).toBe(
      true
    );
  });

  it("7 & 8. MoE + Mixed-Precision Audit Case: Inkling-2-Mini", () => {
    const meta = extractVerifiedModelMetadata(
      INKLING_META.id,
      INKLING_META,
      INKLING_CONFIG
    );
    // Verified exact checkpoint storage: 19,526,019,168 bytes = 18.19 GiB (19.53 GB decimal)
    expect(meta.architectureClass).toBe("MoE");
    expect(meta.totalExperts).toBe(128);
    expect(meta.activeExperts).toBe(8);
    expect(meta.totalParameters).toBe(26_388_646_440);
    expect(meta.activeParameters).toBeLessThan(meta.totalParameters!);
    expect(meta.primaryWeightBytes).toBe(19_526_019_168);
    expect(meta.auxiliaryWeightBytes).toBe(635_801_416);
    expect(meta.nativeWeightFormat).toContain("NVFP4");
    expect(meta.nativeWeightFormat).toContain("FP8");
    // Must NOT fabricate fake official 8-bit or 16-bit variants!
    expect(meta.variants).toHaveLength(1);
    expect(meta.variants[0]?.provenance).toBe("official-checkpoint");

    // On RTX 5090 (32 GiB Blackwell, native NVFP4) with vLLM -> Compatible!
    const rtx5090 = evaluateHardwareCompatibility(meta, "llm", {
      platformId: "gaming-gpu",
      devicePresetId: "gpu-rtx-5090-32",
      installedMemoryGiB: 32,
      backend: "vllm",
      contextTokens: 8192,
    });
    expect(rtx5090.outcome).toBe("compatible");

    // On RTX 4090 (24 GiB Ada, lacks native NVFP4) -> Limited Performance (software dequant)
    const rtx4090 = evaluateHardwareCompatibility(meta, "llm", {
      platformId: "gaming-gpu",
      devicePresetId: "gpu-rtx-4090-24",
      installedMemoryGiB: 24,
      backend: "vllm",
      contextTokens: 4096,
    });
    expect(rtx4090.outcome).toBe("limited");
  });

  it("9. Quantization metadata overhead is explicitly accounted for", () => {
    const meta = extractVerifiedModelMetadata(
      MISTRAL_7B_META.id,
      MISTRAL_7B_META,
      MISTRAL_7B_CONFIG
    );
    const q4 = meta.variants.find((v) => v.id === "theoretical-q4");
    expect(q4?.provenance).toBe("theoretical-estimate");
    expect(q4?.quantizationOverheadBytes).toBeGreaterThan(0);
    expect(q4?.weightMemoryBytes).toBeGreaterThan(
      Math.round(MISTRAL_7B_META.safetensors!.total! * 0.5)
    );
  });

  it("10. Missing or incomplete model metadata produces insufficient-metadata (never a false verdict)", () => {
    const emptyMeta = extractVerifiedModelMetadata(
      "org/mystery-no-files",
      { id: "org/mystery-no-files" },
      null
    );
    const res = evaluateHardwareCompatibility(emptyMeta, "llm", {
      platformId: "standard-pc",
      devicePresetId: "cpu-intel-core",
      installedMemoryGiB: 16,
    });
    expect(res.outcome).toBe("insufficient-metadata");
    expect(res.capabilities.canLoad).toBe(false);
    expect(res.missingInformation.length).toBeGreaterThan(0);
  });

  it("11. Unsupported inference backend returns Not Recommended", () => {
    const meta = extractVerifiedModelMetadata(
      INKLING_META.id,
      INKLING_META,
      INKLING_CONFIG
    );
    // Raw NVFP4 modelopt checkpoint is NOT natively supported by llama.cpp without GGUF conversion
    const res = evaluateHardwareCompatibility(meta, "llm", {
      platformId: "apple-silicon",
      devicePresetId: "apple-m-max",
      installedMemoryGiB: 64,
      backend: "llama.cpp",
      contextTokens: 4096,
    });
    expect(res.outcome).toBe("not-recommended");
    expect(res.backendSupported).toBe(false);
    expect(res.capabilities.canRunInference).toBe(false);
  });

  it("12. Multi-GPU configuration scales VRAM budget accurately", () => {
    const meta = extractVerifiedModelMetadata(
      INKLING_META.id,
      INKLING_META,
      INKLING_CONFIG
    );
    const multiGpu = evaluateHardwareCompatibility(meta, "llm", {
      platformId: "workstation-cloud",
      devicePresetId: "cloud-b200-192",
      installedMemoryGiB: 192,
      gpuCount: 2,
      backend: "vllm",
      contextTokens: 32_768,
    });
    expect(multiGpu.outcome).toBe("compatible");
    expect(multiGpu.installedMemoryBytes).toBe(gibToBytes(384));
  });

  it("13. Memory unit conversion between decimal GB and binary GiB is exact", () => {
    expect(bytesToGBDecimal(19_526_019_168, 2)).toBe(19.53);
    expect(bytesToGiB(19_526_019_168, 2)).toBe(18.19);
    expect(BYTES_PER_GIB).toBe(1_073_741_824);
    expect(BYTES_PER_GB_DECIMAL).toBe(1_000_000_000);
  });

  it("14. Checkpoint storage size vs runtime inference memory are distinct (no shard double-counting)", () => {
    const meta = extractVerifiedModelMetadata(
      MISTRAL_7B_META.id,
      MISTRAL_7B_META,
      MISTRAL_7B_CONFIG
    );
    // 3 shards summed = 14,496,000,000 bytes (consolidated.safetensors ignored!)
    expect(meta.primaryWeightBytes).toBe(14_496_000_000);
    expect(meta.primaryShardCount).toBe(3);

    const res = evaluateHardwareCompatibility(meta, "llm", {
      platformId: "gaming-gpu",
      devicePresetId: "gpu-rtx-4090-24",
      installedMemoryGiB: 24,
      backend: "vllm",
      variantId: "official-primary",
      contextTokens: 8192,
    });
    expect(res.memory.checkpointStorageBytes).toBe(14_496_000_000);
    // Runtime inference memory MUST be strictly larger than raw disk checkpoint size
    expect(res.memory.totalInferenceBytes!).toBeGreaterThan(
      res.memory.checkpointStorageBytes!
    );
  });

  it("15. Unknown benchmark data never fabricates tok/s", () => {
    const meta = extractVerifiedModelMetadata(
      MISTRAL_7B_META.id,
      MISTRAL_7B_META,
      MISTRAL_7B_CONFIG
    );
    const res = evaluateHardwareCompatibility(meta, "llm", {
      platformId: "gaming-gpu",
      devicePresetId: "gpu-rtx-4090-24",
      installedMemoryGiB: 24,
      backend: "vllm",
    });
    expect(res.performance.available).toBe(false);
    expect(res.performance.displayText).toBe(
      "Performance estimate unavailable for this configuration."
    );
  });

  it("Bonus: Hybrid sliding-window KV cache stays far smaller than naive full-attention formula", () => {
    const meta = extractVerifiedModelMetadata(
      INKLING_META.id,
      INKLING_META,
      INKLING_CONFIG
    );
    const kv32k = calculateExactKvCacheBytes(meta, "llm", 32_768, 1);
    expect(kv32k.bytes).not.toBeNull();
    // Naive 24 full layers at 32K would be 24 * (2*8*128*2) * 32768 = 3.0 GiB;
    // With 20/24 local layers capped at 1024 window, base KV is < 1.2 GiB!
    expect(bytesToGiB(kv32k.bytes!)).toBeLessThan(1.5);
  });

  it("Bonus 2: Laptop 6GB RTX 4050 + 16GB RAM auto-selects compatible 4-bit for llama.cpp (never BF16 mismatch)", () => {
    const meta = extractVerifiedModelMetadata(
      MISTRAL_7B_META.id,
      MISTRAL_7B_META,
      MISTRAL_7B_CONFIG
    );
    const rtx4050 = evaluateHardwareCompatibility(meta, "llm", {
      platformId: "gaming-gpu",
      devicePresetId: "gpu-rtx-4050-6",
      installedMemoryGiB: 6,
      pcSystemRamGiB: 16,
      backend: "llama.cpp",
      contextTokens: 4096,
    });
    expect(rtx4050.selectedVariant?.id).toBe("theoretical-q4");
    expect(rtx4050.backendSupported).toBe(true);
    expect(rtx4050.outcome).toBe("limited");
    expect(rtx4050.maxSafeContextTokens).toBeGreaterThan(2048);

    // On a 4 GB laptop GPU (RTX 3050) + 16 GB RAM, 7B Q4 triggers exact GPU + System RAM offload:
    const rtx3050 = evaluateHardwareCompatibility(meta, "llm", {
      platformId: "gaming-gpu",
      devicePresetId: "gpu-rtx-entry-4-6",
      installedMemoryGiB: 4,
      pcSystemRamGiB: 16,
      backend: "llama.cpp",
      contextTokens: 4096,
    });
    expect(rtx3050.selectedVariant?.id).toBe("theoretical-q4");
    expect(rtx3050.outcome).toBe("limited");
    expect(rtx3050.memory.gpuResidentBytes).not.toBeNull();
    expect(rtx3050.memory.cpuResidentBytes).not.toBeNull();
    expect(
      (rtx3050.memory.gpuResidentBytes ?? 0) + (rtx3050.memory.cpuResidentBytes ?? 0)
    ).toBe(rtx3050.memory.totalInferenceBytes);
  });

  it("Bonus 3: AMD Radeon RX 7600 (8 GB) fits 7B 4-bit cleanly inside VRAM", () => {
    const meta = extractVerifiedModelMetadata(
      MISTRAL_7B_META.id,
      MISTRAL_7B_META,
      MISTRAL_7B_CONFIG
    );
    const res = evaluateHardwareCompatibility(meta, "llm", {
      platformId: "gaming-gpu",
      devicePresetId: "gpu-amd-rx7600-8",
      installedMemoryGiB: 8,
      pcSystemRamGiB: 16,
      backend: "llama.cpp",
      contextTokens: 4096,
    });
    expect(res.selectedVariant?.id).toBe("theoretical-q4");
    expect(res.outcome).toBe("compatible");
  });

  it("Bonus 4: Strix Halo Unified APU & Apple Silicon wired-limit unlock preserve exact pool accounting", () => {
    const meta = extractVerifiedModelMetadata(
      MISTRAL_7B_META.id,
      MISTRAL_7B_META,
      MISTRAL_7B_CONFIG
    );

    const strix = evaluateHardwareCompatibility(meta, "llm", {
      platformId: "gaming-gpu",
      devicePresetId: "apu-amd-strix-halo",
      installedMemoryGiB: 64,
      backend: "vllm",
      variantId: "official-primary",
      contextTokens: 16_384,
    });
    expect(strix.outcome).toBe("compatible");
    expect(strix.memoryKindLabel).toBe("Unified Memory");
    expect(strix.deviceBandwidthGBps).toBe(256);
    expect(strix.osReservedBytes + strix.memoryBudgetBytes).toBe(
      strix.installedMemoryBytes
    );

    // Unified APU must never double-count system RAM via CPU offload when exceeding pool
    const strixTooSmall = evaluateHardwareCompatibility(meta, "llm", {
      platformId: "gaming-gpu",
      devicePresetId: "apu-amd-strix-halo",
      installedMemoryGiB: 8,
      pcSystemRamGiB: 64,
      backend: "transformers",
      variantId: "official-primary",
      contextTokens: 4096,
    });
    expect(strixTooSmall.outcome).toBe("not-recommended");

    const macDefault = evaluateHardwareCompatibility(meta, "llm", {
      platformId: "apple-silicon",
      devicePresetId: "apple-m-base",
      installedMemoryGiB: 16,
      backend: "mlx",
      variantId: "official-primary",
      contextTokens: 4096,
    });
    expect(macDefault.wiredLimitUnlocked).toBe(false);

    const macUnlocked = evaluateHardwareCompatibility(meta, "llm", {
      platformId: "apple-silicon",
      devicePresetId: "apple-m-base",
      installedMemoryGiB: 16,
      backend: "mlx",
      variantId: "official-primary",
      contextTokens: 4096,
      unlockWiredLimit: true,
    });
    expect(macUnlocked.wiredLimitUnlocked).toBe(true);
    expect(macUnlocked.memoryBudgetBytes).toBeGreaterThan(
      macDefault.memoryBudgetBytes
    );
    expect(macUnlocked.osReservedBytes + macUnlocked.memoryBudgetBytes).toBe(
      macUnlocked.installedMemoryBytes
    );
  });

  it("Batch 3: Headless reserve mode lowers OS reserve and increases usable budget", () => {
    const meta = extractVerifiedModelMetadata(
      MISTRAL_7B_META.id,
      MISTRAL_7B_META,
      MISTRAL_7B_CONFIG
    );
    const desktop = evaluateHardwareCompatibility(meta, "llm", {
      platformId: "standard-pc",
      devicePresetId: "cpu-intel-core",
      installedMemoryGiB: 16,
      backend: "llama.cpp",
      reserveMode: "desktop",
    });
    const headless = evaluateHardwareCompatibility(meta, "llm", {
      platformId: "standard-pc",
      devicePresetId: "cpu-intel-core",
      installedMemoryGiB: 16,
      backend: "llama.cpp",
      reserveMode: "headless",
    });

    expect(desktop.reserveMode).toBe("desktop");
    expect(headless.reserveMode).toBe("headless");
    expect(headless.osReservedBytes).toBeLessThan(desktop.osReservedBytes);
    expect(headless.memoryBudgetBytes).toBeGreaterThan(desktop.memoryBudgetBytes);
    expect(headless.osReservedBytes + headless.memoryBudgetBytes).toBe(
      headless.installedMemoryBytes
    );
  });

  it("Batch 3: Bandwidth-bound decode estimate includes transparent formula math", () => {
    const meta = extractVerifiedModelMetadata(
      MISTRAL_7B_META.id,
      MISTRAL_7B_META,
      MISTRAL_7B_CONFIG
    );
    const res = evaluateHardwareCompatibility(meta, "llm", {
      platformId: "gaming-gpu",
      devicePresetId: "gpu-rtx-4090-24",
      installedMemoryGiB: 24,
      backend: "vllm",
    });

    expect(res.bandwidthEstimate).not.toBeNull();
    expect(res.bandwidthEstimate!.estimatedTokPerSec).toBeGreaterThan(0);
    expect(res.bandwidthEstimate!.formulaText).toContain("GB/s");
    expect(res.bandwidthEstimate!.formulaText).toContain("GiB active weights");
    expect(res.bandwidthEstimate!.formulaText).toContain("tok/s");
  });
});
