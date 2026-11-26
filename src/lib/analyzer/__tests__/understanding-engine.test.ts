import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HfRawBundle } from "../hf-client";
import { analyzeHardware } from "../hardware-engine";
import { analyzeLicense } from "../license-engine";
import { analyzeTaxonomy } from "../taxonomy-engine";
import {
  analyzeModelUnderstanding,
  extractQueryInstruction,
  parseReadmeSections,
} from "../understanding-engine";

describe("understanding-engine", () => {
  beforeEach(() => {
    delete process.env.HF_TOKEN;
    delete process.env.HUGGINGFACE_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENAI_API_KEY;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.HF_TOKEN;
    delete process.env.HUGGINGFACE_API_KEY;
    delete process.env.GEMINI_API_KEY;
    delete process.env.OPENAI_API_KEY;
  });

  it("parses README sections with verifiable heading-slug URLs and code blocks", () => {
    const md = `---
license: apache-2.0
---
# SampleModel

SampleModel is a compact vision-language transformer trained to parse invoices and charts into structured JSON.

## Usage

\`\`\`python
tools = [{"type": "function", "function": {"name": "get_total"}}]
\`\`\`

## Limitations

- Struggles on handwritten cursive notes below 150 DPI resolution.
`;
    const sections = parseReadmeSections("acme/SampleModel", md);
    expect(sections.length).toBe(3);
    expect(sections[0]?.url).toBe("https://huggingface.co/acme/SampleModel#samplemodel");
    expect(sections[1]?.codeBlocks.length).toBe(1);
    expect(sections[2]?.url).toBe("https://huggingface.co/acme/SampleModel#limitations");
  });

  it("synthesizes evidence-backed plain-English claims and reports missing docs honestly", async () => {
    const bundle: HfRawBundle = {
      metadata: {
        id: "acme/undocumented-encoder",
        author: "acme",
        pipeline_tag: "feature-extraction",
        safetensors: { total: 335_000_000 },
      },
      config: {
        architectures: ["BertModel"],
        num_hidden_layers: 24,
        hidden_size: 1024,
        num_attention_heads: 16,
        max_position_embeddings: 512,
      },
      preprocessorConfig: null,
      tokenizerConfig: null,
      poolingConfig: {
        word_embedding_dimension: 1024,
        pooling_mode_cls_token: true,
      },
      hasNormalizeModule: true,
      readme: null,
      paper: null,
    };

    const hw = analyzeHardware(bundle.metadata.id, bundle.metadata, bundle.config);
    const tax = analyzeTaxonomy(bundle.metadata.id, bundle.metadata, bundle.config, hw.parameterBillions);
    const lic = analyzeLicense(bundle.metadata);

    const u = await analyzeModelUnderstanding(bundle.metadata.id, bundle, hw, tax, lic);
    expect(u.plainSummary.length).toBeGreaterThan(20);
    expect(u.taskFit.some((t) => t.task.toLowerCase().includes("search"))).toBe(true);
    expect(u.howItWorks.points.some((p) => p.text.includes("BertModel"))).toBe(true);
    expect(u.howItWorks.points.some((p) => p.text.includes("CLS-token pooling"))).toBe(true);
    expect(
      u.howItWorks.points.every((p) =>
        p.sources.every((s) => s.url.startsWith("https://huggingface.co/acme/undocumented-encoder"))
      )
    ).toBe(true);
    expect(u.unverifiedOrMissing.some((m) => m.includes("Detailed usage notes were not published"))).toBe(true);
  });

  it("rewrites noisy benchmark/jargon README text into plain everyday English without leaking internal filenames", async () => {
    const bundle: HfRawBundle = {
      metadata: {
        id: "acme/turbo-fine-tune",
        author: "acme",
        cardData: { license: "apache-2.0" },
        pipeline_tag: "image-text-to-text",
        tags: ["multilingual", "license:apache-2.0"],
      },
      config: null,
      preprocessorConfig: null,
      tokenizerConfig: null,
      poolingConfig: null,
      hasNormalizeModule: false,
      readme: `# Overview\n\nImportant: This is the first fine tune to exceed 730 "arc-c" ("735": 144 pts higher than Qwen 3.8 27B) AND 880 ARC-E (The OpenAI, Claude and Gemini "zone of intelligence") in 8 bit and over 718 arc-c in 4 bit. This version is called TURBO because it drastically reduces thinking tokens (by 1/2 to as high as 1/10), yet maintains output detail and quality.\n\n- Increase the general model intelligence and problem solving abilities.\n- Reduce thinking block size from 1/2 to as low as 1/10 the size [median reduction: 2/3 roughly].\n\nThis model supports Multilingual (16 languages).\n`,
      paper: null,
    };

    const hw = analyzeHardware(bundle.metadata.id, bundle.metadata, bundle.config);
    const tax = analyzeTaxonomy(bundle.metadata.id, bundle.metadata, bundle.config, hw.parameterBillions);
    const lic = analyzeLicense(bundle.metadata);

    const u = await analyzeModelUnderstanding(bundle.metadata.id, bundle, hw, tax, lic);
    const joinedText = [
      u.plainSummary,
      ...u.taskFit.map((t) => `${t.task} ${t.detail}`),
      ...u.whyItsUseful.map((p) => p.text),
      ...u.unverifiedOrMissing,
    ].join("\n");

    expect(joinedText).not.toMatch(/arc-c|arc-e|thinking block|8 bit|config\.json|attention geometry/i);
    expect(u.plainSummary).toContain("less internal processing");
    expect(u.whyItsUseful.some((p) => p.text.includes("commercial projects"))).toBe(true);
    expect(u.whyItsUseful.some((p) => p.text.includes("tests that measure reasoning"))).toBe(true);
  });

  it("calls router.huggingface.co with gemma-4-31B-it, falls back on 429, and drops ungrounded points", async () => {
    process.env.HF_TOKEN = "hf_test_token";

    const fetchMock = vi
      .fn()
      // 1st call: gemma-4-31B-it rate-limited (429)
      .mockResolvedValueOnce(new Response("rate limited", { status: 429 }))
      // 2nd call: fallback openai/gpt-oss-120b succeeds with 1 grounded + 1 bogus sourceId
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    plainSummary:
                      "This model helps you draft text, answer everyday questions, and understand images in one chat.",
                    taskFit: [
                      {
                        task: "Writing & Q&A",
                        detail: "Good for drafting emails, summaries, and answering questions.",
                        sourceIds: ["S1"],
                      },
                      {
                        task: "Fake Hallucination",
                        detail: "Should be stripped because S999 does not exist.",
                        sourceIds: ["S999"],
                      },
                    ],
                    whyItsUseful: [
                      {
                        text: "Can read long documents in a single prompt.",
                        sourceIds: ["S1"],
                      },
                    ],
                    whatYouCanBuildPoints: [
                      {
                        text: "Build a helpful document assistant.",
                        sourceIds: ["S1"],
                      },
                    ],
                    limitationsPoints: [],
                    unverifiedOrMissing: ["No formal benchmarks published."],
                  }),
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      );

    vi.stubGlobal("fetch", fetchMock);

    const bundle: HfRawBundle = {
      metadata: {
        id: "acme/plain-model",
        sha: "abc123",
        author: "acme",
        pipeline_tag: "image-text-to-text",
        safetensors: { total: 4_000_000_000 },
      },
      config: {
        architectures: ["TestForConditionalGeneration"],
        max_position_embeddings: 131_072,
        vision_config: { hidden_size: 1024 },
      },
      preprocessorConfig: null,
      tokenizerConfig: null,
      poolingConfig: null,
      hasNormalizeModule: false,
      readme: "# PlainModel\n\nPlainModel helps answer questions about text and screenshots.",
      paper: null,
    };

    const hw = analyzeHardware(bundle.metadata.id, bundle.metadata, bundle.config);
    const tax = analyzeTaxonomy(bundle.metadata.id, bundle.metadata, bundle.config, hw.parameterBillions);
    const lic = analyzeLicense(bundle.metadata);

    const u = await analyzeModelUnderstanding(bundle.metadata.id, bundle, hw, tax, lic);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://router.huggingface.co/v1/chat/completions");
    expect(u.generatedBy).toBe("hf-router-ai");
    expect(u.generatorModel).toBe("openai/gpt-oss-120b");
    expect(u.taskFit).toHaveLength(1);
    expect(u.taskFit[0]?.task).toBe("Writing & Q&A");
  });

  it("skips external AI fetch completely when skipAi is true for instant page loads", async () => {
    process.env.GEMINI_API_KEY = "test_key_should_not_be_called";
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);

    const bundle: HfRawBundle = {
      metadata: {
        id: "acme/fast-load",
        author: "acme",
        pipeline_tag: "text-generation",
      },
      config: { architectures: ["LlamaForCausalLM"], max_position_embeddings: 8192 },
      preprocessorConfig: null,
      tokenizerConfig: null,
      poolingConfig: null,
      hasNormalizeModule: false,
      readme: "# FastModel\n\nHelps write emails and answer questions.",
      paper: null,
    };

    const hw = analyzeHardware(bundle.metadata.id, bundle.metadata, bundle.config);
    const tax = analyzeTaxonomy(bundle.metadata.id, bundle.metadata, bundle.config, hw.parameterBillions);
    const lic = analyzeLicense(bundle.metadata);

    const u = await analyzeModelUnderstanding(bundle.metadata.id, bundle, hw, tax, lic, {
      skipAi: true,
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(u.generatedBy).toBe("primary-source-synthesis");
  });

  it("extracts documented query instructions from README markdown tables", () => {
    const md = `| Model | Instruction |\n| --- | --- |\n| BAAI/bge-large-en-v1.5 | \`Represent this sentence for searching relevant passages: \` |`;
    expect(extractQueryInstruction(md)).toBe(
      "Represent this sentence for searching relevant passages:"
    );
  });
});
