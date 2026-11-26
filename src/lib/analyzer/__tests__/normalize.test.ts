import { describe, expect, it } from "vitest";
import { normalizeModelInput } from "../normalize";
import { AnalyzerError } from "../types";

describe("normalizeModelInput", () => {
  it("accepts standard owner/model repo IDs", () => {
    expect(normalizeModelInput("Qwen/Qwen3.5-0.8B")).toBe("Qwen/Qwen3.5-0.8B");
    expect(normalizeModelInput("  meta-llama/Llama-3.1-8B-Instruct  ")).toBe(
      "meta-llama/Llama-3.1-8B-Instruct"
    );
    expect(normalizeModelInput("BAAI/bge-large-en-v1.5")).toBe(
      "BAAI/bge-large-en-v1.5"
    );
  });

  it("accepts root-level model IDs without an organization prefix", () => {
    expect(normalizeModelInput("gpt2")).toBe("gpt2");
    expect(normalizeModelInput("bert-base-uncased/")).toBe("bert-base-uncased");
  });

  it("normalizes full Hugging Face Hub URLs and strips subpaths", () => {
    expect(
      normalizeModelInput(
        "https://huggingface.co/meta-llama/Llama-3.1-8B-Instruct/tree/main"
      )
    ).toBe("meta-llama/Llama-3.1-8B-Instruct");

    expect(
      normalizeModelInput(
        "https://huggingface.co/mistralai/Mistral-7B-Instruct-v0.3/blob/main/config.json?download=true#top"
      )
    ).toBe("mistralai/Mistral-7B-Instruct-v0.3");

    expect(
      normalizeModelInput("https://hf.co/openai/whisper-large-v3/")
    ).toBe("openai/whisper-large-v3");

    expect(
      normalizeModelInput("huggingface.co/models/Qwen/Qwen3.5-0.8B")
    ).toBe("Qwen/Qwen3.5-0.8B");
  });

  it("rejects empty inputs, non-HF hosts, dataset/space URLs, and invalid characters", () => {
    expect(() => normalizeModelInput("")).toThrow(AnalyzerError);
    expect(() => normalizeModelInput("   ")).toThrow(AnalyzerError);
    expect(() => normalizeModelInput("https://github.com/org/repo")).toThrow(
      AnalyzerError
    );
    expect(() =>
      normalizeModelInput("https://huggingface.co/datasets/squad")
    ).toThrow(AnalyzerError);
    expect(() =>
      normalizeModelInput("https://huggingface.co/spaces/gradio/demo")
    ).toThrow(AnalyzerError);
    expect(() => normalizeModelInput("../etc/passwd")).toThrow(AnalyzerError);
    expect(() => normalizeModelInput("bad repo/with spaces")).toThrow(
      AnalyzerError
    );
  });
});
