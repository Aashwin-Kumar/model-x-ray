import { describe, expect, it } from "vitest";
import {
  buildSyncedRunCommand,
  calculateExactKvCacheBytes,
  evaluateHardwareCompatibility,
  extractVerifiedModelMetadata,
  getBitNetRecommendedKernel,
  resolveCompatibleBackends,
} from "../compatibility-engine";
import { findDevicePreset } from "../hardware-catalog";
import type { HfConfigJson, HfModelApiResponse } from "../types";

function makeBaseApi(repoId: string, bytes: number, params: number): HfModelApiResponse {
  return {
    id: repoId,
    author: repoId.split("/")[0],
    sha: "abc1234",
    pipeline_tag: "text-generation",
    library_name: "transformers",
    tags: ["text-generation"],
    safetensors: {
      total: params,
      parameters: { BF16: params },
    },
    siblings: [
      { rfilename: "model.safetensors", size: bytes },
      { rfilename: "config.json", size: 1024 },
    ],
  };
}

describe("Architecture Paradigm Identity & Exact State Math", () => {
  it("Pure SSM (Mamba / Falcon-Mamba): computes exact O(1) constant state independent of context length", () => {
    const repoId = "tiiuae/falcon-mamba-7b";
    const api = makeBaseApi(repoId, 14_500_000_000, 7_270_000_000);
    const config: HfConfigJson = {
      architectures: ["FalconMambaForCausalLM"],
      model_type: "falcon_mamba",
      num_hidden_layers: 64,
      hidden_size: 4096,
      state_size: 16,
      conv_kernel: 4,
      expand: 2,
    };

    const meta = extractVerifiedModelMetadata(repoId, api, config);
    expect(meta.paradigm).toBe("pure-ssm");
    expect(meta.paradigmLabel).toBe("Pure SSM (O(1) State)");
    expect(meta.ssmLayers).toBe(64);
    expect(meta.attentionLayers).toBe(0);

    // Exact formula: L * B * (D * expand) * (d_conv + d_state) * 2
    // 64 * 1 * (4096 * 2) * (4 + 16) * 2 = 20,971,520 bytes (20 MiB)
    const state4k = calculateExactKvCacheBytes(meta, "llm", 4096, 1, "fp16");
    const state128k = calculateExactKvCacheBytes(meta, "llm", 131072, 1, "fp16");

    expect(state4k.bytes).toBe(20_971_520);
    expect(state128k.bytes).toBe(20_971_520);
    expect(state4k.bytes).toBe(state128k.bytes);

    // Evaluate on 24 GiB GPU at 128K context -> zero OOM cliff
    const report = evaluateHardwareCompatibility(meta, "llm", {
      platformId: "gaming-gpu",
      devicePresetId: "nvidia-rtx-4090",
      installedMemoryGiB: 24,
      contextTokens: 131072,
      backend: "vllm",
      variantId: "official-primary",
    });
    expect(report.diagnosticStatus).toBe("COMPATIBLE");
    expect(report.maxSafeContextTokens).toBe(131_072);
    expect(report.memory.items[1]?.label).toContain("SSM recurrent state (O(1)");
  });

  it("Hybrid SSM (Jamba attn_layer_period): scales KV only across attention layers + fixed Mamba state", () => {
    const repoId = "ai21labs/AI21-Jamba-Mini-1.5";
    const api = makeBaseApi(repoId, 10_000_000_000, 5_000_000_000);
    const hybridConfig: HfConfigJson = {
      architectures: ["JambaForCausalLM"],
      model_type: "jamba",
      num_hidden_layers: 32,
      hidden_size: 4096,
      num_attention_heads: 32,
      num_key_value_heads: 8,
      head_dim: 128,
      attn_layer_period: 8,
      attn_layer_offset: 4,
      mamba_d_state: 16,
      mamba_d_conv: 4,
      mamba_expand: 2,
      max_position_embeddings: 262144,
    };

    const denseConfig: HfConfigJson = {
      architectures: ["LlamaForCausalLM"],
      model_type: "llama",
      num_hidden_layers: 32,
      hidden_size: 4096,
      num_attention_heads: 32,
      num_key_value_heads: 8,
      head_dim: 128,
      max_position_embeddings: 262144,
    };

    const hybridMeta = extractVerifiedModelMetadata(repoId, api, hybridConfig);
    const denseMeta = extractVerifiedModelMetadata("meta-llama/Dense-32L", api, denseConfig);

    expect(hybridMeta.paradigm).toBe("hybrid-ssm");
    expect(hybridMeta.attentionLayers).toBe(4);
    expect(hybridMeta.ssmLayers).toBe(28);

    const hybridState32k = calculateExactKvCacheBytes(hybridMeta, "llm", 32768, 1, "fp16");
    const denseKv32k = calculateExactKvCacheBytes(denseMeta, "llm", 32768, 1, "fp16");

    expect(hybridState32k.bytes).not.toBeNull();
    expect(denseKv32k.bytes).not.toBeNull();
    // Hybrid 4/32 attention layers should be > 80% smaller than dense 32/32 Transformer at 32K ctx
    expect(hybridState32k.bytes!).toBeLessThan(denseKv32k.bytes! * 0.2);
    expect(hybridState32k.note).toContain("4 Attention layers");
    expect(hybridState32k.note).toContain("28 Mamba SSM layers");
  });

  it("Hybrid SSM (Nemotron-H hybrid_override_pattern & Granite 4 layer_types): parses exact layer splits", () => {
    const api = makeBaseApi("nvidia/Nemotron-H-8B", 16_000_000_000, 8_000_000_000);
    const nemotronMeta = extractVerifiedModelMetadata("nvidia/Nemotron-H-8B", api, {
      architectures: ["NemotronHForCausalLM"],
      model_type: "nemotron_h",
      num_hidden_layers: 8,
      hidden_size: 4096,
      num_attention_heads: 32,
      num_key_value_heads: 8,
      hybrid_override_pattern: "M-M-M-*-M-M-M-*",
    });

    expect(nemotronMeta.paradigm).toBe("hybrid-ssm");
    expect(nemotronMeta.attentionLayers).toBe(2);
    expect(nemotronMeta.ssmLayers).toBe(6);

    const graniteMeta = extractVerifiedModelMetadata("ibm-granite/granite-4.0-tiny", api, {
      architectures: ["GraniteMoeHybridForCausalLM"],
      model_type: "granite_moe_hybrid",
      num_hidden_layers: 10,
      hidden_size: 2048,
      num_attention_heads: 16,
      num_key_value_heads: 4,
      layer_types: [
        "mamba",
        "mamba",
        "mamba",
        "mamba",
        "attention",
        "mamba",
        "mamba",
        "mamba",
        "mamba",
        "attention",
      ],
    });

    expect(graniteMeta.paradigm).toBe("hybrid-ssm");
    expect(graniteMeta.attentionLayers).toBe(2);
    expect(graniteMeta.ssmLayers).toBe(8);
  });

  it("Native 1.58-Bit Ternary (BitNet b1.58 2B4T): surfaces bitnet.cpp, skips Q4/Q8 estimates, picks optimal kernel", () => {
    const repoId = "microsoft/bitnet-b1.58-2B-4T";
    const api = makeBaseApi(repoId, 1_180_000_000, 2_400_000_000);
    const config: HfConfigJson = {
      architectures: ["BitNetForCausalLM"],
      model_type: "bitnet",
      num_hidden_layers: 30,
      hidden_size: 2560,
      num_attention_heads: 20,
      num_key_value_heads: 5,
      max_position_embeddings: 4096,
    };

    const meta = extractVerifiedModelMetadata(repoId, api, config);
    expect(meta.paradigm).toBe("native-1bit");
    expect(meta.isNative1Bit).toBe(true);
    expect(meta.paradigmLabel).toBe("Native 1.58-Bit (Ternary)");
    // Must not generate irrelevant Q8/Q4 up-quantization variants
    expect(meta.variants.map((v) => v.id)).toEqual(["official-primary"]);
    expect(meta.variants[0]?.supportedBackends).toContain("bitnet.cpp");

    const cpuPreset = findDevicePreset("cpu-intel-core")!;
    const resolvedCpu = resolveCompatibleBackends(meta, "llm", cpuPreset);
    expect(resolvedCpu.compatible).toContain("bitnet.cpp");
    expect(resolvedCpu.defaultBackend).toBe("bitnet.cpp");

    // Kernel selection across hardware classes
    expect(getBitNetRecommendedKernel("unified_memory", "Apple M4 Pro", 24).kernel).toBe("TL1");
    expect(getBitNetRecommendedKernel("mobile_arm", "iPhone 16 Pro", 8).kernel).toBe("TL1");
    expect(getBitNetRecommendedKernel("cpu_only", "Intel Core / Core Ultra (x86-64)", 8).kernel).toBe("TL2");
    expect(getBitNetRecommendedKernel("cpu_only", "Intel Core / Core Ultra (x86-64)", 16).kernel).toBe("I2_S");

    // Guardrail warning when manually selecting transformers on a native 1-bit model
    const reportPyTorch = evaluateHardwareCompatibility(meta, "llm", {
      platformId: "standard-pc",
      devicePresetId: "cpu-intel-core",
      installedMemoryGiB: 16,
      backend: "transformers",
      variantId: "official-primary",
    });
    expect(reportPyTorch.backendGuardrail?.recommendedBackend).toBe("bitnet.cpp");

    // Run command emits exact bitnet.cpp kernel flag
    const reportBitNet = evaluateHardwareCompatibility(meta, "llm", {
      platformId: "apple-silicon",
      devicePresetId: "apple-m4-pro",
      installedMemoryGiB: 24,
      backend: "bitnet.cpp",
      contextTokens: 4096,
    });
    const cmd = buildSyncedRunCommand(meta, reportBitNet);
    expect(cmd).toContain("ggml-model-tl1.gguf");
    expect(cmd).toContain("-c 4096");
  });

  it("Zero-Regression Isolation: standard Transformer stays byte-for-byte identical and never surfaces bitnet.cpp", () => {
    const repoId = "mistralai/Mistral-7B-Instruct-v0.3";
    const api = makeBaseApi(repoId, 14_500_000_000, 7_248_023_552);
    const config: HfConfigJson = {
      architectures: ["MistralForCausalLM"],
      model_type: "mistral",
      num_hidden_layers: 32,
      hidden_size: 4096,
      num_attention_heads: 32,
      num_key_value_heads: 8,
      head_dim: 128,
      max_position_embeddings: 32768,
    };

    const meta = extractVerifiedModelMetadata(repoId, api, config);
    expect(meta.paradigm).toBe("transformer");
    expect(meta.paradigmLabel).toBeUndefined();
    expect(meta.isNative1Bit).toBe(false);

    const cpuPreset = findDevicePreset("cpu-intel-core")!;
    const resolved = resolveCompatibleBackends(meta, "llm", cpuPreset);
    expect(resolved.compatible).not.toContain("bitnet.cpp");

    // Exact standard GQA KV cache: 32 * 2 * 8 * 128 * 2 * 4096 = 536,870,912 bytes
    const kv = calculateExactKvCacheBytes(meta, "llm", 4096, 1, "fp16");
    expect(kv.bytes).toBe(536_870_912);

    // Custom BitNet i2_s GGUF repo must whitelist ONLY bitnet.cpp (never standard llama.cpp or ollama)
    const bitnetGgufMeta = extractVerifiedModelMetadata(
      "microsoft/bitnet-b1.58-2B-4T-gguf",
      {
        id: "microsoft/bitnet-b1.58-2B-4T-gguf",
        pipeline_tag: "text-generation",
        siblings: [{ rfilename: "ggml-model-i2_s.gguf", size: 1_190_000_000 }],
      },
      { architectures: ["BitNetForCausalLM"], model_type: "bitnet" }
    );
    expect(bitnetGgufMeta.isNative1Bit).toBe(true);
    expect(bitnetGgufMeta.variants[0]?.supportedBackends).toEqual(["bitnet.cpp"]);
    expect(bitnetGgufMeta.variants[0]?.supportedBackends).not.toContain("llama.cpp");
    expect(bitnetGgufMeta.variants[0]?.supportedBackends).not.toContain("ollama");
  });
});
