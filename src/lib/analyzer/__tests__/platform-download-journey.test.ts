import { describe, expect, it } from "vitest";
import {
  evaluateHardwareCompatibility,
  extractVerifiedModelMetadata,
  resolveCompatibleBackends,
  resolveDeviceClass,
} from "../compatibility-engine";
import {
  buildModelDownloadSummary,
  summarizeDownloadOptionsForUser,
} from "../download-catalog";
import { findDevicePreset } from "../hardware-catalog";
import { buildInstallationSnippets } from "../installation-engine";
import { analyzeLicenseFromId } from "../license-engine";
import {
  checkBackendOsSupport,
  detectClientOsFromNavigator,
  getOsPlatformInfo,
} from "../platform-detection";
import { buildPlatformRunGuide } from "../platform-run-guide";
import type {
  HardwareAnalysis,
  HfModelApiResponse,
  HostedInferenceInfo,
  TaxonomyAnalysis,
} from "../types";

const BASE_TAXONOMY: TaxonomyAnalysis = {
  pipelineTag: "text-generation",
  workloadFamily: "llm",
  taskLabel: "Text Generation (LLM)",
  taskCategory: "Language",
  architecture: "LlamaForCausalLM",
  modelType: "llama",
  baseModel: null,
  languages: ["English"],
  tuningStatus: "instruct",
  baseModelWarning: null,
  quantizationFormat: "GGUF",
  specializations: [],
  contextWindow: {
    tokens: 8192,
    approxWords: 6144,
    sourceField: "max_position_embeddings",
  },
  idealUseCases: [],
  caveats: [],
};

const SMALL_LLM_HW: HardwareAnalysis = {
  workloadFamily: "llm",
  parameterCount: 1_500_000_000,
  parameterBillions: 1.5,
  activeParameterBillions: null,
  isMoE: false,
  nativePrecision: "BF16 (16-bit)",
  embeddingDimension: null,
  parameterDisplay: "1.5B",
  parameterSource: "safetensors",
  memory: {
    fp16Gb: 3.3,
    int8Gb: 1.9,
    int4Gb: 1.2,
    kvCache4kGb: 0.2,
    runtimeOverheadGb: 0.2,
    defaultEvalPrecision: "INT4 (Q4)",
    relevantOptions: [],
  },
  tiers: [],
};

const LARGE_LLM_HW: HardwareAnalysis = {
  ...SMALL_LLM_HW,
  parameterCount: 8_000_000_000,
  parameterBillions: 8.0,
  parameterDisplay: "8B",
  memory: {
    fp16Gb: 16.5,
    int8Gb: 8.8,
    int4Gb: 5.1,
    kvCache4kGb: 0.5,
    runtimeOverheadGb: 0.3,
    defaultEvalPrecision: "INT4 (Q4)",
    relevantOptions: [],
  },
};

const NO_HOSTED: HostedInferenceInfo = {
  available: false,
  status: null,
  providers: [],
};

describe("Platform Detection, Verified Downloads & Connected Run Journey", () => {
  it("separates iOS, iPadOS, Android (despite Linux UA), macOS, Windows, and Linux cleanly", () => {
    expect(
      detectClientOsFromNavigator(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)",
        "iPhone",
        "Apple GPU",
        5
      )
    ).toBe("ios");

    // Modern iPadOS reports MacIntel with multi-touch points
    expect(
      detectClientOsFromNavigator(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
        "MacIntel",
        "Apple GPU",
        5
      )
    ).toBe("ios");

    // Android UAs contain "Linux" — must classify as Android, not desktop Linux
    expect(
      detectClientOsFromNavigator(
        "Mozilla/5.0 (Linux; Android 15; Pixel 9 Pro) AppleWebKit/537.36",
        "Linux armv8l",
        "Mali-G715",
        5
      )
    ).toBe("android");

    expect(
      detectClientOsFromNavigator(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)",
        "MacIntel",
        "Apple M3 Pro",
        0
      )
    ).toBe("macos");

    expect(
      detectClientOsFromNavigator(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
        "Win32",
        "ANGLE (NVIDIA GeForce RTX 4070)",
        0
      )
    ).toBe("windows");

    expect(
      detectClientOsFromNavigator(
        "Mozilla/5.0 (X11; Linux x86_64)",
        "Linux x86_64",
        "NVIDIA RTX 4090",
        0
      )
    ).toBe("linux");
  });

  it("enforces honest OS runtime rules and avoids hardcoded mobile myths", () => {
    // MLX is for macOS Apple Silicon, not ordinary iPhones or Android
    expect(checkBackendOsSupport("mlx", "ios").supported).toBe(false);
    expect(checkBackendOsSupport("mlx", "android").supported).toBe(false);
    expect(checkBackendOsSupport("mlx", "macos").supported).toBe(true);

    // vLLM requires WSL2 on Windows, native on Linux, vllm-metal on Apple Silicon macOS 15+; sglang unsupported on macOS
    expect(checkBackendOsSupport("vllm", "windows").mode).toBe("requires-wsl2");
    expect(checkBackendOsSupport("vllm", "linux").mode).toBe("native");
    expect(checkBackendOsSupport("vllm", "macos").supported).toBe(true);
    expect(checkBackendOsSupport("vllm", "macos").note).toMatch(/vllm-metal/i);
    expect(checkBackendOsSupport("sglang", "macos").supported).toBe(false);

    // iOS limitations do not claim a universal 4.5 GB limit
    const iosInfo = getOsPlatformInfo("ios");
    expect(iosInfo.limitations.join(" ")).not.toContain("4.5 GB");
    expect(iosInfo.limitations.join(" ")).toContain("vary");

    // Android notes acknowledge device/driver-dependent GPU acceleration rather than assuming CPU-only
    const androidInfo = getOsPlatformInfo("android");
    expect(androidInfo.accelerationSummary.toLowerCase()).toContain("depends on");

    // Both android-mobile and apple-iphone-pro map to mobile_arm without mlx
    const androidPreset = findDevicePreset("android-mobile")!;
    const iosPreset = findDevicePreset("apple-iphone-pro")!;
    expect(androidPreset).toBeDefined();
    expect(resolveDeviceClass(androidPreset.platformId, androidPreset)).toBe("mobile_arm");
    expect(resolveDeviceClass(iosPreset.platformId, iosPreset)).toBe("mobile_arm");
    expect(iosPreset.supportedBackends).not.toContain("mlx");
  });

  it("separates download permission, license terms, and redistribution rights honestly", () => {
    const siblings: HfModelApiResponse["siblings"] = [
      { rfilename: "qwen2.5-1.5b-instruct-q4_k_m.gguf", size: 1_120_000_000 },
      { rfilename: "model.safetensors", size: 3_080_000_000 },
      { rfilename: "config.json", size: 1024 },
    ];

    const apacheLicense = analyzeLicenseFromId("apache-2.0");
    const publicSummary = buildModelDownloadSummary(
      "Qwen/Qwen2.5-1.5B-Instruct-GGUF",
      siblings,
      false,
      apacheLicense
    );
    expect(publicSummary.downloadPermission).toBe("public");
    expect(publicSummary.licenseStatus).toBe("allowed");
    expect(publicSummary.commercialUseAllowed).toBe(true);
    expect(publicSummary.files[0]?.format).toBe("GGUF");
    expect(publicSummary.files[0]?.quantTag).toBe("Q4_K_M");
    expect(publicSummary.files[0]?.isSingleFileRunnableCandidate).toBe(true);
    expect(publicSummary.runnabilityCaveat).toContain("does not automatically guarantee");

    const llamaLicense = analyzeLicenseFromId("llama3.1");
    const gatedSummary = buildModelDownloadSummary(
      "meta-llama/Llama-3.1-8B-Instruct",
      siblings,
      true,
      llamaLicense
    );
    expect(gatedSummary.downloadPermission).toBe("gated-approval-required");
    expect(gatedSummary.redistributionNote).toContain("approval");
  });

  it("guides mobile users accurately: local GGUF <= 3B vs needs-smaller-quant vs remote/desktop", () => {
    const androidPreset = findDevicePreset("android-mobile")!;
    const metaSmall = extractVerifiedModelMetadata(
      "Qwen/Qwen2.5-1.5B-Instruct-GGUF",
      {
        id: "Qwen/Qwen2.5-1.5B-Instruct-GGUF",
        pipeline_tag: "text-generation",
        tags: ["gguf"],
        siblings: [
          { rfilename: "qwen2.5-1.5b-instruct-q4_k_m.gguf", size: 1_120_000_000 },
        ],
      },
      { architectures: ["Qwen2ForCausalLM"], model_type: "qwen2" }
    );

    const smallCompat = evaluateHardwareCompatibility(metaSmall, "llm", {
      platformId: "standard-pc",
      devicePresetId: "android-mobile",
      installedMemoryGiB: 8,
      backend: "llama.cpp",
      osFamily: "android",
    });
    const smallInstall = buildInstallationSnippets(
      "Qwen/Qwen2.5-1.5B-Instruct-GGUF",
      null,
      BASE_TAXONOMY,
      SMALL_LLM_HW,
      NO_HOSTED,
      { hasGgufFiles: true, hasChatTemplate: true }
    );
    const smallDownloads = buildModelDownloadSummary(
      "Qwen/Qwen2.5-1.5B-Instruct-GGUF",
      [{ rfilename: "qwen2.5-1.5b-instruct-q4_k_m.gguf", size: 1_120_000_000 }],
      false,
      analyzeLicenseFromId("apache-2.0")
    );

    const mobileOkGuide = buildPlatformRunGuide({
      repoId: "Qwen/Qwen2.5-1.5B-Instruct-GGUF",
      gated: false,
      taxonomy: BASE_TAXONOMY,
      hardware: SMALL_LLM_HW,
      hostedInference: NO_HOSTED,
      installation: smallInstall,
      downloads: smallDownloads,
      osFamily: "android",
      compatibility: smallCompat,
    });
    expect(mobileOkGuide.executionVerdict).toBe("run-locally");
    expect(mobileOkGuide.headlineAction.toLowerCase()).toContain("pocketpal");
    expect(mobileOkGuide.guiApps.some((a) => a.id === "pocketpal-android")).toBe(true);

    // 8B model on 8 GiB mobile should NOT promise local execution
    const metaLarge = extractVerifiedModelMetadata(
      "meta-llama/Llama-3.1-8B-Instruct",
      {
        id: "meta-llama/Llama-3.1-8B-Instruct",
        pipeline_tag: "text-generation",
        siblings: [{ rfilename: "model.safetensors", size: 16_000_000_000 }],
      },
      { architectures: ["LlamaForCausalLM"], model_type: "llama" }
    );
    const largeCompat = evaluateHardwareCompatibility(metaLarge, "llm", {
      platformId: "standard-pc",
      devicePresetId: androidPreset.id,
      installedMemoryGiB: 8,
      backend: "llama.cpp",
      osFamily: "android",
    });
    const mobileHeavyGuide = buildPlatformRunGuide({
      repoId: "meta-llama/Llama-3.1-8B-Instruct",
      gated: true,
      taxonomy: { ...BASE_TAXONOMY, quantizationFormat: null },
      hardware: LARGE_LLM_HW,
      hostedInference: { available: true, status: "live", providers: [{ provider: "hf-inference", status: "live", task: "text-generation", latencyMs: null }] },
      installation: smallInstall,
      osFamily: "android",
      compatibility: largeCompat,
    });
    expect(mobileHeavyGuide.executionVerdict).toBe("needs-remote-or-desktop");
    expect(mobileHeavyGuide.canUseOnlineNow).toBe(true);
    expect(mobileHeavyGuide.headlineAction.toLowerCase()).toContain("online");
    expect(mobileHeavyGuide.guiApps).toEqual([]);

    // Florence-2 on mobile has no compatible backend -> needs-remote-or-desktop
    const florenceMeta = extractVerifiedModelMetadata(
      "microsoft/Florence-2-base",
      {
        id: "microsoft/Florence-2-base",
        library_name: "transformers",
        siblings: [{ rfilename: "model.safetensors", size: 464_000_000 }],
      },
      { architectures: ["Florence2ForConditionalGeneration"] }
    );
    const florenceResolved = resolveCompatibleBackends(
      florenceMeta,
      "llm",
      androidPreset
    );
    expect(florenceResolved.noSupportedBackendOnDevice).toBe(true);
  });

  it("explains multi-part safetensors shards and GGUF quant choices in plain English", () => {
    const shardedSummary = buildModelDownloadSummary(
      "Qwen/Qwen3-8B",
      [
        { rfilename: "model-00001-of-00005.safetensors", size: 3_970_000_000 },
        { rfilename: "model-00002-of-00005.safetensors", size: 3_970_000_000 },
        { rfilename: "model-00003-of-00005.safetensors", size: 3_970_000_000 },
        { rfilename: "model-00004-of-00005.safetensors", size: 3_220_000_000 },
        { rfilename: "model-00005-of-00005.safetensors", size: 1_250_000_000 },
      ],
      false,
      analyzeLicenseFromId("apache-2.0")
    );
    const shardGuide = summarizeDownloadOptionsForUser(shardedSummary);
    expect(shardGuide.kind).toBe("split-parts");
    expect(shardGuide.splitPartCount).toBe(5);
    expect(shardGuide.collapseFilesByDefault).toBe(true);
    expect(shardGuide.entries[0]?.plainBadge).toBe("Part 1 of 5 (needed together)");

    const ggufSummary = buildModelDownloadSummary(
      "Qwen/Qwen3-4B-GGUF",
      [
        { rfilename: "qwen3-4b-q2_k.gguf", size: 1_550_000_000 },
        { rfilename: "qwen3-4b-q4_k_m.gguf", size: 2_500_000_000 },
        { rfilename: "qwen3-4b-q8_0.gguf", size: 4_300_000_000 },
      ],
      false,
      analyzeLicenseFromId("apache-2.0")
    );
    const ggufGuide = summarizeDownloadOptionsForUser(ggufSummary);
    expect(ggufGuide.kind).toBe("pick-one-gguf");
    expect(ggufGuide.collapseFilesByDefault).toBe(false);
    const q4Entry = ggufGuide.entries.find((e) => e.file.quantTag === "Q4_K_M");
    expect(q4Entry?.isRecommended).toBe(true);
    expect(q4Entry?.plainBadge).toContain("Best balance");
  });

  it("routes BitNet 1.58-bit i2_s to bitnet.cpp CLI without LM Studio/Ollama and strips Metal/MLX from Windows/Linux cards", () => {
    const bitnetRepo = "microsoft/bitnet-b1.58-2B-4T-gguf";
    const bitnetSiblings = [
      { rfilename: "ggml-model-i2_s.gguf", size: 1_190_000_000 },
    ];
    const bitnetMeta = extractVerifiedModelMetadata(
      bitnetRepo,
      {
        id: bitnetRepo,
        pipeline_tag: "text-generation",
        tags: ["gguf"],
        siblings: bitnetSiblings,
      },
      {
        architectures: ["BitNetForCausalLM"],
        model_type: "bitnet",
        num_hidden_layers: 30,
        hidden_size: 2560,
        num_attention_heads: 20,
        num_key_value_heads: 5,
        max_position_embeddings: 4096,
      }
    );

    const winCompat = evaluateHardwareCompatibility(bitnetMeta, "llm", {
      platformId: "standard-pc",
      devicePresetId: "cpu-intel-core",
      installedMemoryGiB: 16,
      backend: "bitnet.cpp",
      osFamily: "windows",
    });
    const bitnetInstall = buildInstallationSnippets(
      bitnetRepo,
      null,
      { ...BASE_TAXONOMY, architecture: "BitNetForCausalLM", modelType: "bitnet" },
      SMALL_LLM_HW,
      NO_HOSTED,
      { hasGgufFiles: true, hasChatTemplate: true }
    );
    const bitnetDownloads = buildModelDownloadSummary(
      bitnetRepo,
      bitnetSiblings,
      false,
      analyzeLicenseFromId("mit")
    );
    const bitnetDownloadGuide = summarizeDownloadOptionsForUser(bitnetDownloads, winCompat);
    expect(bitnetDownloadGuide.explanation).toContain("bitnet.cpp");
    expect(bitnetDownloadGuide.entries[0]?.plainBadge).toContain("bitnet.cpp");

    const bitnetWinGuide = buildPlatformRunGuide({
      repoId: bitnetRepo,
      gated: false,
      taxonomy: { ...BASE_TAXONOMY, architecture: "BitNetForCausalLM", modelType: "bitnet" },
      hardware: SMALL_LLM_HW,
      hostedInference: NO_HOSTED,
      installation: bitnetInstall,
      downloads: bitnetDownloads,
      osFamily: "windows",
      compatibility: winCompat,
    });

    expect(bitnetWinGuide.guiApps).toEqual([]);
    expect(bitnetWinGuide.computeTarget).toBe("cpu-only");
    expect(bitnetWinGuide.supportedRuntimes).toEqual(["bitnet.cpp"]);
    expect(bitnetWinGuide.cliRequiredNotice?.title).toBe("CLI / custom runtime required");
    expect(bitnetWinGuide.cliRequiredNotice?.detail).toContain("WSL2");
    expect(bitnetWinGuide.cliRequiredNotice?.detail).toContain("Visual Studio Build Tools");
    expect(bitnetWinGuide.cliOptions[0]?.snippet.id).toBe("bitnet-cpp");
    expect(bitnetWinGuide.cliOptions[0]?.osNote).toContain("WSL2");

    // Standard GGUF on Windows & Linux must never leak macOS-only "Metal" or "MLX" copy
    const qwenRepo = "Qwen/Qwen3-4B-GGUF";
    const qwenInstall = buildInstallationSnippets(
      qwenRepo,
      null,
      BASE_TAXONOMY,
      SMALL_LLM_HW,
      NO_HOSTED,
      { hasGgufFiles: true, hasChatTemplate: true }
    );
    for (const desktopOs of ["windows", "linux"] as const) {
      const desktopGuide = buildPlatformRunGuide({
        repoId: qwenRepo,
        gated: false,
        taxonomy: BASE_TAXONOMY,
        hardware: SMALL_LLM_HW,
        hostedInference: NO_HOSTED,
        installation: qwenInstall,
        osFamily: desktopOs,
        compatibility: null,
      });
      expect(desktopGuide.guiApps.some((a) => a.id === "lm-studio")).toBe(true);
      const lmStudio = desktopGuide.guiApps.find((a) => a.id === "lm-studio")!;
      const serialized = `${lmStudio.summary} ${lmStudio.steps.join(" ")}`;
      expect(serialized).not.toMatch(/\bMetal\b/i);
      expect(serialized).not.toMatch(/\bMLX\b/i);
    }

    // macOS retains Metal and MLX copy appropriately
    const macGuide = buildPlatformRunGuide({
      repoId: qwenRepo,
      gated: false,
      taxonomy: BASE_TAXONOMY,
      hardware: SMALL_LLM_HW,
      hostedInference: NO_HOSTED,
      installation: qwenInstall,
      osFamily: "macos",
      compatibility: null,
    });
    const macLmStudio = macGuide.guiApps.find((a) => a.id === "lm-studio")!;
    expect(`${macLmStudio.summary} ${macLmStudio.steps.join(" ")}`).toContain("Metal");
    expect(macLmStudio.summary).toContain("MLX");
  });
});
