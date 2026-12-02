import { describe, expect, it } from "vitest";
import {
  JURISDICTION_LABELS,
  resolveModelOrigin,
} from "@/lib/origin-engine";

describe("origin-engine", () => {
  it("resolves verified publishers case-insensitively with distinct CN / HK / TW ISO codes", () => {
    const fr = resolveModelOrigin("MistralAI/Mistral-7B-Instruct-v0.3");
    expect(fr.code).toBe("FR");
    expect(fr.label).toBe("France");
    expect(fr.confidence).toBe("verified_org");
    expect(fr.displayBadge).toBe("FR · France");

    const cn = resolveModelOrigin("Qwen/Qwen2.5-7B-Instruct");
    expect(cn.code).toBe("CN");
    expect(cn.displayBadge).toBe("CN · China");

    const hk = resolveModelOrigin("HKUST-NLP/deita-7b-v1.0");
    expect(hk.code).toBe("HK");
    expect(hk.displayBadge).toBe("HK · Hong Kong");

    const tw = resolveModelOrigin("TAIDE/TAIDE-LX-7B");
    expect(tw.code).toBe("TW");
    expect(tw.displayBadge).toBe("TW · Taiwan");
  });

  it("supports dual-HQ verified organizations", () => {
    const hf = resolveModelOrigin("HuggingFaceTB/SmolLM2-1.7B-Instruct");
    expect(hf.code).toBe("US");
    expect(hf.secondaryCodes).toEqual(["FR"]);
    expect(hf.displayBadge).toBe("US / FR · United States / France");
  });

  it("attaches baseModelOrigin only when verified publisher and verified base have different codes", () => {
    const crossRegion = resolveModelOrigin(
      "deepseek-ai/DeepSeek-R1-Distill-Llama-8B",
      "meta-llama/Llama-3.1-8B"
    );
    expect(crossRegion.code).toBe("CN");
    expect(crossRegion.displayBadge).toBe("CN · China");
    expect(crossRegion.baseModelOrigin).toEqual({
      code: "US",
      label: "United States",
      baseModelId: "meta-llama/Llama-3.1-8B",
    });

    const sameRegion = resolveModelOrigin(
      "nvidia/Llama-3.1-Nemotron-70B-Instruct",
      "meta-llama/Llama-3.1-70B-Instruct"
    );
    expect(sameRegion.code).toBe("US");
    expect(sameRegion.baseModelOrigin).toBeUndefined();
  });

  it("inherits base origin for community quants and fine-tunes (including array baseModelId)", () => {
    const quant = resolveModelOrigin(
      "bartowski/Qwen2.5-7B-Instruct-GGUF",
      ["Qwen/Qwen2.5-7B-Instruct", "Qwen/Qwen2.5-7B"]
    );
    expect(quant.code).toBe("UNKNOWN");
    expect(quant.entityType).toBe("community");
    expect(quant.confidence).toBe("inherited_from_base");
    expect(quant.displayBadge).toBe("Community quant · Base: CN");
    expect(quant.baseModelOrigin?.code).toBe("CN");

    const finetune = resolveModelOrigin(
      "some-community-dev/my-mistral-finetune",
      "mistralai/Mistral-7B-Instruct-v0.3"
    );
    expect(finetune.confidence).toBe("inherited_from_base");
    expect(finetune.displayBadge).toBe("Community · Base: FR");
  });

  it("returns displayBadge null for completely unverified publisher with no verified base", () => {
    const unknown = resolveModelOrigin("random-user/custom-model");
    expect(unknown.code).toBe("UNKNOWN");
    expect(unknown.label).toBe("Community · Unverified");
    expect(unknown.entityType).toBe("community");
    expect(unknown.confidence).toBe("unverified");
    expect(unknown.displayBadge).toBeNull();
  });

  it("never contains flag emojis in any jurisdiction label", () => {
    const flagEmojiRegex = /[\u{1F1E6}-\u{1F1FF}]/u;
    for (const label of Object.values(JURISDICTION_LABELS)) {
      expect(flagEmojiRegex.test(label)).toBe(false);
    }
  });
});
