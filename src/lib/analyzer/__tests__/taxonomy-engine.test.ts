import { describe, expect, it } from "vitest";
import { analyzeTaxonomy, extractContextWindow } from "../taxonomy-engine";

describe("taxonomy-engine", () => {
  it("extracts context window and calculates approximate word count", () => {
    const ctx = extractContextWindow({ max_position_embeddings: 32768 });
    expect(ctx).toEqual({
      tokens: 32768,
      approxWords: 24576,
      sourceField: "max_position_embeddings",
    });

    const nestedCtx = extractContextWindow({
      text_config: { max_position_embeddings: 131072 },
    });
    expect(nestedCtx?.tokens).toBe(131072);
    expect(nestedCtx?.sourceField).toBe("text_config.max_position_embeddings");
  });

  it("warns when a generative LLM is a Base model rather than Instruct", () => {
    const result = analyzeTaxonomy(
      "meta-llama/Llama-3.1-8B",
      { id: "meta-llama/Llama-3.1-8B", pipeline_tag: "text-generation", tags: ["llama"] },
      { max_position_embeddings: 131072 },
      8
    );

    expect(result.tuningStatus).toBe("base");
    expect(result.baseModelWarning).toContain("Base Model Alert");
  });

  it("identifies Instruct models and size-aware use cases", () => {
    const tiny = analyzeTaxonomy(
      "Qwen/Qwen2.5-0.5B-Instruct",
      {
        id: "Qwen/Qwen2.5-0.5B-Instruct",
        pipeline_tag: "text-generation",
        tags: ["conversational"],
      },
      { max_position_embeddings: 32768 },
      0.5
    );
    expect(tiny.tuningStatus).toBe("instruct");
    expect(tiny.baseModelWarning).toBeNull();
    expect(tiny.idealUseCases.some((u) => u.includes("JSON"))).toBe(true);
    expect(tiny.caveats.some((c) => c.includes("Small Parameter Budget"))).toBe(true);
  });

  it("infers text-generation from ForCausalLM architecture when pipeline_tag is missing", () => {
    const inferred = analyzeTaxonomy(
      "inclusionAI/Ling-3.2-air",
      { id: "inclusionAI/Ling-3.2-air" },
      { architectures: ["BailingMoeForCausalLM"], max_position_embeddings: 262144 },
      128
    );
    expect(inferred.pipelineTag).toBe("text-generation");
    expect(inferred.taskLabel).toBe("Text Generation (LLM)");
  });

  it("marks non-generative models like ASR/embeddings as not-applicable for Base-vs-Instruct", () => {
    const whisper = analyzeTaxonomy(
      "openai/whisper-large-v3",
      { id: "openai/whisper-large-v3", pipeline_tag: "automatic-speech-recognition" },
      null,
      1.55
    );
    expect(whisper.tuningStatus).toBe("not-applicable");
    expect(whisper.baseModelWarning).toBeNull();
    expect(whisper.taskLabel).toContain("Speech-to-Text");
  });
});
