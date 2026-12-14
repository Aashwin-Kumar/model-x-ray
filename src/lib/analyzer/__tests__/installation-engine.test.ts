import { describe, expect, it } from "vitest";
import { detectChatTemplateCapabilities } from "../analyze-model";
import {
  evaluateHardwareCompatibility,
  extractVerifiedModelMetadata,
} from "../compatibility-engine";
import {
  isLegacyOrNoiseCandidate,
  looksLikeInstructCandidate,
} from "../discovery-engine";
import { findDevicePreset } from "../hardware-catalog";
import {
  buildInstallationSnippets,
  customizeSnippetForWizard,
  estimateSnippetDownloadLabel,
} from "../installation-engine";
import {
  applyHardwareToUrlSearchParams,
  parseHardwareFromSearchParams,
} from "@/lib/hardware-persistence";
import type {
  HardwareAnalysis,
  HostedInferenceInfo,
  QuantizationVariant,
  TaxonomyAnalysis,
} from "../types";

const MISTRAL_TAXONOMY: TaxonomyAnalysis = {
  pipelineTag: "text-generation",
  workloadFamily: "llm",
  taskLabel: "Text Generation (LLM)",
  taskCategory: "Language",
  architecture: "MistralForCausalLM",
  modelType: "mistral",
  baseModel: null,
  languages: ["English"],
  tuningStatus: "instruct",
  baseModelWarning: null,
  quantizationFormat: null,
  specializations: [],
  contextWindow: { tokens: 32768, approxWords: 24576, sourceField: "max_position_embeddings" },
  idealUseCases: [],
  caveats: [],
};

const MISTRAL_HARDWARE: HardwareAnalysis = {
  workloadFamily: "llm",
  parameterCount: 7_248_023_552,
  parameterBillions: 7.25,
  activeParameterBillions: null,
  isMoE: false,
  nativePrecision: "BF16 (16-bit)",
  embeddingDimension: null,
  parameterDisplay: "7.2B",
  parameterSource: "safetensors",
  memory: {
    fp16Gb: 15.2,
    int8Gb: 8.3,
    int4Gb: 4.9,
    kvCache4kGb: 0.5,
    runtimeOverheadGb: 0.3,
    defaultEvalPrecision: "INT4 (Q4)",
    relevantOptions: [],
  },
  tiers: [],
};

const NO_HOSTED: HostedInferenceInfo = {
  available: false,
  status: null,
  providers: [],
};

describe("Smart Quickstart (installation-engine)", () => {
  it("does not emit broken llama-cli -hf for safetensors-only official repos and defaults to Transformers", () => {
    const snippets = buildInstallationSnippets(
      "mistralai/Mistral-7B-Instruct-v0.3",
      "transformers",
      MISTRAL_TAXONOMY,
      MISTRAL_HARDWARE,
      NO_HOSTED,
      { hasGgufFiles: false, hasChatTemplate: true }
    );

    expect(snippets[0]?.id).toBe("transformers");
    expect(snippets[1]?.id).toBe("vllm");

    const llamaTab = snippets.find((s) => s.id === "llama-cpp");
    expect(llamaTab).toBeDefined();
    expect(llamaTab?.requiresGgufConversion).toBe(true);
    expect(llamaTab?.code).not.toContain(
      "llama-cli -hf mistralai/Mistral-7B-Instruct-v0.3"
    );
    expect(llamaTab?.code).toContain("-cnv");
    expect(llamaTab?.note).toContain("safetensors");
  });

  it("prioritizes llama-cli -hf with -cnv when verified .gguf files exist in the repo", () => {
    const snippets = buildInstallationSnippets(
      "bartowski/Mistral-7B-Instruct-v0.3-GGUF",
      null,
      MISTRAL_TAXONOMY,
      MISTRAL_HARDWARE,
      NO_HOSTED,
      { hasGgufFiles: true, hasChatTemplate: true }
    );

    expect(snippets[0]?.id).toBe("llama-cpp");
    expect(snippets[0]?.requiresGgufConversion).toBe(false);
    expect(snippets[0]?.code).toContain(
      "llama-cli -hf bartowski/Mistral-7B-Instruct-v0.3-GGUF -cnv -c 4096"
    );
  });

  it("syncs context length and quantization live into Quickstart commands", () => {
    const snippets = buildInstallationSnippets(
      "mistralai/Mistral-7B-Instruct-v0.3",
      "transformers",
      MISTRAL_TAXONOMY,
      MISTRAL_HARDWARE,
      NO_HOSTED,
      { hasGgufFiles: false, hasChatTemplate: true }
    );

    const q8Variant: QuantizationVariant = {
      id: "theoretical-int8",
      label: "8-bit Quantized (Q8_0)",
      precisionFormat: "INT8 / Q8_0",
      provenance: "theoretical-estimate",
      provenanceLabel: "Theoretical estimate",
      checkpointBytes: 7_700_000_000,
      weightMemoryBytes: 7_900_000_000,
      quantizationOverheadBytes: 200_000_000,
      supportedBackends: ["llama.cpp"],
      requiresNvfp4OrDequant: false,
      note: "8-bit",
    };

    const llamaTab = snippets.find((s) => s.id === "llama-cpp")!;
    const liveLlama = customizeSnippetForWizard(llamaTab, {
      contextTokens: 16384,
      selectedVariant: q8Variant,
    });
    expect(liveLlama).toContain("-c 16384");
    expect(liveLlama).toContain(":Q8_0");

    const vllmTab = snippets.find((s) => s.id === "vllm")!;
    const liveVllm = customizeSnippetForWizard(vllmTab, {
      contextTokens: 32768,
      selectedVariant: q8Variant,
    });
    expect(liveVllm).toContain("--max-model-len 32768");

    const dlLabel = estimateSnippetDownloadLabel(llamaTab, {
      selectedVariant: q8Variant,
      hardware: MISTRAL_HARDWARE,
    });
    expect(dlLabel).toBe("~7.7 GB download");
  });
});

describe("Worth Comparing legacy & instruct parity filters", () => {
  it("filters out gpt2 and pre-2023 legacy LLMs next to modern instruct models", () => {
    expect(isLegacyOrNoiseCandidate("gpt2", "2019-02-14T00:00:00Z", true)).toBe(true);
    expect(isLegacyOrNoiseCandidate("openai-community/gpt2", "2019-02-14T00:00:00Z", true)).toBe(true);
    expect(isLegacyOrNoiseCandidate("facebook/opt-125m", "2022-05-01T00:00:00Z", true)).toBe(true);
    expect(isLegacyOrNoiseCandidate("Qwen/Qwen2.5-7B-Instruct", "2024-09-18T00:00:00Z", true)).toBe(false);
  });

  it("detects instruct/chat parity accurately", () => {
    expect(looksLikeInstructCandidate("Qwen/Qwen2.5-7B-Instruct")).toBe(true);
    expect(looksLikeInstructCandidate("google/gemma-2-9b-it")).toBe(true);
    expect(looksLikeInstructCandidate("meta-llama/Llama-3.1-8B")).toBe(false);
  });
});

describe("Sprint 5: KV precision, chat capabilities, gated HF_TOKEN & Colab T4", () => {
  it("halves/quarters KV cache and shifts OOM cliff outward with Q8 and Q4", () => {
    const meta = extractVerifiedModelMetadata(
      "mistralai/Mistral-7B-Instruct-v0.3",
      {
        id: "mistralai/Mistral-7B-Instruct-v0.3",
        pipeline_tag: "text-generation",
        siblings: [
          { rfilename: "model-00001-of-00001.safetensors", size: 14_496_000_000 },
        ],
      },
      {
        num_hidden_layers: 32,
        hidden_size: 4096,
        num_attention_heads: 32,
        num_key_value_heads: 8,
        head_dim: 128,
        max_position_embeddings: 32768,
      }
    );

    const baseInput = {
      platformId: "gaming-gpu" as const,
      devicePresetId: "gpu-rtx-4090-24",
      installedMemoryGiB: 24,
      backend: "llama.cpp" as const,
      contextTokens: 8192,
      variantId: "official-primary",
    };

    const fp16 = evaluateHardwareCompatibility(meta, "llm", {
      ...baseInput,
      kvPrecision: "fp16",
    });
    const q8 = evaluateHardwareCompatibility(meta, "llm", {
      ...baseInput,
      kvPrecision: "q8",
    });
    const q4 = evaluateHardwareCompatibility(meta, "llm", {
      ...baseInput,
      kvPrecision: "q4",
    });

    // Exact GGML block-quant multipliers: Q8_0 = 34/32 B/elem (53.125% of FP16), Q4_0 = 18/32 B/elem (28.125% of FP16)
    expect(q8.memory.kvCacheBytes).toBe(Math.round(fp16.memory.kvCacheBytes! * (34 / 64)));
    expect(q4.memory.kvCacheBytes).toBe(Math.round(fp16.memory.kvCacheBytes! * (18 / 64)));
    expect(q8.maxSafeContextTokens!).toBeGreaterThanOrEqual(fp16.maxSafeContextTokens!);
    expect(q4.maxSafeContextTokens!).toBeGreaterThanOrEqual(q8.maxSafeContextTokens!);
  });

  it("injects KV flags and gated HF_TOKEN into Quickstart commands", () => {
    const snippets = buildInstallationSnippets(
      "mistralai/Mistral-7B-Instruct-v0.3",
      "transformers",
      MISTRAL_TAXONOMY,
      MISTRAL_HARDWARE,
      NO_HOSTED,
      { hasGgufFiles: false, hasChatTemplate: true }
    );

    const llamaTab = snippets.find((s) => s.id === "llama-cpp")!;
    const q8GatedLlama = customizeSnippetForWizard(llamaTab, {
      contextTokens: 8192,
      selectedVariant: null,
      kvPrecision: "q8",
      gated: true,
    });
    expect(q8GatedLlama).toContain('export HF_TOKEN="hf_your_token_here"');
    expect(q8GatedLlama).toContain("-ctk q8_0 -ctv q8_0");

    const vllmTab = snippets.find((s) => s.id === "vllm")!;
    const q8Vllm = customizeSnippetForWizard(vllmTab, {
      contextTokens: 8192,
      selectedVariant: null,
      kvPrecision: "q8",
      gated: false,
    });
    expect(q8Vllm).toContain("--kv-cache-dtype fp8");
  });

  it("detects chat_template capabilities positively without guessing", () => {
    const empty = detectChatTemplateCapabilities(null);
    expect(empty).toEqual({
      toolCalling: false,
      reasoning: false,
      systemPrompt: false,
    });

    const qwen3 = detectChatTemplateCapabilities(
      "{% if messages[0]['role'] == 'system' %}{% endif %}{% if tools %}<tool_call>{% endif %}<think>"
    );
    expect(qwen3).toEqual({
      toolCalling: true,
      reasoning: true,
      systemPrompt: true,
    });
  });

  it("round-trips kv precision in URL query params and exposes Colab Free T4 preset", () => {
    const params = new URLSearchParams();
    applyHardwareToUrlSearchParams(params, {
      platformId: "workstation-cloud",
      devicePresetId: "cloud-colab-t4-15",
      installedMemoryGiB: 15,
      backend: "transformers",
      contextTokens: 8192,
      kvPrecision: "q8",
    });
    expect(params.get("kv")).toBe("q8");
    expect(params.get("tier")).toBe("cloud-colab-t4-15");

    const parsed = parseHardwareFromSearchParams(params);
    expect(parsed?.kvPrecision).toBe("q8");
    expect(parsed?.installedMemoryGiB).toBe(15);

    const colab = findDevicePreset("cloud-colab-t4-15");
    expect(colab).toBeDefined();
    expect(colab?.defaultMemoryGiB).toBe(15);
    expect(colab?.peakBandwidthGBps).toBe(320);
    expect(colab?.supportsMultiGpu).toBe(false);
  });

  it("prioritizes bitnet.cpp and omits llama-cli/vllm for BitNet 1.58-bit models", () => {
    const bitnetSnippets = buildInstallationSnippets(
      "microsoft/bitnet-b1.58-2B-4T-gguf",
      null,
      {
        ...MISTRAL_TAXONOMY,
        architecture: "BitNetForCausalLM",
        modelType: "bitnet",
        quantizationFormat: "GGUF",
      },
      {
        ...MISTRAL_HARDWARE,
        parameterCount: 2_400_000_000,
        parameterBillions: 2.4,
        nativePrecision: "1.58-bit Ternary",
      },
      NO_HOSTED,
      { hasGgufFiles: true, hasChatTemplate: true }
    );

    expect(bitnetSnippets[0]?.id).toBe("bitnet-cpp");
    expect(bitnetSnippets.some((s) => s.id === "llama-cpp")).toBe(false);
    expect(bitnetSnippets.some((s) => s.id === "vllm")).toBe(false);
    expect(bitnetSnippets[0]?.code).toContain("https://github.com/microsoft/BitNet.git");
    expect(bitnetSnippets[0]?.code).toContain("-q i2_s");

    const customized = customizeSnippetForWizard(bitnetSnippets[0]!, {
      contextTokens: 8192,
      selectedVariant: null,
    });
    expect(customized).toContain("-c 8192");
  });
});
