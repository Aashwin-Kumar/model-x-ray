import { describe, expect, it } from "vitest";
import type { ModelXRayReport } from "@/lib/analyzer/types";
import { EDITORIAL_GUIDES } from "@/lib/seo/guides-data";
import {
  assessModelIndexability,
  CURATED_INDEXABLE_MODELS,
  getModelPagePath,
} from "@/lib/seo/site-config";

function createMinimalReport(
  overrides?: Partial<ModelXRayReport>
): ModelXRayReport {
  return {
    repoId: "example/test-model",
    author: "example",
    modelName: "test-model",
    hubUrl: "https://huggingface.co/example/test-model",
    analyzedAt: "2026-11-26T00:00:00.000Z",
    createdAt: null,
    lastModified: null,
    gated: false,
    downloads: 1000,
    downloadsAllTime: 5000,
    likes: 42,
    trendingScore: null,
    libraryName: "transformers",
    tags: [],
    taxonomy: {
      pipelineTag: "text-generation",
      workloadFamily: "llm",
      taskLabel: "Text Generation",
      taskCategory: "Text & Chat",
      tuningStatus: "instruct",
      baseModelWarning: null,
      quantizationFormat: null,
      specializations: [],
      architecture: "LlamaForCausalLM",
      modelType: "llama",
      baseModel: null,
      languages: ["en"],
      contextWindow: null,
      idealUseCases: [],
      caveats: [],
    },
    hardware: {
      workloadFamily: "llm",
      parameterCount: 7_000_000_000,
      parameterBillions: 7,
      parameterDisplay: "7B",
      parameterSource: "safetensors",
      isMoE: false,
      activeParameterBillions: null,
      nativePrecision: "BF16",
      embeddingDimension: null,
      memory: null,
      tiers: [],
    },
    license: {
      rawLicense: "apache-2.0",
      displayName: "Apache 2.0",
      status: "allowed",
      badgeText: "Commercial OK",
      commercialUseAllowed: true,
      summary: "Permissive licence.",
      requirements: [],
    },
    hostedInference: {
      available: false,
      status: null,
      providers: [],
    },
    benchmarks: [],
    readme: {
      overview: "Test overview",
      highlights: [],
      limitations: [],
      promptTemplateHints: [],
      benchmarks: [],
      hasModelCard: true,
    },
    understanding: {
      generatedBy: "primary-source-synthesis",
      plainSummary:
        "A 7B instruction-tuned language model for general text generation and coding.",
      taskFit: [{ task: "Chat", detail: "Handles general Q&A.", sources: [] }],
      whyItsUseful: [{ text: "Permissive Apache 2.0 licence.", sources: [] }],
      whatItDoes: { summary: "", points: [], sources: [] },
      howItWorks: { summary: "", points: [], sources: [] },
      whatYouCanBuild: { points: [], missingDocumentationNote: null },
      limitations: { points: [], missingDocumentationNote: null },
      unverifiedOrMissing: [],
      allSources: [],
    },
    alternatives: [],
    installation: [],
    ...overrides,
  };
}

describe("SEO site-config & quality gates", () => {
  it("formats model page paths cleanly", () => {
    expect(getModelPagePath("mistralai/Mistral-7B-Instruct-v0.3")).toBe(
      "/models/mistralai/Mistral-7B-Instruct-v0.3"
    );
  });

  it("marks rich model reports as indexable", () => {
    const report = createMinimalReport();
    const res = assessModelIndexability(report);
    expect(res.indexable).toBe(true);
  });

  it("marks thin/incomplete model reports as noindex", () => {
    const thinReport = createMinimalReport({
      downloads: 0,
      likes: 0,
      taxonomy: {
        pipelineTag: "unknown",
        workloadFamily: "other",
        taskLabel: "Unknown",
        taskCategory: "Other",
        tuningStatus: "not-applicable",
        baseModelWarning: null,
        quantizationFormat: null,
        specializations: [],
        architecture: null,
        modelType: null,
        baseModel: null,
        languages: [],
        contextWindow: null,
        idealUseCases: [],
        caveats: [],
      },
      hardware: {
        workloadFamily: "other",
        parameterCount: null,
        parameterBillions: null,
        parameterDisplay: "Unknown",
        parameterSource: "unknown",
        isMoE: false,
        activeParameterBillions: null,
        nativePrecision: null,
        embeddingDimension: null,
        memory: null,
        tiers: [],
      },
      license: {
        rawLicense: null,
        displayName: "Unknown",
        status: "unknown",
        badgeText: "Unknown",
        commercialUseAllowed: null,
        summary: "",
        requirements: [],
      },
      understanding: {
        generatedBy: "primary-source-synthesis",
        plainSummary: "Too short",
        taskFit: [],
        whyItsUseful: [],
        whatItDoes: { summary: "", points: [], sources: [] },
        howItWorks: { summary: "", points: [], sources: [] },
        whatYouCanBuild: { points: [], missingDocumentationNote: null },
        limitations: { points: [], missingDocumentationNote: null },
        unverifiedOrMissing: [],
        allSources: [],
      },
    });
    const res = assessModelIndexability(thinReport);
    expect(res.indexable).toBe(false);
  });

  it("has 10 unique editorial guides with primary sources", () => {
    expect(EDITORIAL_GUIDES.length).toBe(10);
    const slugs = new Set(EDITORIAL_GUIDES.map((g) => g.slug));
    expect(slugs.size).toBe(10);
    for (const guide of EDITORIAL_GUIDES) {
      expect(guide.references.length).toBeGreaterThan(0);
      expect(guide.sections.length).toBeGreaterThan(0);
    }
    expect(CURATED_INDEXABLE_MODELS.length).toBeGreaterThanOrEqual(6);
  });
});
