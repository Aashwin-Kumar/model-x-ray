import { describe, expect, it } from "vitest";
import {
  evaluateAdvisorCandidates,
  getCanonicalModelKey,
  getHeadroomStatus,
  type DeploymentTarget,
} from "../advisor-engine";
import { analyzeHardware } from "@/lib/analyzer/hardware-engine";
import { evaluateCustomHardware } from "@/lib/analyzer/hardware-advisor";
import { extractHostedInference } from "@/lib/analyzer/hf-client";
import { analyzeLicense } from "@/lib/analyzer/license-engine";
import { parseReadme } from "@/lib/analyzer/readme-parser";
import { analyzeTaxonomy } from "@/lib/analyzer/taxonomy-engine";
import type { HfModelApiResponse, ModelXRayReport } from "@/lib/analyzer/types";

function makeMinimalReport(meta: HfModelApiResponse): ModelXRayReport {
  const hardware = analyzeHardware(meta.id, meta, null);
  const license = analyzeLicense(meta);
  const taxonomy = analyzeTaxonomy(meta.id, meta, null, hardware.parameterBillions);
  const hostedInference = extractHostedInference(meta);
  return {
    repoId: meta.id,
    hubUrl: `https://huggingface.co/${meta.id}`,
    author: meta.author ?? meta.id.split("/")[0]!,
    modelName: meta.id.split("/")[1] ?? meta.id,
    downloads: meta.downloads ?? 0,
    downloadsAllTime: null,
    likes: meta.likes ?? 0,
    trendingScore: null,
    createdAt: meta.createdAt ?? null,
    lastModified: null,
    libraryName: meta.library_name ?? "transformers",
    gated: false,
    tags: meta.tags ?? [],
    hostedInference,
    hardware,
    license,
    taxonomy,
    readme: parseReadme(null),
    understanding: {
      generatedBy: "primary-source-synthesis",
      plainSummary: "",
      taskFit: [],
      whyItsUseful: [],
      whatItDoes: { summary: "", points: [], sources: [] },
      howItWorks: { summary: "", points: [], sources: [] },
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
}

const POOL: readonly HfModelApiResponse[] = [
  {
    id: "openai/gpt-oss-20b",
    author: "openai",
    pipeline_tag: "text-generation",
    tags: ["conversational", "instruct", "safetensors", "mxfp4"],
    downloads: 3_200_000,
    likes: 4500,
    safetensors: {
      total: 20_910_000_000,
      parameters: { BF16: 20_910_000_000 },
    },
    cardData: { license: "apache-2.0" },
    createdAt: "2025-08-05T00:00:00.000Z",
  },
  {
    id: "Qwen/Qwen3-14B",
    author: "Qwen",
    pipeline_tag: "text-generation",
    tags: ["conversational", "instruct", "safetensors"],
    downloads: 3_800_000,
    likes: 4100,
    safetensors: {
      total: 14_770_000_000,
      parameters: { BF16: 14_770_000_000 },
    },
    cardData: { license: "apache-2.0" },
    createdAt: "2025-05-01T00:00:00.000Z",
  },
  {
    id: "Qwen/Qwen2.5-14B-Instruct",
    author: "Qwen",
    pipeline_tag: "text-generation",
    tags: ["conversational", "instruct", "safetensors"],
    downloads: 5_100_000,
    likes: 4900,
    safetensors: {
      total: 14_770_000_000,
      parameters: { BF16: 14_770_000_000 },
    },
    cardData: { license: "apache-2.0" },
    createdAt: "2024-09-18T00:00:00.000Z",
  },
  {
    id: "microsoft/phi-4",
    author: "microsoft",
    pipeline_tag: "text-generation",
    tags: ["conversational", "instruct", "safetensors"],
    downloads: 4_500_000,
    likes: 4200,
    safetensors: {
      total: 14_660_000_000,
      parameters: { BF16: 14_660_000_000 },
    },
    cardData: { license: "mit" },
    createdAt: "2024-12-12T00:00:00.000Z",
  },
];

describe("Advisor SSOT Refactor Invariants", () => {
  it("1. MoE vs. Dense Speed: gpt-oss-20b (20.91B total / 3.6B active) uses MORE RAM than 14.7B dense AND decodes >= 2.5x faster at 76 GB/s CPU", () => {
    const gptOssReport = makeMinimalReport(POOL[0]!);
    const qwen14Report = makeMinimalReport(POOL[1]!);

    expect(gptOssReport.hardware.isMoE).toBe(true);
    expect(gptOssReport.hardware.activeParameterBillions).toBe(3.6);
    expect(qwen14Report.hardware.isMoE).toBe(false);

    const cpuSpec = {
      platformId: "standard-pc" as const,
      primaryMemoryGb: 16,
      bandwidthGbPerSec: 76,
      headlessLinux: true,
    };

    const gptOssEval = evaluateCustomHardware(gptOssReport, cpuSpec);
    const qwen14Eval = evaluateCustomHardware(qwen14Report, cpuSpec);

    expect(gptOssEval.requiredMemoryGb).not.toBeNull();
    expect(qwen14Eval.requiredMemoryGb).not.toBeNull();
    expect(gptOssEval.requiredMemoryGb!).toBeGreaterThan(qwen14Eval.requiredMemoryGb!);

    expect(gptOssEval.estimatedTokPerSec).not.toBeNull();
    expect(qwen14Eval.estimatedTokPerSec).not.toBeNull();
    expect(gptOssEval.estimatedTokPerSec!).toBeGreaterThanOrEqual(
      qwen14Eval.estimatedTokPerSec! * 2.5
    );
  });

  it("2. Cloud Copy Isolation: private_cloud & edge_headless NEVER emit 'IDE', 'browser', or 'heavy apps' across all memory tiers", () => {
    const cloudTargets: readonly DeploymentTarget[] = ["private_cloud", "edge_headless"];
    const scenarios = [
      { freeGiB: 6.0, totalGiB: 15.0 },
      { freeGiB: 2.0, totalGiB: 15.0 },
      { freeGiB: 0.8, totalGiB: 15.0 },
      { freeGiB: 1.2, totalGiB: 8.0 },
    ];

    for (const target of cloudTargets) {
      for (const s of scenarios) {
        const copy = getHeadroomStatus(s.freeGiB, s.totalGiB, target);
        expect(copy).not.toMatch(/\b(IDE|browser|heavy apps)\b/i);
      }
    }

    // Verify exact cloud tiers
    expect(getHeadroomStatus(5.0, 15.0, "private_cloud")).toBe(
      "Healthy headroom (API server + 4K–8K ctx)"
    );
    expect(getHeadroomStatus(2.0, 15.0, "private_cloud")).toBe(
      "Moderate headroom (limit concurrent requests)"
    );
    expect(getHeadroomStatus(0.8, 15.0, "private_cloud")).toBe(
      "Tight fit: single-request only (OOM risk under concurrency)"
    );

    // Verify unified canonical desktop tiers (>= 4.0 GiB Comfortable, 2.0–4.0 GiB Tight, < 2.0 GiB Swap / OOM Risk)
    expect(getHeadroomStatus(5.0, 15.0, "local_desktop")).toBe(
      "Comfortable (multitasking safe)"
    );
    expect(getHeadroomStatus(2.5, 15.0, "local_desktop")).toBe(
      "Tight (close heavy apps)"
    );
    expect(getHeadroomStatus(1.0, 15.0, "local_desktop")).toBe(
      "Swap / OOM Risk"
    );
  });

  it("3. Format Consistency: gpt-oss-20b renders 'Native MXFP4'; dense Q4 models on CPU render 'GGUF (Q4_K_M)' with zero 'Q4 (Quantized)' fallbacks", () => {
    const res = evaluateAdvisorCandidates(POOL, {
      task: "chat",
      deploymentMode: "private-cloud",
      computeMode: "cpu-only",
      ramGb: 16,
      dataSensitivity: "internal",
      priority: "quality",
    });

    expect(res.recommendations.length).toBeGreaterThanOrEqual(2);

    for (const rec of res.recommendations) {
      expect(rec.evaluatedFormat.precisionLabel).not.toBe("Q4 (Quantized)");
      expect(rec.evaluatedFormat.precisionLabel).not.toBe("GGUF (Q4 Quantized)");
      expect(rec.plainEnglish.headroomLabel ?? "").not.toMatch(
        /\b(IDE|browser|heavy apps)\b/i
      );
      for (const loss of rec.tradeoffs.losses) {
        expect(loss).not.toMatch(/\b(IDE|browser|heavy apps)\b/i);
      }
    }

    const gptOss = res.recommendations.find((r) => r.repoId === "openai/gpt-oss-20b");
    expect(gptOss).toBeDefined();
    expect(gptOss!.evaluatedFormat.precisionLabel).toBe("Native MXFP4");
    expect(gptOss!.evaluatedFormat.weightFormat).toBe("Native MXFP4");
    expect(gptOss!.evaluatedFormat.requiresQuantization).toBe(false);

    const qwen3 = res.recommendations.find((r) => r.repoId === "Qwen/Qwen3-14B");
    expect(qwen3).toBeDefined();
    expect(qwen3!.evaluatedFormat.precisionLabel).toBe("GGUF (Q4_K_M)");
    expect(qwen3!.evaluatedFormat.weightFormat).toBe("GGUF (Q4_K_M)");
  });

  it("4. Ranking & Freshness: under Private Cloud + CPU (16 GB) + Max Quality, Qwen3-14B strictly outranks Qwen2.5-14B-Instruct and <1.5 GiB free carries concurrencyWarning", () => {
    const res = evaluateAdvisorCandidates(POOL, {
      task: "chat",
      deploymentMode: "private-cloud",
      computeMode: "cpu-only",
      ramGb: 16,
      dataSensitivity: "internal",
      priority: "quality",
    });

    const ids = res.recommendations.map((r) => r.repoId);
    const qwen3Idx = ids.indexOf("Qwen/Qwen3-14B");
    const qwen25Idx = ids.indexOf("Qwen/Qwen2.5-14B-Instruct");

    expect(qwen3Idx).toBeGreaterThanOrEqual(0);
    // Qwen3-14B must either rank #1 or strictly ahead of Qwen2.5-14B-Instruct (or displace it from top 3)
    expect(qwen3Idx).toBe(0);
    if (qwen25Idx !== -1) {
      expect(qwen3Idx).toBeLessThan(qwen25Idx);
    }

    // Any recommendation with < 1.5 GiB free on Private Cloud MUST carry concurrencyWarning
    for (const rec of res.recommendations) {
      if (
        rec.requiredMemoryGb !== null &&
        rec.usableMemoryGb !== null &&
        rec.usableMemoryGb - rec.requiredMemoryGb < 1.5
      ) {
        expect(rec.concurrencyWarning).toBeTruthy();
        expect(rec.concurrencyWarning).toMatch(/OOM risk|concurrency/i);
      }
    }
  });

  it("5. Sibling Deduplication & Comparative Copy: Qwen3-4B and Qwen3-4B-GGUF never duplicate, and #2/#3 contrast directly against #1", () => {
    expect(getCanonicalModelKey("Qwen/Qwen3-4B")).toBe("qwen3-4b");
    expect(getCanonicalModelKey("Qwen/Qwen3-4B-GGUF")).toBe("qwen3-4b");
    expect(getCanonicalModelKey("mlx-community/Qwen3-4B-4bit")).toBe("qwen3-4b");

    const siblingPool: readonly HfModelApiResponse[] = [
      {
        id: "Qwen/Qwen3-4B",
        author: "Qwen",
        pipeline_tag: "text-generation",
        tags: ["conversational", "instruct", "safetensors"],
        downloads: 3_100_000,
        likes: 3200,
        safetensors: { total: 4_020_000_000, parameters: { BF16: 4_020_000_000 } },
        cardData: { license: "apache-2.0" },
        createdAt: "2025-05-01T00:00:00.000Z",
      },
      {
        id: "Qwen/Qwen3-4B-GGUF",
        author: "Qwen",
        pipeline_tag: "text-generation",
        tags: ["conversational", "instruct", "gguf"],
        downloads: 880_000,
        likes: 900,
        safetensors: { total: 4_000_000_000 },
        cardData: { license: "apache-2.0" },
        createdAt: "2025-05-02T00:00:00.000Z",
      },
      {
        id: "mistralai/Mistral-7B-Instruct-v0.3",
        author: "mistralai",
        pipeline_tag: "text-generation",
        tags: ["conversational", "instruct", "safetensors"],
        downloads: 2_400_000,
        likes: 2600,
        safetensors: { total: 7_250_000_000, parameters: { BF16: 7_250_000_000 } },
        cardData: { license: "apache-2.0" },
        createdAt: "2024-11-01T00:00:00.000Z",
      },
    ];

    const res = evaluateAdvisorCandidates(siblingPool, {
      task: "chat",
      deploymentMode: "local-offline",
      computeMode: "cpu-only",
      ramGb: 16,
      dataSensitivity: "internal",
      priority: "balanced",
    });

    const canonicalKeys = res.recommendations.map((r) =>
      getCanonicalModelKey(r.repoId)
    );
    expect(new Set(canonicalKeys).size).toBe(canonicalKeys.length);
    expect(res.recommendations.length).toBe(2);

    // #2 must contrast against #1 instead of repeating the same template
    const first = res.recommendations[0]!;
    const second = res.recommendations[1]!;
    expect(second.whySelected).not.toBe(first.whySelected);
    expect(second.whySelected).toContain(first.modelName);
  });
});
