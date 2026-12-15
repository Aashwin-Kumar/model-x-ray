import { describe, expect, it } from "vitest";
import { evaluateCustomHardware } from "../hardware-advisor";
import {
  analyzeHardware,
  calculateKvCache4kGb,
  calculateMemoryFootprint,
  evaluateHardwareTiers,
  parseParameterCountFromName,
} from "../hardware-engine";
import { analyzeLicense } from "../license-engine";
import { parseReadme } from "../readme-parser";
import { analyzeTaxonomy } from "../taxonomy-engine";
import type { HfConfigJson, HfModelApiResponse, ModelXRayReport } from "../types";

describe("hardware-engine & hardware-advisor", () => {
  it("computes real 4K KV-cache from config.json GQA geometry for LLMs only", () => {
    const llamaConfig: HfConfigJson = {
      num_hidden_layers: 32,
      hidden_size: 4096,
      num_attention_heads: 32,
      num_key_value_heads: 8,
    };
    expect(calculateKvCache4kGb(llamaConfig, 8, "llm")).toBe(0.5);
    expect(calculateKvCache4kGb(llamaConfig, 0.33, "embedding")).toBe(0);
    expect(calculateKvCache4kGb(llamaConfig, 1.55, "audio")).toBe(0);
  });

  it("filters precision options by workload so embeddings/audio never show irrelevant 4-bit LLM quants", () => {
    const embFootprint = calculateMemoryFootprint(0.335, null, "embedding");
    expect(embFootprint.relevantOptions.map((o) => o.id)).toEqual(["fp16", "fp32"]);

    const audioFootprint = calculateMemoryFootprint(1.55, null, "audio");
    expect(audioFootprint.relevantOptions.map((o) => o.id)).toEqual(["int8", "fp16"]);

    const awqFootprint = calculateMemoryFootprint(7, null, "llm", "AWQ (4-bit)");
    expect(awqFootprint.relevantOptions.map((o) => o.id)).toEqual(["int4"]);
  });

  it("parses parameter suffixes from repo names including MoE shared-layer factor", () => {
    expect(parseParameterCountFromName("Qwen/Qwen3.5-0.8B")).toBe(800_000_000);
    expect(parseParameterCountFromName("mistralai/Mistral-7B-Instruct-v0.3")).toBe(
      7_000_000_000
    );
    const mixtral = parseParameterCountFromName("mistralai/Mixtral-8x7B-Instruct-v0.1");
    expect(mixtral).toBeGreaterThan(45_000_000_000);
    expect(mixtral).toBeLessThan(48_000_000_000);
  });

  it("falls back to actual HF weight file sizes when safetensors.total is absent", () => {
    const metadata: HfModelApiResponse = {
      id: "openai/whisper-large-v3",
      pipeline_tag: "automatic-speech-recognition",
      siblings: [{ rfilename: "model.safetensors", size: 3_100_000_000 }],
    };
    const result = analyzeHardware("openai/whisper-large-v3", metadata, null);
    expect(result.workloadFamily).toBe("audio");
    expect(result.parameterSource).toBe("weight-files");
    expect(result.parameterDisplay).toBe("1.55B");
    expect(result.memory?.defaultEvalPrecision).toBe("FP16");
  });

  it("separates total memory from active speed for MoE models (e.g. Qwen3-30B-A3B)", () => {
    const metadata: HfModelApiResponse = {
      id: "Qwen/Qwen3-30B-A3B",
      pipeline_tag: "text-generation",
      safetensors: { total: 30_500_000_000 },
    };
    const result = analyzeHardware("Qwen/Qwen3-30B-A3B", metadata, null);
    expect(result.isMoE).toBe(true);
    expect(result.activeParameterBillions).toBe(3);

    const mac = result.tiers.find((t) => t.tierId === "apple-silicon");
    expect(mac?.level).toBe("smooth");
    expect(mac?.estimatedTokPerSec).toBeGreaterThan(35);
  });

  it("dynamically recalculates verdict, precision, speed, and safe context when user changes platform or memory", () => {
    const meta: HfModelApiResponse = {
      id: "mistralai/Mistral-7B-Instruct-v0.3",
      pipeline_tag: "text-generation",
      safetensors: { total: 7_250_000_000 },
    };
    const cfg: HfConfigJson = {
      num_hidden_layers: 32,
      hidden_size: 4096,
      num_attention_heads: 32,
      num_key_value_heads: 8,
      max_position_embeddings: 32768,
    };
    const hw = analyzeHardware(meta.id, meta, cfg);
    const report: ModelXRayReport = {
      repoId: meta.id,
      hubUrl: "https://huggingface.co/mistralai/Mistral-7B-Instruct-v0.3",
      author: "mistralai",
      modelName: "Mistral-7B-Instruct-v0.3",
      downloads: 1000,
      downloadsAllTime: 5000,
      likes: 100,
      trendingScore: 10,
      createdAt: null,
      lastModified: null,
      libraryName: "transformers",
      gated: false,
      tags: ["conversational"],
      hostedInference: { available: true, status: "live", providers: [] },
      hardware: hw,
      license: analyzeLicense(meta),
      taxonomy: analyzeTaxonomy(meta.id, meta, cfg, hw.parameterBillions),
      readme: parseReadme(null),
      understanding: {
        generatedBy: "primary-source-synthesis",
        plainSummary: "Test",
        taskFit: [],
        whyItsUseful: [],
        whatItDoes: { summary: "Test", points: [], sources: [] },
        howItWorks: { summary: "Test", points: [], sources: [] },
        whatYouCanBuild: { points: [], missingDocumentationNote: null },
        limitations: { points: [], missingDocumentationNote: null },
        unverifiedOrMissing: [],
        allSources: [],
      },
      benchmarks: [],
      alternatives: [],
      installation: [],
      analyzedAt: new Date().toISOString(),
    };

    // 8 GB Laptop CPU -> usable 5.0 GB vs 5.0 GB Q4 -> fits tightly at slow CPU speed
    const laptop6 = evaluateCustomHardware(report, {
      platformId: "standard-pc",
      primaryMemoryGb: 6,
      cpuMemoryGen: "ddr4",
    });
    expect(laptop6.level).toBe("heavy");
    expect(laptop6.recommendedInstallId).toBe("hosted-api");

    // 64 GB Laptop CPU -> realistic OS reserve (~5 GB, NOT 28%!), recommends 4-bit for CPU bandwidth
    const laptop64 = evaluateCustomHardware(report, {
      platformId: "standard-pc",
      primaryMemoryGb: 64,
      cpuMemoryGen: "ddr5",
    });
    expect(laptop64.usableMemoryGb).toBe(59);
    expect(laptop64.chosenFormatTitle).toContain("4-bit");

    // 24 GB Apple Silicon Pro -> fits 8-bit comfortably and runs smoothly!
    const mac24 = evaluateCustomHardware(report, {
      platformId: "apple-silicon",
      primaryMemoryGb: 24,
      appleChipTier: "pro",
    });
    expect(mac24.chosenFormatTitle).toContain("8-bit");
    expect(mac24.estimatedTokPerSec).toBeGreaterThanOrEqual(20);
    expect(mac24.safeContextTokens).toBeGreaterThan(8000);

    // 32 GB Dedicated GPU (e.g. RTX 5090: no arbitrary 24 GB cap!) -> fits 16-bit natively at very high speed
    const gpu32 = evaluateCustomHardware(report, {
      platformId: "gaming-gpu",
      primaryMemoryGb: 32,
      pcSystemRamGb: 64,
    });
    expect(gpu32.chosenFormatTitle).toContain("16-bit");
    expect(gpu32.level).toBe("instant");

    // 4 GB Dedicated GPU + 32 GB System RAM -> hybrid CPU+GPU offload instead of hard failure!
    const gpuHybrid = evaluateCustomHardware(report, {
      platformId: "gaming-gpu",
      primaryMemoryGb: 4,
      pcSystemRamGb: 32,
    });
    expect(gpuHybrid.verdictBadge).toBe("Partial GPU Offload");
  });

  it("handles unknown parameter count gracefully", () => {
    const metadata: HfModelApiResponse = { id: "org/mystery-model" };
    const result = analyzeHardware("org/mystery-model", metadata, null);
    expect(result.parameterCount).toBeNull();
    expect(result.memory).toBeNull();
    expect(evaluateHardwareTiers(null).every((t) => t.level === "unknown")).toBe(
      true
    );
  });
});
