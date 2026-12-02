import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { HfRawBundle } from "@/lib/analyzer/hf-client";
import { clearAllServerCaches } from "@/lib/analyzer/server-cache";
import {
  AnalyzerError,
  type ModelUnderstanding,
  type ModelXRayReport,
} from "@/lib/analyzer/types";

// --- In-memory mock Postgres table for `model_snapshots` ---
const mockRows = new Map<string, Record<string, unknown>>();
const upsertPayloadLog: Array<Record<string, unknown>> = [];

const mockSupabaseClient = {
  from: vi.fn((table: string) => {
    if (table !== "model_snapshots") {
      throw new Error(`Unexpected table: ${table}`);
    }

    return {
      select: vi.fn(() => ({
        eq: vi.fn((_col: string, value: string) => ({
          maybeSingle: vi.fn(async () => ({
            data: mockRows.get(value) ?? null,
            error: null,
          })),
        })),
      })),
      upsert: vi.fn(
        async (
          record: Record<string, unknown>,
          _opts?: { onConflict?: string }
        ) => {
          upsertPayloadLog.push({ ...record });
          const id = String(record.model_id);
          const existing = mockRows.get(id) ?? {};
          // Mirrors Postgres ON CONFLICT (model_id) DO UPDATE SET <only supplied columns>
          mockRows.set(id, { ...existing, ...record });
          return { data: null, error: null };
        }
      ),
      update: vi.fn((patch: Record<string, unknown>) => ({
        eq: vi.fn(async (_col: string, value: string) => {
          const existing = mockRows.get(value);
          if (existing) {
            mockRows.set(value, { ...existing, ...patch });
          }
          return { data: null, error: null };
        }),
      })),
    };
  }),
};

vi.mock("@supabase/supabase-js", () => ({
  createClient: vi.fn(() => mockSupabaseClient),
}));

const fetchHfModelBundleMock = vi.fn();
const fetchHfAuthorAvatarMock = vi.fn();

vi.mock("@/lib/analyzer/hf-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/analyzer/hf-client")>();
  return {
    ...actual,
    fetchHfModelBundle: (...args: unknown[]) => fetchHfModelBundleMock(...args),
    fetchHfAuthorAvatar: (...args: unknown[]) => fetchHfAuthorAvatarMock(...args),
  };
});

vi.mock("@/lib/analyzer/discovery-engine", () => ({
  findRecommendedAlternatives: vi.fn(async () => []),
}));

const analyzeModelUnderstandingMock = vi.fn();

vi.mock("@/lib/analyzer/understanding-engine", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/analyzer/understanding-engine")>();
  return {
    ...actual,
    analyzeModelUnderstanding: (...args: unknown[]) =>
      analyzeModelUnderstandingMock(...args),
  };
});

import { GET as analyzeGet } from "@/app/api/analyze/route";
import { GET as understandingGet } from "@/app/api/understanding/route";
import {
  CURRENT_SCHEMA_VERSION,
  getSnapshot,
  upsertReportSnapshot,
  type ModelSnapshotRow,
} from "@/lib/snapshot-store";

const TEST_MODEL_ID = "Qwen/Qwen2.5-7B-Instruct";

function buildMockUnderstanding(
  generatedBy: ModelUnderstanding["generatedBy"] = "llm-grounded",
  plainSummary = "A versatile 7B instruction-tuned language model for chat and coding."
): ModelUnderstanding {
  return {
    generatedBy,
    generatorModel: generatedBy === "primary-source-synthesis" ? null : "gemini-2.5-flash",
    plainSummary,
    taskFit: [],
    whyItsUseful: [],
    whatItDoes: { summary: plainSummary, points: [], sources: [] },
    howItWorks: { summary: "Dense transformer.", points: [], sources: [] },
    whatYouCanBuild: { points: [], missingDocumentationNote: null },
    limitations: { points: [], missingDocumentationNote: null },
    unverifiedOrMissing: [],
    allSources: [],
  };
}

function buildMockHfBundle(modelId = TEST_MODEL_ID): HfRawBundle {
  return {
    metadata: {
      id: modelId,
      author: modelId.split("/")[0],
      downloads: 420_000,
      likes: 1_250,
      lastModified: "2026-11-01T00:00:00.000Z",
      pipeline_tag: "text-generation",
      library_name: "transformers",
      tags: ["transformers", "text-generation"],
      gated: false,
      safetensors: {
        total: 7_600_000_000,
        parameters: { BF16: 7_600_000_000 },
      },
      cardData: {
        license: "apache-2.0",
        pipeline_tag: "text-generation",
      },
    },
    config: {
      architectures: ["Qwen2ForCausalLM"],
      model_type: "qwen2",
      num_hidden_layers: 28,
      hidden_size: 3584,
      num_attention_heads: 28,
      num_key_value_heads: 4,
      max_position_embeddings: 32768,
    },
    readme: "# Qwen2.5-7B-Instruct\n\nA capable 7B instruction model.",
    preprocessorConfig: null,
    tokenizerConfig: null,
    poolingConfig: null,
    hasNormalizeModule: false,
    paper: null,
  };
}

function buildMockReport(modelId = TEST_MODEL_ID): ModelXRayReport {
  return {
    repoId: modelId,
    hubUrl: `https://huggingface.co/${modelId}`,
    author: "Qwen",
    authorAvatarUrl: null,
    modelName: "Qwen2.5-7B-Instruct",
    downloads: 420_000,
    downloadsAllTime: 2_000_000,
    likes: 1_250,
    trendingScore: null,
    createdAt: "2025-09-01T00:00:00.000Z",
    lastModified: "2026-11-01T00:00:00.000Z",
    libraryName: "transformers",
    gated: false,
    origin: {
      code: "CN",
      label: "China",
      entityType: "company",
      confidence: "verified_org",
      displayBadge: "CN · China",
    },
    tags: ["transformers", "text-generation"],
    hostedInference: { available: false, status: null, providers: [] },
    hardware: {
      workloadFamily: "llm",
      parameterCount: 7_600_000_000,
      parameterBillions: 7.6,
      activeParameterBillions: null,
      isMoE: false,
      nativePrecision: "BF16",
      embeddingDimension: null,
      parameterDisplay: "7.6B",
      parameterSource: "safetensors",
      memory: {
        fp16Gb: 16.2,
        int8Gb: 9.1,
        int4Gb: 5.4,
        kvCache4kGb: 0.6,
        runtimeOverheadGb: 1.0,
        defaultEvalPrecision: "INT4 (Q4)",
        relevantOptions: [],
      },
      tiers: [],
    },
    license: {
      rawLicense: "apache-2.0",
      displayName: "Apache 2.0",
      status: "allowed",
      badgeText: "Commercial OK",
      commercialUseAllowed: true,
      summary: "Permissive Apache 2.0 license.",
      requirements: [],
    },
    taxonomy: {
      pipelineTag: "text-generation",
      workloadFamily: "llm",
      taskLabel: "Text Generation",
      taskCategory: "Language",
      architecture: "Qwen2ForCausalLM",
      modelType: "qwen2",
      baseModel: null,
      languages: ["en"],
      tuningStatus: "instruct",
      baseModelWarning: null,
      quantizationFormat: null,
      specializations: [],
      contextWindow: { tokens: 32768, approxWords: 24576, sourceField: "max_position_embeddings" },
      idealUseCases: [],
      caveats: [],
    },
    readme: {
      overview: "A capable 7B instruction model.",
      highlights: [],
      limitations: [],
      promptTemplateHints: [],
      benchmarks: [],
      hasModelCard: true,
    },
    understanding: buildMockUnderstanding("primary-source-synthesis"),
    benchmarks: [],
    alternatives: [],
    installation: [],
    analyzedAt: new Date().toISOString(),
  };
}

function seedSnapshotRow(overrides: Partial<ModelSnapshotRow> = {}): ModelSnapshotRow {
  const nowIso = new Date().toISOString();
  const report = overrides.report_payload ?? buildMockReport(overrides.model_id ?? TEST_MODEL_ID);
  const row: ModelSnapshotRow = {
    model_id: report.repoId,
    task: "text-generation",
    architecture: "Qwen2ForCausalLM",
    publisher_org: "Qwen",
    origin_code: "CN",
    base_origin_code: null,
    params_b: 7.6,
    active_params_b: null,
    disk_gb: 14.2,
    min_ram_q4_gb: 5.4,
    min_ram_fp16_gb: 16.2,
    license_tier: "allowed",
    is_gated: false,
    is_verified_org: true,
    is_1bit: false,
    downloads_30d: 420_000,
    likes: 1_250,
    hf_last_modified: "2026-11-01T00:00:00.000Z",
    schema_version: CURRENT_SCHEMA_VERSION,
    report_payload: report,
    understanding_payload: null,
    understanding_updated_at: null,
    fetched_at: nowIso,
    updated_at: nowIso,
    ...overrides,
  };
  mockRows.set(row.model_id, { ...row });
  return row;
}

describe("Supabase snapshot-store & resilient API fallback", () => {
  const originalUrl = process.env.SUPABASE_URL;
  const originalKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  beforeEach(() => {
    clearAllServerCaches();
    mockRows.clear();
    upsertPayloadLog.length = 0;
    vi.clearAllMocks();

    process.env.SUPABASE_URL = "https://example-project.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-test-key";

    fetchHfModelBundleMock.mockResolvedValue(buildMockHfBundle());
    fetchHfAuthorAvatarMock.mockResolvedValue(null);
    analyzeModelUnderstandingMock.mockResolvedValue(
      buildMockUnderstanding("primary-source-synthesis")
    );
  });

  afterEach(() => {
    if (originalUrl === undefined) {
      delete process.env.SUPABASE_URL;
    } else {
      process.env.SUPABASE_URL = originalUrl;
    }
    if (originalKey === undefined) {
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    } else {
      process.env.SUPABASE_SERVICE_ROLE_KEY = originalKey;
    }
  });

  it("1. Graceful No-Op: returns null from getSnapshot and serves live HF when env vars are unset", async () => {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    const snap = await getSnapshot(TEST_MODEL_ID);
    expect(snap).toBeNull();

    const res = await analyzeGet(
      new Request(`http://localhost/api/analyze?model=${encodeURIComponent(TEST_MODEL_ID)}`)
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as ModelXRayReport;
    expect(body.repoId).toBe(TEST_MODEL_ID);
    expect(body.cacheMeta).toEqual({ source: "live", isStaleFallback: false });
    expect(fetchHfModelBundleMock).toHaveBeenCalledTimes(1);
  });

  it("2. Fresh Cache Hit (<24h): /api/analyze returns Supabase snapshot without calling Hugging Face", async () => {
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
    seedSnapshotRow({ fetched_at: twoHoursAgo });

    const res = await analyzeGet(
      new Request(`http://localhost/api/analyze?model=${encodeURIComponent(TEST_MODEL_ID)}`)
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as ModelXRayReport;

    expect(body.repoId).toBe(TEST_MODEL_ID);
    expect(body.cacheMeta).toEqual({
      source: "supabase",
      isStaleFallback: false,
      cachedAt: twoHoursAgo,
    });
    expect(fetchHfModelBundleMock).not.toHaveBeenCalled();
  });

  it("3. Zero-Downtime HF Outage Fallback: serves 10-day-old stale snapshot with HTTP 200 when HF throws 503", async () => {
    const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
    seedSnapshotRow({ fetched_at: tenDaysAgo });

    fetchHfModelBundleMock.mockRejectedValueOnce(
      new AnalyzerError(
        "UPSTREAM_ERROR",
        "503 Service Unavailable",
        503,
        "Hugging Face is temporarily unavailable."
      )
    );

    const res = await analyzeGet(
      new Request(`http://localhost/api/analyze?model=${encodeURIComponent(TEST_MODEL_ID)}`)
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as ModelXRayReport;

    expect(body.repoId).toBe(TEST_MODEL_ID);
    expect(body.cacheMeta).toEqual({
      source: "supabase",
      isStaleFallback: true,
      cachedAt: tenDaysAgo,
    });
    expect(fetchHfModelBundleMock).toHaveBeenCalledTimes(1);
  });

  it("4. LLM Cost Guard: /api/understanding returns fresh cached understanding_payload without calling LLM", async () => {
    const cachedUnderstanding = buildMockUnderstanding(
      "llm-grounded",
      "Cached LLM explanation from Supabase."
    );
    seedSnapshotRow({
      fetched_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      understanding_payload: cachedUnderstanding,
      understanding_updated_at: new Date().toISOString(),
    });

    const res = await understandingGet(
      new Request(
        `http://localhost/api/understanding?model=${encodeURIComponent(TEST_MODEL_ID)}`
      )
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { understanding: ModelUnderstanding };

    expect(body.understanding).toEqual(cachedUnderstanding);
    expect(analyzeModelUnderstandingMock).not.toHaveBeenCalled();
    expect(fetchHfModelBundleMock).not.toHaveBeenCalled();
  });

  it("5. Upsert Safety: refreshing report_payload on a stale row does NOT wipe existing understanding_payload", async () => {
    const existingUnderstanding = buildMockUnderstanding(
      "llm-grounded",
      "Valuable cached AI explanation that must not be wiped."
    );
    const tenDaysAgo = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString();
    const understandingUpdatedAt = "2026-11-20T12:00:00.000Z";

    seedSnapshotRow({
      fetched_at: tenDaysAgo,
      understanding_payload: existingUnderstanding,
      understanding_updated_at: understandingUpdatedAt,
    });

    const refreshedReport = buildMockReport(TEST_MODEL_ID);
    refreshedReport.downloads = 999_999;

    await upsertReportSnapshot(refreshedReport);

    // Ensure the upsert payload itself omitted understanding columns
    expect(upsertPayloadLog).toHaveLength(1);
    expect(upsertPayloadLog[0]).not.toHaveProperty("understanding_payload");
    expect(upsertPayloadLog[0]).not.toHaveProperty("understanding_updated_at");

    // Ensure the stored row kept the existing understanding_payload while updating report_payload
    const updatedRow = mockRows.get(TEST_MODEL_ID) as unknown as ModelSnapshotRow;
    expect(updatedRow.downloads_30d).toBe(999_999);
    expect(updatedRow.understanding_payload).toEqual(existingUnderstanding);
    expect(updatedRow.understanding_updated_at).toBe(understandingUpdatedAt);
  });
});
