import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  generateAdvisorExplanations,
  type AdvisorExplainRequest,
} from "../advisor-explainer";

const SAMPLE_REQ: AdvisorExplainRequest = {
  task: "chat",
  deploymentMode: "private-cloud",
  computeMode: "cpu-only",
  ramGb: 16,
  vramGb: null,
  dataSensitivity: "internal",
  priority: "quality",
  useCase: "Internal policy Q&A",
  candidates: [
    {
      rank: 1,
      repoId: "Qwen/Qwen3-14B",
      modelName: "Qwen3-14B",
      author: "Qwen",
      parameterDisplay: "14.77B",
      requiredMemoryGb: 10.2,
      usableMemoryGb: 15.0,
      estTokPerSec: 6,
      precisionLabel: "GGUF (Q4_K_M)",
      licenseDisplayName: "Apache 2.0",
      originLabel: "China",
      compatibleBackends: ["llama.cpp", "ollama"],
      concurrencyWarning: null,
    },
    {
      rank: 2,
      repoId: "openai/gpt-oss-20b",
      modelName: "gpt-oss-20b",
      author: "openai",
      parameterDisplay: "20.91B",
      requiredMemoryGb: 14.2,
      usableMemoryGb: 15.0,
      estTokPerSec: 25,
      precisionLabel: "Native MXFP4",
      licenseDisplayName: "Apache 2.0",
      originLabel: "United States",
      compatibleBackends: ["llama.cpp", "ollama"],
      concurrencyWarning: "Tight memory margin (0.8 GiB free) — single-request only.",
    },
  ],
};

describe("advisor-explainer (batched grounded AI overviews)", () => {
  const origEnv = { ...process.env };

  beforeEach(() => {
    delete process.env.HF_TOKEN;
    delete process.env.HUGGINGFACE_API_KEY;
    delete process.env.GEMINI_API_KEY;
  });

  afterEach(() => {
    process.env = { ...origEnv };
    vi.restoreAllMocks();
  });

  it("falls back gracefully to deterministic mode with zero network calls when no API keys are configured", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const res = await generateAdvisorExplanations(SAMPLE_REQ);

    expect(res.source).toBe("deterministic");
    expect(res.explanations).toEqual({});
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("batches all candidates into 1 HF Router call, filters ungrounded repoIds, and serves repeat requests from 24h cache", async () => {
    process.env.HF_TOKEN = "hf_test_token";

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  explanations: [
                    {
                      repoId: "Qwen/Qwen3-14B",
                      overview:
                        "Top pick for Maximum Quality: delivers strong 14.8B reasoning while leaving 4.8 GB of safe API headroom.",
                    },
                    {
                      repoId: "openai/gpt-oss-20b",
                      overview:
                        "Much faster MoE runner-up at ~25 tok/s, though 14.2 GB usage leaves tight memory for concurrent traffic.",
                    },
                    {
                      repoId: "hallucinated/Fake-Model",
                      overview: "Should be stripped because it was not in input candidates.",
                    },
                  ],
                }),
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );

    const first = await generateAdvisorExplanations(SAMPLE_REQ);
    expect(first.source).toBe("hf-router");
    expect(first.explanations["Qwen/Qwen3-14B"]).toContain("Maximum Quality");
    expect(first.explanations["openai/gpt-oss-20b"]).toContain("25 tok/s");
    expect(first.explanations["hallucinated/Fake-Model"]).toBeUndefined();
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // Verify priority context was sent in the prompt
    const callBody = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body ?? "{}")) as {
      messages?: Array<{ content?: string }>;
    };
    expect(callBody.messages?.[0]?.content).toContain("Maximum Quality");

    // Second identical request MUST hit 24h cache with 0 additional network calls
    const second = await generateAdvisorExplanations(SAMPLE_REQ);
    expect(second).toEqual(first);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
