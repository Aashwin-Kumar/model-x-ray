import { describe, expect, it } from "vitest";
import { rankCandidatesForHardware } from "../smart-alternatives";
import type { HfModelApiResponse } from "../types";

describe("smart-alternatives (rankCandidatesForHardware)", () => {
  const mixedCandidates: HfModelApiResponse[] = [
    // Legacy CI artifact — MUST BE REJECTED
    {
      id: "openai-community/gpt2",
      author: "openai-community",
      pipeline_tag: "text-generation",
      downloads: 40_000_000,
      likes: 2500,
      safetensors: { total: 124_000_000 },
      createdAt: "2019-02-14T00:00:00.000Z",
    },
    // Raw Base model when user wanted Instruct — MUST BE REJECTED
    {
      id: "Qwen/Qwen2.5-7B",
      author: "Qwen",
      pipeline_tag: "text-generation",
      downloads: 1_500_000,
      likes: 600,
      safetensors: { total: 7_615_000_000 },
      createdAt: "2024-09-18T00:00:00.000Z",
    },
    // LoRA adapter without standalone weights — MUST BE REJECTED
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
    // Oversized 14B model (~9.2 GB Q4 > 8 GB usable RAM) — MUST BE REJECTED
    {
      id: "Qwen/Qwen2.5-14B-Instruct",
      author: "Qwen",
      pipeline_tag: "text-generation",
      tags: ["conversational", "instruct", "safetensors"],
      library_name: "transformers",
      downloads: 2_000_000,
      likes: 1100,
      safetensors: { total: 14_770_000_000 },
      cardData: { license: "apache-2.0" },
      createdAt: "2024-09-18T00:00:00.000Z",
    },
    // Tiny 0.5B safetensors model
    {
      id: "other-lab/Tiny-0.5B-Instruct",
      author: "other-lab",
      pipeline_tag: "text-generation",
      tags: ["conversational", "instruct", "safetensors"],
      library_name: "transformers",
      downloads: 100_000,
      likes: 80,
      safetensors: { total: 500_000_000 },
      cardData: { license: "apache-2.0" },
      createdAt: "2025-01-10T00:00:00.000Z",
    },
    // Sweet-spot official family sibling (3B Instruct safetensors)
    {
      id: "Qwen/Qwen2.5-3B-Instruct",
      author: "Qwen",
      pipeline_tag: "text-generation",
      tags: ["conversational", "instruct", "safetensors"],
      library_name: "transformers",
      downloads: 3_200_000,
      likes: 1400,
      safetensors: { total: 3_090_000_000 },
      cardData: { license: "apache-2.0" },
      createdAt: "2025-02-01T00:00:00.000Z",
    },
    // Verified GGUF LLM for llama.cpp / ollama
    {
      id: "Qwen/Qwen2.5-3B-Instruct-GGUF",
      author: "Qwen",
      pipeline_tag: "text-generation",
      tags: ["conversational", "instruct", "gguf"],
      downloads: 1_800_000,
      likes: 900,
      safetensors: { total: 3_090_000_000 },
      cardData: { license: "apache-2.0" },
      createdAt: "2025-02-01T00:00:00.000Z",
    },
    // Whisper ASR FP16 model
    {
      id: "openai/whisper-large-v3-turbo",
      author: "openai",
      pipeline_tag: "automatic-speech-recognition",
      tags: ["whisper", "safetensors"],
      library_name: "transformers",
      downloads: 4_400_000,
      likes: 3600,
      safetensors: { total: 809_000_000 },
      cardData: { license: "mit" },
      createdAt: "2024-10-01T00:00:00.000Z",
    },
    // Non-Whisper ASR model
    {
      id: "facebook/wav2vec2-base-960h",
      author: "facebook",
      pipeline_tag: "automatic-speech-recognition",
      tags: ["safetensors"],
      library_name: "transformers",
      downloads: 1_200_000,
      likes: 450,
      safetensors: { total: 95_000_000 },
      cardData: { license: "apache-2.0" },
      createdAt: "2024-06-01T00:00:00.000Z",
    },
    // Embedding model
    {
      id: "BAAI/bge-base-en-v1.5",
      author: "BAAI",
      pipeline_tag: "feature-extraction",
      tags: ["sentence-transformers", "safetensors"],
      library_name: "sentence-transformers",
      downloads: 3_000_000,
      likes: 800,
      safetensors: { total: 109_000_000 },
      cardData: { license: "mit" },
      createdAt: "2024-08-01T00:00:00.000Z",
    },
    // Image generation model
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
    // Missing metadata candidate (no pipeline_tag, no safetensors)
    {
      id: "unknown-org/mystery-model",
      author: "unknown-org",
      downloads: 500_000,
      likes: 500,
      createdAt: "2025-01-01T00:00:00.000Z",
    },
  ];

  it("1. Text-generation model: rejects legacy gpt2, base models, LoRAs, oversized, and unrelated tasks", () => {
    const results = rankCandidatesForHardware(mixedCandidates, {
      currentRepoId: "Qwen/Qwen2.5-32B-Instruct",
      currentAuthor: "Qwen",
      pipelineTag: "text-generation",
      workloadFamily: "llm",
      backend: "transformers",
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
    expect(ids).not.toContain("openai/whisper-large-v3-turbo");
    expect(ids).not.toContain("BAAI/bge-base-en-v1.5");
    expect(ids).not.toContain("stabilityai/sdxl-turbo");

    expect(results[0]?.repoId).toBe("Qwen/Qwen2.5-3B-Instruct");
    expect(results[0]?.isTopPick).toBe(true);
    expect(results[0]?.confidenceTier).toBe("best-match");
  });

  it("2. Whisper ASR on unsupported llama.cpp backend: returns empty instead of incompatible Whisper or unrelated LLMs", () => {
    const results = rankCandidatesForHardware(mixedCandidates, {
      currentRepoId: "openai/whisper-large-v3",
      currentAuthor: "openai",
      pipelineTag: "automatic-speech-recognition",
      workloadFamily: "audio",
      backend: "llama.cpp",
      tuningStatus: "not-applicable",
      specializations: [],
      hardwareSpec: {
        platformId: "standard-pc",
        primaryMemoryGb: 16,
        cpuMemoryGen: "ddr4",
      },
    });

    expect(results).toHaveLength(0);
  });

  it("3. Whisper ASR on faster-whisper backend: recommends only Whisper-compatible ASR models, never non-Whisper or LLMs", () => {
    const results = rankCandidatesForHardware(mixedCandidates, {
      currentRepoId: "openai/whisper-large-v3",
      currentAuthor: "openai",
      pipelineTag: "automatic-speech-recognition",
      workloadFamily: "audio",
      backend: "faster-whisper",
      tuningStatus: "not-applicable",
      specializations: [],
      hardwareSpec: {
        platformId: "standard-pc",
        primaryMemoryGb: 16,
        cpuMemoryGen: "ddr4",
      },
    });

    expect(results).toHaveLength(1);
    expect(results[0]?.repoId).toBe("openai/whisper-large-v3-turbo");
    expect(results[0]?.isTopPick).toBe(true);
    expect(results[0]?.confidenceTier).toBe("best-match");
  });

  it("4. Embedding model on sentence-transformers: only recommends compatible embedding models", () => {
    const results = rankCandidatesForHardware(mixedCandidates, {
      currentRepoId: "BAAI/bge-large-en-v1.5",
      currentAuthor: "BAAI",
      pipelineTag: "feature-extraction",
      workloadFamily: "embedding",
      backend: "sentence-transformers",
      tuningStatus: "not-applicable",
      specializations: [],
      hardwareSpec: {
        platformId: "standard-pc",
        primaryMemoryGb: 16,
        cpuMemoryGen: "ddr4",
      },
    });

    expect(results.map((r) => r.repoId)).toEqual(["BAAI/bge-base-en-v1.5"]);
  });

  it("5. Image-generation model: excludes LLMs/ASR/embeddings and rejects llama.cpp backend", () => {
    const onLlamaCpp = rankCandidatesForHardware(mixedCandidates, {
      currentRepoId: "black-forest-labs/FLUX.1-dev",
      currentAuthor: "black-forest-labs",
      pipelineTag: "text-to-image",
      workloadFamily: "diffusion",
      backend: "llama.cpp",
      tuningStatus: "not-applicable",
      specializations: [],
      hardwareSpec: {
        platformId: "gaming-gpu",
        primaryMemoryGb: 12,
      },
    });
    expect(onLlamaCpp).toHaveLength(0);

    const onTransformers = rankCandidatesForHardware(mixedCandidates, {
      currentRepoId: "black-forest-labs/FLUX.1-dev",
      currentAuthor: "black-forest-labs",
      pipelineTag: "text-to-image",
      workloadFamily: "diffusion",
      backend: "transformers",
      tuningStatus: "not-applicable",
      specializations: [],
      hardwareSpec: {
        platformId: "gaming-gpu",
        primaryMemoryGb: 12,
      },
    });
    expect(onTransformers.map((r) => r.repoId)).toEqual([
      "stabilityai/sdxl-turbo",
    ]);
  });

  it("6. Unsupported format: llama.cpp only recommends verified GGUF LLMs, never non-GGUF safetensors", () => {
    const results = rankCandidatesForHardware(mixedCandidates, {
      currentRepoId: "Qwen/Qwen2.5-32B-Instruct",
      currentAuthor: "Qwen",
      pipelineTag: "text-generation",
      workloadFamily: "llm",
      backend: "llama.cpp",
      tuningStatus: "instruct",
      specializations: [],
      hardwareSpec: {
        platformId: "standard-pc",
        primaryMemoryGb: 12,
        cpuMemoryGen: "ddr4",
      },
    });

    expect(results.map((r) => r.repoId)).toEqual([
      "Qwen/Qwen2.5-3B-Instruct-GGUF",
    ]);
  });

  it("7. Unsupported backend hardware (vLLM on CPU) & insufficient memory return empty", () => {
    const vllmOnCpu = rankCandidatesForHardware(mixedCandidates, {
      currentRepoId: "Qwen/Qwen2.5-32B-Instruct",
      currentAuthor: "Qwen",
      pipelineTag: "text-generation",
      workloadFamily: "llm",
      backend: "vllm",
      tuningStatus: "instruct",
      specializations: [],
      hardwareSpec: {
        platformId: "standard-pc",
        primaryMemoryGb: 16,
      },
    });
    expect(vllmOnCpu).toHaveLength(0);

    const tinyRam = rankCandidatesForHardware(mixedCandidates, {
      currentRepoId: "Qwen/Qwen2.5-32B-Instruct",
      currentAuthor: "Qwen",
      pipelineTag: "text-generation",
      workloadFamily: "llm",
      backend: "llama.cpp",
      tuningStatus: "instruct",
      specializations: [],
      hardwareSpec: {
        platformId: "standard-pc",
        primaryMemoryGb: 2,
      },
    });
    expect(tinyRam).toHaveLength(0);
  });

  it("8. Missing HF metadata (unknown pipelineTag) never guesses and returns empty", () => {
    const results = rankCandidatesForHardware(mixedCandidates, {
      currentRepoId: "unknown-org/mystery-model",
      currentAuthor: "unknown-org",
      pipelineTag: "unknown",
      tuningStatus: "not-applicable",
      specializations: [],
      hardwareSpec: {
        platformId: "standard-pc",
        primaryMemoryGb: 16,
      },
    });
    expect(results).toHaveLength(0);
  });
});
