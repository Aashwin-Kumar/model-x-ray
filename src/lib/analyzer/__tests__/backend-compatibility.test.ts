import { describe, expect, it } from "vitest";
import {
  evaluateHardwareCompatibility,
  extractVerifiedModelMetadata,
  normalizeHardwareInputForModel,
  resolveCompatibleBackends,
} from "../compatibility-engine";
import { findDevicePreset } from "../hardware-catalog";
import type { HfConfigJson, HfModelApiResponse } from "../types";

const INTEL_CPU = findDevicePreset("cpu-intel-core")!;
const APPLE_MAC = findDevicePreset("apple-m-pro")!;
const IPHONE_PRO = findDevicePreset("apple-iphone-pro")!;
const RTX_4060 = findDevicePreset("gpu-rtx-4060-8")!;
const H100_CLOUD = findDevicePreset("cloud-h100-80")!;

describe("Model × Device Backend Compatibility Resolver", () => {
  it("restricts microsoft/Florence-2-base strictly to transformers (never offers llama.cpp, ollama, vllm, or mlx)", () => {
    const hfMeta: HfModelApiResponse = {
      id: "microsoft/Florence-2-base",
      author: "microsoft",
      pipeline_tag: "image-text-to-text",
      library_name: "transformers",
      tags: ["transformers", "safetensors", "florence2"],
      safetensors: { total: 232_000_000, parameters: { F16: 232_000_000 } },
      siblings: [
        { rfilename: "model.safetensors", size: 464_000_000 },
        { rfilename: "config.json", size: 2048 },
      ],
    };
    const config: HfConfigJson = {
      architectures: ["Florence2ForConditionalGeneration"],
      model_type: "florence2",
    };

    const verified = extractVerifiedModelMetadata(
      "microsoft/Florence-2-base",
      hfMeta,
      config
    );

    // Must not fabricate theoretical GGUF/llama.cpp variants for Florence-2
    expect(verified.variants.map((v) => v.id)).toEqual(["official-primary"]);
    expect(verified.variants[0]?.supportedBackends).toEqual(["transformers"]);

    // On Intel CPU, Apple Silicon, RTX 4060, H100 -> ONLY transformers is offered
    for (const preset of [INTEL_CPU, APPLE_MAC, RTX_4060, H100_CLOUD]) {
      const resolved = resolveCompatibleBackends(verified, "llm", preset);
      expect(resolved.compatible).toEqual(["transformers"]);
      expect(resolved.defaultBackend).toBe("transformers");
      expect(resolved.compatible).not.toContain("llama.cpp");
      expect(resolved.compatible).not.toContain("ollama");
      expect(resolved.noSupportedBackendOnDevice).toBe(false);
    }

    // On mobile iPhone (no Python runtime), reports noSupportedBackendOnDevice upfront
    const iphoneResolved = resolveCompatibleBackends(verified, "llm", IPHONE_PRO);
    expect(iphoneResolved.compatible).toEqual([]);
    expect(iphoneResolved.noSupportedBackendOnDevice).toBe(true);

    // Persisted Intel CPU + llama.cpp profile auto-normalizes to transformers for Florence-2
    const normalized = normalizeHardwareInputForModel(verified, "llm", {
      platformId: "standard-pc",
      devicePresetId: "cpu-intel-core",
      installedMemoryGiB: 16,
      backend: "llama.cpp",
    });
    expect(normalized.backend).toBe("transformers");

    const report = evaluateHardwareCompatibility(verified, "llm", normalized);
    expect(report.backend).toBe("transformers");
    expect(report.backendSupported).toBe(true);
  });

  it("maps Diffusion models to diffusers + transformers on GPUs/Mac and excludes llama.cpp/vllm", () => {
    const hfMeta: HfModelApiResponse = {
      id: "stabilityai/sdxl-turbo",
      author: "stabilityai",
      pipeline_tag: "text-to-image",
      library_name: "diffusers",
      tags: ["diffusers", "safetensors"],
      safetensors: { total: 2_600_000_000, parameters: { F16: 2_600_000_000 } },
      siblings: [{ rfilename: "model.safetensors", size: 5_200_000_000 }],
    };

    const verified = extractVerifiedModelMetadata(
      "stabilityai/sdxl-turbo",
      hfMeta,
      null
    );

    const gpuResolved = resolveCompatibleBackends(verified, "diffusion", RTX_4060);
    expect(gpuResolved.compatible).toEqual(["transformers", "diffusers"]);
    expect(gpuResolved.defaultBackend).toBe("diffusers");
    expect(gpuResolved.compatible).not.toContain("llama.cpp");
    expect(gpuResolved.compatible).not.toContain("vllm");
  });

  it("maps Embedding models to sentence-transformers + transformers and defaults to sentence-transformers", () => {
    const hfMeta: HfModelApiResponse = {
      id: "BAAI/bge-base-en-v1.5",
      author: "BAAI",
      pipeline_tag: "feature-extraction",
      library_name: "sentence-transformers",
      tags: ["sentence-transformers", "safetensors"],
      safetensors: { total: 109_000_000, parameters: { F32: 109_000_000 } },
      siblings: [{ rfilename: "model.safetensors", size: 438_000_000 }],
    };

    const verified = extractVerifiedModelMetadata(
      "BAAI/bge-base-en-v1.5",
      hfMeta,
      null
    );

    const macResolved = resolveCompatibleBackends(verified, "embedding", APPLE_MAC);
    expect(macResolved.compatible).toEqual([
      "transformers",
      "sentence-transformers",
    ]);
    expect(macResolved.defaultBackend).toBe("sentence-transformers");
    expect(macResolved.compatible).not.toContain("mlx");
    expect(macResolved.compatible).not.toContain("llama.cpp");
  });

  it("distinguishes Whisper ASR (faster-whisper + transformers) from non-Whisper Audio/TTS (transformers only)", () => {
    const whisperMeta = extractVerifiedModelMetadata(
      "openai/whisper-large-v3-turbo",
      {
        id: "openai/whisper-large-v3-turbo",
        author: "openai",
        pipeline_tag: "automatic-speech-recognition",
        tags: ["whisper", "safetensors"],
        safetensors: { total: 809_000_000, parameters: { F16: 809_000_000 } },
        siblings: [{ rfilename: "model.safetensors", size: 1_620_000_000 }],
      },
      { architectures: ["WhisperForConditionalGeneration"] }
    );

    const whisperResolved = resolveCompatibleBackends(
      whisperMeta,
      "audio",
      INTEL_CPU
    );
    expect(whisperResolved.compatible).toEqual([
      "transformers",
      "faster-whisper",
    ]);
    expect(whisperResolved.defaultBackend).toBe("faster-whisper");

    const ttsMeta = extractVerifiedModelMetadata(
      "ai4bharat/IndicF5",
      {
        id: "ai4bharat/IndicF5",
        author: "ai4bharat",
        pipeline_tag: "text-to-speech",
        tags: ["safetensors"],
        safetensors: { total: 351_000_000, parameters: { F32: 351_000_000 } },
        siblings: [{ rfilename: "model.safetensors", size: 1_400_000_000 }],
      },
      null
    );

    const ttsResolved = resolveCompatibleBackends(ttsMeta, "audio", INTEL_CPU);
    expect(ttsResolved.compatible).toEqual(["transformers"]);
    expect(ttsResolved.defaultBackend).toBe("transformers");
    expect(ttsResolved.compatible).not.toContain("faster-whisper");
  });

  it("restricts GGUF-only repos strictly to llama.cpp + ollama", () => {
    const ggufMeta = extractVerifiedModelMetadata(
      "Qwen/Qwen2.5-7B-Instruct-GGUF",
      {
        id: "Qwen/Qwen2.5-7B-Instruct-GGUF",
        author: "Qwen",
        pipeline_tag: "text-generation",
        tags: ["gguf"],
        siblings: [{ rfilename: "qwen2.5-7b-q4_k_m.gguf", size: 4_680_000_000 }],
      },
      null
    );

    const gpuResolved = resolveCompatibleBackends(ggufMeta, "llm", RTX_4060);
    expect(gpuResolved.compatible).toEqual(["llama.cpp", "ollama"]);
    expect(gpuResolved.defaultBackend).toBe("llama.cpp");
    expect(gpuResolved.compatible).not.toContain("vllm");
    expect(gpuResolved.compatible).not.toContain("transformers");
  });
});
