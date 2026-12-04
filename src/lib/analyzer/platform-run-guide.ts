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

export interface PlatformRunGuide {
  readonly osInfo: OsPlatformCapability;
  readonly executionVerdict: PlatformExecutionVerdict;
  readonly verdictLabel: string;
  readonly verdictSummary: string;
  readonly storageRequiredLabel: string | null;
  readonly guiApps: readonly GuiApplicationGuide[];
  readonly cliOptions: readonly CliExecutionOption[];
}

function buildGuiAppsForPlatform(
  os: ClientOsFamily,
  repoId: string,
  hasGguf: boolean,
  isTextGen: boolean,
  verdict: PlatformExecutionVerdict
): readonly GuiApplicationGuide[] {
  if (!isTextGen) {
    return [];
  }

  if (os === "ios") {
    if (verdict !== "run-locally") return [];
    return [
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
  }

  if (os === "android") {
    if (verdict !== "run-locally") return [];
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

  // Desktop OS (macOS, Windows, Linux, unknown)
  const apps: GuiApplicationGuide[] = [
    {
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
        "Desktop GUI for browsing, downloading, and chatting with local GGUF (and MLX on Mac) models offline.",
      steps: [
        "Open LM Studio and go to the Discover / Search tab.",
        hasGguf
          ? `Search "${repoId}" (or import your downloaded .gguf file).`
          : `Search "${repoId.split("/")[1] ?? repoId}" and pick a GGUF${os === "macos" ? " or MLX" : ""} quantization that fits your RAM/VRAM.`,
        "Click Load Model and verify GPU/Metal offload layers before chatting.",
      ],
      linkUrl: "https://lmstudio.ai",
      linkLabel: "LM Studio",
    },
    {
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
          : `Pull a matching model tag from Ollama's library or hf.co GGUF mirror.`,
      ],
      linkUrl: "https://ollama.com",
      linkLabel: "Ollama",
    },
  ];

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
      snippet.id === "llama-cpp"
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

  // Determine honest execution verdict (never assume RAM alone = runnable!)
  let executionVerdict: PlatformExecutionVerdict = "run-locally";
  let verdictLabel = "Can run locally with compatible runtime";
  let verdictSummary =
    "Memory, architecture, and runtime requirements appear compatible for this platform. Confirm free disk storage and driver/app versions before running.";

  if (
    compatibility &&
    (!compatibility.backendSupported ||
      compatibility.diagnosticStatus === "BACKEND_UNSUPPORTED")
  ) {
    executionVerdict = "needs-remote-or-desktop";
    verdictLabel = "Use a desktop, workstation, or remote server";
    verdictSummary = `${taxonomy.taskLabel} (${taxonomy.architecture ?? "this architecture"}) lacks a supported on-device runtime on ${osInfo.label}. Run it on a compatible desktop/Linux host or via a remote API.`;
  } else if (compatibility?.diagnosticStatus === "INSUFFICIENT_MEMORY") {
    const canDropToSmallerQuant =
      isTextGen &&
      hardware.parameterBillions !== null &&
      hardware.parameterBillions <= (osInfo.isMobile ? 3.5 : 14);
    if (canDropToSmallerQuant) {
      executionVerdict = "needs-smaller-quant";
      verdictLabel = "Requires a smaller quantization";
      verdictSummary = `The current checkpoint exceeds available ${osInfo.label} memory headroom. Select a lighter quantization (such as Q4_K_M) or smaller context window, or use a remote server.`;
    } else {
      executionVerdict = "needs-remote-or-desktop";
      verdictLabel = osInfo.isMobile
        ? "Too heavy for mobile — use remote server or desktop"
        : "Exceeds local device budget — use remote server or larger GPU";
      verdictSummary = `Even with quantization, memory, OS limits, and runtime overhead exceed this ${osInfo.label} configuration.`;
    }
  } else if (compatibility?.diagnosticStatus === "NEEDS_QUANTIZATION") {
    executionVerdict = "needs-smaller-quant";
    verdictLabel = "Requires a smaller quantization";
    verdictSummary =
      "Full-precision weights do not fit comfortably—switch to a quantized variant (such as Q4_K_M or Q8_0) that matches a supported runtime.";
  } else if (osInfo.isMobile) {
    if (!isTextGen) {
      executionVerdict = "needs-remote-or-desktop";
      verdictLabel = "Recommended for desktop or remote server";
      verdictSummary = `${taxonomy.taskLabel} workloads typically rely on desktop Python runtimes not available natively on ${osInfo.label}.`;
    } else if (!hasGguf && (hardware.parameterBillions ?? 99) <= 4) {
      executionVerdict = "needs-smaller-quant";
      verdictLabel = "Needs a mobile-ready GGUF quantization";
      verdictSummary = `This official repository does not host .gguf weights. Use a verified Q4_K_M GGUF conversion in a mobile app (or run on desktop/remote server) rather than downloading raw safetensors to your phone.`;
    } else if ((hardware.parameterBillions ?? 99) > 4.5) {
      executionVerdict = "needs-remote-or-desktop";
      verdictLabel = "Needs a remote server or desktop";
      verdictSummary = `Models over ~4B parameters generally exceed practical mobile memory, thermal, and storage limits on ${osInfo.label}—even if raw RAM looks close.`;
    } else if (gated && !hostedInference.available) {
      executionVerdict = "needs-smaller-quant";
      verdictLabel = "Requires repository approval before local use";
      verdictSummary =
        "Approval is required to download weights from this gated repository. Once approved, import a fitting Q4 GGUF file in a supported mobile app.";
    } else {
      verdictLabel = `Runnable locally on ${osInfo.label} (with compatible app)`;
      verdictSummary = `Fits mobile memory guidelines when paired with a GGUF-compatible app on ${osInfo.label}. Actual performance still depends on your specific device, OS memory limits, and available storage.`;
    }
  } else if (compatibility === null) {
    verdictLabel = `Check hardware compatibility for ${osInfo.label}`;
    verdictSummary =
      "Select your exact device preset and memory above to verify runtime, format, storage, and memory fit before downloading.";
  }

  const storageBytes =
    compatibility?.memory.checkpointStorageBytes ??
    downloads?.totalWeightBytes ??
    null;
  const storageRequiredLabel =
    storageBytes !== null
      ? `~${(storageBytes / 1024 ** 3).toFixed(1)} GiB free disk space needed`
      : null;

  const guiApps = buildGuiAppsForPlatform(
    osFamily,
    repoId,
    hasGguf,
    isTextGen,
    executionVerdict
  );

  return {
    osInfo,
    executionVerdict,
    verdictLabel,
    verdictSummary,
    storageRequiredLabel,
    guiApps,
    cliOptions,
  };
}
