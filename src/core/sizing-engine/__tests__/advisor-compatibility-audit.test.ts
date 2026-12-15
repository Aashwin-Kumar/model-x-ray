import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

// Provide global React for classic JSX runtime when SSR-testing Next.js client components under Vitest
(globalThis as unknown as { React: typeof React }).React = React;
import {
  compareFiveStageEvaluations,
  evaluateLicenseEligibility,
  evaluateMemoryFeasibility,
  evaluatePerformanceEvidence,
  evaluateRuntimeCompatibility,
  evaluateTaskSuitability,
  isValidRuntimeFormatPair,
  PERFORMANCE_UNAVAILABLE_TEXT,
  runFiveStageCompatibilityPipeline,
} from "@/core/sizing-engine";
import {
  evaluateAdvisorCandidates,
  type AdvisorRequest,
} from "@/lib/advisor/advisor-engine";
import { AdvisorResultsPanel } from "@/components/AdvisorResultsPanel";
import type { HfConfigJson, HfModelApiResponse } from "@/lib/analyzer/types";

/**
 * Exact user hardware & requirement profile from the audit brief:
 * - Task: Chat + Coding Hybrid (text-generation)
 * - Deployment: Local / Offline (external_api_calls: false)
 * - Compute: Mobile / Edge
 * - Total RAM: 4 GB Unified RAM
 * - Usable RAM: ~1.8 GB
 * - Data sensitivity: Internal (Apache-2.0 / MIT allowlist)
 * - Optimization: Balanced
 */
const EXACT_AUDIT_PROFILE: AdvisorRequest = {
  task: "chat",
  secondaryTasks: ["coding"],
  deploymentMode: "local-offline",
  computeMode: "mobile-edge",
  ramGb: 4,
  availableRamGb: 1.8,
  contextTokens: 2048,
  licenseAllowlist: ["Apache-2.0", "MIT"],
  dataSensitivity: "internal",
  priority: "balanced",
  mobileOs: "android",
};

/**
 * Realistic Hugging Face metadata & config.json geometry for the three original models
 * (zero hardcoded results — every verdict is computed dynamically by the 5-stage pipeline).
 */
const QWEN25_1_5B_GGUF_META: HfModelApiResponse = {
  id: "Qwen/Qwen2.5-1.5B-Instruct-GGUF",
  author: "Qwen",
  sha: "a1b2c3d4e5f60001",
  pipeline_tag: "text-generation",
  tags: ["conversational", "instruct", "gguf", "qwen2", "base_model:Qwen/Qwen2.5-1.5B-Instruct"],
  downloads: 1_200_000,
  likes: 950,
  cardData: { license: "apache-2.0" },
  createdAt: "2024-09-19T00:00:00.000Z",
  siblings: [
    { rfilename: "qwen2.5-1.5b-instruct-q4_k_m.gguf", size: 1_117_320_736 }, // ~1.04 GiB on disk
    { rfilename: "qwen2.5-1.5b-instruct-q8_0.gguf", size: 1_894_532_128 },
  ],
};

const QWEN25_1_5B_CONFIG: HfConfigJson = {
  architectures: ["Qwen2ForCausalLM"],
  model_type: "qwen2",
  num_hidden_layers: 28,
  hidden_size: 1536,
  num_attention_heads: 12,
  num_key_value_heads: 2,
  head_dim: 128,
  max_position_embeddings: 32_768,
};

const BITNET_2B_4T_META: HfModelApiResponse = {
  id: "microsoft/bitnet-b1.58-2B-4T",
  author: "microsoft",
  sha: "a1b2c3d4e5f60002",
  pipeline_tag: "text-generation",
  tags: ["conversational", "instruct", "bitnet", "safetensors"],
  downloads: 750_000,
  likes: 1_800,
  safetensors: { total: 2_412_820_480, parameters: { BF16: 412_000_000, U8: 2_000_820_480 } },
  cardData: { license: "mit" },
  createdAt: "2025-04-15T00:00:00.000Z",
  siblings: [
    { rfilename: "model.safetensors", size: 1_180_000_000 },
    { rfilename: "ggml-model-i2_s.gguf", size: 1_187_000_000 }, // ~1.11 GiB on disk
  ],
};

const BITNET_2B_4T_CONFIG: HfConfigJson = {
  architectures: ["BitNetForCausalLM"],
  model_type: "bitnet",
  num_hidden_layers: 30,
  hidden_size: 2560,
  num_attention_heads: 20,
  num_key_value_heads: 5,
  head_dim: 128,
  max_position_embeddings: 4096,
  quantization_config: { quant_method: "bitnet" },
};

const SMOLLM2_1_7B_META: HfModelApiResponse = {
  id: "HuggingFaceTB/SmolLM2-1.7B-Instruct",
  author: "HuggingFaceTB",
  sha: "a1b2c3d4e5f60003",
  pipeline_tag: "text-generation",
  library_name: "transformers",
  tags: ["conversational", "instruct", "safetensors", "llama"],
  downloads: 2_100_000,
  likes: 1_400,
  safetensors: { total: 1_711_376_384, parameters: { BF16: 1_711_376_384 } },
  cardData: { license: "apache-2.0" },
  createdAt: "2024-11-01T00:00:00.000Z",
  siblings: [
    { rfilename: "model.safetensors", size: 3_422_752_768 }, // ~3.19 GiB BF16 only (no GGUF!)
  ],
};

const SMOLLM2_1_7B_CONFIG: HfConfigJson = {
  architectures: ["LlamaForCausalLM"],
  model_type: "llama",
  num_hidden_layers: 24,
  hidden_size: 2048,
  num_attention_heads: 32,
  num_key_value_heads: 32,
  head_dim: 64,
  max_position_embeddings: 8192,
};

const CONFIG_MAP: Record<string, HfConfigJson> = {
  "qwen/qwen2.5-1.5b-instruct-gguf": QWEN25_1_5B_CONFIG,
  "microsoft/bitnet-b1.58-2b-4t": BITNET_2B_4T_CONFIG,
  "huggingfacetb/smollm2-1.7b-instruct": SMOLLM2_1_7B_CONFIG,
};

describe("CRITICAL AUDIT: 5-Stage Compatibility Pipeline & 12 Mandatory Failure Scenarios", () => {
  it("Scenario 1: Model file is smaller than available RAM (1.35 GB < 1.8 GB) but total runtime memory exceeds 1.8 GB -> Incompatible", () => {
    const fileSmallerThanRam: HfModelApiResponse = {
      id: "Qwen/Qwen2.5-1.5B-Instruct-GGUF",
      author: "Qwen",
      pipeline_tag: "text-generation",
      tags: ["conversational", "instruct", "gguf"],
      cardData: { license: "apache-2.0" },
      siblings: [
        { rfilename: "qwen2.5-1.5b-instruct-q4_k_m.gguf", size: Math.round(1.35 * 1024 ** 3) },
      ],
    };

    const mem = evaluateMemoryFeasibility({
      repoId: fileSmallerThanRam.id,
      metadata: fileSmallerThanRam,
      config: QWEN25_1_5B_CONFIG,
      workloadFamily: "llm",
      parameterBillions: 1.54,
      quantizationId: "int4",
      contextTokens: 4096,
      backend: "llama.cpp",
      totalDeviceRamGb: 4,
      usableDeviceRamGb: 1.8,
      usableRamSource: "User reported available RAM",
      isMobile: true,
    });

    // File size is 1.35 GB (< 1.8 GB), but runtime RAM (weights + KV + compute buffers + mobile runtime) exceeds 1.8 GB!
    expect(mem.modelFileSizeGb.value).toBeLessThan(1.8);
    expect(mem.totalInferenceMemoryGb.value!).toBeGreaterThan(1.8);
    expect(mem.classification).toBe("Incompatible");
  });

  it("Scenario 2: Model has an unknown license -> Unverified & excluded under Apache-2.0 / MIT allowlist", () => {
    const unknownLicModel: HfModelApiResponse = {
      id: "Qwen/Qwen2.5-1.5B-UnknownLic-GGUF",
      author: "Qwen",
      pipeline_tag: "text-generation",
      tags: ["conversational", "instruct", "gguf"],
      downloads: 500_000,
      likes: 400,
      siblings: [{ rfilename: "model-q4_k_m.gguf", size: 900_000_000 }],
      // cardData.license omitted!
    };

    const lic = evaluateLicenseEligibility({
      metadata: unknownLicModel,
      allowlist: ["Apache-2.0", "MIT"],
      requireCommercialPermissive: true,
    });
    expect(lic.status).toBe("unverified");
    expect(lic.verificationStatus).toBe("Unverified");

    const res = evaluateAdvisorCandidates([unknownLicModel], EXACT_AUDIT_PROFILE);
    expect(res.recommendations).toHaveLength(0);
    expect(res.rejectedCandidates?.some((r) => r.repoId === unknownLicModel.id && r.stage === "license")).toBe(true);
  });

  it("Scenario 3: Model has a permissive license (Apache-2.0) but unsupported runtime architecture -> Incompatible", () => {
    const unsupportedArchModel: HfModelApiResponse = {
      id: "Qwen/ProprietaryMambaX-1.5B-GGUF",
      author: "Qwen",
      pipeline_tag: "text-generation",
      tags: ["conversational", "instruct", "gguf", "custom_code"],
      downloads: 400_000,
      likes: 300,
      cardData: { license: "apache-2.0" },
      siblings: [{ rfilename: "model-q4_k_m.gguf", size: 950_000_000 }],
    };
    const unsupportedConfig: HfConfigJson = {
      architectures: ["ProprietaryHybridStateSpaceForCausalLM"],
      model_type: "proprietary_ssm",
      num_hidden_layers: 24,
      hidden_size: 1536,
      auto_map: { AutoModelForCausalLM: "modeling_prop.PropModel" },
    };

    const rt = evaluateRuntimeCompatibility({
      repoId: unsupportedArchModel.id,
      metadata: unsupportedArchModel,
      config: unsupportedConfig,
      workloadFamily: "llm",
      computeMode: "mobile-edge",
      targetOs: "android",
      requireOffline: true,
    });
    expect(rt.overallStatus).toBe("Incompatible");

    const res = evaluateAdvisorCandidates([unsupportedArchModel], {
      ...EXACT_AUDIT_PROFILE,
      configByRepoId: { [unsupportedArchModel.id.toLowerCase()]: unsupportedConfig },
    });
    expect(res.recommendations).toHaveLength(0);
    expect(res.rejectedCandidates?.[0]?.stage).toBe("runtime");
  });

  it("Scenario 4: Model has no benchmark data -> Performance data unavailable (zero fabricated tok/s)", () => {
    const perf = evaluatePerformanceEvidence({
      repoId: QWEN25_1_5B_GGUF_META.id,
      hardwarePlatformId: "mobile-edge-android-4gb",
      computeMode: "mobile-edge",
      backend: "llama.cpp",
      quantization: "Q4_K_M",
      isNative1Bit: false,
      hasExactHardwareBandwidth: false,
      bandwidthGBpsMin: null,
      bandwidthGBpsMax: null,
      efficiencyFactorRange: [0.42, 0.58],
      memoryType: null,
      residentWeightBytes: 1_150_000_000,
      totalParameters: 1_540_000_000,
      activeParameters: 1_540_000_000,
      kvCacheBytes: 58_720_256,
      measuredBenchmarks: [],
    });

    expect(perf.kind).toBe("unknown");
    expect(perf.verificationStatus).toBe("Unknown");
    expect(perf.tokPerSecRange).toBeNull();
    expect(perf.badgeLabel).toBe("Not available");
    expect(perf.displayText).toBe(PERFORMANCE_UNAVAILABLE_TEXT);
  });

  it("Scenario 5: Model has benchmark data for a DIFFERENT hardware platform (H100 / M4 Max) -> NOT applied to mobile", () => {
    const crossPlatformBenchmark = [
      {
        repoId: QWEN25_1_5B_GGUF_META.id,
        hardwarePlatform: "cloud-h100-80",
        backend: "llama.cpp" as const,
        quantization: "Q4_K_M",
        tokPerSec: 340,
        source: "Internal H100 run",
      },
    ];

    const perfMobile = evaluatePerformanceEvidence({
      repoId: QWEN25_1_5B_GGUF_META.id,
      hardwarePlatformId: "mobile-edge-android-4gb",
      computeMode: "mobile-edge",
      backend: "llama.cpp",
      quantization: "Q4_K_M",
      isNative1Bit: false,
      hasExactHardwareBandwidth: false,
      bandwidthGBpsMin: null,
      bandwidthGBpsMax: null,
      efficiencyFactorRange: [0.42, 0.58],
      memoryType: null,
      residentWeightBytes: 1_150_000_000,
      totalParameters: 1_540_000_000,
      activeParameters: 1_540_000_000,
      kvCacheBytes: 58_720_256,
      measuredBenchmarks: crossPlatformBenchmark,
    });

    expect(perfMobile.kind).toBe("unknown");
    expect(perfMobile.tokPerSecRange).toBeNull();
    expect(perfMobile.displayText).toBe(PERFORMANCE_UNAVAILABLE_TEXT);

    // Conversely, an exact matching benchmark on the target mobile platform IS accepted as Verified
    const perfExact = evaluatePerformanceEvidence({
      repoId: QWEN25_1_5B_GGUF_META.id,
      hardwarePlatformId: "mobile-edge-android-4gb",
      computeMode: "mobile-edge",
      backend: "llama.cpp",
      quantization: "Q4_K_M",
      isNative1Bit: false,
      hasExactHardwareBandwidth: false,
      bandwidthGBpsMin: null,
      bandwidthGBpsMax: null,
      efficiencyFactorRange: [0.42, 0.58],
      memoryType: null,
      residentWeightBytes: 1_150_000_000,
      totalParameters: 1_540_000_000,
      activeParameters: 1_540_000_000,
      kvCacheBytes: 58_720_256,
      measuredBenchmarks: [
        {
          repoId: QWEN25_1_5B_GGUF_META.id,
          hardwarePlatform: "mobile-edge-android-4gb",
          backend: "llama.cpp",
          quantization: "Q4_K_M",
          tokPerSec: 11.4,
          source: "Measured on Pixel 8a llama-bench",
        },
      ],
    });
    expect(perfExact.kind).toBe("measured_benchmark");
    expect(perfExact.badgeLabel).toBe("Benchmark verified");
    expect(perfExact.tokPerSecRange).toEqual([11.4, 11.4]);
  });

  it("Scenario 6: Model has an incompatible quantization format (AWQ / EXL2) on mobile llama.cpp -> Incompatible", () => {
    const awqModel: HfModelApiResponse = {
      id: "Qwen/Qwen2.5-1.5B-Instruct-AWQ",
      author: "Qwen",
      pipeline_tag: "text-generation",
      tags: ["conversational", "instruct", "awq", "safetensors"],
      downloads: 500_000,
      likes: 400,
      safetensors: { total: 1_540_000_000 },
      cardData: { license: "apache-2.0" },
      siblings: [{ rfilename: "model.safetensors", size: 1_050_000_000 }],
    };

    const rt = evaluateRuntimeCompatibility({
      repoId: awqModel.id,
      metadata: awqModel,
      config: { ...QWEN25_1_5B_CONFIG, quantization_config: { quant_method: "awq" } },
      workloadFamily: "llm",
      computeMode: "mobile-edge",
      targetOs: "android",
      requireOffline: true,
    });

    expect(rt.overallStatus).toBe("Incompatible");
    const res = evaluateAdvisorCandidates([awqModel], EXACT_AUDIT_PROFILE);
    expect(res.recommendations).toHaveLength(0);
    expect(res.rejectedCandidates?.[0]?.stage).toBe("runtime");
  });

  it("Scenario 7: Model fits at 2K context but exceeds context-dependent memory budget at 8K / 16K context", () => {
    const mem2k = evaluateMemoryFeasibility({
      repoId: QWEN25_1_5B_GGUF_META.id,
      metadata: QWEN25_1_5B_GGUF_META,
      config: QWEN25_1_5B_CONFIG,
      workloadFamily: "llm",
      parameterBillions: 1.54,
      quantizationId: "int4",
      contextTokens: 2048,
      backend: "llama.cpp",
      totalDeviceRamGb: 4,
      usableDeviceRamGb: 1.8,
      usableRamSource: "User reported available RAM",
      isMobile: true,
    });

    const mem8k = evaluateMemoryFeasibility({
      repoId: QWEN25_1_5B_GGUF_META.id,
      metadata: QWEN25_1_5B_GGUF_META,
      config: QWEN25_1_5B_CONFIG,
      workloadFamily: "llm",
      parameterBillions: 1.54,
      quantizationId: "int4",
      contextTokens: 8192,
      backend: "llama.cpp",
      totalDeviceRamGb: 4,
      usableDeviceRamGb: 1.8,
      usableRamSource: "User reported available RAM",
      isMobile: true,
    });

    const mem16k = evaluateMemoryFeasibility({
      repoId: QWEN25_1_5B_GGUF_META.id,
      metadata: QWEN25_1_5B_GGUF_META,
      config: QWEN25_1_5B_CONFIG,
      workloadFamily: "llm",
      parameterBillions: 1.54,
      quantizationId: "int4",
      contextTokens: 16_384,
      backend: "llama.cpp",
      totalDeviceRamGb: 4,
      usableDeviceRamGb: 1.8,
      usableRamSource: "User reported available RAM",
      isMobile: true,
    });

    expect(mem8k.kvCacheGb.value!).toBeGreaterThan(mem2k.kvCacheGb.value!);
    expect(mem16k.kvCacheGb.value!).toBeGreaterThan(mem8k.kvCacheGb.value!);
    expect(mem2k.totalInferenceMemoryGb.value!).toBeLessThanOrEqual(1.8);
    expect(mem8k.totalInferenceMemoryGb.value!).toBeGreaterThan(1.8);
    expect(mem8k.classification).toBe("Incompatible");
    expect(mem16k.classification).toBe("Incompatible");
  });

  it("Scenario 8: General chat model supports chat but has insufficient evidence for coding suitability", () => {
    const taskEval = evaluateTaskSuitability({
      repoId: QWEN25_1_5B_GGUF_META.id,
      metadata: QWEN25_1_5B_GGUF_META,
      config: QWEN25_1_5B_CONFIG,
      task: "chat",
      isChatAndCodingHybrid: true,
      parameterBillions: 1.54,
      isDedicatedCoderCatalog: false,
      tuningStatus: "instruct",
      contextTokens: 32_768,
    });

    expect(taskEval.chatFit).toBe("limited");
    expect(taskEval.codingFit).toBe("insufficient_evidence");
    expect(taskEval.overallFit).toBe("insufficient_evidence");
    expect(taskEval.verificationStatus).toBe("Unverified");
    expect(
      taskEval.reasoningLimitations.some((l) => /coding reliability is unverified/i.test(l))
    ).toBe(true);
  });

  it("Scenario 9: Model requires an external API despite local/offline (external_api_calls: false) requirement -> Incompatible", () => {
    const apiOnlyModel: HfModelApiResponse = {
      id: "openai/api-only-chat-model",
      author: "openai",
      pipeline_tag: "text-generation",
      tags: ["conversational", "instruct", "api-only"],
      downloads: 500_000,
      likes: 1000,
      cardData: { license: "apache-2.0" },
      siblings: [], // No downloadable weights!
    };

    const rt = evaluateRuntimeCompatibility({
      repoId: apiOnlyModel.id,
      metadata: apiOnlyModel,
      config: null,
      workloadFamily: "llm",
      computeMode: "mobile-edge",
      targetOs: "android",
      requireOffline: true,
      requiresExternalApi: true,
    });

    expect(rt.overallStatus).toBe("Incompatible");
    expect(rt.offlineExecutable).toBe(false);

    const res = evaluateAdvisorCandidates([apiOnlyModel], EXACT_AUDIT_PROFILE);
    expect(res.recommendations).toHaveLength(0);
    expect(res.rejectedCandidates?.some((r) => r.repoId === apiOnlyModel.id)).toBe(true);
  });

  it("Scenario 10: Model with incomplete metadata (missing params & file sizes) -> Unverified (never converted to 0)", () => {
    const incompleteModel: HfModelApiResponse = {
      id: "Qwen/Qwen2.5-Mystery-GGUF",
      author: "Qwen",
      pipeline_tag: "text-generation",
      tags: ["conversational", "instruct", "gguf"],
      downloads: 200_000,
      likes: 200,
      cardData: { license: "apache-2.0" },
      siblings: [{ rfilename: "qwen2.5-mystery-q4_k_m.gguf" }], // size omitted and param count missing!
    };

    const mem = evaluateMemoryFeasibility({
      repoId: incompleteModel.id,
      metadata: incompleteModel,
      config: null,
      workloadFamily: "llm",
      parameterBillions: null,
      quantizationId: "int4",
      contextTokens: 2048,
      backend: "llama.cpp",
      totalDeviceRamGb: 4,
      usableDeviceRamGb: 1.8,
      usableRamSource: "User reported available RAM",
      isMobile: true,
    });

    expect(mem.classification).toBe("Unverified");
    expect(mem.totalInferenceMemoryGb.value).toBeNull();
    expect(mem.modelFileSizeGb.value).toBeNull();
    expect(mem.missingInformation.length).toBeGreaterThan(0);

    const res = evaluateAdvisorCandidates([incompleteModel], EXACT_AUDIT_PROFILE);
    expect(res.recommendations).toHaveLength(0);
    expect(res.rejectedCandidates?.[0]?.stage).toBe("memory");
  });

  it("Scenario 11: Native 1.58-bit weights (BitNet) when selected runtime (llama.cpp) cannot execute them -> Incompatible", () => {
    const rt = evaluateRuntimeCompatibility({
      repoId: BITNET_2B_4T_META.id,
      metadata: BITNET_2B_4T_META,
      config: BITNET_2B_4T_CONFIG,
      workloadFamily: "llm",
      computeMode: "mobile-edge",
      targetOs: "android",
      requireOffline: true,
      selectedBackend: "llama.cpp",
    });

    expect(rt.overallStatus).toBe("Incompatible");
    expect(rt.recommendedBackend).toBeNull();
    expect(
      rt.matrix.find((r) => r.backend === "llama.cpp")?.status
    ).toBe("Incompatible");
  });

  it("Scenario 12: Technically fits RAM (<= 1.8 GB) but insufficient safety margin (< 0.30 GB free) -> High risk", () => {
    const mem = evaluateMemoryFeasibility({
      repoId: QWEN25_1_5B_GGUF_META.id,
      metadata: QWEN25_1_5B_GGUF_META,
      config: QWEN25_1_5B_CONFIG,
      workloadFamily: "llm",
      parameterBillions: 1.54,
      quantizationId: "int4",
      contextTokens: 2048,
      backend: "llama.cpp",
      totalDeviceRamGb: 4,
      usableDeviceRamGb: 1.8,
      usableRamSource: "User reported available RAM",
      isMobile: true,
    });

    expect(mem.totalInferenceMemoryGb.value!).toBeLessThanOrEqual(1.8);
    expect(mem.remainingHeadroomGb!).toBeGreaterThanOrEqual(0);
    expect(mem.remainingHeadroomGb!).toBeLessThan(0.3);
    expect(mem.classification).toBe("High risk");
  });

  it("Strict Ranking Hierarchy: Hard incompatibility can NEVER be compensated by a higher optimization score", () => {
    const incompatibleButFast = runFiveStageCompatibilityPipeline({
      repoId: BITNET_2B_4T_META.id,
      metadata: BITNET_2B_4T_META,
      config: BITNET_2B_4T_CONFIG,
      workloadFamily: "llm",
      parameterBillions: 2.41,
      activeParameterBillions: 2.41,
      tuningStatus: "instruct",
      isOfficialPublisher: true,
      task: "chat",
      isChatAndCodingHybrid: true,
      computeMode: "mobile-edge",
      targetOs: "android",
      requireOffline: true,
      licenseAllowlist: ["Apache-2.0", "MIT"],
      requireCommercialPermissive: true,
      totalDeviceRamGb: 4,
      usableDeviceRamGb: 1.8,
      usableRamSource: "User reported available RAM",
      contextTokens: 2048,
      quantizationId: "bitnet_1_58",
      selectedBackend: "llama.cpp",
      hardwarePlatformId: "mobile-edge-android-4gb",
      hasExactHardwareBandwidth: false,
      bandwidthGBpsMin: null,
      bandwidthGBpsMax: null,
      efficiencyFactorRange: [0.42, 0.58],
      memoryType: null,
    });

    const compatibleConservative = runFiveStageCompatibilityPipeline({
      repoId: QWEN25_1_5B_GGUF_META.id,
      metadata: QWEN25_1_5B_GGUF_META,
      config: QWEN25_1_5B_CONFIG,
      workloadFamily: "llm",
      parameterBillions: 1.54,
      activeParameterBillions: 1.54,
      tuningStatus: "instruct",
      isOfficialPublisher: true,
      task: "chat",
      isChatAndCodingHybrid: true,
      computeMode: "mobile-edge",
      targetOs: "android",
      requireOffline: true,
      licenseAllowlist: ["Apache-2.0", "MIT"],
      requireCommercialPermissive: true,
      totalDeviceRamGb: 4,
      usableDeviceRamGb: 1.8,
      usableRamSource: "User reported available RAM",
      contextTokens: 2048,
      quantizationId: "int4",
      selectedBackend: "llama.cpp",
      hardwarePlatformId: "mobile-edge-android-4gb",
      hasExactHardwareBandwidth: false,
      bandwidthGBpsMin: null,
      bandwidthGBpsMax: null,
      efficiencyFactorRange: [0.42, 0.58],
      memoryType: null,
    });

    expect(incompatibleButFast.qualified).toBe(false);
    expect(compatibleConservative.qualified).toBe(true);

    const cmp = compareFiveStageEvaluations(
      { eval: compatibleConservative, optimizationScore: 10 },
      { eval: incompatibleButFast, optimizationScore: 9999 },
      true
    );
    expect(cmp).toBeLessThan(0); // Compatible model ALWAYS beats incompatible model regardless of score!
  });

  it("Context Length & Mobile RAM Matrix (4 GB / 6 GB / 8 GB / 12 GB × 1K / 2K / 4K / 8K ctx)", () => {
    const contexts = [1024, 2048, 4096, 8192];
    const totals = contexts.map(
      (ctx) =>
        evaluateMemoryFeasibility({
          repoId: QWEN25_1_5B_GGUF_META.id,
          metadata: QWEN25_1_5B_GGUF_META,
          config: QWEN25_1_5B_CONFIG,
          workloadFamily: "llm",
          parameterBillions: 1.54,
          quantizationId: "int4",
          contextTokens: ctx,
          backend: "llama.cpp",
          totalDeviceRamGb: 6,
          usableDeviceRamGb: 3.5,
          usableRamSource: "Mobile OS reserve",
          isMobile: true,
        }).totalInferenceMemoryGb.value!
    );

    // Strictly monotonic memory growth as context length increases
    expect(totals[1]!).toBeGreaterThan(totals[0]!);
    expect(totals[2]!).toBeGreaterThan(totals[1]!);
    expect(totals[3]!).toBeGreaterThan(totals[2]!);

    // Different mobile RAM tiers: 4 GB (1.8 usable) -> High risk, 6 GB (3.5) -> Comfortable, 8 GB (4.6) -> Comfortable, 12 GB (7.2) -> Comfortable
    const tierClasses = [
      { total: 4, usable: 1.8 },
      { total: 6, usable: 3.5 },
      { total: 8, usable: 4.6 },
      { total: 12, usable: 7.2 },
    ].map(
      (tier) =>
        evaluateMemoryFeasibility({
          repoId: QWEN25_1_5B_GGUF_META.id,
          metadata: QWEN25_1_5B_GGUF_META,
          config: QWEN25_1_5B_CONFIG,
          workloadFamily: "llm",
          parameterBillions: 1.54,
          quantizationId: "int4",
          contextTokens: 2048,
          backend: "llama.cpp",
          totalDeviceRamGb: tier.total,
          usableDeviceRamGb: tier.usable,
          usableRamSource: "Mobile tier",
          isMobile: true,
        }).classification
    );

    expect(tierClasses).toEqual(["High risk", "Comfortable", "Comfortable", "Comfortable"]);
  });

  it("Re-evaluates the 3 Original Models + Verifies Rendered Cards & Hardware Deep-Dive Inspector UI", () => {
    const res = evaluateAdvisorCandidates(
      [QWEN25_1_5B_GGUF_META, BITNET_2B_4T_META, SMOLLM2_1_7B_META],
      {
        ...EXACT_AUDIT_PROFILE,
        configByRepoId: CONFIG_MAP,
      }
    );

    // Must NOT force 3 recommendations: only Qwen2.5-1.5B-Instruct-GGUF has a Verified mobile runtime & fits <= 1.8 GB (as High risk)
    expect(res.recommendations).toHaveLength(1);
    const qwen = res.recommendations[0]!;
    expect(qwen.repoId).toBe("Qwen/Qwen2.5-1.5B-Instruct-GGUF");

    // Verify Qwen's separated file size vs runtime RAM, High risk headroom, Unverified coding fit, and Unknown performance
    expect(qwen.diskSpaceGb).toBeCloseTo(1.04, 2);
    expect(qwen.requiredMemoryGb!).toBeGreaterThan(qwen.diskSpaceGb!);
    expect(qwen.requiredMemoryGb!).toBeLessThanOrEqual(1.8);
    expect(qwen.compatibility?.stage4Memory.classification).toBe("High risk");
    expect(qwen.compatibility?.stage2Runtime.overallStatus).toBe("Verified");
    expect(qwen.compatibility?.stage3Task.codingFit).toBe("insufficient_evidence");
    expect(qwen.compatibility?.stage5Performance.kind).toBe("unknown");
    expect(qwen.estTokPerSec).toBeNull();
    expect(qwen.estTokPerSecRange).toBeNull();
    expect(qwen.speedDisplayText).toBe(PERFORMANCE_UNAVAILABLE_TEXT);

    // Verify BitNet and SmolLM2 are explicitly explained in rejectedCandidates (never silently dropped!)
    const bitnetRej = res.rejectedCandidates?.find(
      (r) => r.repoId === "microsoft/bitnet-b1.58-2B-4T"
    );
    const smolRej = res.rejectedCandidates?.find(
      (r) => r.repoId === "HuggingFaceTB/SmolLM2-1.7B-Instruct"
    );
    expect(bitnetRej).toBeDefined();
    expect(bitnetRej?.compatibility?.stage2Runtime.overallStatus).toBe("Unverified");
    expect(bitnetRej?.compatibility?.stage4Memory.classification).toBe("Incompatible");
    expect(bitnetRej?.compatibility?.stage5Performance.kind).toBe("unknown");

    expect(smolRej).toBeDefined();
    expect(smolRej?.compatibility?.stage2Runtime.overallStatus).toBe("Unverified");
    expect(smolRej?.compatibility?.stage4Memory.classification).toBe("Incompatible");
    expect(smolRej?.compatibility?.stage5Performance.kind).toBe("unknown");

    // Render the actual React UI (Cards + Hardware Deep-Dive Inspector) and verify SSOT consistency
    const html = renderToStaticMarkup(
      React.createElement(AdvisorResultsPanel, {
        result: res,
        computeMode: "mobile-edge",
      })
    );

    // 1. Must render unavailability copy and ZERO fabricated tok/s numbers!
    expect(html).toContain(PERFORMANCE_UNAVAILABLE_TEXT);
    expect(html).toContain("Not available");
    expect(html).not.toMatch(/\d+[–-]\d+\s*tok\/s/i);
    expect(html).not.toMatch(/\best\.\s*\d+(?:\.\d+)?\s*tok\/s/i);

    // 2. Must separately show Model File Size vs Runtime RAM vs Context Length
    expect(html).toContain("File size:");
    expect(html).toContain("Runtime RAM:");
    expect(html).toContain("2,048");
    expect(html).toContain("High risk");

    // 3. Hardware Deep-Dive Inspector must display traceable SSOT fields
    expect(html).toContain("Technical Compatibility &amp; Memory Breakdown");
    expect(html).toContain("Qwen2ForCausalLM");
    expect(html).toContain("Download / File Size");
    expect(html).toContain("Total Inference RAM");
    expect(html).toContain("Est. Weight Memory");
    expect(html).toContain("Est. KV Cache");
    expect(html).toContain("Compute &amp; Runtime Overhead");
    expect(html).toContain("Insufficient evidence");

    // 4. Must surface why BitNet and SmolLM2 were excluded
    expect(html).toContain("microsoft/bitnet-b1.58-2B-4T");
    expect(html).toContain("HuggingFaceTB/SmolLM2-1.7B-Instruct");
  });

  it("4-Stage Intent-Driven Ranking: realistic 24 GB usable VRAM (~21.8 GB), Private Cloud -> vLLM + FP8 on Max Quality, zero download-count dominance, and strict runtime-format guard", () => {
    // Strict (runtime, format) guard invariants
    expect(isValidRuntimeFormatPair("transformers", "GGUF (Q4_K_M)")).toBe(false);
    expect(isValidRuntimeFormatPair("transformers", "GGUF (Q8_0)")).toBe(false);
    expect(isValidRuntimeFormatPair("vllm", "GGUF (Q4_K_M)")).toBe(false);
    expect(isValidRuntimeFormatPair("llama.cpp", "AWQ (4-bit)")).toBe(false);
    expect(isValidRuntimeFormatPair("vllm", "FP8 (8-bit)")).toBe(true);

    const cloudPool: HfModelApiResponse[] = [
      // Deprecated model must be filtered in Stage 1
      {
        id: "Qwen/Qwen1.5-14B-Deprecated",
        author: "Qwen",
        pipeline_tag: "text-generation",
        tags: ["conversational", "instruct", "deprecated", "safetensors"],
        downloads: 9_000_000,
        likes: 9_000,
        safetensors: { total: 14_700_000_000, parameters: { BF16: 14_700_000_000 } },
        cardData: { license: "apache-2.0" },
        createdAt: "2024-02-01T00:00:00.000Z",
      },
      // Older 14B with 10x MORE downloads than Qwen3-14B
      {
        id: "Qwen/Qwen2.5-14B-Instruct",
        author: "Qwen",
        pipeline_tag: "text-generation",
        tags: ["conversational", "instruct", "safetensors"],
        downloads: 12_000_000,
        likes: 8_500,
        safetensors: { total: 14_770_000_000, parameters: { BF16: 14_770_000_000 } },
        cardData: { license: "apache-2.0" },
        createdAt: "2024-09-18T00:00:00.000Z",
      },
      // Newer, stronger 14B with fewer downloads
      {
        id: "Qwen/Qwen3-14B",
        author: "Qwen",
        pipeline_tag: "text-generation",
        tags: ["conversational", "instruct", "safetensors"],
        downloads: 900_000,
        likes: 1_800,
        safetensors: { total: 14_770_000_000, parameters: { BF16: 14_770_000_000 } },
        cardData: { license: "apache-2.0" },
        createdAt: "2025-05-01T00:00:00.000Z",
      },
      // Distinct family & org #2
      {
        id: "mistralai/Mistral-Small-24B-Instruct-2501",
        author: "mistralai",
        pipeline_tag: "text-generation",
        tags: ["conversational", "instruct", "safetensors"],
        downloads: 1_500_000,
        likes: 2_200,
        safetensors: { total: 24_000_000_000, parameters: { BF16: 24_000_000_000 } },
        cardData: { license: "apache-2.0" },
        createdAt: "2025-01-30T00:00:00.000Z",
      },
      // Distinct family & org #3
      {
        id: "microsoft/phi-4",
        author: "microsoft",
        pipeline_tag: "text-generation",
        tags: ["conversational", "instruct", "safetensors"],
        downloads: 2_500_000,
        likes: 2_600,
        safetensors: { total: 14_660_000_000, parameters: { BF16: 14_660_000_000 } },
        cardData: { license: "mit" },
        createdAt: "2024-12-12T00:00:00.000Z",
      },
    ];

    const res = evaluateAdvisorCandidates(cloudPool, {
      task: "chat",
      deploymentMode: "private-cloud",
      computeMode: "cloud-gpu",
      ramGb: 64,
      vramGb: 24,
      dataSensitivity: "internal",
      priority: "quality",
    });

    // Deprecated model excluded in Stage 1
    expect(
      res.recommendations.some((r) => r.repoId === "Qwen/Qwen1.5-14B-Deprecated")
    ).toBe(false);
    expect(
      res.rejectedCandidates?.some(
        (r) => r.repoId === "Qwen/Qwen1.5-14B-Deprecated"
      )
    ).toBe(true);

    // 24 GB Cloud GPU yields ~21.8 GB usable VRAM (NOT 23.5 GB!)
    expect(res.recommendations[0]?.usableMemoryGb).toBe(21.8);

    // Private Cloud defaults to vLLM (NEVER transformers or GGUF)
    for (const rec of res.recommendations) {
      expect(rec.compatibleBackends).toContain("vllm");
      expect(rec.compatibleBackends).not.toContain("transformers");
      expect(rec.evaluatedFormat.precisionLabel).not.toMatch(/gguf/i);
    }

    // Max Quality picks FP8 (8-bit) on 24 GB L4 (instead of over-compressing 14B to 4-bit at 10.2 GB!)
    // AND newer Qwen3-14B beats older Qwen2.5-14B-Instruct despite 10x fewer downloads
    const qwen3 = res.recommendations.find((r) => r.repoId === "Qwen/Qwen3-14B");
    expect(qwen3).toBeDefined();
    expect(qwen3!.evaluatedFormat.precisionLabel).toBe("FP8 (8-bit)");
    expect(qwen3!.requiredMemoryGb!).toBeGreaterThan(14.0);
    expect(qwen3!.requiredMemoryGb!).toBeLessThanOrEqual(21.8);
    expect(
      res.recommendations.some((r) => r.repoId === "Qwen/Qwen2.5-14B-Instruct")
    ).toBe(false);

    // Family & org diversity cap: max 1 per org/family in Top 3
    const orgs = res.recommendations.map((r) => r.author.toLowerCase());
    expect(new Set(orgs).size).toBe(res.recommendations.length);
  });
});
