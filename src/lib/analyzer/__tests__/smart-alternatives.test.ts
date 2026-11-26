import { describe, expect, it } from "vitest";
import { rankCandidatesForHardware } from "../smart-alternatives";
import type { HfModelApiResponse } from "../types";

describe("smart-alternatives (rankCandidatesForHardware)", () => {
  const candidates: HfModelApiResponse[] = [
    // 1. Legacy CI artifact with huge downloads — MUST BE REJECTED
    {
      id: "openai-community/gpt2",
      author: "openai-community",
      pipeline_tag: "text-generation",
      downloads: 40_000_000,
      likes: 2500,
      safetensors: { total: 124_000_000 },
      createdAt: "2019-02-14T00:00:00.000Z",
    },
    // 2. Raw Base model when user wanted Instruct — MUST BE REJECTED
    {
      id: "Qwen/Qwen2.5-7B",
      author: "Qwen",
      pipeline_tag: "text-generation",
      downloads: 1_500_000,
      likes: 600,
      safetensors: { total: 7_615_000_000 },
      createdAt: "2024-09-18T00:00:00.000Z",
    },
    // 3. LoRA adapter without standalone weights — MUST BE REJECTED
    {
      id: "random-user/qwen-7b-lora",
      author: "random-user",
      pipeline_tag: "text-generation",
      tags: ["lora", "peft", "conversational"],
      downloads: 50_000,
      likes: 120,
      safetensors: { total: 4_000_000_000 },
      createdAt: "2025-05-01T00:00:00.000Z",
    },
    // 4. Oversized 14B model (~9.2 GB Q4 > 8 GB usable RAM) — MUST BE REJECTED
    {
      id: "Qwen/Qwen2.5-14B-Instruct",
      author: "Qwen",
      pipeline_tag: "text-generation",
      tags: ["conversational", "instruct"],
      downloads: 2_000_000,
      likes: 1100,
      safetensors: { total: 14_770_000_000 },
      cardData: { license: "apache-2.0" },
      createdAt: "2024-09-18T00:00:00.000Z",
    },
    // 5. Tiny 0.5B model — fits, but under-utilizes an 8 GB budget compared to 3B/7B
    {
      id: "other-lab/Tiny-0.5B-Instruct",
      author: "other-lab",
      pipeline_tag: "text-generation",
      tags: ["conversational", "instruct"],
      downloads: 100_000,
      likes: 80,
      safetensors: { total: 500_000_000 },
      cardData: { license: "apache-2.0" },
      createdAt: "2025-01-10T00:00:00.000Z",
    },
    // 6. Sweet-spot official family sibling (3B Instruct: ~2.1 GB, brisk ~15 tok/s on 12 GB DDR4!)
    {
      id: "Qwen/Qwen2.5-3B-Instruct",
      author: "Qwen",
      pipeline_tag: "text-generation",
      tags: ["conversational", "instruct"],
      downloads: 3_200_000,
      likes: 1400,
      safetensors: { total: 3_090_000_000 },
      cardData: { license: "apache-2.0" },
      createdAt: "2025-02-01T00:00:00.000Z",
    },
  ];

  it("rejects legacy gpt2, base models, LoRAs, and oversized models, and crowns the sweet-spot sibling as Best Match", () => {
    const results = rankCandidatesForHardware(candidates, {
      currentRepoId: "Qwen/Qwen2.5-32B-Instruct",
      currentAuthor: "Qwen",
      pipelineTag: "text-generation",
      tuningStatus: "instruct",
      specializations: [],
      hardwareSpec: {
        platformId: "standard-pc",
        primaryMemoryGb: 12,
        cpuMemoryGen: "ddr4",
      },
    });

    const ids = results.map((r) => r.repoId);
    expect(ids).not.toContain("openai-community/gpt2");
    expect(ids).not.toContain("Qwen/Qwen2.5-7B");
    expect(ids).not.toContain("random-user/qwen-7b-lora");
    expect(ids).not.toContain("Qwen/Qwen2.5-14B-Instruct");

    expect(results[0]?.repoId).toBe("Qwen/Qwen2.5-3B-Instruct");
    expect(results[0]?.isTopPick).toBe(true);
    expect(results[0]?.requiredMemoryGb).toBeLessThanOrEqual(8);
  });
});
