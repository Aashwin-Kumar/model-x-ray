import { describe, expect, it } from "vitest";
import { cleanMarkdownInline, parseReadme } from "../readme-parser";

const SAMPLE_README = `---
license: apache-2.0
pipeline_tag: text-generation
---

# Example-7B-Instruct

[![License](https://img.shields.io/badge/license-Apache-blue.svg)](https://apache.org)
<div align="center"><img src="banner.png" alt="banner" /></div>

Example-7B-Instruct is an **open-weight** instruction-tuned language model designed for [local RAG](https://example.com) and fast code assistance.

## Usage

\`\`\`python
prompt = tokenizer.apply_chat_template(messages, tokenize=False)
# <|im_start|>user
\`\`\`

## Limitations and Bias

- May hallucinate facts on niche post-cutoff events without retrieval grounding.
- Not evaluated for high-stakes medical, legal, or financial decision-making.

## Citation

\`\`\`bibtex
@misc{example2026}
\`\`\`
`;

describe("readme-parser", () => {
  it("strips badges, HTML tags, and markdown formatting cleanly", () => {
    const cleaned = cleanMarkdownInline(
      "[![badge](img.svg)](url) <b>Hello</b> [world](https://example.com) with `code`."
    );
    expect(cleaned).toBe("Hello world with code.");
  });

  it("extracts overview, limitations, and prompt template hints deterministically", () => {
    const parsed = parseReadme(SAMPLE_README);

    expect(parsed.hasModelCard).toBe(true);
    expect(parsed.overview).toBe(
      "Example-7B-Instruct is an open-weight instruction-tuned language model designed for local RAG and fast code assistance."
    );
    expect(parsed.limitations).toHaveLength(2);
    expect(parsed.limitations[0]).toContain("hallucinate facts");
    expect(parsed.limitations[1]).toContain("medical, legal");
    expect(parsed.promptTemplateHints.some((h) => h.includes("ChatML"))).toBe(true);
    expect(
      parsed.promptTemplateHints.some((h) => h.includes("apply_chat_template"))
    ).toBe(true);
  });

  it("skips HTML entity link bars like Hugging Face | ModelScope and extracts real overview", () => {
    const navBarReadme = `
# Ling-3.2-air

<p align="center">
  🤗 <a href="https://huggingface.co/inclusionAI/Ling-3.2-air">Hugging Face</a> &nbsp;&nbsp; | &nbsp;&nbsp; 🤖 <a href="https://modelscope.cn">ModelScope</a>
</p>

Ling-3.2-air is a large sparse Mixture-of-Experts language model designed for efficient reasoning and long-context understanding.
`;
    const parsed = parseReadme(navBarReadme);
    expect(parsed.overview).toBe(
      "Ling-3.2-air is a large sparse Mixture-of-Experts language model designed for efficient reasoning and long-context understanding."
    );
  });

  it("extracts measured benchmark scores from README markdown tables without fabricating data", () => {
    const tableReadme = `
# Eval Model

Eval Model is a general-purpose instruction-tuned assistant built for fast local tasks.

| Benchmark | Score |
| --- | --- |
| MMLU | 74.2 |
| GSM8K | 82.5% |
| HumanEval | 68.9 |
`;
    const parsed = parseReadme(tableReadme);
    expect(parsed.benchmarks).toHaveLength(3);
    expect(parsed.benchmarks[0]).toEqual({
      benchmark: "MMLU",
      metric: "Score",
      score: "74.2",
      source: "Model Card README",
    });
    expect(parsed.benchmarks[1]?.score).toBe("82.5%");
  });

  it("handles missing or empty README gracefully", () => {
    const empty = parseReadme(null);
    expect(empty.hasModelCard).toBe(false);
    expect(empty.overview).toBeNull();
    expect(empty.limitations).toEqual([]);
  });
});
