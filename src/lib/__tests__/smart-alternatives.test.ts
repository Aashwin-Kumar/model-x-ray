import { afterEach, describe, expect, it, vi } from "vitest";
import {
  classifyDeploymentTier,
  findPeerAlternatives,
  passesPeerHardGates,
  peerMatchToRecommendedAlternative,
  resolveUsableMemGb,
  scorePeerCandidate,
  selectSmartTrio,
  type PeerCandidateProfile,
} from "@/lib/analyzer/smart-alternatives";
import * as supabaseServer from "@/lib/supabase-server";

function makeProfile(
  overrides: Partial<PeerCandidateProfile> & { readonly model_id: string }
): PeerCandidateProfile {
  const [author = "org", modelName = overrides.model_id] =
    overrides.model_id.split("/");
  return {
    modelName,
    author,
    task: "text-generation",
    taskLabel: "Text Generation (LLM)",
    parameterDisplay: "2B",
    params_b: 2,
    disk_gb: 1.5,
    min_ram_q4_gb: 1.5,
    min_ram_fp16_gb: 4.0,
    memoryPrecisionLabel: "Q4",
    nativePrecision: "BF16 (16-bit)",
    maxContextTokens: 32_768,
    license_tier: "commercial_friendly",
    licenseName: "Apache 2.0",
    licenseBadge: "Commercial Friendly",
    is_gated: false,
    is_verified_org: true,
    is_1bit: false,
    is_moe: false,
    is_coding: false,
    is_vision: false,
    is_reasoning: false,
    tool_calling: false,
    hasLiveHostedApi: false,
    downloads_30d: 120_000,
    likes: 800,
    ...overrides,
  };
}

const BITNET_ACTIVE: PeerCandidateProfile = makeProfile({
  model_id: "microsoft/bitnet-b1.58-2B-4T",
  author: "microsoft",
  modelName: "bitnet-b1.58-2B-4T",
  parameterDisplay: "2.4B",
  params_b: 2.4,
  disk_gb: 1.2,
  min_ram_q4_gb: 1.8,
  min_ram_fp16_gb: 4.8,
  packed_1bit_gb: 1.2,
  usableMemGb: 1.2,
  memoryPrecisionLabel: "1.58-bit",
  maxContextTokens: 4096,
  license_tier: "commercial_friendly",
  licenseName: "MIT License",
  is_verified_org: true,
  is_1bit: true,
  hasLiveHostedApi: false,
  downloads_30d: 185_000,
  likes: 2100,
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("3-Stage Peer-Matching Engine (smart-alternatives)", () => {
  it("1. Edge 1-Bit Guardrail: rejects 626 GB Tier 4 (Amazon-FMR/Ergo) and 18 GB Tier 3 (27B), returning only Tier 1 peers within 0.3x-2.5x memory", () => {
    expect(resolveUsableMemGb(BITNET_ACTIVE)).toBe(1.2);
    expect(classifyDeploymentTier(1.2)).toBe(1);

    const amazonErgo = makeProfile({
      model_id: "Amazon-FMR/Ergo",
      parameterDisplay: "1000B",
      params_b: 1000,
      disk_gb: 626,
      min_ram_q4_gb: 626,
      usableMemGb: 626,
      is_verified_org: false,
      downloads_30d: 41,
      hasLiveHostedApi: true, // Hosted API MUST NEVER bypass tier/memory gate
    });

    const gemma27b = makeProfile({
      model_id: "google/gemma-3-27b-it",
      parameterDisplay: "27B",
      params_b: 27,
      disk_gb: 18,
      min_ram_q4_gb: 18,
      usableMemGb: 18,
      is_verified_org: true,
      downloads_30d: 900_000,
      hasLiveHostedApi: true,
    });

    const qwen1_5b = makeProfile({
      model_id: "Qwen/Qwen2.5-1.5B-Instruct",
      parameterDisplay: "1.5B",
      params_b: 1.5,
      disk_gb: 1.1,
      min_ram_q4_gb: 1.1,
      usableMemGb: 1.1,
      is_verified_org: true,
      downloads_30d: 1_500_000,
      hasLiveHostedApi: false,
    });

    const llama1b = makeProfile({
      model_id: "meta-llama/Llama-3.2-1B-Instruct",
      parameterDisplay: "1.2B",
      params_b: 1.2,
      disk_gb: 0.9,
      min_ram_q4_gb: 0.9,
      usableMemGb: 0.9,
      is_verified_org: true,
      downloads_30d: 2_100_000,
      hasLiveHostedApi: false,
    });

    const qwen3b = makeProfile({
      model_id: "Qwen/Qwen2.5-3B-Instruct",
      parameterDisplay: "3.1B",
      params_b: 3.1,
      disk_gb: 2.2,
      min_ram_q4_gb: 2.2,
      usableMemGb: 2.2,
      is_verified_org: true,
      downloads_30d: 1_800_000,
      hasLiveHostedApi: false,
    });

    expect(passesPeerHardGates(BITNET_ACTIVE, amazonErgo)).toBe(false);
    expect(passesPeerHardGates(BITNET_ACTIVE, gemma27b)).toBe(false);
    expect(passesPeerHardGates(BITNET_ACTIVE, qwen1_5b)).toBe(true);
    expect(passesPeerHardGates(BITNET_ACTIVE, llama1b)).toBe(true);
    expect(passesPeerHardGates(BITNET_ACTIVE, qwen3b)).toBe(true);

    const trio = selectSmartTrio(BITNET_ACTIVE, [
      amazonErgo,
      gemma27b,
      qwen1_5b,
      llama1b,
      qwen3b,
    ]);

    expect(trio).toHaveLength(3);
    const ids = trio.map((m) => m.profile.model_id);
    expect(ids).not.toContain("Amazon-FMR/Ergo");
    expect(ids).not.toContain("google/gemma-3-27b-it");

    for (const match of trio) {
      expect(match.tier).toBe(1);
      expect(match.usableMemGb).toBeGreaterThanOrEqual(1.2 * 0.3);
      expect(match.usableMemGb).toBeLessThanOrEqual(1.2 * 2.5);

      // Single source of truth: never claim hosted API when hasLiveHostedApi === false
      const alt = peerMatchToRecommendedAlternative(BITNET_ACTIVE, match);
      expect(alt.hasLiveHostedApi).toBe(false);
      expect(alt.reason).not.toMatch(/hosted API endpoint/i);
    }
  });

  it("2. Adoption Floor: rejects unverified 41-download trending repo even in the exact same Tier 1 memory band", () => {
    const unverifiedSpike = makeProfile({
      model_id: "random-user/shiny-2b-trending",
      parameterDisplay: "2B",
      params_b: 2.0,
      disk_gb: 1.2,
      min_ram_q4_gb: 1.2,
      usableMemGb: 1.2,
      is_verified_org: false,
      downloads_30d: 41,
      likes: 120,
      hasLiveHostedApi: true,
    });

    const verifiedSmallDownloads = makeProfile({
      model_id: "microsoft/bitnet-experimental-2B",
      parameterDisplay: "2B",
      params_b: 2.0,
      disk_gb: 1.2,
      min_ram_q4_gb: 1.2,
      usableMemGb: 1.2,
      is_verified_org: true,
      downloads_30d: 250,
    });

    const communityHighAdoption = makeProfile({
      model_id: "community-lab/edge-2b-instruct",
      parameterDisplay: "2B",
      params_b: 2.0,
      disk_gb: 1.3,
      min_ram_q4_gb: 1.3,
      usableMemGb: 1.3,
      is_verified_org: false,
      downloads_30d: 12_000,
    });

    expect(passesPeerHardGates(BITNET_ACTIVE, unverifiedSpike)).toBe(false);
    expect(passesPeerHardGates(BITNET_ACTIVE, verifiedSmallDownloads)).toBe(true);
    expect(passesPeerHardGates(BITNET_ACTIVE, communityHighAdoption)).toBe(true);
  });

  it("3. Smart Trio Distinctness: returns 3 unique models with exact role labels (Closest peer, Lighter & faster, Higher capacity)", () => {
    const candidates: PeerCandidateProfile[] = [
      makeProfile({
        model_id: "Qwen/Qwen2.5-1.5B-Instruct",
        parameterDisplay: "1.5B",
        params_b: 1.5,
        min_ram_q4_gb: 1.2,
        usableMemGb: 1.2,
        is_1bit: true,
        maxContextTokens: 4096,
        downloads_30d: 1_500_000,
      }),
      makeProfile({
        model_id: "HuggingFaceTB/SmolLM2-1.7B-Instruct",
        parameterDisplay: "1.7B",
        params_b: 1.7,
        min_ram_q4_gb: 1.0,
        usableMemGb: 1.0,
        downloads_30d: 850_000,
      }),
      makeProfile({
        model_id: "meta-llama/Llama-3.2-1B-Instruct",
        parameterDisplay: "1.2B",
        params_b: 1.2,
        min_ram_q4_gb: 0.75,
        usableMemGb: 0.75,
        downloads_30d: 2_000_000,
      }),
      makeProfile({
        model_id: "Qwen/Qwen2.5-3B-Instruct",
        parameterDisplay: "3.1B",
        params_b: 3.1,
        min_ram_q4_gb: 2.2,
        usableMemGb: 2.2,
        downloads_30d: 1_900_000,
      }),
    ];

    const trio = selectSmartTrio(BITNET_ACTIVE, candidates);
    expect(trio).toHaveLength(3);

    // All 3 models must be distinct
    const uniqueIds = new Set(trio.map((t) => t.profile.model_id));
    expect(uniqueIds.size).toBe(3);

    // Exact intentional role order
    expect(trio.map((t) => t.role)).toEqual([
      "Closest peer",
      "Lighter & faster",
      "Higher capacity",
    ]);

    // Slot 1 is highest closeness score (exact memory + 1-bit + context match)
    expect(trio[0]!.profile.model_id).toBe("Qwen/Qwen2.5-1.5B-Instruct");
    // Slot 2 is the lightest among remaining top-10 (0.75 GB <= 1.2 * 1.15)
    expect(trio[1]!.profile.model_id).toBe("meta-llama/Llama-3.2-1B-Instruct");
    // Slot 3 is the same-tier step-up (>= 1.2 GB, <= 2.5 GB Tier 1)
    expect(trio[2]!.profile.model_id).toBe("Qwen/Qwen2.5-3B-Instruct");

    // Verify 0-100 Closeness Score bounds
    for (const item of trio) {
      const scored = scorePeerCandidate(BITNET_ACTIVE, item.profile);
      expect(scored.score).toBeGreaterThan(0);
      expect(scored.score).toBeLessThanOrEqual(100);
    }
  });

  it("4. Supabase Fallback: when Supabase returns 0 rows or throws, falls back cleanly and still enforces all Stage 1 Hard Gates", async () => {
    // Case A: Supabase query throws an exception
    const throwingClient = {
      from: () => ({
        select: () => ({
          eq: () => ({
            neq: () => ({
              or: () => ({
                order: () => ({
                  limit: () => ({
                    gte: () => ({
                      lte: () => Promise.reject(new Error("Supabase connection refused")),
                    }),
                  }),
                }),
              }),
            }),
          }),
        }),
      }),
    };

    vi.spyOn(supabaseServer, "getSupabaseAdmin").mockReturnValue(
      throwingClient as unknown as ReturnType<typeof supabaseServer.getSupabaseAdmin>
    );

    const fallbackPool: PeerCandidateProfile[] = [
      // Must be rejected by Stage 1 Hard Gates even in fallback
      makeProfile({
        model_id: "Amazon-FMR/Ergo",
        params_b: 1000,
        min_ram_q4_gb: 626,
        usableMemGb: 626,
        is_verified_org: false,
        downloads_30d: 41,
        hasLiveHostedApi: true,
      }),
      makeProfile({
        model_id: "random-user/unverified-spike-2b",
        params_b: 2,
        min_ram_q4_gb: 1.2,
        usableMemGb: 1.2,
        is_verified_org: false,
        downloads_30d: 41,
      }),
      // Valid Tier 1 peers
      makeProfile({
        model_id: "Qwen/Qwen2.5-1.5B-Instruct",
        parameterDisplay: "1.5B",
        params_b: 1.5,
        min_ram_q4_gb: 1.2,
        usableMemGb: 1.2,
        downloads_30d: 1_500_000,
      }),
      makeProfile({
        model_id: "meta-llama/Llama-3.2-1B-Instruct",
        parameterDisplay: "1.2B",
        params_b: 1.2,
        min_ram_q4_gb: 0.9,
        usableMemGb: 0.9,
        downloads_30d: 2_000_000,
      }),
      makeProfile({
        model_id: "Qwen/Qwen2.5-3B-Instruct",
        parameterDisplay: "3.1B",
        params_b: 3.1,
        min_ram_q4_gb: 2.2,
        usableMemGb: 2.2,
        downloads_30d: 1_800_000,
      }),
    ];

    const resultsOnThrow = await findPeerAlternatives(BITNET_ACTIVE, {
      fallbackCandidates: fallbackPool,
      skipNetworkFallback: true,
    });

    expect(resultsOnThrow).toHaveLength(3);
    expect(resultsOnThrow.map((r) => r.repoId)).not.toContain("Amazon-FMR/Ergo");
    expect(resultsOnThrow.map((r) => r.repoId)).not.toContain(
      "random-user/unverified-spike-2b"
    );
    expect(resultsOnThrow.map((r) => r.comparisonRole)).toEqual([
      "Closest peer",
      "Lighter & faster",
      "Higher capacity",
    ]);

    // Case B: Supabase returns 0 rows
    const emptyClient = {
      from: () => ({
        select: () => ({
          eq: () => ({
            neq: () => ({
              or: () => ({
                order: () => ({
                  limit: () => ({
                    gte: () => ({
                      lte: () => Promise.resolve({ data: [], error: null }),
                    }),
                  }),
                }),
              }),
            }),
          }),
        }),
      }),
    };

    vi.spyOn(supabaseServer, "getSupabaseAdmin").mockReturnValue(
      emptyClient as unknown as ReturnType<typeof supabaseServer.getSupabaseAdmin>
    );

    const resultsOnEmpty = await findPeerAlternatives(BITNET_ACTIVE, {
      fallbackCandidates: fallbackPool,
      skipNetworkFallback: true,
    });

    expect(resultsOnEmpty).toHaveLength(3);
    expect(resultsOnEmpty.map((r) => r.repoId)).not.toContain("Amazon-FMR/Ergo");
  });
});
