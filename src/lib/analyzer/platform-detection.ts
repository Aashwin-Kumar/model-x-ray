import type { InferenceBackendId } from "./hardware-catalog";

export type ClientOsFamily =
  | "ios"
  | "android"
  | "macos"
  | "windows"
  | "linux"
  | "unknown";

export interface OsPlatformCapability {
  readonly os: ClientOsFamily;
  readonly label: string;
  readonly isMobile: boolean;
  readonly supportsNativePythonStack: boolean;
  readonly supportsNativeVllm: boolean;
  readonly supportsNativeMlx: boolean;
  readonly accelerationSummary: string;
  readonly limitations: readonly string[];
}

export const CLIENT_OS_OPTIONS: ReadonlyArray<{
  readonly id: ClientOsFamily;
  readonly label: string;
  readonly shortLabel: string;
}> = [
  { id: "macos", label: "macOS (Apple Silicon / Intel)", shortLabel: "macOS" },
  { id: "windows", label: "Windows (x86-64 / ARM64)", shortLabel: "Windows" },
  { id: "linux", label: "Linux (Desktop / Server)", shortLabel: "Linux" },
  { id: "ios", label: "iOS / iPadOS (Apple Mobile)", shortLabel: "iOS" },
  { id: "android", label: "Android (ARM64 Mobile)", shortLabel: "Android" },
];

const OS_CAPABILITY_TABLE: Readonly<
  Record<ClientOsFamily, OsPlatformCapability>
> = {
  ios: {
    os: "ios",
    label: "iOS / iPadOS",
    isMobile: true,
    supportsNativePythonStack: false,
    supportsNativeVllm: false,
    supportsNativeMlx: false,
    accelerationSummary:
      "Metal GPU / Apple Neural Engine via dedicated iOS apps (varies by iPhone/iPad chip and iOS version).",
    limitations: [
      "App memory limits vary significantly by device generation and iOS version—there is no single fixed memory cap.",
      "Standard Python runtimes (Transformers, PyTorch, vLLM) and desktop mlx_lm CLI workflows do not run natively on iOS.",
      "Requires lightweight quantized or mobile-packaged weights (e.g., GGUF Q4) and sufficient free device storage.",
    ],
  },
  android: {
    os: "android",
    label: "Android",
    isMobile: true,
    supportsNativePythonStack: false,
    supportsNativeVllm: false,
    supportsNativeMlx: false,
    accelerationSummary:
      "GPU/NPU acceleration (OpenCL, Vulkan, Hexagon/NNAPI) depends on the specific SoC, driver, and runtime; CPU ARM64 NEON is the baseline fallback.",
    limitations: [
      "Available memory and background app termination vary across OEMs and Android versions; browser RAM hints are only approximate.",
      "GPU acceleration is not universal—it depends on your device chipset, GPU driver, and chosen mobile app or runtime.",
      "Desktop Python servers (vLLM, SGLang, CUDA Transformers) and MLX are not supported natively on Android.",
    ],
  },
  macos: {
    os: "macos",
    label: "macOS",
    isMobile: false,
    supportsNativePythonStack: true,
    supportsNativeVllm: false,
    supportsNativeMlx: true,
    accelerationSummary:
      "Apple Metal Unified Memory acceleration (supports MLX on Apple Silicon, llama.cpp Metal, and Ollama).",
    limitations: [
      "NVIDIA CUDA, FP8/NVFP4 Tensor Core runtimes, and native vLLM GPU serving are unavailable on macOS.",
      "Unified Memory is shared with macOS and open apps; default Metal wired limits may require tuning or smaller quantizations for large models.",
    ],
  },
  windows: {
    os: "windows",
    label: "Windows",
    isMobile: false,
    supportsNativePythonStack: true,
    supportsNativeVllm: false,
    supportsNativeMlx: false,
    accelerationSummary:
      "NVIDIA CUDA, AMD/Intel Vulkan/DirectML, or multi-core CPU (AVX2 / ARM64) depending on installed GPU and drivers.",
    limitations: [
      "Production engines like vLLM, SGLang, and TensorRT-LLM are Linux-first and require WSL2 (Ubuntu on Windows) rather than native Windows.",
      "MLX is strictly for Apple Silicon macOS environments and is unavailable on Windows.",
    ],
  },
  linux: {
    os: "linux",
    label: "Linux",
    isMobile: false,
    supportsNativePythonStack: true,
    supportsNativeVllm: true,
    supportsNativeMlx: false,
    accelerationSummary:
      "Full native support for NVIDIA CUDA, AMD ROCm, Vulkan, and CPU AVX2/AVX-512/ARM64 runtimes.",
    limitations: [
      "GPU acceleration requires matching kernel drivers and CUDA or ROCm toolkits for your specific card.",
      "MLX is strictly for Apple Silicon macOS environments and is unavailable on Linux.",
    ],
  },
  unknown: {
    os: "unknown",
    label: "Desktop / Workstation",
    isMobile: false,
    supportsNativePythonStack: true,
    supportsNativeVllm: true,
    supportsNativeMlx: false,
    accelerationSummary:
      "Actual acceleration depends on your OS, installed GPU drivers, and runtime backend.",
    limitations: [
      "Select your operating system explicitly so runtime compatibility and installation steps match your machine.",
    ],
  },
};

/**
 * Separates iOS, Android, macOS, Windows, and Linux cleanly from browser navigator metadata.
 * Never claims physical RAM or exact memory availability from UA strings.
 */
export function detectClientOsFromNavigator(
  userAgent: string,
  navigatorPlatform: string = "",
  rawRenderer: string = "",
  maxTouchPoints: number = 0
): ClientOsFamily {
  const ua = userAgent.toLowerCase();
  const plat = navigatorPlatform.toLowerCase();
  const renderer = rawRenderer.toLowerCase();

  // 1. iOS & iPadOS (modern iPadOS Safari reports MacIntel + touch points > 1)
  if (
    /\b(iphone|ipad|ipod)\b/.test(ua) ||
    (plat.includes("mac") && maxTouchPoints > 1)
  ) {
    return "ios";
  }

  // 2. Android (check before Linux since Android UA strings contain "Linux")
  if (
    /\bandroid\b/.test(ua) ||
    /\b(mali|adreno|powervr|immortalis|xclipse)\b/.test(renderer)
  ) {
    return "android";
  }

  // 3. Windows
  if (/\bwindows\b|\bwin32\b|\bwin64\b/.test(`${ua} ${plat}`)) {
    return "windows";
  }

  // 4. macOS
  if (/\bmacintosh\b|\bmac os x\b|\bmacintel\b/.test(`${ua} ${plat}`)) {
    return "macos";
  }

  // 5. Desktop Linux
  if (/\blinux\b|\bx11\b/.test(`${ua} ${plat}`)) {
    return "linux";
  }

  return "unknown";
}

export function getOsPlatformInfo(os: ClientOsFamily): OsPlatformCapability {
  return OS_CAPABILITY_TABLE[os] ?? OS_CAPABILITY_TABLE.unknown;
}

export function inferOsFromPresetId(
  presetId: string | null | undefined,
  explicitOs?: ClientOsFamily
): ClientOsFamily {
  if (explicitOs && explicitOs !== "unknown") return explicitOs;
  if (presetId === "apple-iphone-pro" || presetId?.startsWith("ios-")) return "ios";
  if (presetId === "android-mobile" || presetId?.startsWith("android-")) return "android";
  if (presetId?.startsWith("apple-m-")) return "macos";
  if (presetId?.startsWith("cloud-")) return "linux";
  return "unknown";
}

export interface RuntimeOsCompatibility {
  readonly supported: boolean;
  readonly mode: "native" | "requires-wsl2" | "mobile-app" | "unsupported";
  readonly note: string;
}

export function checkBackendOsSupport(
  backend: InferenceBackendId,
  os: ClientOsFamily
): RuntimeOsCompatibility {
  if (os === "ios") {
    if (backend === "bitnet.cpp") {
      return {
        supported: true,
        mode: "mobile-app",
        note: "Not yet supported in PocketPal AI or App Store GGUF runners; requires building microsoft/BitNet (bitnet.cpp ARM64) manually or using a desktop host.",
      };
    }
    if (backend === "llama.cpp") {
      return {
        supported: true,
        mode: "mobile-app",
        note: "Runs inside native iOS apps (such as PocketPal AI or Private LLM) using GGUF weights—not via desktop CLI.",
      };
    }
    if (backend === "mlx") {
      return {
        supported: false,
        mode: "unsupported",
        note: "MLX Python workflows target Apple Silicon macOS environments, not ordinary iPhones.",
      };
    }
    return {
      supported: false,
      mode: "unsupported",
      note: `${backend} requires a desktop or Linux server environment and is not supported on iOS.`,
    };
  }

  if (os === "android") {
    if (backend === "bitnet.cpp") {
      return {
        supported: true,
        mode: "mobile-app",
        note: "Not supported in PocketPal AI; runs via developer setup compiling microsoft/BitNet (bitnet.cpp ARM64) inside Termux + proot-distro Debian/Ubuntu.",
      };
    }
    if (backend === "llama.cpp") {
      return {
        supported: true,
        mode: "mobile-app",
        note: "Supported via compatible Android apps (or Termux ARM64 builds); GPU acceleration depends on device SoC and backend.",
      };
    }
    return {
      supported: false,
      mode: "unsupported",
      note: `${backend} is not supported natively on Android.`,
    };
  }

  if (os === "windows") {
    if (backend === "mlx") {
      return {
        supported: false,
        mode: "unsupported",
        note: "MLX requires Apple Silicon macOS and cannot run on Windows.",
      };
    }
    if (backend === "bitnet.cpp") {
      return {
        supported: true,
        mode: "native",
        note: "CPU-native ternary inference (no official one-click Windows GUI; LM Studio & Ollama will fail on i2_s). Recommended via WSL2 (Ubuntu) or native Visual Studio Build Tools + Clang/LLVM + CMake + Python.",
      };
    }
    if (
      backend === "vllm" ||
      backend === "sglang" ||
      backend === "tensorrt-llm"
    ) {
      return {
        supported: true,
        mode: "requires-wsl2",
        note: `${backend} requires WSL2 (Ubuntu on Windows) with NVIDIA CUDA drivers; it does not run natively in PowerShell/CMD.`,
      };
    }
    return {
      supported: true,
      mode: "native",
      note: `Supported natively on Windows via ${backend}.`,
    };
  }

  if (os === "macos") {
    if (backend === "bitnet.cpp") {
      return {
        supported: true,
        mode: "native",
        note: "Runs natively on macOS via microsoft/BitNet (bitnet.cpp) CPU lookup-table kernels (TL1 on Apple Silicon) — does not use Metal GPU offload, LM Studio, or Ollama.",
      };
    }
    if (backend === "vllm") {
      return {
        supported: true,
        mode: "native",
        note: "Supported on Apple Silicon macOS 15+ via vllm-metal (Metal backend).",
      };
    }
    if (backend === "sglang" || backend === "tensorrt-llm") {
      return {
        supported: false,
        mode: "unsupported",
        note: `${backend} requires Linux/CUDA GPUs and is not supported on macOS.`,
      };
    }
    return {
      supported: true,
      mode: "native",
      note: `Supported natively on macOS via ${backend}.`,
    };
  }

  if (os === "linux") {
    if (backend === "mlx") {
      return {
        supported: false,
        mode: "unsupported",
        note: "MLX requires Apple Silicon macOS and cannot run on Linux.",
      };
    }
    if (backend === "bitnet.cpp") {
      return {
        supported: true,
        mode: "native",
        note: "Runs natively on Linux via microsoft/BitNet (bitnet.cpp) CPU lookup-table kernels (I2_S / TL2 on x86-64; TL1 on ARM64) — not supported by standard LM Studio or Ollama.",
      };
    }
    return {
      supported: true,
      mode: "native",
      note: `Supported natively on Linux via ${backend}.`,
    };
  }

  return {
    supported: true,
    mode: "native",
    note: `Available via ${backend} on compatible operating systems.`,
  };
}
