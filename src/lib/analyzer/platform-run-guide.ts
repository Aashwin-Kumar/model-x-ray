import { resolveMobileProfileForRam } from "@/lib/advisor/mobile-tiers";
import type { CompatibilityReport } from "./compatibility-engine";
import type { ModelDownloadSummary } from "./download-catalog";
import {
  checkBackendOsSupport,
  getOsPlatformInfo,
  type ClientOsFamily,
  type OsPlatformCapability,
} from "./platform-detection";
import type {
  HardwareAnalysis,
  HostedInferenceInfo,
  InstallationSnippet,
  TaxonomyAnalysis,
} from "./types";

export type PlatformExecutionVerdict =
  | "run-locally"
  | "needs-smaller-quant"
  | "needs-remote-or-desktop";

export interface GuiApplicationGuide {
  readonly id: string;
  readonly name: string;
  readonly platformsLabel: string;
  readonly summary: string;
  readonly steps: readonly string[];
  readonly linkUrl: string;
  readonly linkLabel: string;
}

export interface CliExecutionOption {
  readonly snippet: InstallationSnippet;
  readonly osSupportMode: "native" | "requires-wsl2" | "mobile-app" | "unsupported";
  readonly osNote: string;
}

export type SupportedRuntimeId =
  | "bitnet.cpp"
  | "llama.cpp"
  | "ollama"
  | "lmstudio"
  | "mlx"
  | "transformers"
  | "vllm"
  | "sentence-transformers"
  | "diffusers"
  | "faster-whisper";

export type ComputeTargetId = "cpu-only" | "gpu-offload" | "apple-silicon";

export interface CliRequiredNotice {
  readonly title: string;
  readonly summary: string;
  readonly detail: string | null;
}

export interface PlatformRunGuide {
  readonly osInfo: OsPlatformCapability;
  readonly executionVerdict: PlatformExecutionVerdict;
  readonly verdictLabel: string;
  readonly verdictSummary: string;
  readonly headlineAction: string;
  readonly canUseOnlineNow: boolean;
  readonly storageRequiredLabel: string | null;
  readonly supportedRuntimes: readonly SupportedRuntimeId[];
  readonly computeTarget: ComputeTargetId;
  readonly cliRequiredNotice: CliRequiredNotice | null;
  readonly guiApps: readonly GuiApplicationGuide[];
  readonly cliOptions: readonly CliExecutionOption[];
}

function buildGuiAppsForPlatform(
  os: ClientOsFamily,
  repoId: string,
  hasGguf: boolean,
  supportedRuntimes: readonly SupportedRuntimeId[],
  computeTarget: ComputeTargetId,
  verdict: PlatformExecutionVerdict
): readonly GuiApplicationGuide[] {
  const supportsLmStudio = supportedRuntimes.includes("lmstudio");
  const supportsOllama = supportedRuntimes.includes("ollama");
  const supportsMobileGguf = supportedRuntimes.includes("llama.cpp");

  if (!supportsLmStudio && !supportsOllama && !supportsMobileGguf) {
    return [];
  }

  if (os === "ios") {
    if (verdict !== "run-locally" || !supportsMobileGguf) return [];
    const apps: GuiApplicationGuide[] = [
      {
        id: "pocketpal-ios",
        name: "PocketPal AI (iOS)",
        platformsLabel: "iPhone & iPad",
        summary: hasGguf
          ? "Offline GGUF runner built on llama.cpp for iOS devices."
          : "Supports GGUF models; import a compatible smaller GGUF quant if available.",
        steps: [
          "Install PocketPal AI from the iOS App Store.",
          hasGguf
            ? `Download a fitting .gguf file above or search "${repoId}" inside PocketPal.`
            : `Search for a smaller Q4_K_M GGUF quantization of ${repoId.split("/")[1] ?? repoId} inside PocketPal.`,
          "Verify you have enough free iPhone/iPad storage and close heavy background apps before loading.",
        ],
        linkUrl: "https://github.com/a-ghorbani/pocketpal-ai",
        linkLabel: "PocketPal AI",
      },
    ];
    if (/gemma|qwen/i.test(repoId)) {
      apps.push({
        id: "google-edge-gallery-ios",
        name: "Google AI Edge Gallery",
        platformsLabel: "iOS & Android · LiteRT",
        summary:
          "Official open-source Google showcase app for running LiteRT-packaged edge models (such as Gemma E2B/E4B & Qwen) offline.",
        steps: [
          "Install Google AI Edge Gallery from the App Store or GitHub Releases.",
          "Pick the LiteRT-packaged mobile variant from the in-app catalog (uses less RAM than raw safetensors).",
        ],
        linkUrl: "https://github.com/google-ai-edge/gallery",
        linkLabel: "AI Edge Gallery",
      });
    }
    return apps;
  }

  if (os === "android") {
    if (verdict !== "run-locally" || !supportsMobileGguf) return [];
    return [
      {
        id: "pocketpal-android",
        name: "PocketPal AI (Android)",
        platformsLabel: "Android ARM64",
        summary:
          "Runs local GGUF models via llama.cpp; GPU/CPU acceleration depends on your device chipset and driver.",
        steps: [
          "Install PocketPal AI from Google Play or GitHub Releases.",
          hasGguf
            ? "Download the compatible .gguf file above and import it as a local model."
            : `Search for a Q4_K_M GGUF build of ${repoId.split("/")[1] ?? repoId} inside the app.`,
          "Ensure free internal storage exceeds the file size and test generation speed on your chipset.",
        ],
        linkUrl: "https://github.com/a-ghorbani/pocketpal-ai",
        linkLabel: "PocketPal AI",
      },
      {
        id: "google-edge-gallery-android",
        name: "Google AI Edge Gallery",
        platformsLabel: "Android · LiteRT-LM",
        summary:
          "Google AI Edge app optimized for Gemma E2B/E4B & compact open models using LiteRT CPU/GPU/NPU acceleration.",
        steps: [
          "Install Google AI Edge Gallery from Google Play or GitHub Releases.",
          "Select a LiteRT mobile model inside the app to benchmark speed and offline chat.",
        ],
        linkUrl: "https://github.com/google-ai-edge/gallery",
        linkLabel: "AI Edge Gallery",
      },
      {
        id: "chatterui-android",
        name: "ChatterUI",
        platformsLabel: "Android",
        summary:
          "Local Android chat front-end with GGUF / llama.cpp support and remote API fallback.",
        steps: [
          "Install ChatterUI and open the Local Models manager.",
          "Select the downloaded .gguf file and pick a safe context size (e.g., 2K–4K) for mobile RAM.",
        ],
        linkUrl: "https://github.com/Vali-98/ChatterUI",
        linkLabel: "ChatterUI",
      },
    ];
  }

  // Desktop OS (macOS, Windows, Linux, unknown) — rendered strictly from supportedRuntimes + computeTarget
  const apps: GuiApplicationGuide[] = [];
  const shortModelName = repoId.split("/")[1] ?? repoId;

  if (supportsLmStudio) {
    const offloadStep =
      os === "macos"
        ? "Click Load Model and verify Metal GPU offload layers before chatting."
        : computeTarget === "cpu-only"
          ? "Click Load Model and keep GPU offload at 0 layers for CPU inference before chatting."
          : "Click Load Model and configure GPU layer offload (CUDA/Vulkan, or CPU fallback) before chatting.";

    apps.push({
      id: "lm-studio",
      name: "LM Studio",
      platformsLabel:
        os === "macos"
          ? "macOS (Apple Silicon)"
          : os === "windows"
            ? "Windows"
            : os === "linux"
              ? "Linux (AppImage)"
              : "macOS · Windows · Linux",
      summary:
        os === "macos"
          ? "Desktop GUI for browsing, downloading, and chatting with local GGUF and MLX models offline."
          : "Desktop GUI for browsing, downloading, and chatting with local GGUF models offline.",
      steps: [
        "Open LM Studio and go to the Discover / Search tab.",
        hasGguf
          ? `Search "${repoId}" (or import your downloaded .gguf file).`
          : `Search "${shortModelName}" and pick a GGUF${os === "macos" ? " or MLX" : ""} quantization that fits your RAM/VRAM.`,
        offloadStep,
      ],
      linkUrl: "https://lmstudio.ai",
      linkLabel: "LM Studio",
    });
  }

  if (supportsOllama) {
    apps.push({
      id: "ollama-app",
      name: "Ollama Desktop",
      platformsLabel:
        os === "macos"
          ? "macOS"
          : os === "windows"
            ? "Windows"
            : os === "linux"
              ? "Linux"
              : "macOS · Windows · Linux",
      summary:
        "Lightweight local model manager and background server with 1-command downloads.",
      steps: [
        "Install Ollama for your operating system.",
        hasGguf
          ? `Run: ollama run hf.co/${repoId}`
          : "Pull a matching model tag from Ollama's library or hf.co GGUF mirror.",
      ],
      linkUrl: "https://ollama.com",
      linkLabel: "Ollama",
    });
  }

  return apps;
}

/**
 * Resolves a complete, honest, platform-aware run & download verdict connecting
 * compatibility, OS constraints, GUI applications, and CLI snippets.
 */
export function buildPlatformRunGuide(options: {
  readonly repoId: string;
  readonly gated: boolean;
  readonly taxonomy: TaxonomyAnalysis;
  readonly hardware: HardwareAnalysis;
  readonly hostedInference: HostedInferenceInfo;
  readonly installation: readonly InstallationSnippet[];
  readonly downloads?: ModelDownloadSummary;
  readonly osFamily: ClientOsFamily;
  readonly compatibility: CompatibilityReport | null;
}): PlatformRunGuide {
  const {
    repoId,
    gated,
    taxonomy,
    hardware,
    hostedInference,
    installation,
    downloads,
    osFamily,
    compatibility,
  } = options;

  const osInfo = getOsPlatformInfo(osFamily);
  const isTextGen = taxonomy.workloadFamily === "llm";
  const hasGguf =
    downloads?.files.some((f) => f.format === "GGUF") ??
    (taxonomy.quantizationFormat?.startsWith("GGUF") ?? false);

  const cliOptions: CliExecutionOption[] = installation.map((snippet) => {
    const backendGuess =
      snippet.id === "bitnet-cpp"
        ? "bitnet.cpp"
        : snippet.id === "llama-cpp"
          ? "llama.cpp"
          : snippet.id === "vllm"
            ? "vllm"
            : snippet.id === "ollama"
              ? "ollama"
              : snippet.id === "sentence-transformers"
                ? "sentence-transformers"
                : snippet.id === "transformers" || snippet.id === "transformers-asr"
                  ? "transformers"
                  : null;

    if (!backendGuess) {
      return {
        snippet,
        osSupportMode: "native",
        osNote: snippet.note,
      };
    }

    const support = checkBackendOsSupport(backendGuess, osFamily);
    return {
      snippet,
      osSupportMode: support.mode,
      osNote: support.note,
    };
  });

  const isNative1Bit =
    Boolean(compatibility?.selectedVariant?.supportedBackends.includes("bitnet.cpp")) ||
    installation.some((s) => s.id === "bitnet-cpp") ||
    /bitnet|b1\.58|1\.58-?bit|ternary/i.test(
      `${repoId} ${taxonomy.architecture ?? ""} ${taxonomy.modelType ?? ""} ${hardware.nativePrecision ?? ""} ${taxonomy.quantizationFormat ?? ""}`
    );

  const selectedVariantBackends =
    compatibility?.selectedVariant?.supportedBackends ?? [];

  const isMlxOnly =
    Boolean(taxonomy.quantizationFormat?.toLowerCase().includes("mlx")) ||
    /(?:^|\/|[-_])mlx(?:$|[-_])/i.test(repoId) ||
    (selectedVariantBackends.length > 0 &&
      selectedVariantBackends.every((b) => b === "mlx"));

  const supportedRuntimes: SupportedRuntimeId[] = (() => {
    if (isNative1Bit) {
      const hasTransformers =
        installation.some((s) => s.id === "transformers") ||
        selectedVariantBackends.includes("transformers");
      return hasTransformers ? ["bitnet.cpp", "transformers"] : ["bitnet.cpp"];
    }
    if (isMlxOnly) {
      return ["mlx"];
    }
    if (taxonomy.workloadFamily === "embedding") {
      return ["sentence-transformers", "transformers"];
    }
    if (taxonomy.workloadFamily === "classifier") {
      return ["transformers"];
    }
    if (taxonomy.workloadFamily === "diffusion") {
      return ["diffusers", "transformers"];
    }
    if (taxonomy.workloadFamily === "audio") {
      return /whisper/i.test(`${repoId} ${taxonomy.architecture ?? ""}`)
        ? ["faster-whisper", "transformers"]
        : ["transformers"];
    }
    if (
      !isTextGen ||
      (selectedVariantBackends.length === 1 &&
        selectedVariantBackends[0] === "transformers")
    ) {
      return ["transformers"];
    }
    const runtimes: SupportedRuntimeId[] = ["llama.cpp", "ollama", "lmstudio", "transformers"];
    if (osFamily === "macos") runtimes.push("mlx");
    if (installation.some((s) => s.id === "vllm")) runtimes.push("vllm");
    return runtimes;
  })();

  const computeTarget: ComputeTargetId = isNative1Bit
    ? "cpu-only"
    : osFamily === "macos"
      ? "apple-silicon"
      : compatibility?.deviceClass === "cpu_only"
        ? "cpu-only"
        : "gpu-offload";

  // Determine honest execution verdict & plain-English next action (never promise fake steps!)
  let executionVerdict: PlatformExecutionVerdict = "run-locally";
  let verdictLabel = `Ready to run on ${osInfo.label}`;
  let verdictSummary = isNative1Bit
    ? "Memory, format, and CPU lookup-table runtime (bitnet.cpp) match this machine. Make sure you have enough free storage before downloading."
    : "Memory, format, and runtime match this machine. Make sure you have enough free storage before downloading.";
  let headlineAction =
    "Use an easy app (LM Studio / Ollama) or copy the terminal command below.";
  const canUseOnlineNow = hostedInference.available;

  if (
    compatibility &&
    (!compatibility.backendSupported ||
      compatibility.diagnosticStatus === "BACKEND_UNSUPPORTED")
  ) {
    executionVerdict = "needs-remote-or-desktop";
    verdictLabel = osInfo.isMobile
      ? `Won't run on ${osInfo.label}`
      : "Needs a different OS or GPU runtime";
    verdictSummary = osInfo.isMobile
      ? `${taxonomy.taskLabel} requires desktop or server software that doesn't run on phones.`
      : `${taxonomy.taskLabel} (${taxonomy.architecture ?? "this architecture"}) lacks a supported runtime on this ${osInfo.label} setup.`;
    headlineAction = canUseOnlineNow
      ? "Use it online via a hosted provider below, or check your PC / Mac / Linux server specs instead."
      : "Pick a supported computer or Linux cloud GPU above instead of running locally here.";
  } else if (compatibility?.diagnosticStatus === "INSUFFICIENT_MEMORY") {
    const canDropToSmallerQuant =
      isTextGen &&
      hardware.parameterBillions !== null &&
      hardware.parameterBillions <= (osInfo.isMobile ? 3.5 : 14);
    if (canDropToSmallerQuant) {
      executionVerdict = "needs-smaller-quant";
      verdictLabel = osInfo.isMobile
        ? "Needs a smaller version to fit on a phone"
        : "Needs a smaller version to fit cleanly";
      verdictSummary = `This version exceeds your ${osInfo.label} memory budget. Pick a lighter quantization (such as Q4_K_M) or use a remote server.`;
      headlineAction = osInfo.isMobile
        ? "Look for a Q4_K_M GGUF version in PocketPal AI, or use it online instead."
        : "Switch to a smaller quantization (Q4_K_M) in the hardware selector above.";
    } else {
      executionVerdict = "needs-remote-or-desktop";
      verdictLabel = osInfo.isMobile
        ? `Won't run on ${osInfo.label} (too heavy)`
        : "Too large for this machine";
      verdictSummary = osInfo.isMobile
        ? "Even compressed, this model needs more memory and sustained compute than a phone provides."
        : `Even compressed, this model exceeds your ${osInfo.label} memory budget.`;
      headlineAction = canUseOnlineNow
        ? "Use it online without downloading, or check specs for a larger PC, Mac, or cloud GPU."
        : "Check specs for a larger PC, Mac, or cloud GPU instead.";
    }
  } else if (compatibility?.diagnosticStatus === "NEEDS_QUANTIZATION") {
    executionVerdict = "needs-smaller-quant";
    verdictLabel = "Switch to a compressed (4-bit) runtime to fit";
    verdictSummary =
      osFamily === "macos"
        ? "The full-size 16-bit files won't fit comfortably here. Run the 4-bit quantized version instead (llama.cpp / Ollama / MLX)."
        : "The full-size 16-bit files won't fit comfortably here. Run the 4-bit quantized version instead (llama.cpp / Ollama).";
    headlineAction =
      "Switch the runtime above to llama.cpp or Ollama, or pull the Q4 version directly.";
  } else if (osInfo.isMobile) {
    const installedGiB = compatibility
      ? compatibility.installedMemoryBytes / 1024 ** 3
      : 8;
    const mobileCapB = resolveMobileProfileForRam(
      installedGiB,
      osFamily === "ios" ? "ios" : "android"
    ).maxParamBillions;
    if (isNative1Bit) {
      if (osFamily === "android") {
        verdictLabel = "Runs on Android via Termux + bitnet.cpp (CLI setup)";
        verdictSummary =
          "PocketPal AI and Ollama cannot load i2_s 1.58-bit ternary GGUFs. Compile microsoft/BitNet inside Termux + proot-distro Debian on ARM64, or run on desktop.";
        headlineAction =
          "PocketPal AI does not support i2_s yet — compile bitnet.cpp via Termux on Android, or use a desktop host.";
      } else {
        executionVerdict = "needs-remote-or-desktop";
        verdictLabel = "No App Store runner for BitNet i2_s yet";
        verdictSummary =
          "PocketPal AI and standard iOS GGUF apps only support llama.cpp weights, not Microsoft's custom i2_s ternary format.";
        headlineAction = canUseOnlineNow
          ? "Use it online from your phone, or run bitnet.cpp on your PC / Mac / Linux machine."
          : "Run microsoft/BitNet (bitnet.cpp) on your PC, Mac, or Linux machine instead.";
      }
    } else if (!isTextGen) {
      executionVerdict = "needs-remote-or-desktop";
      verdictLabel = `Won't run on ${osInfo.label}`;
      verdictSummary = `${taxonomy.taskLabel} models need desktop Python libraries that aren't available natively on phones.`;
      headlineAction = canUseOnlineNow
        ? "Use this model online, or check your PC / Mac / cloud GPU specs instead."
        : "Check your PC, Mac, or cloud GPU specs above instead.";
    } else if (!hasGguf && (hardware.parameterBillions ?? 99) <= mobileCapB) {
      executionVerdict = "needs-smaller-quant";
      verdictLabel = "Don't download raw files here — needs a GGUF version";
      verdictSummary =
        "This page only lists full desktop files, not phone-ready GGUF files. Don't download them directly to your phone.";
      headlineAction = canUseOnlineNow
        ? "Use it online, or search for a Q4_K_M GGUF version inside PocketPal AI."
        : "Install PocketPal AI and search inside it for a Q4_K_M GGUF version.";
    } else if ((hardware.parameterBillions ?? 99) > mobileCapB) {
      executionVerdict = "needs-remote-or-desktop";
      verdictLabel = `Won't run well on ${Math.round(installedGiB)} GB ${osInfo.label}`;
      verdictSummary = `Models over ~${mobileCapB}B exceed practical memory and thermal limits on a ${Math.round(installedGiB)} GB ${osInfo.label} device.`;
      headlineAction = canUseOnlineNow
        ? "Use it online from your phone, or switch above to check your PC / Mac."
        : "Switch the target device above to a higher-RAM phone, PC, Mac, or cloud server.";
    } else if (gated && !hostedInference.available) {
      executionVerdict = "needs-smaller-quant";
      verdictLabel = "Creator approval needed before downloading";
      verdictSummary =
        "This model requires creator approval on Hugging Face before anyone can download the files.";
      headlineAction =
        "Request access on the official model page first, then load a Q4 GGUF file in PocketPal AI.";
    } else {
      verdictLabel = `Can run on ${osInfo.label} (compact model)`;
      verdictSummary = `Small enough for GGUF phone apps on ${osInfo.label}. Real speed still depends on your exact phone chip, free storage, and OS memory limits.`;
      headlineAction = hasGguf
        ? "Install PocketPal AI (or ChatterUI), download the Q4 GGUF file below, and open it in the app."
        : "Install PocketPal AI and search for the Q4 GGUF file inside the app.";
    }
  } else if (compatibility === null) {
    verdictLabel = `Pick your ${osInfo.label} hardware above to verify fit`;
    verdictSummary =
      "Choose your CPU, RAM, or GPU above to confirm whether this model fits locally before downloading anything.";
    headlineAction =
      "Scroll up to Hardware Check to test your exact machine, or browse the files/commands below.";
  }

  const storageBytes =
    compatibility?.memory.checkpointStorageBytes ??
    downloads?.totalWeightBytes ??
    null;
  const storageRequiredLabel =
    storageBytes !== null
      ? `~${(storageBytes / 1024 ** 3).toFixed(1)} GiB free space needed`
      : null;

  const guiApps = buildGuiAppsForPlatform(
    osFamily,
    repoId,
    hasGguf,
    supportedRuntimes,
    computeTarget,
    executionVerdict
  );

  let cliRequiredNotice: CliRequiredNotice | null = null;
  if (!osInfo.isMobile && guiApps.length === 0 && executionVerdict === "run-locally") {
    if (isNative1Bit) {
      cliRequiredNotice = {
        title: "CLI / custom runtime required",
        summary:
          "No official one-click GUI app — BitNet uses a custom 1.58-bit ternary format (i2_s) built for microsoft/BitNet (bitnet.cpp) CPU kernels, not standard llama.cpp.",
        detail:
          osFamily === "windows"
            ? "LM Studio and Ollama Desktop fail to load i2_s files. On Windows, run bitnet.cpp inside WSL2 (Ubuntu, recommended) or build natively with Visual Studio Build Tools, Clang/LLVM, CMake, and Python."
            : "LM Studio and Ollama Desktop cannot load i2_s files. Clone and run microsoft/BitNet (bitnet.cpp) using the terminal setup below.",
      };
      headlineAction =
        osFamily === "windows"
          ? "Use bitnet.cpp in Terminal / Code below (via WSL2 Ubuntu or VS Build Tools + Clang + CMake) — LM Studio & Ollama cannot load i2_s."
          : "Use bitnet.cpp in Terminal / Code below — LM Studio & Ollama cannot load i2_s.";
    } else if (isMlxOnly) {
      cliRequiredNotice = {
        title: "Apple Silicon MLX runtime required",
        summary:
          "This repository packages Apple MLX weights rather than standard cross-platform GGUF files.",
        detail:
          osFamily === "macos"
            ? "Run with Apple's mlx-lm toolkit or LM Studio's Mac MLX engine."
            : `MLX targets Apple Silicon Macs and cannot run in LM Studio or Ollama on ${osInfo.label}.`,
      };
      headlineAction =
        osFamily === "macos"
          ? "Run via MLX on Apple Silicon below."
          : `Switch to Apple Silicon macOS or choose a standard GGUF / safetensors model for ${osInfo.label}.`;
    } else {
      cliRequiredNotice = {
        title: "Terminal / Python runtime required",
        summary:
          "This model runs through Python / CLI libraries rather than LM Studio or Ollama Desktop.",
        detail: null,
      };
      headlineAction = "Run the Terminal / Python command below on your machine.";
    }
  }

  return {
    osInfo,
    executionVerdict,
    verdictLabel,
    verdictSummary,
    headlineAction,
    canUseOnlineNow,
    storageRequiredLabel,
    supportedRuntimes,
    computeTarget,
    cliRequiredNotice,
    guiApps,
    cliOptions,
  };
}
