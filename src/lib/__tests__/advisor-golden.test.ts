import { describe, expect, it } from "vitest";
import { evaluateAdvisorCandidates } from "@/lib/advisor/advisor-engine";
import { VERIFIED_ADVISOR_CATALOG } from "@/lib/advisor-catalog";
import type { HfModelApiResponse } from "@/lib/analyzer/types";

function parseBillions(display: string): number {
  const m = /([\d.]+)\s*([BM])/i.exec(display);
  if (!m) return 0;
  const val = Number.parseFloat(m[1]!);
  return m[2]!.toUpperCase() === "M" ? val / 1000 : val;
}

const GOLDEN_POOL: readonly HfModelApiResponse[] = [
  // Dedicated verified coding models across tiers
  {
    id: "Qwen/Qwen2.5-Coder-7B-Instruct",
    author: "Qwen",
    pipeline_tag: "text-generation",
    tags: ["conversational", "instruct", "code", "safetensors"],
    downloads: 2_400_000,
    likes: 2100,
    safetensors: { total: 7_600_000_000, parameters: { BF16: 7_600_000_000 } },
    cardData: { license: "apache-2.0" },
    createdAt: "2025-01-15T00:00:00.000Z",
  },
  {
    id: "Qwen/Qwen2.5-Coder-14B-Instruct",
    author: "Qwen",
    pipeline_tag: "text-generation",
    tags: ["conversational", "instruct", "code", "safetensors"],
    downloads: 1_900_000,
    likes: 1800,
    safetensors: {
      total: 14_700_000_000,
      parameters: { BF16: 14_700_000_000 },
    },
    cardData: { license: "apache-2.0" },
    createdAt: "2025-01-20T00:00:00.000Z",
  },
  {
    id: "ibm-granite/granite-3.1-8b-instruct",
    author: "ibm-granite",
    pipeline_tag: "text-generation",
    tags: ["conversational", "instruct", "code", "safetensors"],
    downloads: 1_100_000,
    likes: 900,
    safetensors: { total: 8_170_000_000, parameters: { BF16: 8_170_000_000 } },
    cardData: { license: "apache-2.0" },
    createdAt: "2025-01-10T00:00:00.000Z",
  },
  // General chat model with weak coding scope (must NEVER be recommended for coding-only!)
  {
    id: "microsoft/phi-4",
    author: "microsoft",
    pipeline_tag: "text-generation",
    tags: ["conversational", "instruct", "safetensors"],
    downloads: 4_500_000,
    likes: 4200,
    safetensors: {
      total: 14_600_000_000,
      parameters: { BF16: 14_600_000_000 },
    },
    cardData: { license: "mit" },
    createdAt: "2025-01-05T00:00:00.000Z",
  },
  // Official US/EU chat model for origin exclusion tests
  {
    id: "mistralai/Mistral-7B-Instruct-v0.3",
    author: "mistralai",
    pipeline_tag: "text-generation",
    tags: ["conversational", "instruct", "safetensors"],
    downloads: 2_800_000,
    likes: 2300,
    safetensors: { total: 7_250_000_000, parameters: { BF16: 7_250_000_000 } },
    cardData: { license: "apache-2.0" },
    createdAt: "2024-11-01T00:00:00.000Z",
  },
  // Random individual uploader with high downloads (must be blocked for internal/confidential)
  {
    id: "random-coder-dude/SuperCoder-7B-Instruct",
    author: "random-coder-dude",
    pipeline_tag: "text-generation",
    tags: ["conversational", "instruct", "code", "safetensors"],
    downloads: 3_500_000,
    likes: 3000,
    safetensors: { total: 7_000_000_000, parameters: { BF16: 7_000_000_000 } },
    cardData: { license: "apache-2.0" },
    createdAt: "2025-02-01T00:00:00.000Z",
  },
  // Official org with Custom ('other') license (must be blocked for internal/confidential)
  {
    id: "mistralai/Codestral-22B-v0.1",
    author: "mistralai",
    pipeline_tag: "text-generation",
    tags: ["conversational", "instruct", "code", "safetensors"],
    downloads: 2_200_000,
    likes: 2500,
    safetensors: {
      total: 22_200_000_000,
      parameters: { BF16: 22_200_000_000 },
    },
    cardData: { license: "other" },
    createdAt: "2024-06-01T00:00:00.000Z",
  },
  // Community GGUF quant whose baseModelOrigin is CN (Qwen)
  {
    id: "bartowski/Qwen2.5-7B-Instruct-GGUF",
    author: "bartowski",
    pipeline_tag: "text-generation",
    tags: ["conversational", "instruct", "gguf", "base_model:Qwen/Qwen2.5-7B-Instruct"],
    downloads: 900_000,
    likes: 750,
    safetensors: { total: 7_600_000_000 },
    cardData: {
      license: "apache-2.0",
      base_model: "Qwen/Qwen2.5-7B-Instruct",
    },
    createdAt: "2025-01-25T00:00:00.000Z",
  },
];

describe("MODELXRAY Advisor — Mandatory Golden Invariants", () => {
  it("curated Verified Model Pool covers all 5 tasks with official verified repos", () => {
    expect(VERIFIED_ADVISOR_CATALOG.coding.length).toBeGreaterThanOrEqual(8);
    expect(VERIFIED_ADVISOR_CATALOG.chat.length).toBeGreaterThanOrEqual(10);
    expect(VERIFIED_ADVISOR_CATALOG.embeddings.length).toBeGreaterThanOrEqual(6);
    expect(VERIFIED_ADVISOR_CATALOG.speech.length).toBeGreaterThanOrEqual(4);
    expect(VERIFIED_ADVISOR_CATALOG.image.length).toBeGreaterThanOrEqual(3);
  });

  it("Invariant 1 (Format-Math Consistency): BF16/FP16 labels MUST have weightsGb >= paramsB * 1.8, and 14B BF16 on 16GB CPU MUST display Q4", () => {
    const configs = [
      { computeMode: "cpu-only" as const, ramGb: 16, vramGb: null },
      { computeMode: "dedicated-gpu" as const, ramGb: 32, vramGb: 16 },
      { computeMode: "cloud-gpu" as const, ramGb: 64, vramGb: 80 },
    ];

    for (const cfg of configs) {
      const res = evaluateAdvisorCandidates(GOLDEN_POOL, {
        task: "chat",
        deploymentMode:
          cfg.computeMode === "cloud-gpu" ? "private-cloud" : "local-offline",
        computeMode: cfg.computeMode,
        ramGb: cfg.ramGb,
        vramGb: cfg.vramGb,
        dataSensitivity: "internal",
        priority: "quality",
      });

      for (const rec of res.recommendations) {
        const paramsB = parseBillions(rec.parameterDisplay);
        if (/bf16|fp16/i.test(rec.evaluatedFormat.precisionLabel)) {
          expect(
            rec.evaluatedFormat.weightsGb,
            `${rec.repoId} claimed ${rec.evaluatedFormat.precisionLabel} with only ${rec.evaluatedFormat.weightsGb} GB for ${paramsB}B params`
          ).toBeGreaterThanOrEqual(paramsB * 1.8);
        }
      }
    }

    // Specifically check 14.6B BF16 model (phi-4) on 16 GB CPU (~12 GB usable) -> MUST be Q4 (Quantized), NOT BF16!
    const cpu16Chat = evaluateAdvisorCandidates(GOLDEN_POOL, {
      task: "chat",
      deploymentMode: "local-offline",
      computeMode: "cpu-only",
      ramGb: 16,
      vramGb: null,
      dataSensitivity: "internal",
      priority: "quality",
    });
    const phi4 = cpu16Chat.recommendations.find(
      (r) => r.repoId === "microsoft/phi-4"
    );
    if (phi4) {
      expect(phi4.evaluatedFormat.precisionLabel).not.toMatch(/bf16|fp16/i);
      expect(phi4.evaluatedFormat.precisionLabel).toMatch(/q4/i);
      expect(phi4.evaluatedFormat.requiresQuantization).toBe(true);
    }
  });

  it("Invariant 2 (Coding + 16 GB CPU + Internal): Top pick MUST be a verified coding model, NEVER phi-4, zero Custom ('other') or unverified uploaders", () => {
    const res = evaluateAdvisorCandidates(GOLDEN_POOL, {
      task: "coding",
      deploymentMode: "local-offline",
      computeMode: "cpu-only",
      ramGb: 16,
      vramGb: null,
      dataSensitivity: "internal",
      priority: "balanced",
    });

    expect(res.recommendations.length).toBeGreaterThan(0);
    const ids = res.recommendations.map((r) => r.repoId);

    // Top pick must be a verified coding model
    expect(ids[0]).toMatch(/Qwen2\.5-Coder|granite-3\.1-8b-instruct/i);

    // NEVER recommend phi-4, random individual uploaders, or Custom ('other') licenses
    expect(ids).not.toContain("microsoft/phi-4");
    expect(ids).not.toContain("random-coder-dude/SuperCoder-7B-Instruct");
    expect(ids).not.toContain("mistralai/Codestral-22B-v0.1");

    for (const rec of res.recommendations) {
      expect(rec.origin.confidence).toBe("verified_org");
      expect(rec.licenseStatus).toBe("allowed");
      expect(rec.licenseDisplayName.toLowerCase()).not.toContain("other");
    }
  });

  it("Invariant 3 (Internal / Confidential Privacy Gate): Zero unverified origins and zero Custom ('other') licenses", () => {
    for (const sensitivity of ["internal", "confidential"] as const) {
      const res = evaluateAdvisorCandidates(GOLDEN_POOL, {
        task: "chat",
        deploymentMode: "local-offline",
        computeMode: "dedicated-gpu",
        ramGb: 32,
        vramGb: 24,
        dataSensitivity: sensitivity,
        priority: "quality",
      });

      expect(res.recommendations.length).toBeGreaterThan(0);
      for (const rec of res.recommendations) {
        expect(rec.origin.confidence).toBe("verified_org");
        expect(rec.licenseStatus).toBe("allowed");
        expect(rec.licenseDisplayName.toLowerCase()).not.toContain("other");
      }
    }
  });

  it("Invariant 4 (Origin Exclusion Gate): Excluding CN removes BOTH Qwen/* AND community quants whose baseModelOrigin is CN", () => {
    const res = evaluateAdvisorCandidates(GOLDEN_POOL, {
      task: "chat",
      deploymentMode: "local-offline",
      computeMode: "dedicated-gpu",
      ramGb: 32,
      vramGb: 24,
      dataSensitivity: "public",
      priority: "balanced",
      originFilter: "exclude-regions",
      excludedRegions: ["CN"],
    });

    const ids = res.recommendations.map((r) => r.repoId);
    expect(ids).not.toContain("Qwen/Qwen2.5-Coder-7B-Instruct");
    expect(ids).not.toContain("Qwen/Qwen2.5-Coder-14B-Instruct");
    expect(ids).not.toContain("bartowski/Qwen2.5-7B-Instruct-GGUF");
    expect(ids).toContain("mistralai/Mistral-7B-Instruct-v0.3");
  });

  it("Invariant 5 (Memory Budget Gate): Every returned recommendation's evaluatedFormat.memoryGb MUST be <= usableMemoryGb", () => {
    const res = evaluateAdvisorCandidates(GOLDEN_POOL, {
      task: "chat",
      deploymentMode: "local-offline",
      computeMode: "cpu-only",
      ramGb: 16,
      vramGb: null,
      dataSensitivity: "internal",
      priority: "quality",
    });

    expect(res.recommendations.length).toBeGreaterThan(0);
    for (const rec of res.recommendations) {
      expect(rec.usableMemoryGb).not.toBeNull();
      expect(rec.evaluatedFormat.memoryGb).toBeLessThanOrEqual(
        rec.usableMemoryGb!
      );
    }
  });
});
