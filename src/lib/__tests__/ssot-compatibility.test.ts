import { describe, expect, it } from "vitest";
import {
  buildReadmeCompatibilityBadge,
  buildSyncedRunCommand,
  CAPABILITY_MATRIX,
  estimateCloudGpuCost,
  estimateDownloadTimes,
  evaluateState,
  extractVerifiedModelMetadata,
  formatDetectionBanner,
  getBackendGuardrailWarning,
  getVariantDisplayLabel,
} from "@/lib/analyzer/compatibility-engine";
import type { HfConfigJson, HfModelApiResponse } from "@/lib/analyzer/types";
import { isMobileGpuOrUa } from "@/components/XRayHardwareSchematics";

const SEVEN_B_META: HfModelApiResponse = {
  id: "mistralai/Mistral-7B-Instruct-v0.3",
  author: "mistralai",
  pipeline_tag: "text-generation",
  library_name: "transformers",
  tags: ["safetensors", "conversational"],
  safetensors: {
    total: 7_248_023_552,
    parameters: { BF16: 7_248_023_552 },
  },
  siblings: [
    { rfilename: "model-00001-of-00003.safetensors", size: 4_950_000_000 },
    { rfilename: "model-00002-of-00003.safetensors", size: 4_950_000_000 },
    { rfilename: "model-00003-of-00003.safetensors", size: 4_600_000_000 },
  ],
};

const SEVEN_B_CONFIG: HfConfigJson = {
  architectures: ["MistralForCausalLM"],
  num_hidden_layers: 32,
  hidden_size: 4096,
  num_attention_heads: 32,
  num_key_value_heads: 8,
  head_dim: 128,
  max_position_embeddings: 32768,
};

const SEVENTY_B_META: HfModelApiResponse = {
  id: "meta-llama/Llama-3.3-70B-Instruct",
  author: "meta-llama",
  pipeline_tag: "text-generation",
  library_name: "transformers",
  tags: ["safetensors"],
  safetensors: {
    total: 70_553_706_496,
    parameters: { BF16: 70_553_706_496 },
  },
  siblings: [
    { rfilename: "model-00001-of-00030.safetensors", size: 141_107_412_992 },
  ],
};

describe("SSOT Hardware Compatibility Engine", () => {
  it("1. Clicking any generated recommendation CTA on 12 GiB or 16 GiB cpu_only + transformers transitions directly to COMPATIBLE in one click", () => {
    const verified = extractVerifiedModelMetadata(
      SEVEN_B_META.id,
      SEVEN_B_META,
      SEVEN_B_CONFIG
    );

    for (const ramGiB of [12, 16]) {
      const initialInput = {
        platformId: "standard-pc" as const,
        devicePresetId: "cpu-intel-core",
        installedMemoryGiB: ramGiB,
        backend: "transformers" as const,
        contextTokens: 4096,
        kvPrecision: "fp16" as const,
        batchSize: 1,
      };

      const verdict = evaluateState({
        meta: verified,
        workloadFamily: "llm",
        input: initialInput,
      });

      // 14.5 GB BF16 cannot fit in 12 GiB or 16 GiB CPU RAM, so it must need quantization
      expect(verdict.deviceClass).toBe("cpu_only");
      expect(verdict.diagnosticStatus).toBe("NEEDS_QUANTIZATION");
      expect(verdict.recommendations.length).toBeGreaterThan(0);

      // Every single generated atomic CTA MUST transition directly to COMPATIBLE
      for (const rec of verdict.recommendations) {
        expect(rec.backend).not.toBe("transformers");
        expect(rec.switchesBackend).toBe(true);
        expect(rec.ctaLabel).toContain(`Switch to ${rec.backend} + `);

        const nextVerdict = evaluateState({
          meta: verified,
          workloadFamily: "llm",
          input: {
            ...initialInput,
            backend: rec.backend,
            variantId: rec.variantId,
          },
        });

        expect(nextVerdict.diagnosticStatus).toBe("COMPATIBLE");
        expect(nextVerdict.outcome).toBe("compatible");
        expect(nextVerdict.backendSupported).toBe(true);
        expect(nextVerdict.headroomBytes).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it("2. No cpu_only state ever outputs FP8, AWQ, GPTQ, or 'larger GPU' in any verdict, variant label, or CTA string", () => {
    const verified7B = extractVerifiedModelMetadata(
      SEVEN_B_META.id,
      SEVEN_B_META,
      SEVEN_B_CONFIG
    );
    const verified70B = extractVerifiedModelMetadata(
      SEVENTY_B_META.id,
      SEVENTY_B_META,
      SEVEN_B_CONFIG
    );

    // Verify Capability Matrix hard rule
    const cpuFormats = Object.values(
      CAPABILITY_MATRIX.cpu_only.supportedQuantFormats
    ).flat();
    expect(cpuFormats).not.toContain("FP8");
    expect(cpuFormats).not.toContain("AWQ");
    expect(cpuFormats).not.toContain("GPTQ");
    expect(cpuFormats).not.toContain("NVFP4");

    const forbidden = /\b(FP8|AWQ|GPTQ|larger GPU)\b/i;

    for (const verified of [verified7B, verified70B]) {
      for (const backend of ["transformers", "llama.cpp", "ollama"] as const) {
        const verdict = evaluateState({
          meta: verified,
          workloadFamily: "llm",
          input: {
            platformId: "standard-pc",
            devicePresetId: "cpu-intel-core",
            installedMemoryGiB: 16,
            backend,
            contextTokens: 4096,
          },
        });

        expect(verdict.headline).not.toMatch(forbidden);
        expect(verdict.explanation).not.toMatch(forbidden);
        expect(verdict.outcomeLabel).not.toMatch(forbidden);

        for (const rec of verdict.recommendations) {
          expect(rec.ctaLabel).not.toMatch(forbidden);
          expect(rec.quantLabel).not.toMatch(forbidden);
        }

        for (const variant of verified.variants) {
          const label = getVariantDisplayLabel(variant, "cpu_only", backend);
          expect(label).not.toMatch(forbidden);
        }
      }
    }

    // 70B on 16 GiB CPU cannot fit even at Q4 -> INSUFFICIENT_MEMORY with System RAM advice
    const oom70B = evaluateState({
      meta: verified70B,
      workloadFamily: "llm",
      input: {
        platformId: "standard-pc",
        devicePresetId: "cpu-intel-core",
        installedMemoryGiB: 16,
        backend: "llama.cpp",
      },
    });
    expect(oom70B.diagnosticStatus).toBe("INSUFFICIENT_MEMORY");
    expect(oom70B.recommendations).toHaveLength(0);
    expect(oom70B.explanation).toContain("System RAM");
    expect(oom70B.explanation).not.toMatch(/larger GPU/i);
  });

  it("3. Detection banner formatting with partial/missing hardware fields never outputs trailing commas or stray dashes", () => {
    expect(
      formatDetectionBanner(
        ["Mali-G68", "—", null, undefined, "", "  ", "-", "unknown"],
        "select your memory tier to continue"
      )
    ).toBe("Detected: Mali-G68 — select your memory tier to continue");

    expect(formatDetectionBanner(["Mali-G68", null, undefined])).toBe(
      "Detected: Mali-G68"
    );

    expect(formatDetectionBanner([null, undefined, "—", ""])).toBeNull();

    // Mobile GPU detection
    expect(isMobileGpuOrUa("Mali-G68 MC4", "Mozilla/5.0 Linux")).toBe(true);
    expect(isMobileGpuOrUa("Adreno (TM) 740", "Mozilla/5.0")).toBe(true);
    expect(isMobileGpuOrUa("Apple Mobile GPU", "iPhone")).toBe(true);
    expect(isMobileGpuOrUa("NVIDIA GeForce RTX 4090", "Windows NT 10.0")).toBe(
      false
    );
  });

  it("4. Proactive runtime guardrail flags transformers on cpu_only and suggests llama.cpp", () => {
    const warning = getBackendGuardrailWarning(
      "cpu_only",
      "transformers",
      ["llama.cpp", "ollama", "transformers"],
      "llm"
    );
    expect(warning).not.toBeNull();
    expect(warning?.recommendedBackend).toBe("llama.cpp");
    expect(warning?.message).toMatch(/CPU/i);

    const noWarning = getBackendGuardrailWarning(
      "cpu_only",
      "llama.cpp",
      ["llama.cpp", "ollama", "transformers"],
      "llm"
    );
    expect(noWarning).toBeNull();
  });

  it("5. buildSyncedRunCommand reflects live backend, KV precision, context length, and batch concurrency", () => {
    const verified = extractVerifiedModelMetadata(
      SEVEN_B_META.id,
      SEVEN_B_META,
      SEVEN_B_CONFIG
    );

    const verdict = evaluateState({
      meta: verified,
      workloadFamily: "llm",
      input: {
        platformId: "standard-pc",
        devicePresetId: "cpu-intel-core",
        installedMemoryGiB: 16,
        backend: "llama.cpp",
        variantId: "theoretical-q4",
        contextTokens: 8192,
        kvPrecision: "q8",
        batchSize: 4,
      },
    });

    const cmd = buildSyncedRunCommand(verified, verdict);
    expect(cmd).toContain("llama-server");
    expect(cmd).toContain("Mistral-7B-Instruct-v0.3-Q4_K_M.gguf");
    expect(cmd).toContain("-c 32768"); // 8192 * 4 concurrent slots
    expect(cmd).toContain("-ctk q8_0 -ctv q8_0");
    expect(cmd).toContain("-np 4");

    const vllmVerdict = evaluateState({
      meta: verified,
      workloadFamily: "llm",
      input: {
        platformId: "workstation-cloud",
        devicePresetId: "cloud-h100-80",
        installedMemoryGiB: 80,
        gpuCount: 2,
        backend: "vllm",
        contextTokens: 16384,
        kvPrecision: "q8",
        batchSize: 8,
      },
    });

    const vllmCmd = buildSyncedRunCommand(verified, vllmVerdict);
    expect(vllmCmd).toContain("vllm serve mistralai/Mistral-7B-Instruct-v0.3");
    expect(vllmCmd).toContain("--max-model-len 16384");
    expect(vllmCmd).toContain("--tensor-parallel-size 2");
    expect(vllmCmd).toContain("--kv-cache-dtype fp8");
    expect(vllmCmd).toContain("--max-num-seqs 8");
  });

  it("6. estimateDownloadTimes, estimateCloudGpuCost, and buildReadmeCompatibilityBadge produce clean output", () => {
    // 14.5 GB checkpoint download estimate
    const dl = estimateDownloadTimes(14_500_000_000);
    expect(dl.summary).toContain("100 Mbps");
    expect(dl.summary).toContain("1 Gbps");

    // Cloud GPU burn rate
    expect(estimateCloudGpuCost("cloud-colab-t4-15", 1)?.label).toBe(
      "$0/hr (Colab Free Tier)"
    );
    const h100x4 = estimateCloudGpuCost("cloud-h100-80", 4);
    expect(h100x4?.hourlyUsd).toBe(10);
    expect(h100x4?.label).toContain("$10/hr");
    expect(estimateCloudGpuCost("cpu-intel-core", 1)).toBeNull();

    // README Compatibility Badge
    const verified = extractVerifiedModelMetadata(
      SEVEN_B_META.id,
      SEVEN_B_META,
      SEVEN_B_CONFIG
    );
    const verdict = evaluateState({
      meta: verified,
      workloadFamily: "llm",
      input: {
        platformId: "standard-pc",
        devicePresetId: "cpu-intel-core",
        installedMemoryGiB: 16,
        backend: "llama.cpp",
        variantId: "theoretical-q4",
      },
    });
    const badge = buildReadmeCompatibilityBadge(verified, verdict);
    expect(badge).toContain("https://img.shields.io/badge/MODELXRAY-");
    expect(badge).toContain("https://modelxray.com/models/mistralai/Mistral-7B-Instruct-v0.3");
    expect(badge).toContain("-10b981?style=flat-square");
  });
});
