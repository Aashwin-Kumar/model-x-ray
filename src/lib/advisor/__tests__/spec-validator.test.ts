import { describe, expect, it } from "vitest";
import {
  evaluateAdvisorCandidates,
  type AdvisorComputeMode,
  type AdvisorDataSensitivity,
  type AdvisorDeploymentMode,
  type AdvisorTaskId,
} from "../advisor-engine";
import {
  advisorRequestSchema,
  APPLE_UNIFIED_RAM_OPTIONS,
  CLOUD_GPU_VRAM_OPTIONS,
  CPU_RAM_OPTIONS,
  DEDICATED_GPU_VRAM_OPTIONS,
  reconcileAdvisorState,
  validateAdvisorSpec,
} from "../spec-validator";
import type { HfModelApiResponse } from "@/lib/analyzer/types";

const ALL_TASKS: readonly AdvisorTaskId[] = [
  "chat",
  "coding",
  "speech",
  "embeddings",
  "image",
];

const ALL_COMPUTE: readonly AdvisorComputeMode[] = [
  "cpu-only",
  "apple-silicon",
  "dedicated-gpu",
  "cloud-gpu",
  "mobile-edge",
];

const ALL_DEPLOYMENTS: readonly AdvisorDeploymentMode[] = [
  "local-offline",
  "private-cloud",
  "hosted-api",
];

const ALL_SENSITIVITIES: readonly AdvisorDataSensitivity[] = [
  "public",
  "internal",
  "confidential",
];

function defaultMemoryFor(computeMode: AdvisorComputeMode): {
  ramGb: number;
  vramGb: number | null;
} {
  switch (computeMode) {
    case "cpu-only":
      return { ramGb: 16, vramGb: null };
    case "apple-silicon":
      return { ramGb: 24, vramGb: null };
    case "dedicated-gpu":
      return { ramGb: 32, vramGb: 12 };
    case "cloud-gpu":
      return { ramGb: 64, vramGb: 24 };
    case "mobile-edge":
      return { ramGb: 8, vramGb: null };
  }
}

describe("Advisor Compatibility Matrix (225-cell Cartesian audit)", () => {
  it("validates every combination of task × compute × deployment × sensitivity deterministically", () => {
    let validCount = 0;
    let invalidCount = 0;

    for (const task of ALL_TASKS) {
      for (const computeMode of ALL_COMPUTE) {
        for (const deploymentMode of ALL_DEPLOYMENTS) {
          for (const dataSensitivity of ALL_SENSITIVITIES) {
            const { ramGb, vramGb } = defaultMemoryFor(computeMode);
            const result = validateAdvisorSpec({
              task,
              computeMode,
              ramGb,
              vramGb,
              deploymentMode,
              dataSensitivity,
            });

            const expectedInvalid =
              (dataSensitivity === "confidential" &&
                deploymentMode === "hosted-api") ||
              (deploymentMode !== "hosted-api" &&
                computeMode === "cloud-gpu" &&
                deploymentMode === "local-offline") ||
              (deploymentMode !== "hosted-api" &&
                (computeMode === "apple-silicon" || computeMode === "mobile-edge") &&
                deploymentMode === "private-cloud") ||
              (deploymentMode !== "hosted-api" &&
                task === "image" &&
                (computeMode === "cpu-only" || computeMode === "mobile-edge"));

            expect(
              result.valid,
              `Mismatch for ${task} | ${computeMode} | ${deploymentMode} | ${dataSensitivity}`
            ).toBe(!expectedInvalid);

            if (expectedInvalid) {
              expect(result.errors.length).toBeGreaterThan(0);
              invalidCount++;
            } else {
              expect(result.errors).toHaveLength(0);
              validCount++;
            }
          }
        }
      }
    }

    // 5 * 5 * 3 * 3 = 225 total combinations
    expect(validCount + invalidCount).toBe(225);
    expect(invalidCount).toBeGreaterThan(0);
    expect(validCount).toBeGreaterThan(0);
  });
});

describe("Hardware & Memory Realism Validation", () => {
  it("rejects unrealistic Cloud GPU VRAM tiers (< 15 GB, e.g. 8 GB)", () => {
    for (const badVram of [4, 6, 8, 12]) {
      const res = validateAdvisorSpec({
        task: "chat",
        computeMode: "cloud-gpu",
        ramGb: 16,
        vramGb: badVram,
        deploymentMode: "private-cloud",
        dataSensitivity: "internal",
      });
      expect(res.valid).toBe(false);
      expect(res.errors[0]).toMatch(/15 GB/i);
    }

    for (const opt of CLOUD_GPU_VRAM_OPTIONS) {
      const res = validateAdvisorSpec({
        task: "chat",
        computeMode: "cloud-gpu",
        ramGb: 16,
        vramGb: opt.value,
        deploymentMode: "private-cloud",
        dataSensitivity: "internal",
      });
      expect(res.valid).toBe(true);
    }
  });

  it("validates Dedicated GPU VRAM bounds (4–2048 GB) and warns on multi-GPU (>32 GB)", () => {
    for (const badVram of [2, 3, 2049, 4096]) {
      const res = validateAdvisorSpec({
        task: "chat",
        computeMode: "dedicated-gpu",
        ramGb: 32,
        vramGb: badVram,
        deploymentMode: "local-offline",
        dataSensitivity: "internal",
      });
      expect(res.valid).toBe(false);
      expect(res.errors[0]).toMatch(/between 4 and 2048 GB/i);
    }

    const multiGpuRes = validateAdvisorSpec({
      task: "chat",
      computeMode: "dedicated-gpu",
      ramGb: 64,
      vramGb: 48,
      deploymentMode: "local-offline",
      dataSensitivity: "internal",
    });
    expect(multiGpuRes.valid).toBe(true);
    expect(multiGpuRes.warnings.some((w) => /Multi-GPU/i.test(w))).toBe(true);

    for (const opt of DEDICATED_GPU_VRAM_OPTIONS) {
      const res = validateAdvisorSpec({
        task: "chat",
        computeMode: "dedicated-gpu",
        ramGb: 32,
        vramGb: opt.value,
        deploymentMode: "local-offline",
        dataSensitivity: "internal",
      });
      expect(res.valid).toBe(true);
    }
  });

  it("warns when Dedicated GPU VRAM >= 16 GB is paired with < 16 GB System RAM", () => {
    const res = validateAdvisorSpec({
      task: "chat",
      computeMode: "dedicated-gpu",
      ramGb: 8,
      vramGb: 24,
      deploymentMode: "local-offline",
      dataSensitivity: "internal",
    });
    expect(res.valid).toBe(true);
    expect(res.warnings.some((w) => /System RAM.*smaller than GPU VRAM/i.test(w))).toBe(true);
  });

  it("warns when Image Generation is paired with < 8 GB Dedicated GPU VRAM", () => {
    const res = validateAdvisorSpec({
      task: "image",
      computeMode: "dedicated-gpu",
      ramGb: 16,
      vramGb: 6,
      deploymentMode: "local-offline",
      dataSensitivity: "public",
    });
    expect(res.valid).toBe(true);
    expect(res.warnings.some((w) => /Under 8 GB VRAM/i.test(w))).toBe(true);
  });

  it("keeps hardware presets strictly physical (no 9 GB or 12 GB on Apple Silicon; exact CPU & GPU preset lists)", () => {
    const appleVals = APPLE_UNIFIED_RAM_OPTIONS.map((o) => o.value);
    expect(appleVals).not.toContain(12);
    expect(appleVals).not.toContain(9);
    expect(appleVals).toContain(18);
    expect(appleVals).toContain(36);
    expect(appleVals).toContain(48);
    expect(appleVals).toContain(512);
    expect(CPU_RAM_OPTIONS.map((o) => o.value)).toEqual([
      8, 16, 24, 32, 48, 64, 128,
    ]);
    expect(DEDICATED_GPU_VRAM_OPTIONS.map((o) => o.value)).toEqual([
      6, 8, 10, 12, 16, 24, 32,
    ]);
  });
});

describe("reconcileAdvisorState (UI conflict auto-resolution)", () => {
  const baseState = {
    task: "chat" as AdvisorTaskId,
    computeMode: "cpu-only" as AdvisorComputeMode,
    ramGb: 16,
    vramGb: 8,
    deploymentMode: "local-offline" as AdvisorDeploymentMode,
    dataSensitivity: "internal" as AdvisorDataSensitivity,
  };

  it("auto-switches Local/Offline -> Private Cloud and snaps 8 GB -> 24 GB when selecting Cloud GPU", () => {
    const next = reconcileAdvisorState(baseState, { computeMode: "cloud-gpu" });
    expect(next.deploymentMode).toBe("private-cloud");
    expect(next.vramGb).toBe(24);
    expect(next.adjustmentNote).toMatch(/Private Cloud/i);
    expect(next.adjustmentNote).toMatch(/24 GB/i);
    expect(validateAdvisorSpec(next).valid).toBe(true);
  });

  it("auto-switches Cloud GPU -> Dedicated GPU when user selects Local / Offline", () => {
    const cloudState = reconcileAdvisorState(baseState, {
      computeMode: "cloud-gpu",
    });
    const next = reconcileAdvisorState(cloudState, {
      deploymentMode: "local-offline",
    });
    expect(next.computeMode).toBe("dedicated-gpu");
    expect(next.deploymentMode).toBe("local-offline");
    expect(next.adjustmentNote).toMatch(/Dedicated GPU/i);
    expect(validateAdvisorSpec(next).valid).toBe(true);
  });

  it("auto-switches Apple Silicon -> Cloud GPU when user selects Private Cloud", () => {
    const macState = {
      ...baseState,
      computeMode: "apple-silicon" as AdvisorComputeMode,
      ramGb: 24,
    };
    const next = reconcileAdvisorState(macState, {
      deploymentMode: "private-cloud",
    });
    expect(next.computeMode).toBe("cloud-gpu");
    expect(next.vramGb).toBeGreaterThanOrEqual(15);
    expect(next.adjustmentNote).toMatch(/Cloud GPU/i);
    expect(validateAdvisorSpec(next).valid).toBe(true);
  });

  it("auto-switches Hosted API -> Local/Offline or Private Cloud when Confidential is chosen", () => {
    const hostedLocal = {
      ...baseState,
      deploymentMode: "hosted-api" as AdvisorDeploymentMode,
    };
    const nextLocal = reconcileAdvisorState(hostedLocal, {
      dataSensitivity: "confidential",
    });
    expect(nextLocal.deploymentMode).toBe("local-offline");
    expect(nextLocal.adjustmentNote).toMatch(/Confidential/i);
    expect(validateAdvisorSpec(nextLocal).valid).toBe(true);

    const hostedCloud = {
      ...baseState,
      computeMode: "cloud-gpu" as AdvisorComputeMode,
      vramGb: 24,
      deploymentMode: "hosted-api" as AdvisorDeploymentMode,
    };
    const nextCloud = reconcileAdvisorState(hostedCloud, {
      dataSensitivity: "confidential",
    });
    expect(nextCloud.deploymentMode).toBe("private-cloud");
    expect(validateAdvisorSpec(nextCloud).valid).toBe(true);
  });

  it("auto-switches CPU-only -> Dedicated GPU when selecting Image Generation locally", () => {
    const next = reconcileAdvisorState(baseState, { task: "image" });
    expect(next.computeMode).toBe("dedicated-gpu");
    expect(next.vramGb).toBeGreaterThanOrEqual(8);
    expect(next.adjustmentNote).toMatch(/Dedicated GPU/i);
    expect(validateAdvisorSpec(next).valid).toBe(true);
  });
});

describe("End-to-End Engine Edge Cases & Spec Verification", () => {
  const realFixtures: HfModelApiResponse[] = [
    {
      id: "Qwen/Qwen2.5-7B-Instruct",
      author: "Qwen",
      pipeline_tag: "text-generation",
      tags: ["conversational", "instruct", "safetensors"],
      downloads: 2_500_000,
      likes: 1800,
      safetensors: { total: 7_600_000_000 },
      cardData: { license: "apache-2.0" },
      createdAt: "2025-01-10T00:00:00.000Z",
    },
    {
      id: "meta-llama/Llama-3.2-3B-Instruct",
      author: "meta-llama",
      pipeline_tag: "text-generation",
      tags: ["conversational", "instruct", "safetensors"],
      downloads: 1_900_000,
      likes: 1400,
      safetensors: { total: 3_210_000_000 },
      cardData: { license: "cc-by-nc-4.0" },
      createdAt: "2024-11-01T00:00:00.000Z",
    },
    {
      id: "mystery/Unverified-Model-X",
      author: "mystery",
      pipeline_tag: "text-generation",
      tags: ["conversational"],
      downloads: 500_000,
      likes: 200,
      // Intentionally missing safetensors parameter count
      cardData: { license: "mit" },
      createdAt: "2025-02-01T00:00:00.000Z",
    },
    {
      id: "stabilityai/sdxl-turbo",
      author: "stabilityai",
      pipeline_tag: "text-to-image",
      tags: ["diffusers", "safetensors"],
      library_name: "diffusers",
      inference: "warm",
      downloads: 2_500_000,
      likes: 2100,
      safetensors: { total: 2_600_000_000 },
      cardData: { license: "apache-2.0" },
      createdAt: "2024-09-01T00:00:00.000Z",
    },
  ];

  it("refuses Cloud GPU + Local/Offline at the engine level", () => {
    const res = evaluateAdvisorCandidates(realFixtures, {
      task: "chat",
      computeMode: "cloud-gpu",
      ramGb: 16,
      vramGb: 24,
      deploymentMode: "local-offline",
      dataSensitivity: "internal",
      priority: "balanced",
    });
    expect(res.recommendations).toHaveLength(0);
    expect(res.emptyReason).toMatch(/Cloud GPUs/i);
  });

  it("refuses Cloud GPU + 8 GB VRAM without silently inflating to 16 GB", () => {
    const res = evaluateAdvisorCandidates(realFixtures, {
      task: "chat",
      computeMode: "cloud-gpu",
      ramGb: 16,
      vramGb: 8,
      deploymentMode: "private-cloud",
      dataSensitivity: "internal",
      priority: "balanced",
    });
    expect(res.recommendations).toHaveLength(0);
    expect(res.emptyReason).toMatch(/15 GB/i);
  });

  it("refuses Image Generation + CPU Only locally, but permits it on Hosted API", () => {
    const localImg = evaluateAdvisorCandidates(realFixtures, {
      task: "image",
      computeMode: "cpu-only",
      ramGb: 32,
      vramGb: null,
      deploymentMode: "local-offline",
      dataSensitivity: "public",
      priority: "balanced",
    });
    expect(localImg.recommendations).toHaveLength(0);
    expect(localImg.emptyReason).toMatch(/image diffusion/i);

    const hostedImg = evaluateAdvisorCandidates(realFixtures, {
      task: "image",
      computeMode: "cpu-only",
      ramGb: 16,
      vramGb: null,
      deploymentMode: "hosted-api",
      dataSensitivity: "public",
      priority: "balanced",
    });
    expect(hostedImg.recommendations.length).toBeGreaterThan(0);
    expect(hostedImg.recommendations[0]?.repoId).toBe("stabilityai/sdxl-turbo");
  });

  it("resolves offline/air-gapped notes on Cloud GPU to Private Cloud instead of impossible Local/Offline", () => {
    const res = evaluateAdvisorCandidates(realFixtures, {
      task: "chat",
      notes: "air-gapped HIPAA compliance",
      computeMode: "cloud-gpu",
      ramGb: 64,
      vramGb: 24,
      deploymentMode: "hosted-api",
      dataSensitivity: "internal",
      priority: "balanced",
    });
    expect(res.recommendations.length).toBeGreaterThan(0);
    expect(res.recommendations[0]?.deploymentMethod).toBe(
      "Private Cloud Self-Hosted"
    );
  });

  it("excludes models with unverified/missing parameter counts and filters non-commercial licenses when required", () => {
    const res = evaluateAdvisorCandidates(realFixtures, {
      task: "chat",
      notes: "commercial SaaS product",
      computeMode: "apple-silicon",
      ramGb: 16,
      vramGb: null,
      deploymentMode: "local-offline",
      dataSensitivity: "internal",
      priority: "balanced",
    });

    const ids = res.recommendations.map((r) => r.repoId);
    expect(ids).toContain("Qwen/Qwen2.5-7B-Instruct");
    expect(ids).not.toContain("mystery/Unverified-Model-X");
    expect(ids).not.toContain("meta-llama/Llama-3.2-3B-Instruct");
    expect(res.recommendations[0]?.compatibleBackends).toContain("mlx");
  });

  it("propagates soft validationWarnings (e.g. host RAM < GPU VRAM) alongside valid matches", () => {
    const res = evaluateAdvisorCandidates(realFixtures, {
      task: "chat",
      computeMode: "dedicated-gpu",
      ramGb: 8,
      vramGb: 24,
      deploymentMode: "local-offline",
      dataSensitivity: "public",
      priority: "balanced",
    });
    expect(res.recommendations.length).toBeGreaterThan(0);
    expect(res.validationWarnings?.length).toBeGreaterThan(0);
    expect(res.validationWarnings?.[0]).toMatch(/System RAM/i);
  });

  it("supports Chat + Coding hybrid mode with explicit Ideal vs Capable taskSuitability tags", () => {
    const hybridFixtures: HfModelApiResponse[] = [
      ...realFixtures,
      {
        id: "Qwen/Qwen2.5-Coder-7B-Instruct",
        author: "Qwen",
        pipeline_tag: "text-generation",
        tags: ["conversational", "instruct", "code", "safetensors"],
        downloads: 2_000_000,
        likes: 1500,
        safetensors: { total: 7_600_000_000 },
        cardData: { license: "apache-2.0" },
        createdAt: "2025-01-15T00:00:00.000Z",
      },
    ];

    const res = evaluateAdvisorCandidates(hybridFixtures, {
      task: "chat",
      secondaryTasks: ["coding"],
      computeMode: "dedicated-gpu",
      ramGb: 32,
      vramGb: 24,
      deploymentMode: "local-offline",
      dataSensitivity: "internal",
      priority: "balanced",
    });

    expect(res.appliedConstraints[0]).toMatch(/Chat \+ Coding Hybrid/i);
    const coder = res.recommendations.find(
      (r) => r.repoId === "Qwen/Qwen2.5-Coder-7B-Instruct"
    );
    const general = res.recommendations.find(
      (r) => r.repoId === "Qwen/Qwen2.5-7B-Instruct"
    );
    expect(coder?.taskSuitability).toEqual([
      { task: "Coding & Debug", fit: "ideal" },
      { task: "Chat & Assistant", fit: "capable" },
    ]);
    // General chat model without dedicated coding specialization or coding benchmarks MUST NOT be stamped "capable" for coding
    expect(general?.taskSuitability).toEqual([
      { task: "Chat & Assistant", fit: "ideal" },
      { task: "Coding & Debug", fit: "unverified" },
    ]);
  });

  it("enforces Strict Privacy Mode (official publisher, safe format, Apache/MIT, no custom_code) and Origin Filters", () => {
    const complianceFixtures: HfModelApiResponse[] = [
      {
        id: "mistralai/Mistral-7B-Instruct-v0.3",
        author: "mistralai",
        sha: "abc123def4567890",
        pipeline_tag: "text-generation",
        tags: ["conversational", "instruct", "safetensors"],
        downloads: 2_500_000,
        likes: 2000,
        safetensors: { total: 7_250_000_000 },
        cardData: { license: "apache-2.0" },
        createdAt: "2025-01-01T00:00:00.000Z",
      },
      {
        id: "Qwen/Qwen2.5-7B-Instruct",
        author: "Qwen",
        pipeline_tag: "text-generation",
        tags: ["conversational", "instruct", "safetensors"],
        downloads: 3_000_000,
        likes: 2200,
        safetensors: { total: 7_600_000_000 },
        cardData: { license: "apache-2.0" },
        createdAt: "2025-01-10T00:00:00.000Z",
      },
      {
        id: "random-user/Community-7B-Instruct",
        author: "random-user",
        pipeline_tag: "text-generation",
        tags: ["conversational", "instruct", "safetensors"],
        downloads: 500_000,
        likes: 400,
        safetensors: { total: 7_000_000_000 },
        cardData: { license: "mit" },
        createdAt: "2025-01-12T00:00:00.000Z",
      },
      {
        id: "microsoft/CustomCode-7B-Instruct",
        author: "microsoft",
        pipeline_tag: "text-generation",
        tags: ["conversational", "instruct", "safetensors", "custom_code"],
        downloads: 900_000,
        likes: 600,
        safetensors: { total: 7_000_000_000 },
        cardData: { license: "mit" },
        createdAt: "2025-01-14T00:00:00.000Z",
      },
    ];

    const strictUsEu = evaluateAdvisorCandidates(complianceFixtures, {
      task: "chat",
      computeMode: "dedicated-gpu",
      ramGb: 32,
      vramGb: 24,
      deploymentMode: "local-offline",
      dataSensitivity: "confidential",
      priority: "balanced",
      strictPrivacy: true,
      originFilter: "us-eu",
    });

    // Only mistralai (FR, Official, Apache 2.0, safetensors, no custom_code) survives!
    expect(strictUsEu.recommendations.map((r) => r.repoId)).toEqual([
      "mistralai/Mistral-7B-Instruct-v0.3",
    ]);
    const pick = strictUsEu.recommendations[0]!;
    expect(pick.zeroInternetReady).toBe(true);
    expect(pick.origin.code).toBe("FR");
    expect(pick.origin.isOfficial).toBe(true);
    expect(pick.revision).toBe("abc123def4567890");
    expect(pick.plainEnglish.speedLabel).toBeTruthy();
    expect(pick.plainEnglish.headroomLabel).toBeTruthy();
    expect(pick.tradeoffs.gains.length).toBeGreaterThan(0);
    expect(pick.tradeoffs.losses.length).toBeGreaterThan(0);

    // Excluding CN keeps Mistral (FR) and drops Qwen (CN)
    const excludeCn = evaluateAdvisorCandidates(complianceFixtures, {
      task: "chat",
      computeMode: "dedicated-gpu",
      ramGb: 32,
      vramGb: 24,
      deploymentMode: "local-offline",
      dataSensitivity: "internal",
      priority: "balanced",
      originFilter: "exclude-regions",
      excludedRegions: ["CN"],
    });
    expect(excludeCn.recommendations.map((r) => r.repoId)).not.toContain(
      "Qwen/Qwen2.5-7B-Instruct"
    );
    expect(excludeCn.recommendations.map((r) => r.repoId)).toContain(
      "mistralai/Mistral-7B-Instruct-v0.3"
    );
  });

  it("supports Custom VRAM (160 GB & 320 GB multi-GPU), Custom RAM (48 GB), T4 BF16 note, and UK -> GB exclusion", () => {
    // 1. Custom 160 GB Cloud VRAM (e.g., 2x H100) evaluates cleanly without rejection
    const custom160 = evaluateAdvisorCandidates(realFixtures, {
      task: "chat",
      computeMode: "cloud-gpu",
      ramGb: 64,
      vramGb: 160,
      deploymentMode: "private-cloud",
      dataSensitivity: "internal",
      priority: "quality",
    });
    expect(custom160.recommendations.length).toBeGreaterThan(0);
    expect(custom160.appliedConstraints.some((c) => /160 GB VRAM/.test(c))).toBe(
      true
    );

    // 2. Custom >192 GB (e.g., 320 GB) notes multi-GPU tensor parallelism
    const custom320 = evaluateAdvisorCandidates(realFixtures, {
      task: "chat",
      computeMode: "cloud-gpu",
      ramGb: 128,
      vramGb: 320,
      deploymentMode: "private-cloud",
      dataSensitivity: "internal",
      priority: "quality",
    });
    expect(custom320.recommendations.length).toBeGreaterThan(0);
    expect(
      custom320.recommendations[0]?.whySelected
    ).toMatch(/tensor parallelism/i);

    // 3. Custom RAM (48 GB CPU) validates cleanly
    const customRam = validateAdvisorSpec({
      task: "chat",
      computeMode: "cpu-only",
      ramGb: 48,
      vramGb: null,
      deploymentMode: "local-offline",
      dataSensitivity: "internal",
    });
    expect(customRam.valid).toBe(true);

    // 4. Colab T4 (15 GB) includes Turing BF16/FlashAttention-2 caveat
    const t4Res = evaluateAdvisorCandidates(realFixtures, {
      task: "chat",
      computeMode: "cloud-gpu",
      ramGb: 16,
      vramGb: 15,
      deploymentMode: "private-cloud",
      dataSensitivity: "public",
      priority: "balanced",
    });
    expect(t4Res.recommendations.length).toBeGreaterThan(0);
    expect(
      t4Res.recommendations[0]?.limitations.some((l) => /BF16/i.test(l))
    ).toBe(true);

    // 5. UK -> GB ISO mapping excludes UK models (stabilityai/sdxl-turbo)
    const excludeUk = evaluateAdvisorCandidates(realFixtures, {
      task: "image",
      computeMode: "dedicated-gpu",
      ramGb: 32,
      vramGb: 12,
      deploymentMode: "local-offline",
      dataSensitivity: "public",
      priority: "balanced",
      originFilter: "exclude-regions",
      excludedRegions: ["GB"],
    });
    expect(excludeUk.recommendations.map((r) => r.repoId)).not.toContain(
      "stabilityai/sdxl-turbo"
    );
  });

  it("uses ~1.0 GB headless Linux reserve for CPU Private Cloud (7.0 GB usable on 8 GB) vs ~3.5 GB desktop reserve (4.5 GB), and hides RAM warnings on Hosted API", () => {
    const localVal = validateAdvisorSpec({
      task: "chat",
      computeMode: "cpu-only",
      ramGb: 8,
      vramGb: null,
      deploymentMode: "local-offline",
      dataSensitivity: "internal",
    });
    expect(localVal.warnings.some((w) => /~4\.5 GB usable/i.test(w))).toBe(true);

    const cloudVal = validateAdvisorSpec({
      task: "chat",
      computeMode: "cpu-only",
      ramGb: 8,
      vramGb: null,
      deploymentMode: "private-cloud",
      dataSensitivity: "internal",
    });
    expect(cloudVal.warnings.some((w) => /~7\.0 GB usable.*headless Linux/i.test(w))).toBe(true);

    const hostedVal = validateAdvisorSpec({
      task: "chat",
      computeMode: "cpu-only",
      ramGb: 8,
      vramGb: null,
      deploymentMode: "hosted-api",
      dataSensitivity: "public",
    });
    expect(hostedVal.warnings).toHaveLength(0);

    const smallFixtures: HfModelApiResponse[] = [
      {
        id: "Qwen/Qwen2.5-3B-Instruct-GGUF",
        author: "Qwen",
        pipeline_tag: "text-generation",
        tags: ["conversational", "instruct", "gguf"],
        downloads: 1_500_000,
        likes: 900,
        safetensors: { total: 3_090_000_000 },
        cardData: { license: "apache-2.0" },
        createdAt: "2025-01-15T00:00:00.000Z",
      },
    ];

    const localEngine = evaluateAdvisorCandidates(smallFixtures, {
      task: "chat",
      computeMode: "cpu-only",
      ramGb: 8,
      vramGb: null,
      deploymentMode: "local-offline",
      dataSensitivity: "internal",
      priority: "balanced",
    });
    const privateCloudEngine = evaluateAdvisorCandidates(smallFixtures, {
      task: "chat",
      computeMode: "cpu-only",
      ramGb: 8,
      vramGb: null,
      deploymentMode: "private-cloud",
      dataSensitivity: "internal",
      priority: "balanced",
    });

    expect(localEngine.recommendations[0]?.usableMemoryGb).toBe(4.5);
    expect(privateCloudEngine.recommendations[0]?.usableMemoryGb).toBe(7);
  });

  it("differentiates Max Quality, Low Latency, and Low Cost meaningfully (including on Hosted API)", () => {
    const optFixtures: HfModelApiResponse[] = [
      {
        id: "Qwen/Qwen2.5-14B-Instruct",
        author: "Qwen",
        pipeline_tag: "text-generation",
        tags: ["conversational", "instruct", "safetensors"],
        inference: "warm",
        downloads: 1_800_000,
        likes: 1600,
        safetensors: { total: 14_700_000_000, parameters: { BF16: 14_700_000_000 } },
        cardData: { license: "apache-2.0" },
        createdAt: "2026-01-10T00:00:00.000Z",
      },
      {
        id: "Qwen/Qwen2.5-1.5B-Instruct-GGUF",
        author: "Qwen",
        pipeline_tag: "text-generation",
        tags: ["conversational", "instruct", "gguf"],
        inference: "warm",
        downloads: 1_800_000,
        likes: 1600,
        safetensors: { total: 1_540_000_000 },
        cardData: { license: "apache-2.0" },
        createdAt: "2026-01-10T00:00:00.000Z",
      },
      {
        id: "mistralai/Legacy-7B-Instruct-2022",
        author: "mistralai",
        pipeline_tag: "text-generation",
        tags: ["conversational", "instruct", "safetensors"],
        inference: "warm",
        downloads: 1_800_000,
        likes: 1600,
        safetensors: { total: 7_240_000_000, parameters: { BF16: 7_240_000_000 } },
        cardData: { license: "apache-2.0" },
        createdAt: "2022-06-01T00:00:00.000Z",
      },
    ];

    const maxQuality = evaluateAdvisorCandidates(optFixtures, {
      task: "chat",
      computeMode: "dedicated-gpu",
      ramGb: 64,
      vramGb: 32,
      deploymentMode: "local-offline",
      dataSensitivity: "internal",
      priority: "quality",
    });
    expect(maxQuality.recommendations[0]?.repoId).toBe(
      "Qwen/Qwen2.5-14B-Instruct"
    );

    const lowLatency = evaluateAdvisorCandidates(optFixtures, {
      task: "chat",
      computeMode: "dedicated-gpu",
      ramGb: 64,
      vramGb: 32,
      deploymentMode: "local-offline",
      dataSensitivity: "internal",
      priority: "speed",
    });
    expect(lowLatency.recommendations[0]?.repoId).toBe(
      "Qwen/Qwen2.5-1.5B-Instruct-GGUF"
    );

    const lowCost = evaluateAdvisorCandidates(optFixtures, {
      task: "chat",
      computeMode: "dedicated-gpu",
      ramGb: 64,
      vramGb: 32,
      deploymentMode: "local-offline",
      dataSensitivity: "internal",
      priority: "low-cost",
    });
    expect(lowCost.recommendations[0]?.repoId).toBe(
      "Qwen/Qwen2.5-1.5B-Instruct-GGUF"
    );

    // Hosted API also differentiates Max Quality (14B) vs Low Latency (1.5B)
    const hostedQuality = evaluateAdvisorCandidates(optFixtures, {
      task: "chat",
      computeMode: "cpu-only",
      ramGb: 16,
      vramGb: null,
      deploymentMode: "hosted-api",
      dataSensitivity: "public",
      priority: "quality",
    });
    expect(hostedQuality.recommendations[0]?.repoId).toBe(
      "Qwen/Qwen2.5-14B-Instruct"
    );

    const hostedSpeed = evaluateAdvisorCandidates(optFixtures, {
      task: "chat",
      computeMode: "cpu-only",
      ramGb: 16,
      vramGb: null,
      deploymentMode: "hosted-api",
      dataSensitivity: "public",
      priority: "speed",
    });
    expect(hostedSpeed.recommendations[0]?.repoId).toBe(
      "Qwen/Qwen2.5-1.5B-Instruct-GGUF"
    );
  });

  it("syncs Zod schema & spec-validator: accepts 9 GB custom RAM & 160 GB VRAM, rejects 0/-8/5000 and availableRamGb > ramGb", () => {
    // 1. Valid custom 9 GB RAM + 160 GB multi-GPU VRAM pass both Zod & spec-validator
    const validCustomRam = advisorRequestSchema.safeParse({
      task: "chat",
      deploymentMode: "local-offline",
      computeMode: "cpu-only",
      ramGb: 9,
      availableRamGb: 7.5,
      vramGb: null,
      dataSensitivity: "internal",
      priority: "balanced",
    });
    expect(validCustomRam.success).toBe(true);
    expect(
      validateAdvisorSpec({
        task: "chat",
        computeMode: "cpu-only",
        ramGb: 9,
        availableRamGb: 7.5,
        vramGb: null,
        deploymentMode: "local-offline",
        dataSensitivity: "internal",
      }).valid
    ).toBe(true);

    const validCustom160 = advisorRequestSchema.safeParse({
      task: "chat",
      deploymentMode: "private-cloud",
      computeMode: "cloud-gpu",
      ramGb: 64,
      vramGb: 160,
      dataSensitivity: "internal",
      priority: "quality",
    });
    expect(validCustom160.success).toBe(true);

    // 2. Out-of-bounds (0, -8, 5000) rejected by both Zod & spec-validator
    for (const bad of [0, -8, 5000]) {
      expect(
        advisorRequestSchema.safeParse({
          task: "chat",
          deploymentMode: "local-offline",
          computeMode: "cpu-only",
          ramGb: bad,
          vramGb: null,
          dataSensitivity: "internal",
          priority: "balanced",
        }).success
      ).toBe(false);

      expect(
        validateAdvisorSpec({
          task: "chat",
          computeMode: "cpu-only",
          ramGb: bad,
          vramGb: null,
          deploymentMode: "local-offline",
          dataSensitivity: "internal",
        }).valid
      ).toBe(false);
    }

    // 3. availableRamGb > installed ramGb rejected by both Zod & spec-validator
    const overAvailableZod = advisorRequestSchema.safeParse({
      task: "chat",
      deploymentMode: "local-offline",
      computeMode: "cpu-only",
      ramGb: 16,
      availableRamGb: 20,
      vramGb: null,
      dataSensitivity: "internal",
      priority: "balanced",
    });
    expect(overAvailableZod.success).toBe(false);

    const overAvailableSpec = validateAdvisorSpec({
      task: "chat",
      computeMode: "cpu-only",
      ramGb: 16,
      availableRamGb: 20,
      vramGb: null,
      deploymentMode: "local-offline",
      dataSensitivity: "internal",
    });
    expect(overAvailableSpec.valid).toBe(false);
    expect(overAvailableSpec.errors[0]).toMatch(
      /Available RAM cannot exceed installed System RAM \(16 GiB\)/i
    );
  });
});
