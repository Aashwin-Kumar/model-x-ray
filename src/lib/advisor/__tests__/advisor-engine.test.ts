import { describe, expect, it } from "vitest";
import {
  evaluateAdvisorCandidates,
  parseNaturalLanguageNotes,
} from "../advisor-engine";
import type { HfModelApiResponse } from "@/lib/analyzer/types";

describe("ModelXray Advisor (rule-based deterministic engine)", () => {
  const pool: HfModelApiResponse[] = [
    {
      id: "Qwen/Qwen2.5-3B-Instruct-GGUF",
      author: "Qwen",
      pipeline_tag: "text-generation",
      tags: ["conversational", "instruct", "gguf"],
      downloads: 1_500_000,
      likes: 900,
      safetensors: { total: 3_090_000_000 },
      cardData: { license: "apache-2.0" },
      createdAt: "2025-01-15T00:00:00.000Z",
    },
    {
      id: "Qwen/Qwen2.5-Coder-7B-Instruct-GGUF",
      author: "Qwen",
      pipeline_tag: "text-generation",
      tags: ["conversational", "instruct", "code", "gguf"],
      downloads: 900_000,
      likes: 700,
      safetensors: { total: 7_600_000_000 },
      cardData: { license: "apache-2.0" },
      createdAt: "2025-01-20T00:00:00.000Z",
    },
    {
      id: "openai/whisper-large-v3-turbo",
      author: "openai",
      pipeline_tag: "automatic-speech-recognition",
      tags: ["whisper", "safetensors"],
      library_name: "transformers",
      downloads: 4_000_000,
      likes: 3500,
      safetensors: { total: 809_000_000 },
      cardData: { license: "mit" },
      createdAt: "2024-10-01T00:00:00.000Z",
    },
    {
      id: "BAAI/bge-base-en-v1.5",
      author: "BAAI",
      pipeline_tag: "feature-extraction",
      tags: ["sentence-transformers", "safetensors"],
      library_name: "sentence-transformers",
      downloads: 2_800_000,
      likes: 850,
      safetensors: { total: 109_000_000 },
      cardData: { license: "mit" },
      createdAt: "2024-08-01T00:00:00.000Z",
    },
    {
      id: "stabilityai/sdxl-turbo",
      author: "stabilityai",
      pipeline_tag: "text-to-image",
      tags: ["diffusers", "safetensors"],
      library_name: "diffusers",
      downloads: 2_500_000,
      likes: 2100,
      safetensors: { total: 2_600_000_000 },
      cardData: { license: "apache-2.0" },
      createdAt: "2024-09-01T00:00:00.000Z",
    },
  ];

  it("blocks confidential data on public hosted APIs with a clear privacy reason", () => {
    const res = evaluateAdvisorCandidates(pool, {
      task: "chat",
      deploymentMode: "hosted-api",
      computeMode: "cpu-only",
      ramGb: 16,
      dataSensitivity: "confidential",
      priority: "balanced",
    });

    expect(res.recommendations).toHaveLength(0);
    expect(res.emptyReason).toMatch(/confidential/i);
  });

  it("recommends local/offline GGUF chat model for CPU-only 16GB RAM with full privacy breakdown", () => {
    const res = evaluateAdvisorCandidates(pool, {
      task: "chat",
      useCase: "Internal support assistant",
      notes: "strictly offline, commercial apache license",
      deploymentMode: "local-offline",
      computeMode: "cpu-only",
      ramGb: 16,
      dataSensitivity: "confidential",
      priority: "balanced",
    });

    expect(res.recommendations.length).toBeGreaterThan(0);
    expect(res.recommendations[0]?.repoId).toBe("Qwen/Qwen2.5-3B-Instruct-GGUF");
    expect(res.recommendations[0]?.compatibleBackends).toContain("llama.cpp");
    expect(res.recommendations[0]?.privacy.localOfflineAvailability).toMatch(
      /offline/i
    );
    expect(res.recommendations[0]?.privacy.unknownOrUnverified.length).toBeGreaterThan(0);
  });

  it("strictly filters speech, embeddings, and image tasks without cross-task bleed", () => {
    const speech = evaluateAdvisorCandidates(pool, {
      task: "speech",
      deploymentMode: "local-offline",
      computeMode: "cpu-only",
      ramGb: 16,
      dataSensitivity: "internal",
      priority: "balanced",
    });
    expect(speech.recommendations.map((r) => r.repoId)).toEqual([
      "openai/whisper-large-v3-turbo",
    ]);

    const embed = evaluateAdvisorCandidates(pool, {
      task: "embeddings",
      deploymentMode: "local-offline",
      computeMode: "cpu-only",
      ramGb: 8,
      dataSensitivity: "internal",
      priority: "speed",
    });
    expect(embed.recommendations.map((r) => r.repoId)).toEqual([
      "BAAI/bge-base-en-v1.5",
    ]);

    const img = evaluateAdvisorCandidates(pool, {
      task: "image",
      deploymentMode: "local-offline",
      computeMode: "dedicated-gpu",
      ramGb: 16,
      vramGb: 12,
      dataSensitivity: "public",
      priority: "quality",
    });
    expect(img.recommendations.map((r) => r.repoId)).toEqual([
      "stabilityai/sdxl-turbo",
    ]);
  });

  it("returns empty with honest explanation when hardware RAM is insufficient", () => {
    const res = evaluateAdvisorCandidates(pool, {
      task: "coding",
      deploymentMode: "local-offline",
      computeMode: "cpu-only",
      ramGb: 2,
      dataSensitivity: "public",
      priority: "balanced",
    });
    expect(res.recommendations).toHaveLength(0);
    expect(res.emptyReason).toBeTruthy();
  });

  it("parses natural-language notes deterministically without AI", () => {
    const parsed = parseNaturalLanguageNotes(
      "SaaS app",
      "Needs to be strictly offline and fast on laptop"
    );
    expect(parsed.requireCommercialLicense).toBe(true);
    expect(parsed.forceOffline).toBe(true);
    expect(parsed.preferSmallFast).toBe(true);
  });
});
