import type { HardwareTierId } from "@/lib/analyzer/types";
import type {
  BackendOsConstraint,
  CanonicalDevicePreset,
  CanonicalMemoryKind,
  CanonicalMobileProfile,
  HeadroomAssessment,
  InferenceBackendId,
  PresetOsTarget,
  ReserveEnvironment,
} from "./types";
import { gibToBytes } from "./units";

/**
 * Single canonical hardware preset registry shared across X-Ray Diagnostic,
 * Model Recommender, IT Brief Markdown exports, and PDF Brief exports.
 *
 * Strict rule: Never combine two GPUs on one card unless they share the same vendor
 * (CUDA vs. ROCm), memory architecture, precision support (bf16/fp8/nvfp4), and
 * bandwidth within ~5%.
 */
export const CANONICAL_DEVICE_PRESETS: readonly CanonicalDevicePreset[] = [
  // =========================================================================
  // 1. Laptop / Desktop CPU (System RAM)
  // =========================================================================
  {
    id: "cpu-intel-core",
    platformId: "standard-pc",
    name: "Intel Core / Core Ultra (x86-64)",
    detail: "Windows or Linux PC without dedicated GPU acceleration",
    architecture: "cpu-x86_64",
    totalMemoryBytes: gibToBytes(16),
    defaultMemoryGiB: 16,
    memoryOptionsGiB: [8, 12, 16, 32, 64, 128],
    memoryKind: "System RAM",
    memoryKindCode: "system_ram",
    memoryType: "DDR4-3200 / DDR5-4800",
    supportedOs: ["windows", "linux"],
    vendorStack: "cpu",
    bandwidthGBpsMin: 25,
    bandwidthGBpsMax: 55,
    peakBandwidthGBps: 55,
    isGenericBandwidthRange: true,
    efficiencyFactorRange: [0.45, 0.65],
    defaultEnvironment: "desktop",
    capabilities: {
      bf16: false,
      fp8: false,
      nvfp4: false,
      flashAttn: false,
      computeCapability: "x86-64 AVX2 / AVX-512",
    },
    formFactorTag: "DDR4–DDR5 (25–55 GB/s)",
    supportsNativeFp8: false,
    supportsNativeNvfp4: false,
    defaultBackend: "llama.cpp",
    supportedBackends: ["llama.cpp", "ollama", "transformers"],
    supportsMultiGpu: false,
  },
  {
    id: "cpu-amd-ryzen",
    platformId: "standard-pc",
    name: "AMD Ryzen / Threadripper (x86-64)",
    detail: "Desktop or laptop running on system memory",
    architecture: "cpu-x86_64",
    totalMemoryBytes: gibToBytes(16),
    defaultMemoryGiB: 16,
    memoryOptionsGiB: [8, 12, 16, 32, 64, 128, 256],
    memoryKind: "System RAM",
    memoryKindCode: "system_ram",
    memoryType: "DDR4-3200 / DDR5-5200",
    supportedOs: ["windows", "linux"],
    vendorStack: "cpu",
    bandwidthGBpsMin: 28,
    bandwidthGBpsMax: 60,
    peakBandwidthGBps: 60,
    isGenericBandwidthRange: true,
    efficiencyFactorRange: [0.48, 0.65],
    defaultEnvironment: "desktop",
    capabilities: {
      bf16: false,
      fp8: false,
      nvfp4: false,
      flashAttn: false,
      computeCapability: "x86-64 AVX2 / AVX-512",
    },
    formFactorTag: "DDR4–DDR5 (28–60 GB/s)",
    supportsNativeFp8: false,
    supportsNativeNvfp4: false,
    defaultBackend: "llama.cpp",
    supportedBackends: ["llama.cpp", "ollama", "transformers"],
    supportsMultiGpu: false,
  },
  {
    id: "cpu-snapdragon-arm",
    platformId: "standard-pc",
    name: "Qualcomm Snapdragon X (ARM64)",
    detail: "ARM64 Windows laptop running on system memory",
    architecture: "cpu-arm64",
    totalMemoryBytes: gibToBytes(16),
    defaultMemoryGiB: 16,
    memoryOptionsGiB: [16, 32, 64],
    memoryKind: "System RAM",
    memoryKindCode: "system_ram",
    memoryType: "LPDDR5X-8448",
    supportedOs: ["windows", "linux"],
    vendorStack: "cpu",
    bandwidthGBpsMin: 110,
    bandwidthGBpsMax: 135,
    peakBandwidthGBps: 135,
    isGenericBandwidthRange: false,
    efficiencyFactorRange: [0.55, 0.72],
    defaultEnvironment: "desktop",
    capabilities: {
      bf16: false,
      fp8: false,
      nvfp4: false,
      flashAttn: false,
      computeCapability: "ARMv8.7 NEON",
    },
    formFactorTag: "LPDDR5X On-Package",
    supportsNativeFp8: false,
    supportsNativeNvfp4: false,
    defaultBackend: "llama.cpp",
    supportedBackends: ["llama.cpp", "ollama"],
    supportsMultiGpu: false,
  },

  // =========================================================================
  // 2. Android Unified RAM Tiers (35–45% Mobile OS Reserve)
  // =========================================================================
  {
    id: "android-midrange",
    platformId: "standard-pc",
    name: "Budget / Mid-Range Android",
    detail: "6–8 GiB LPDDR4X / LPDDR5 mobile Unified RAM (ARM64 NEON / Vulkan)",
    architecture: "cpu-arm64",
    totalMemoryBytes: gibToBytes(8),
    defaultMemoryGiB: 8,
    memoryOptionsGiB: [6, 8],
    memoryKind: "Unified Memory",
    memoryKindCode: "unified",
    memoryType: "LPDDR4X / LPDDR5 Mobile",
    supportedOs: ["android"],
    vendorStack: "mobile",
    bandwidthGBpsMin: 34,
    bandwidthGBpsMax: 51,
    peakBandwidthGBps: 51,
    isGenericBandwidthRange: true,
    efficiencyFactorRange: [0.5, 0.68],
    defaultEnvironment: "desktop",
    capabilities: {
      bf16: false,
      fp8: false,
      nvfp4: false,
      flashAttn: false,
      computeCapability: "ARM64 NEON / Vulkan",
    },
    formFactorTag: "Android Mobile · 34–51 GB/s Unified",
    supportsNativeFp8: false,
    supportsNativeNvfp4: false,
    defaultBackend: "llama.cpp",
    supportedBackends: ["llama.cpp"],
    supportsMultiGpu: false,
  },
  {
    id: "android-flagship",
    platformId: "standard-pc",
    name: "Flagship Android (Snapdragon 8 Gen 3 / 8 Elite / Dimensity 9300+)",
    detail: "12–16 GiB LPDDR5X Unified RAM flagship smartphone",
    architecture: "cpu-arm64",
    totalMemoryBytes: gibToBytes(12),
    defaultMemoryGiB: 12,
    memoryOptionsGiB: [12, 16],
    memoryKind: "Unified Memory",
    memoryKindCode: "unified",
    memoryType: "LPDDR5X Mobile",
    supportedOs: ["android"],
    vendorStack: "mobile",
    bandwidthGBpsMin: 68,
    bandwidthGBpsMax: 85,
    peakBandwidthGBps: 85,
    isGenericBandwidthRange: true,
    efficiencyFactorRange: [0.55, 0.72],
    defaultEnvironment: "desktop",
    capabilities: {
      bf16: false,
      fp8: false,
      nvfp4: false,
      flashAttn: false,
      computeCapability: "ARMv9 SME/NEON · Adreno/Immortalis",
    },
    formFactorTag: "Flagship Android · 68–85 GB/s Unified",
    supportsNativeFp8: false,
    supportsNativeNvfp4: false,
    defaultBackend: "llama.cpp",
    supportedBackends: ["llama.cpp"],
    supportsMultiGpu: false,
  },
  {
    id: "android-ultra-tablet",
    platformId: "standard-pc",
    name: "Ultra Flagship / Android Tablet (24 GiB)",
    detail: "24 GiB LPDDR5X Unified RAM gaming phone or flagship tablet",
    architecture: "cpu-arm64",
    totalMemoryBytes: gibToBytes(24),
    defaultMemoryGiB: 24,
    memoryOptionsGiB: [24],
    memoryKind: "Unified Memory",
    memoryKindCode: "unified",
    memoryType: "LPDDR5X Mobile",
    supportedOs: ["android"],
    vendorStack: "mobile",
    bandwidthGBpsMin: 77,
    bandwidthGBpsMax: 85,
    peakBandwidthGBps: 85,
    isGenericBandwidthRange: true,
    efficiencyFactorRange: [0.58, 0.74],
    defaultEnvironment: "desktop",
    capabilities: {
      bf16: false,
      fp8: false,
      nvfp4: false,
      flashAttn: false,
      computeCapability: "ARMv9 Flagship SoC",
    },
    formFactorTag: "Ultra Android · 77–85 GB/s Unified",
    supportsNativeFp8: false,
    supportsNativeNvfp4: false,
    defaultBackend: "llama.cpp",
    supportedBackends: ["llama.cpp"],
    supportsMultiGpu: false,
  },

  // =========================================================================
  // 3. Apple Silicon Mac (macOS Unified Memory) & iOS / iPadOS Unified RAM
  // =========================================================================
  {
    id: "apple-m-base",
    platformId: "apple-silicon",
    name: "Apple M1 / M2 / M3 / M4 (Base)",
    detail: "MacBook Air (fanless) · Mac mini · iMac · MBP 14\"",
    architecture: "apple-metal",
    totalMemoryBytes: gibToBytes(16),
    defaultMemoryGiB: 16,
    memoryOptionsGiB: [8, 16, 24, 32],
    memoryKind: "Unified Memory",
    memoryKindCode: "unified",
    memoryType: "LPDDR5 / LPDDR5X Unified",
    supportedOs: ["macos"],
    vendorStack: "metal",
    bandwidthGBpsMin: 100,
    bandwidthGBpsMax: 120,
    peakBandwidthGBps: 120,
    efficiencyFactorRange: [0.68, 0.82],
    defaultEnvironment: "desktop",
    capabilities: {
      bf16: true,
      fp8: false,
      nvfp4: false,
      flashAttn: true,
      computeCapability: "Apple Metal 3",
    },
    formFactorTag: "100–120 GB/s · Fanless Air / Active Mini",
    supportsNativeFp8: false,
    supportsNativeNvfp4: false,
    defaultBackend: "mlx",
    supportedBackends: ["mlx", "ollama", "llama.cpp", "transformers", "vllm"],
    supportsMultiGpu: false,
  },
  {
    id: "apple-m-pro",
    platformId: "apple-silicon",
    name: "Apple M2 / M3 / M4 Pro",
    detail: "MacBook Pro 14\"/16\" or Mac mini · active cooling",
    architecture: "apple-metal",
    totalMemoryBytes: gibToBytes(36),
    defaultMemoryGiB: 36,
    memoryOptionsGiB: [16, 18, 24, 32, 36, 48],
    memoryKind: "Unified Memory",
    memoryKindCode: "unified",
    memoryType: "LPDDR5X Unified",
    supportedOs: ["macos"],
    vendorStack: "metal",
    bandwidthGBpsMin: 150,
    bandwidthGBpsMax: 273,
    peakBandwidthGBps: 273,
    efficiencyFactorRange: [0.68, 0.82],
    defaultEnvironment: "desktop",
    capabilities: {
      bf16: true,
      fp8: false,
      nvfp4: false,
      flashAttn: true,
      computeCapability: "Apple Metal 3",
    },
    formFactorTag: "150–273 GB/s · Active Thermal",
    supportsNativeFp8: false,
    supportsNativeNvfp4: false,
    defaultBackend: "mlx",
    supportedBackends: ["mlx", "ollama", "llama.cpp", "transformers", "vllm"],
    supportsMultiGpu: false,
  },
  {
    id: "apple-m-max",
    platformId: "apple-silicon",
    name: "Apple M2 / M3 / M4 Max",
    detail: "MacBook Pro or Mac Studio · wide unified memory bus",
    architecture: "apple-metal",
    totalMemoryBytes: gibToBytes(64),
    defaultMemoryGiB: 64,
    memoryOptionsGiB: [32, 36, 48, 64, 96, 128],
    memoryKind: "Unified Memory",
    memoryKindCode: "unified",
    memoryType: "LPDDR5X-7467 Wide Unified",
    supportedOs: ["macos"],
    vendorStack: "metal",
    bandwidthGBpsMin: 400,
    bandwidthGBpsMax: 546,
    peakBandwidthGBps: 546,
    efficiencyFactorRange: [0.68, 0.82],
    defaultEnvironment: "desktop",
    capabilities: {
      bf16: true,
      fp8: false,
      nvfp4: false,
      flashAttn: true,
      computeCapability: "Apple Metal 3",
    },
    formFactorTag: "400–546 GB/s · High-Bandwidth SoC",
    supportsNativeFp8: false,
    supportsNativeNvfp4: false,
    defaultBackend: "mlx",
    supportedBackends: ["mlx", "ollama", "llama.cpp", "transformers", "vllm"],
    supportsMultiGpu: false,
  },
  {
    id: "apple-m-ultra",
    platformId: "apple-silicon",
    name: "Apple M2 / M3 Ultra",
    detail: "Mac Studio or Mac Pro dual-die UltraFusion workstation",
    architecture: "apple-metal",
    totalMemoryBytes: gibToBytes(128),
    defaultMemoryGiB: 128,
    memoryOptionsGiB: [64, 96, 128, 192, 256, 512],
    memoryKind: "Unified Memory",
    memoryKindCode: "unified",
    memoryType: "LPDDR5X UltraFusion",
    supportedOs: ["macos"],
    vendorStack: "metal",
    bandwidthGBpsMin: 760,
    bandwidthGBpsMax: 800,
    peakBandwidthGBps: 800,
    efficiencyFactorRange: [0.68, 0.82],
    defaultEnvironment: "desktop",
    capabilities: {
      bf16: true,
      fp8: false,
      nvfp4: false,
      flashAttn: true,
      computeCapability: "Apple Metal 3",
    },
    formFactorTag: "800 GB/s · UltraFusion Workstation",
    supportsNativeFp8: false,
    supportsNativeNvfp4: false,
    defaultBackend: "mlx",
    supportedBackends: ["mlx", "ollama", "llama.cpp", "transformers", "vllm"],
    supportsMultiGpu: false,
  },
  {
    id: "ios-iphone-pro",
    platformId: "apple-silicon",
    name: "iPhone 15 Pro / 16 / 16 Pro (8 GiB)",
    detail: "8 GiB Unified RAM iOS device (A17 Pro / A18 / A18 Pro · Jetsam cap ~35–45%)",
    architecture: "apple-metal",
    totalMemoryBytes: gibToBytes(8),
    defaultMemoryGiB: 8,
    memoryOptionsGiB: [8],
    memoryKind: "Unified Memory",
    memoryKindCode: "unified",
    memoryType: "LPDDR5X Mobile Unified",
    supportedOs: ["ios"],
    vendorStack: "mobile",
    bandwidthGBpsMin: 51,
    bandwidthGBpsMax: 68,
    peakBandwidthGBps: 68,
    efficiencyFactorRange: [0.58, 0.74],
    defaultEnvironment: "desktop",
    capabilities: {
      bf16: true,
      fp8: false,
      nvfp4: false,
      flashAttn: true,
      computeCapability: "Apple A-Series Metal",
    },
    formFactorTag: "iOS Mobile · 51–68 GB/s Unified",
    supportsNativeFp8: false,
    supportsNativeNvfp4: false,
    defaultBackend: "llama.cpp",
    supportedBackends: ["llama.cpp"],
    supportsMultiGpu: false,
  },
  {
    id: "ios-ipad-pro",
    platformId: "apple-silicon",
    name: "iPad Pro M2 / M4 (8–16 GiB)",
    detail: "8–16 GiB Unified RAM iPadOS tablet (M-series Metal GPU · Jetsam cap)",
    architecture: "apple-metal",
    totalMemoryBytes: gibToBytes(16),
    defaultMemoryGiB: 16,
    memoryOptionsGiB: [8, 16],
    memoryKind: "Unified Memory",
    memoryKindCode: "unified",
    memoryType: "LPDDR5X Tablet Unified",
    supportedOs: ["ios"],
    vendorStack: "mobile",
    bandwidthGBpsMin: 100,
    bandwidthGBpsMax: 120,
    peakBandwidthGBps: 120,
    efficiencyFactorRange: [0.62, 0.78],
    defaultEnvironment: "desktop",
    capabilities: {
      bf16: true,
      fp8: false,
      nvfp4: false,
      flashAttn: true,
      computeCapability: "Apple M-Series iPadOS Metal",
    },
    formFactorTag: "iPadOS · 100–120 GB/s Unified",
    supportsNativeFp8: false,
    supportsNativeNvfp4: false,
    defaultBackend: "llama.cpp",
    supportedBackends: ["llama.cpp"],
    supportsMultiGpu: false,
  },

  // =========================================================================
  // 4. Consumer Dedicated GPUs & High-Bandwidth Unified APUs (Windows & Linux)
  // =========================================================================
  {
    id: "gpu-rtx-entry-4-6",
    platformId: "gaming-gpu",
    name: "NVIDIA RTX 2050 / 3050 (4–6 GiB)",
    detail: "Entry gaming/creator laptop GPU (4 or 6 GiB VRAM)",
    architecture: "nvidia-ampere",
    totalMemoryBytes: gibToBytes(4),
    defaultMemoryGiB: 4,
    memoryOptionsGiB: [4, 6],
    memoryKind: "GPU VRAM",
    memoryKindCode: "vram",
    memoryType: "GDDR6",
    supportedOs: ["windows", "linux"],
    vendorStack: "cuda",
    bandwidthGBpsMin: 144,
    bandwidthGBpsMax: 192,
    peakBandwidthGBps: 168,
    efficiencyFactorRange: [0.65, 0.8],
    defaultEnvironment: "desktop",
    capabilities: {
      bf16: true,
      fp8: false,
      nvfp4: false,
      flashAttn: true,
      computeCapability: "SM 8.6 (Ampere)",
    },
    formFactorTag: "GDDR6 Mobile",
    supportsNativeFp8: false,
    supportsNativeNvfp4: false,
    defaultBackend: "llama.cpp",
    supportedBackends: ["llama.cpp", "ollama", "transformers", "vllm"],
    supportsMultiGpu: false,
  },
  {
    id: "gpu-rtx-4050-6",
    platformId: "gaming-gpu",
    name: "NVIDIA RTX 4050 Laptop (6 GiB)",
    detail: "6 GiB GDDR6 laptop GPU (Ada SM 8.9)",
    architecture: "nvidia-ada",
    totalMemoryBytes: gibToBytes(6),
    defaultMemoryGiB: 6,
    memoryOptionsGiB: [6],
    memoryKind: "GPU VRAM",
    memoryKindCode: "vram",
    memoryType: "GDDR6",
    supportedOs: ["windows", "linux"],
    vendorStack: "cuda",
    bandwidthGBpsMin: 192,
    bandwidthGBpsMax: 192,
    peakBandwidthGBps: 192,
    efficiencyFactorRange: [0.65, 0.8],
    defaultEnvironment: "desktop",
    capabilities: {
      bf16: true,
      fp8: true,
      nvfp4: false,
      flashAttn: true,
      computeCapability: "SM 8.9 (Ada)",
    },
    formFactorTag: "96-bit GDDR6 · Ada",
    supportsNativeFp8: true,
    supportsNativeNvfp4: false,
    defaultBackend: "llama.cpp",
    supportedBackends: ["llama.cpp", "ollama", "transformers", "vllm"],
    supportsMultiGpu: false,
  },
  {
    id: "gpu-rtx-4060-8",
    platformId: "gaming-gpu",
    name: "NVIDIA RTX 4060 / 4060 Ti (8 GiB)",
    detail: "8 GiB GDDR6 desktop or laptop GPU (Ada SM 8.9)",
    architecture: "nvidia-ada",
    totalMemoryBytes: gibToBytes(8),
    defaultMemoryGiB: 8,
    memoryOptionsGiB: [8],
    memoryKind: "GPU VRAM",
    memoryKindCode: "vram",
    memoryType: "GDDR6",
    supportedOs: ["windows", "linux"],
    vendorStack: "cuda",
    bandwidthGBpsMin: 272,
    bandwidthGBpsMax: 288,
    peakBandwidthGBps: 272,
    efficiencyFactorRange: [0.65, 0.82],
    defaultEnvironment: "desktop",
    capabilities: {
      bf16: true,
      fp8: true,
      nvfp4: false,
      flashAttn: true,
      computeCapability: "SM 8.9 (Ada)",
    },
    formFactorTag: "128-bit GDDR6 · Ada",
    supportsNativeFp8: true,
    supportsNativeNvfp4: false,
    defaultBackend: "llama.cpp",
    supportedBackends: ["llama.cpp", "ollama", "transformers", "vllm"],
    supportsMultiGpu: false,
  },
  {
    id: "gpu-rtx-4070-12",
    platformId: "gaming-gpu",
    name: "NVIDIA RTX 4070 / 4070 Super (12 GiB)",
    detail: "12 GiB GDDR6X desktop GPU (Ada SM 8.9)",
    architecture: "nvidia-ada",
    totalMemoryBytes: gibToBytes(12),
    defaultMemoryGiB: 12,
    memoryOptionsGiB: [12],
    memoryKind: "GPU VRAM",
    memoryKindCode: "vram",
    memoryType: "GDDR6X",
    supportedOs: ["windows", "linux"],
    vendorStack: "cuda",
    bandwidthGBpsMin: 504,
    bandwidthGBpsMax: 504,
    peakBandwidthGBps: 504,
    efficiencyFactorRange: [0.65, 0.82],
    defaultEnvironment: "desktop",
    capabilities: {
      bf16: true,
      fp8: true,
      nvfp4: false,
      flashAttn: true,
      computeCapability: "SM 8.9 (Ada)",
    },
    formFactorTag: "192-bit GDDR6X · Ada",
    supportsNativeFp8: true,
    supportsNativeNvfp4: false,
    defaultBackend: "llama.cpp",
    supportedBackends: ["llama.cpp", "ollama", "transformers", "vllm"],
    supportsMultiGpu: false,
  },
  {
    id: "gpu-rtx-4080-16",
    platformId: "gaming-gpu",
    name: "NVIDIA RTX 4080 / 4080 Super (16 GiB)",
    detail: "16 GiB GDDR6X desktop GPU (Ada SM 8.9)",
    architecture: "nvidia-ada",
    totalMemoryBytes: gibToBytes(16),
    defaultMemoryGiB: 16,
    memoryOptionsGiB: [16],
    memoryKind: "GPU VRAM",
    memoryKindCode: "vram",
    memoryType: "GDDR6X",
    supportedOs: ["windows", "linux"],
    vendorStack: "cuda",
    bandwidthGBpsMin: 717,
    bandwidthGBpsMax: 736,
    peakBandwidthGBps: 736,
    efficiencyFactorRange: [0.65, 0.82],
    defaultEnvironment: "desktop",
    capabilities: {
      bf16: true,
      fp8: true,
      nvfp4: false,
      flashAttn: true,
      computeCapability: "SM 8.9 (Ada)",
    },
    formFactorTag: "256-bit GDDR6X · Ada",
    supportsNativeFp8: true,
    supportsNativeNvfp4: false,
    defaultBackend: "vllm",
    supportedBackends: ["vllm", "llama.cpp", "ollama", "transformers"],
    supportsMultiGpu: true,
  },
  {
    id: "gpu-rtx-4090-24",
    platformId: "gaming-gpu",
    name: "NVIDIA RTX 4090 (24 GiB)",
    detail: "24 GiB GDDR6X flagship desktop GPU (Ada SM 8.9)",
    architecture: "nvidia-ada",
    totalMemoryBytes: gibToBytes(24),
    defaultMemoryGiB: 24,
    memoryOptionsGiB: [24],
    memoryKind: "GPU VRAM",
    memoryKindCode: "vram",
    memoryType: "GDDR6X",
    supportedOs: ["windows", "linux"],
    vendorStack: "cuda",
    bandwidthGBpsMin: 1008,
    bandwidthGBpsMax: 1008,
    peakBandwidthGBps: 1008,
    efficiencyFactorRange: [0.65, 0.82],
    defaultEnvironment: "desktop",
    capabilities: {
      bf16: true,
      fp8: true,
      nvfp4: false,
      flashAttn: true,
      computeCapability: "SM 8.9 (Ada)",
    },
    formFactorTag: "384-bit GDDR6X · Ada",
    supportsNativeFp8: true,
    supportsNativeNvfp4: false,
    defaultBackend: "vllm",
    supportedBackends: ["vllm", "sglang", "llama.cpp", "ollama", "transformers"],
    supportsMultiGpu: true,
  },
  {
    id: "gpu-rtx-5090-32",
    platformId: "gaming-gpu",
    name: "NVIDIA RTX 5090 (32 GiB)",
    detail: "32 GiB GDDR7 Blackwell GPU (native FP8 & NVFP4)",
    architecture: "nvidia-blackwell",
    totalMemoryBytes: gibToBytes(32),
    defaultMemoryGiB: 32,
    memoryOptionsGiB: [32],
    memoryKind: "GPU VRAM",
    memoryKindCode: "vram",
    memoryType: "GDDR7",
    supportedOs: ["windows", "linux"],
    vendorStack: "cuda",
    bandwidthGBpsMin: 1792,
    bandwidthGBpsMax: 1792,
    peakBandwidthGBps: 1792,
    efficiencyFactorRange: [0.68, 0.82],
    defaultEnvironment: "desktop",
    capabilities: {
      bf16: true,
      fp8: true,
      nvfp4: true,
      flashAttn: true,
      computeCapability: "SM 12.0 (Blackwell)",
    },
    formFactorTag: "512-bit GDDR7 · Blackwell",
    supportsNativeFp8: true,
    supportsNativeNvfp4: true,
    defaultBackend: "vllm",
    supportedBackends: [
      "vllm",
      "sglang",
      "tensorrt-llm",
      "llama.cpp",
      "ollama",
      "transformers",
    ],
    supportsMultiGpu: true,
  },
  {
    id: "apu-amd-strix-halo",
    platformId: "gaming-gpu",
    name: "AMD Ryzen AI Max+ 395 (Strix Halo Unified)",
    detail: "Radeon 8060S 40-CU halo APU with unified LPDDR5X pool (ROCm / Vulkan)",
    architecture: "amd-rdna3.5-apu",
    totalMemoryBytes: gibToBytes(64),
    defaultMemoryGiB: 64,
    memoryOptionsGiB: [32, 64, 96, 128],
    memoryKind: "Unified Memory",
    memoryKindCode: "unified",
    memoryType: "LPDDR5X-8000 Unified",
    supportedOs: ["windows", "linux"],
    vendorStack: "rocm",
    bandwidthGBpsMin: 256,
    bandwidthGBpsMax: 256,
    peakBandwidthGBps: 256,
    efficiencyFactorRange: [0.65, 0.8],
    defaultEnvironment: "desktop",
    capabilities: {
      bf16: true,
      fp8: false,
      nvfp4: false,
      flashAttn: true,
      computeCapability: "RDNA 3.5 (gfx1151)",
    },
    formFactorTag: "256-bit Unified LPDDR5X · ROCm",
    supportsNativeFp8: false,
    supportsNativeNvfp4: false,
    defaultBackend: "llama.cpp",
    supportedBackends: ["llama.cpp", "ollama", "vllm", "transformers"],
    supportsMultiGpu: false,
  },
  {
    id: "gpu-amd-rx7600-8",
    platformId: "gaming-gpu",
    name: "AMD Radeon RX 7600 / 7600 XT",
    detail: "8 or 16 GiB mainstream RDNA 3 GPU (Vulkan / ROCm)",
    architecture: "amd-rdna3",
    totalMemoryBytes: gibToBytes(8),
    defaultMemoryGiB: 8,
    memoryOptionsGiB: [8, 16],
    memoryKind: "GPU VRAM",
    memoryKindCode: "vram",
    memoryType: "GDDR6",
    supportedOs: ["windows", "linux"],
    vendorStack: "rocm",
    bandwidthGBpsMin: 288,
    bandwidthGBpsMax: 288,
    peakBandwidthGBps: 288,
    efficiencyFactorRange: [0.62, 0.78],
    defaultEnvironment: "desktop",
    capabilities: {
      bf16: true,
      fp8: false,
      nvfp4: false,
      flashAttn: true,
      computeCapability: "RDNA 3 (gfx1102)",
    },
    formFactorTag: "RDNA 3 · GDDR6 · ROCm",
    supportsNativeFp8: false,
    supportsNativeNvfp4: false,
    defaultBackend: "llama.cpp",
    supportedBackends: ["llama.cpp", "ollama", "transformers"],
    supportsMultiGpu: false,
  },
  {
    id: "gpu-amd-rx7800xt-16",
    platformId: "gaming-gpu",
    name: "AMD Radeon RX 7800 XT (16 GiB)",
    detail: "16 GiB mid-to-high RDNA 3 GPU (ROCm / Vulkan)",
    architecture: "amd-rdna3",
    totalMemoryBytes: gibToBytes(16),
    defaultMemoryGiB: 16,
    memoryOptionsGiB: [16],
    memoryKind: "GPU VRAM",
    memoryKindCode: "vram",
    memoryType: "GDDR6",
    supportedOs: ["windows", "linux"],
    vendorStack: "rocm",
    bandwidthGBpsMin: 624,
    bandwidthGBpsMax: 624,
    peakBandwidthGBps: 624,
    efficiencyFactorRange: [0.62, 0.78],
    defaultEnvironment: "desktop",
    capabilities: {
      bf16: true,
      fp8: false,
      nvfp4: false,
      flashAttn: true,
      computeCapability: "RDNA 3 (gfx1101)",
    },
    formFactorTag: "256-bit GDDR6 · ROCm",
    supportsNativeFp8: false,
    supportsNativeNvfp4: false,
    defaultBackend: "llama.cpp",
    supportedBackends: ["llama.cpp", "ollama", "vllm", "transformers"],
    supportsMultiGpu: false,
  },
  {
    id: "gpu-amd-7900xtx-24",
    platformId: "gaming-gpu",
    name: "AMD Radeon RX 7900 XTX (24 GiB)",
    detail: "24 GiB flagship RDNA 3 GPU (ROCm / Vulkan)",
    architecture: "amd-rdna3",
    totalMemoryBytes: gibToBytes(24),
    defaultMemoryGiB: 24,
    memoryOptionsGiB: [24],
    memoryKind: "GPU VRAM",
    memoryKindCode: "vram",
    memoryType: "GDDR6",
    supportedOs: ["windows", "linux"],
    vendorStack: "rocm",
    bandwidthGBpsMin: 960,
    bandwidthGBpsMax: 960,
    peakBandwidthGBps: 960,
    efficiencyFactorRange: [0.64, 0.8],
    defaultEnvironment: "desktop",
    capabilities: {
      bf16: true,
      fp8: false,
      nvfp4: false,
      flashAttn: true,
      computeCapability: "RDNA 3 (gfx1100)",
    },
    formFactorTag: "384-bit GDDR6 · ROCm",
    supportsNativeFp8: false,
    supportsNativeNvfp4: false,
    defaultBackend: "llama.cpp",
    supportedBackends: ["llama.cpp", "ollama", "vllm", "transformers"],
    supportsMultiGpu: true,
  },
  {
    id: "gpu-custom",
    platformId: "gaming-gpu",
    name: "Other Dedicated GPU (Custom VRAM)",
    detail: "Pick or enter any NVIDIA / AMD / Intel Arc GPU VRAM",
    architecture: "unknown",
    totalMemoryBytes: gibToBytes(8),
    defaultMemoryGiB: 8,
    memoryOptionsGiB: [4, 6, 8, 10, 12, 16, 20, 24, 32, 48],
    memoryKind: "GPU VRAM",
    memoryKindCode: "vram",
    memoryType: "GDDR6 / GDDR6X",
    supportedOs: ["windows", "linux"],
    vendorStack: "cuda",
    bandwidthGBpsMin: null,
    bandwidthGBpsMax: null,
    peakBandwidthGBps: null,
    efficiencyFactorRange: [0.65, 0.8],
    defaultEnvironment: "desktop",
    capabilities: {
      bf16: true,
      fp8: false,
      nvfp4: false,
      flashAttn: true,
    },
    formFactorTag: "Custom PCIe VRAM",
    supportsNativeFp8: false,
    supportsNativeNvfp4: false,
    defaultBackend: "llama.cpp",
    supportedBackends: ["llama.cpp", "ollama", "vllm", "transformers"],
    supportsMultiGpu: true,
  },

  // =========================================================================
  // 5. Workstation / Cloud GPUs (EXACT INDIVIDUAL SPECS — ZERO MIXED CARDS)
  // =========================================================================
  {
    id: "cloud-colab-t4-15",
    platformId: "workstation-cloud",
    name: "Google Colab Free (NVIDIA T4 · 15 GiB)",
    detail: "Free-tier cloud VM (Turing SM 7.5 · 320 GB/s · no native BF16/FP8)",
    architecture: "nvidia-turing",
    totalMemoryBytes: gibToBytes(15),
    defaultMemoryGiB: 15,
    memoryOptionsGiB: [15],
    memoryKind: "GPU VRAM",
    memoryKindCode: "vram",
    memoryType: "GDDR6",
    supportedOs: ["linux"],
    isCloud: true,
    vendorStack: "cuda",
    bandwidthGBpsMin: 320,
    bandwidthGBpsMax: 320,
    peakBandwidthGBps: 320,
    efficiencyFactorRange: [0.65, 0.8],
    defaultEnvironment: "headless",
    capabilities: {
      bf16: false,
      fp8: false,
      nvfp4: false,
      flashAttn: false,
      computeCapability: "SM 7.5 (Turing)",
    },
    formFactorTag: "Colab Free VM · Turing SM 7.5 · CUDA",
    supportsNativeFp8: false,
    supportsNativeNvfp4: false,
    defaultBackend: "transformers",
    supportedBackends: ["transformers", "llama.cpp", "vllm"],
    supportsMultiGpu: false,
    cloudHourlyUsd: 0,
  },
  {
    id: "cloud-l4-24",
    platformId: "workstation-cloud",
    name: "NVIDIA L4 (24 GiB)",
    detail: "Ada Lovelace datacenter inference GPU (SM 8.9 · native FP8 · 300 GB/s)",
    architecture: "nvidia-ada",
    totalMemoryBytes: gibToBytes(24),
    defaultMemoryGiB: 24,
    memoryOptionsGiB: [24],
    memoryKind: "GPU VRAM",
    memoryKindCode: "vram",
    memoryType: "GDDR6",
    supportedOs: ["linux", "windows"],
    vendorStack: "cuda",
    bandwidthGBpsMin: 300,
    bandwidthGBpsMax: 300,
    peakBandwidthGBps: 300,
    efficiencyFactorRange: [0.65, 0.82],
    defaultEnvironment: "headless",
    capabilities: {
      bf16: true,
      fp8: true,
      nvfp4: false,
      flashAttn: true,
      computeCapability: "SM 8.9 (Ada)",
    },
    formFactorTag: "Ada SM 8.9 · GDDR6 · CUDA",
    supportsNativeFp8: true,
    supportsNativeNvfp4: false,
    defaultBackend: "vllm",
    supportedBackends: ["vllm", "sglang", "llama.cpp", "transformers"],
    supportsMultiGpu: true,
    cloudHourlyUsd: 0.75,
  },
  {
    id: "cloud-a10g-24",
    platformId: "workstation-cloud",
    name: "NVIDIA A10G (24 GiB)",
    detail: "Ampere datacenter GPU (SM 8.6 · 600 GB/s · BF16 native, no FP8)",
    architecture: "nvidia-ampere",
    totalMemoryBytes: gibToBytes(24),
    defaultMemoryGiB: 24,
    memoryOptionsGiB: [24],
    memoryKind: "GPU VRAM",
    memoryKindCode: "vram",
    memoryType: "GDDR6",
    supportedOs: ["linux", "windows"],
    vendorStack: "cuda",
    bandwidthGBpsMin: 600,
    bandwidthGBpsMax: 600,
    peakBandwidthGBps: 600,
    efficiencyFactorRange: [0.65, 0.82],
    defaultEnvironment: "headless",
    capabilities: {
      bf16: true,
      fp8: false,
      nvfp4: false,
      flashAttn: true,
      computeCapability: "SM 8.6 (Ampere)",
    },
    formFactorTag: "Ampere SM 8.6 · GDDR6 · CUDA",
    supportsNativeFp8: false,
    supportsNativeNvfp4: false,
    defaultBackend: "vllm",
    supportedBackends: ["vllm", "sglang", "llama.cpp", "transformers"],
    supportsMultiGpu: true,
    cloudHourlyUsd: 1.0,
  },
  {
    id: "cloud-l40s-48",
    platformId: "workstation-cloud",
    name: "NVIDIA L40S (48 GiB)",
    detail: "Ada Lovelace datacenter GPU (SM 8.9 · ECC GDDR6 · 864 GB/s)",
    architecture: "nvidia-ada",
    totalMemoryBytes: gibToBytes(48),
    defaultMemoryGiB: 48,
    memoryOptionsGiB: [48],
    memoryKind: "GPU VRAM",
    memoryKindCode: "vram",
    memoryType: "ECC GDDR6",
    supportedOs: ["linux", "windows"],
    vendorStack: "cuda",
    bandwidthGBpsMin: 864,
    bandwidthGBpsMax: 864,
    peakBandwidthGBps: 864,
    efficiencyFactorRange: [0.68, 0.82],
    defaultEnvironment: "headless",
    capabilities: {
      bf16: true,
      fp8: true,
      nvfp4: false,
      flashAttn: true,
      computeCapability: "SM 8.9 (Ada)",
    },
    formFactorTag: "Ada SM 8.9 · ECC GDDR6 · CUDA",
    supportsNativeFp8: true,
    supportsNativeNvfp4: false,
    defaultBackend: "vllm",
    supportedBackends: ["vllm", "sglang", "tensorrt-llm", "llama.cpp", "transformers"],
    supportsMultiGpu: true,
    cloudHourlyUsd: 1.5,
  },
  {
    id: "cloud-rtx6000-ada-48",
    platformId: "workstation-cloud",
    name: "NVIDIA RTX 6000 Ada (48 GiB)",
    detail: "Ada Lovelace workstation GPU (SM 8.9 · ECC GDDR6 · 960 GB/s)",
    architecture: "nvidia-ada",
    totalMemoryBytes: gibToBytes(48),
    defaultMemoryGiB: 48,
    memoryOptionsGiB: [48],
    memoryKind: "GPU VRAM",
    memoryKindCode: "vram",
    memoryType: "ECC GDDR6",
    supportedOs: ["linux", "windows"],
    vendorStack: "cuda",
    bandwidthGBpsMin: 960,
    bandwidthGBpsMax: 960,
    peakBandwidthGBps: 960,
    efficiencyFactorRange: [0.68, 0.82],
    defaultEnvironment: "headless",
    capabilities: {
      bf16: true,
      fp8: true,
      nvfp4: false,
      flashAttn: true,
      computeCapability: "SM 8.9 (Ada)",
    },
    formFactorTag: "Ada SM 8.9 · Workstation ECC · CUDA",
    supportsNativeFp8: true,
    supportsNativeNvfp4: false,
    defaultBackend: "vllm",
    supportedBackends: ["vllm", "sglang", "tensorrt-llm", "llama.cpp", "transformers"],
    supportsMultiGpu: true,
    cloudHourlyUsd: 1.7,
  },
  {
    id: "cloud-a100-80",
    platformId: "workstation-cloud",
    name: "NVIDIA A100 (80 GiB SXM4 / 40 GiB)",
    detail: "Ampere HBM2e accelerator (SM 8.0 · 1,555 GB/s 40G PCIe / 2,039 GB/s 80G SXM4)",
    architecture: "nvidia-ampere",
    totalMemoryBytes: gibToBytes(80),
    defaultMemoryGiB: 80,
    memoryOptionsGiB: [40, 80],
    memoryKind: "GPU VRAM",
    memoryKindCode: "vram",
    memoryType: "HBM2e",
    supportedOs: ["linux"],
    vendorStack: "cuda",
    bandwidthGBpsMin: 2039,
    bandwidthGBpsMax: 2039,
    bandwidthByMemoryGiB: {
      40: [1555, 1555],
      80: [2039, 2039],
    },
    peakBandwidthGBps: 2039,
    efficiencyFactorRange: [0.68, 0.82],
    defaultEnvironment: "headless",
    capabilities: {
      bf16: true,
      fp8: false,
      nvfp4: false,
      flashAttn: true,
      computeCapability: "SM 8.0 (Ampere)",
    },
    formFactorTag: "Ampere SM 8.0 · HBM2e · CUDA",
    supportsNativeFp8: false,
    supportsNativeNvfp4: false,
    defaultBackend: "vllm",
    supportedBackends: ["vllm", "sglang", "tensorrt-llm", "llama.cpp", "transformers"],
    supportsMultiGpu: true,
    cloudHourlyUsd: 1.8,
  },
  {
    id: "cloud-h100-80",
    platformId: "workstation-cloud",
    name: "NVIDIA H100 SXM5 (80 GiB)",
    detail: "Hopper HBM3 enterprise accelerator (SM 9.0 · native FP8 · 3,350 GB/s)",
    architecture: "nvidia-hopper",
    totalMemoryBytes: gibToBytes(80),
    defaultMemoryGiB: 80,
    memoryOptionsGiB: [80],
    memoryKind: "GPU VRAM",
    memoryKindCode: "vram",
    memoryType: "HBM3",
    supportedOs: ["linux"],
    vendorStack: "cuda",
    bandwidthGBpsMin: 3350,
    bandwidthGBpsMax: 3350,
    peakBandwidthGBps: 3350,
    efficiencyFactorRange: [0.68, 0.82],
    defaultEnvironment: "headless",
    capabilities: {
      bf16: true,
      fp8: true,
      nvfp4: false,
      flashAttn: true,
      computeCapability: "SM 9.0 (Hopper)",
    },
    formFactorTag: "Hopper SM 9.0 · HBM3 SXM5 · CUDA",
    supportsNativeFp8: true,
    supportsNativeNvfp4: false,
    defaultBackend: "vllm",
    supportedBackends: ["vllm", "sglang", "tensorrt-llm", "llama.cpp", "transformers"],
    supportsMultiGpu: true,
    cloudHourlyUsd: 2.5,
  },
  {
    id: "cloud-rtx-pro-6000-96",
    platformId: "workstation-cloud",
    name: "NVIDIA RTX PRO 6000 Blackwell (96 GiB)",
    detail: "Blackwell workstation/server GPU (SM 12.0 · GDDR7 ECC · 1,597–1,792 GB/s · native NVFP4)",
    architecture: "nvidia-blackwell",
    totalMemoryBytes: gibToBytes(96),
    defaultMemoryGiB: 96,
    memoryOptionsGiB: [96],
    memoryKind: "GPU VRAM",
    memoryKindCode: "vram",
    memoryType: "GDDR7 ECC",
    supportedOs: ["linux", "windows"],
    vendorStack: "cuda",
    bandwidthGBpsMin: 1597,
    bandwidthGBpsMax: 1792,
    peakBandwidthGBps: 1792,
    efficiencyFactorRange: [0.68, 0.82],
    defaultEnvironment: "headless",
    capabilities: {
      bf16: true,
      fp8: true,
      nvfp4: true,
      flashAttn: true,
      computeCapability: "SM 12.0 (Blackwell)",
    },
    formFactorTag: "Blackwell SM 12.0 · GDDR7 ECC · CUDA",
    supportsNativeFp8: true,
    supportsNativeNvfp4: true,
    defaultBackend: "vllm",
    supportedBackends: ["vllm", "sglang", "tensorrt-llm", "llama.cpp", "transformers"],
    supportsMultiGpu: true,
    cloudHourlyUsd: 2.2,
  },
  {
    id: "cloud-dgx-spark-128",
    platformId: "workstation-cloud",
    name: "NVIDIA DGX Spark (128 GiB Unified)",
    detail: "Grace Blackwell desktop supercomputer (DGX OS Linux · LPDDR5X Unified · 273 GB/s)",
    architecture: "nvidia-blackwell",
    totalMemoryBytes: gibToBytes(128),
    defaultMemoryGiB: 128,
    memoryOptionsGiB: [128],
    memoryKind: "Unified Memory",
    memoryKindCode: "unified",
    memoryType: "LPDDR5X Unified",
    supportedOs: ["linux"],
    vendorStack: "cuda",
    bandwidthGBpsMin: 273,
    bandwidthGBpsMax: 273,
    peakBandwidthGBps: 273,
    efficiencyFactorRange: [0.68, 0.82],
    defaultEnvironment: "headless",
    capabilities: {
      bf16: true,
      fp8: true,
      nvfp4: true,
      flashAttn: true,
      computeCapability: "SM 12.1 (Grace Blackwell)",
    },
    formFactorTag: "DGX OS Linux · GB10 Unified · CUDA",
    supportsNativeFp8: true,
    supportsNativeNvfp4: true,
    defaultBackend: "vllm",
    supportedBackends: [
      "vllm",
      "sglang",
      "tensorrt-llm",
      "llama.cpp",
      "transformers",
    ],
    supportsMultiGpu: false,
  },
  {
    id: "cloud-h200-141",
    platformId: "workstation-cloud",
    name: "NVIDIA H200 (141 GiB)",
    detail: "Hopper HBM3e datacenter accelerator (SM 9.0 · 4,800 GB/s)",
    architecture: "nvidia-hopper",
    totalMemoryBytes: gibToBytes(141),
    defaultMemoryGiB: 141,
    memoryOptionsGiB: [141],
    memoryKind: "GPU VRAM",
    memoryKindCode: "vram",
    memoryType: "HBM3e",
    supportedOs: ["linux"],
    vendorStack: "cuda",
    bandwidthGBpsMin: 4800,
    bandwidthGBpsMax: 4800,
    peakBandwidthGBps: 4800,
    efficiencyFactorRange: [0.68, 0.82],
    defaultEnvironment: "headless",
    capabilities: {
      bf16: true,
      fp8: true,
      nvfp4: false,
      flashAttn: true,
      computeCapability: "SM 9.0 (Hopper)",
    },
    formFactorTag: "Hopper SM 9.0 · HBM3e SXM5 · CUDA",
    supportsNativeFp8: true,
    supportsNativeNvfp4: false,
    defaultBackend: "vllm",
    supportedBackends: ["vllm", "sglang", "tensorrt-llm", "llama.cpp", "transformers"],
    supportsMultiGpu: true,
    cloudHourlyUsd: 3.5,
  },
  {
    id: "cloud-b200-192",
    platformId: "workstation-cloud",
    name: "NVIDIA B200 SXM / GB200 (180–192 GiB)",
    detail: "Blackwell HBM3e datacenter accelerator (SM 10.0 · CUDA · 8,000 GB/s · native NVFP4)",
    architecture: "nvidia-blackwell",
    totalMemoryBytes: gibToBytes(180),
    defaultMemoryGiB: 180,
    memoryOptionsGiB: [180, 192],
    memoryKind: "GPU VRAM",
    memoryKindCode: "vram",
    memoryType: "HBM3e",
    supportedOs: ["linux"],
    vendorStack: "cuda",
    bandwidthGBpsMin: 8000,
    bandwidthGBpsMax: 8000,
    peakBandwidthGBps: 8000,
    efficiencyFactorRange: [0.68, 0.82],
    defaultEnvironment: "headless",
    capabilities: {
      bf16: true,
      fp8: true,
      nvfp4: true,
      flashAttn: true,
      computeCapability: "SM 10.0 (Blackwell)",
    },
    formFactorTag: "Blackwell SM 10.0 · HBM3e · CUDA",
    supportsNativeFp8: true,
    supportsNativeNvfp4: true,
    defaultBackend: "vllm",
    supportedBackends: ["vllm", "sglang", "tensorrt-llm", "llama.cpp", "transformers"],
    supportsMultiGpu: true,
    cloudHourlyUsd: 5.0,
  },
  {
    id: "cloud-mi300x-192",
    platformId: "workstation-cloud",
    name: "AMD Instinct MI300X (192 GiB)",
    detail: "CDNA3 HBM3 datacenter accelerator (ROCm · 5,300 GB/s · BF16 & FP8, no NVFP4)",
    architecture: "amd-rdna3",
    totalMemoryBytes: gibToBytes(192),
    defaultMemoryGiB: 192,
    memoryOptionsGiB: [192],
    memoryKind: "GPU VRAM",
    memoryKindCode: "vram",
    memoryType: "HBM3",
    supportedOs: ["linux"],
    vendorStack: "rocm",
    bandwidthGBpsMin: 5300,
    bandwidthGBpsMax: 5300,
    peakBandwidthGBps: 5300,
    efficiencyFactorRange: [0.66, 0.8],
    defaultEnvironment: "headless",
    capabilities: {
      bf16: true,
      fp8: true,
      nvfp4: false,
      flashAttn: true,
      computeCapability: "CDNA3 (gfx942 · ROCm)",
    },
    formFactorTag: "CDNA3 · HBM3 · ROCm",
    supportsNativeFp8: true,
    supportsNativeNvfp4: false,
    defaultBackend: "vllm",
    supportedBackends: ["vllm", "sglang", "llama.cpp", "transformers"],
    supportsMultiGpu: true,
    cloudHourlyUsd: 3.2,
  },
];

const LEGACY_PRESET_ID_ALIASES: Readonly<Record<string, string>> = {
  "apple-iphone-pro": "ios-iphone-pro",
  "android-mobile": "android-flagship",
};

export function isMobilePresetId(presetId: string | undefined | null): boolean {
  if (!presetId) return false;
  const resolved = LEGACY_PRESET_ID_ALIASES[presetId] ?? presetId;
  return resolved.startsWith("android-") || resolved.startsWith("ios-");
}

export function getCanonicalPresetsForPlatform(
  platformId: HardwareTierId
): readonly CanonicalDevicePreset[] {
  return CANONICAL_DEVICE_PRESETS.filter((p) => p.platformId === platformId);
}

/**
 * Cascading OS -> Hardware filter.
 * - Android -> ONLY Android Mobile Unified RAM tiers
 * - iOS -> ONLY iOS / iPadOS Unified RAM tiers
 * - macOS -> ONLY Apple Silicon Unified Memory tiers (M1–M4)
 * - Windows -> ONLY Windows-compatible GPUs & x86/ARM CPU tiers (excludes DGX Spark, Colab, H200, B200, MI300X)
 * - Linux -> Linux GPUs, CPU tiers, DGX Spark, and Cloud GPUs
 */
export function getCanonicalPresetsForOs(
  os: PresetOsTarget | "unknown",
  platformId?: HardwareTierId
): readonly CanonicalDevicePreset[] {
  if (os === "unknown") {
    return platformId
      ? getCanonicalPresetsForPlatform(platformId)
      : CANONICAL_DEVICE_PRESETS;
  }

  // Mobile & macOS lock cleanly to their exact OS-supported tiers across platforms
  if (os === "android" || os === "ios" || os === "macos") {
    return CANONICAL_DEVICE_PRESETS.filter((p) => p.supportedOs.includes(os));
  }

  // Desktop OS (Windows / Linux): respect the active platform category when supplied,
  // while strictly excluding incompatible OS presets (e.g., DGX Spark, Colab, H200, B200, MI300X on Windows).
  const byOs = CANONICAL_DEVICE_PRESETS.filter((p) =>
    p.supportedOs.includes(os)
  );
  if (!platformId) return byOs;
  const inPlatform = byOs.filter((p) => p.platformId === platformId);
  return inPlatform.length > 0 ? inPlatform : byOs;
}

export function findCanonicalDevicePreset(
  deviceId: string
): CanonicalDevicePreset | undefined {
  const canonicalId = LEGACY_PRESET_ID_ALIASES[deviceId] ?? deviceId;
  return CANONICAL_DEVICE_PRESETS.find((p) => p.id === canonicalId);
}

export function resolvePresetBandwidthBounds(
  preset: Pick<
    CanonicalDevicePreset,
    "bandwidthGBpsMin" | "bandwidthGBpsMax" | "bandwidthByMemoryGiB"
  >,
  installedMemoryGiB?: number
): readonly [number, number] | null {
  if (
    typeof installedMemoryGiB === "number" &&
    preset.bandwidthByMemoryGiB?.[installedMemoryGiB]
  ) {
    return preset.bandwidthByMemoryGiB[installedMemoryGiB]!;
  }
  if (preset.bandwidthGBpsMin !== null && preset.bandwidthGBpsMax !== null) {
    return [preset.bandwidthGBpsMin, preset.bandwidthGBpsMax];
  }
  return null;
}

export function getDefaultEnvironmentForPreset(
  preset: Pick<CanonicalDevicePreset, "defaultEnvironment" | "id" | "platformId"> | undefined
): ReserveEnvironment {
  if (!preset) return "desktop";
  return preset.defaultEnvironment;
}

/**
 * Dynamic memory input labels driven by `preset.memoryKindCode`.
 */
export function getMemoryInputLabels(memoryKindCode: CanonicalMemoryKind): {
  readonly installedLabel: string;
  readonly availableLabel: string;
  readonly shortKind: string;
} {
  switch (memoryKindCode) {
    case "vram":
      return {
        installedLabel: "Installed GPU VRAM (GiB)",
        availableLabel: "Currently available GPU VRAM (optional)",
        shortKind: "GPU VRAM",
      };
    case "unified":
      return {
        installedLabel: "Device Unified Memory (GiB)",
        availableLabel: "Currently available Unified Memory (optional)",
        shortKind: "Unified Memory",
      };
    case "system_ram":
      return {
        installedLabel: "Installed System RAM (GiB)",
        availableLabel: "Currently available System RAM (optional)",
        shortKind: "System RAM",
      };
  }
}

/**
 * Cascading OS + Hardware -> Inference Backend validation.
 * - Android / iOS: allows `llama.cpp` (auto-selected); disables `transformers` & `vllm` with clear tooltip.
 * - macOS (Apple Silicon): allows `mlx`, `llama.cpp` (Metal), `ollama`, `transformers` (MPS), and `vllm` labeled `vllm (vllm-metal · macOS 15+)`.
 * - Windows: allows `llama.cpp`, `ollama`, `transformers`; marks `vllm` as `vllm (WSL2 / Docker Only)` (disabled for native Windows).
 * - Linux: allows `llama.cpp`, `ollama`, `transformers`, and `vllm` on supported GPUs/CPUs.
 */
export function evaluateBackendsForOsAndPreset(
  os: PresetOsTarget | "unknown",
  preset: CanonicalDevicePreset,
  candidateBackends?: readonly InferenceBackendId[]
): {
  readonly options: readonly BackendOsConstraint[];
  readonly enabledBackends: readonly InferenceBackendId[];
  readonly recommendedDefault: InferenceBackendId;
} {
  const effectiveOs: PresetOsTarget | "unknown" = preset.isCloud
    ? "linux"
    : preset.supportedOs.length === 1
      ? preset.supportedOs[0]!
      : os;

  const baseList: readonly InferenceBackendId[] =
    candidateBackends && candidateBackends.length > 0
      ? candidateBackends
      : effectiveOs === "android" || effectiveOs === "ios"
        ? ["llama.cpp", "transformers", "vllm"]
        : preset.supportedBackends;

  // Ensure standard core runtimes are visibly evaluated for disabled tooltip clarity on mobile
  const orderedSet = new Set<InferenceBackendId>(baseList);
  if (effectiveOs === "android" || effectiveOs === "ios") {
    orderedSet.add("llama.cpp");
    orderedSet.add("transformers");
    orderedSet.add("vllm");
  }

  const options: BackendOsConstraint[] = [];

  for (const b of orderedSet) {
    if (effectiveOs === "android" || effectiveOs === "ios") {
      if (b === "llama.cpp") {
        options.push({
          backend: b,
          enabled: true,
          displayLabel: "llama.cpp",
          mode: "mobile-app",
          tooltip:
            effectiveOs === "ios"
              ? "Supported on iOS/iPadOS via native Metal llama.cpp apps (e.g., PocketPal AI)."
              : "Supported on Android via native ARM64 NEON/Vulkan llama.cpp apps (e.g., PocketPal AI, ChatterUI).",
        });
      } else if (b === "bitnet.cpp") {
        options.push({
          backend: b,
          enabled: effectiveOs === "android",
          displayLabel: "bitnet.cpp",
          mode: effectiveOs === "android" ? "mobile-app" : "unsupported",
          tooltip:
            effectiveOs === "android"
              ? "Supported on Android via Termux + ARM64 build of microsoft/BitNet."
              : "Desktop/server runtime — not supported natively on iOS.",
        });
      } else {
        options.push({
          backend: b,
          enabled: false,
          displayLabel: b,
          mode: "unsupported",
          tooltip:
            "Desktop/server Python runtime — not supported natively on mobile OS.",
        });
      }
      continue;
    }

    if (effectiveOs === "macos") {
      if (b === "vllm") {
        options.push({
          backend: b,
          enabled: true,
          displayLabel: "vllm (vllm-metal · macOS 15+)",
          mode: "metal-beta",
          tooltip:
            "Supported on Apple Silicon macOS 15+ via vllm-metal (Metal backend).",
        });
      } else if (b === "sglang" || b === "tensorrt-llm") {
        options.push({
          backend: b,
          enabled: false,
          displayLabel: b,
          mode: "unsupported",
          tooltip: `${b} requires Linux CUDA GPUs and is not supported on macOS.`,
        });
      } else if (b === "llama.cpp") {
        options.push({
          backend: b,
          enabled: true,
          displayLabel: "llama.cpp (Metal)",
          mode: "native",
          tooltip: "Native Apple Metal GPU acceleration via llama.cpp.",
        });
      } else if (b === "transformers") {
        options.push({
          backend: b,
          enabled: true,
          displayLabel: "transformers (MPS)",
          mode: "native",
          tooltip: "PyTorch MPS acceleration on Apple Silicon Unified Memory.",
        });
      } else {
        options.push({
          backend: b,
          enabled: true,
          displayLabel: b,
          mode: "native",
          tooltip: `Native Apple Silicon macOS support via ${b}.`,
        });
      }
      continue;
    }

    if (effectiveOs === "windows") {
      if (b === "mlx") {
        options.push({
          backend: b,
          enabled: false,
          displayLabel: b,
          mode: "unsupported",
          tooltip: "MLX requires Apple Silicon macOS and cannot run on Windows.",
        });
      } else if (b === "vllm" || b === "sglang" || b === "tensorrt-llm") {
        options.push({
          backend: b,
          enabled: false,
          displayLabel: `${b} (WSL2 / Docker Only)`,
          mode: "wsl2-docker",
          tooltip: `${b} does not run natively on Windows — requires WSL2 (Ubuntu) or Linux Docker with CUDA.`,
        });
      } else {
        options.push({
          backend: b,
          enabled: true,
          displayLabel: b,
          mode: "native",
          tooltip: `Supported natively on Windows via ${b}.`,
        });
      }
      continue;
    }

    // Linux (or unknown desktop fallback)
    if (b === "mlx") {
      options.push({
        backend: b,
        enabled: false,
        displayLabel: b,
        mode: "unsupported",
        tooltip: "MLX requires Apple Silicon macOS and cannot run on Linux.",
      });
    } else if (b === "tensorrt-llm" && preset.vendorStack === "rocm") {
      options.push({
        backend: b,
        enabled: false,
        displayLabel: b,
        mode: "unsupported",
        tooltip: "TensorRT-LLM is NVIDIA CUDA-only and unsupported on AMD ROCm.",
      });
    } else {
      options.push({
        backend: b,
        enabled: true,
        displayLabel: b,
        mode: "native",
        tooltip: `Supported natively on Linux via ${b}.`,
      });
    }
  }

  const enabledBackends = options
    .filter((o) => o.enabled)
    .map((o) => o.backend);

  const recommendedDefault: InferenceBackendId =
    effectiveOs === "android" || effectiveOs === "ios"
      ? "llama.cpp"
      : enabledBackends.includes(preset.defaultBackend)
        ? preset.defaultBackend
        : enabledBackends[0] ?? "llama.cpp";

  return {
    options,
    enabledBackends,
    recommendedDefault,
  };
}

/**
 * Unified Headroom Policy shared across X-Ray Diagnostic and Model Recommender:
 * - >= 4.0 GiB free -> Comfortable (multitasking safe)
 * - 2.0–4.0 GiB free -> Tight (close heavy apps)
 * - < 2.0 GiB free -> Swap / OOM Risk
 */
export function classifyCanonicalHeadroom(
  freeGiB: number,
  target: "desktop" | "private_cloud" | "mobile" = "desktop"
): HeadroomAssessment {
  const safeFree = Math.max(0, Math.round(freeGiB * 10) / 10);

  if (target === "private_cloud") {
    if (safeFree >= 4.0) {
      return {
        tier: "comfortable",
        freeGiB: safeFree,
        label: "Healthy headroom (API server + 4K–8K ctx)",
      };
    }
    if (safeFree >= 2.0) {
      return {
        tier: "tight",
        freeGiB: safeFree,
        label: "Moderate headroom (limit concurrent requests)",
      };
    }
    return {
      tier: "oom_risk",
      freeGiB: safeFree,
      label: "Tight fit: single-request only (OOM risk under concurrency)",
    };
  }

  if (target === "mobile") {
    if (safeFree >= 4.0) {
      return {
        tier: "comfortable",
        freeGiB: safeFree,
        label: "Comfortable mobile headroom (below OS kill threshold)",
      };
    }
    if (safeFree >= 2.0) {
      return {
        tier: "tight",
        freeGiB: safeFree,
        label: "Tight mobile headroom (close background apps)",
      };
    }
    return {
      tier: "oom_risk",
      freeGiB: safeFree,
      label: "Swap / OOM Risk (OS Jetsam / LMK kill likely)",
    };
  }

  if (safeFree >= 4.0) {
    return {
      tier: "comfortable",
      freeGiB: safeFree,
      label: "Comfortable (multitasking safe)",
    };
  }
  if (safeFree >= 2.0) {
    return {
      tier: "tight",
      freeGiB: safeFree,
      label: "Tight (close heavy apps)",
    };
  }
  return {
    tier: "oom_risk",
    freeGiB: safeFree,
    label: "Swap / OOM Risk",
  };
}

/**
 * Resolves a realistic OS / driver memory reserve in GiB from canonical hardware rules.
 * Single source of truth used by both X-Ray Diagnostic and Model Recommender.
 *
 * Desktop System RAM staircase (`standard-pc`, desktop mode):
 * - <= 8 GiB  -> 3.5 GiB
 * - <= 12 GiB -> 4.0 GiB
 * - <= 16 GiB -> 4.5 GiB
 * - > 16 GiB  -> 5.0 GiB (fixed OS + desktop compositor + browser baseline; does NOT tax 32–128 GiB workstations by percentage)
 */
export function computeCanonicalOsReserveGiB(params: {
  readonly presetId: string;
  readonly platformId: HardwareTierId;
  readonly memoryKind: "System RAM" | "Unified Memory" | "GPU VRAM";
  readonly totalInstalledGiB: number;
  readonly gpuCount: number;
  readonly reserveMode: ReserveEnvironment;
  readonly unlockWiredLimit?: boolean;
}): number {
  const {
    presetId,
    platformId,
    memoryKind,
    totalInstalledGiB,
    gpuCount,
    reserveMode,
    unlockWiredLimit = false,
  } = params;

  const resolvedId = LEGACY_PRESET_ID_ALIASES[presetId] ?? presetId;

  // Mobile Unified RAM: realistic ~35–45% OS / Jetsam / Android LMK reserve
  if (resolvedId.startsWith("ios-")) {
    return Math.round(Math.max(2.8, totalInstalledGiB * 0.42) * 10) / 10;
  }
  if (resolvedId.startsWith("android-")) {
    return Math.round(Math.max(2.4, totalInstalledGiB * 0.40) * 10) / 10;
  }

  if (reserveMode === "headless") {
    if (platformId === "standard-pc") {
      return Math.max(1.0, Math.min(1.8, totalInstalledGiB * 0.08));
    }
    if (platformId === "apple-silicon" || memoryKind === "Unified Memory") {
      return Math.max(1.2, Math.min(3.0, totalInstalledGiB * 0.08));
    }
    if (platformId === "gaming-gpu") {
      if (totalInstalledGiB >= 20) {
        // ~9% reserve (min 1.5 GiB, max 4.0 GiB) for CUDA context, driver & serving buffers
        return Math.round(Math.max(1.5, Math.min(4.0, totalInstalledGiB * 0.09)) * 10) / 10 * gpuCount;
      }
      return 0.35 * gpuCount;
    }
    // Cloud / Datacenter GPUs:
    // - Colab Free T4 (15 GiB): ~0.5 GiB minimal CUDA context reserve (15 GiB already reflects VM cut)
    // - 24 GB+ Cloud GPUs: ~9% reserve (min 2.0 GiB) for CUDA context, driver & vLLM/SGLang serving buffers
    if (resolvedId === "cloud-colab-t4-15" || totalInstalledGiB < 20) {
      return 0.5 * gpuCount;
    }
    return Math.round(Math.max(2.0, Math.min(12.0, totalInstalledGiB * 0.09)) * 10) / 10 * gpuCount;
  }

  const canUnlockUnified =
    unlockWiredLimit &&
    !isMobilePresetId(resolvedId) &&
    (platformId === "apple-silicon" || memoryKind === "Unified Memory");

  if (canUnlockUnified) {
    return Math.max(1.8, Math.min(6.0, totalInstalledGiB * 0.1));
  }

  if (platformId === "standard-pc") {
    if (totalInstalledGiB <= 8) return 3.5;
    if (totalInstalledGiB <= 12) return 4.0;
    if (totalInstalledGiB <= 16) return 4.5;
    return 5.0;
  }

  if (platformId === "apple-silicon" || memoryKind === "Unified Memory") {
    return totalInstalledGiB <= 24
      ? Math.max(2.5, totalInstalledGiB * 0.25)
      : Math.min(12, totalInstalledGiB * 0.18);
  }

  if (platformId === "gaming-gpu") {
    if (totalInstalledGiB >= 20) {
      return Math.round(Math.max(1.5, Math.min(4.0, totalInstalledGiB * 0.09)) * 10) / 10 * gpuCount;
    }
    return (totalInstalledGiB <= 6 ? 0.8 : 1.0) * gpuCount;
  }

  return 1.2 * gpuCount;
}

const CANONICAL_MOBILE_THRESHOLDS: ReadonlyArray<{
  readonly maxRamGb: number;
  readonly maxParamBillions: number;
  readonly bandwidthGBpsMin: number;
  readonly bandwidthGBpsMax: number;
  readonly efficiencyFactorRange: readonly [number, number];
  readonly targetSummary: string;
}> = [
  {
    maxRamGb: 4,
    maxParamBillions: 1.8,
    bandwidthGBpsMin: 25,
    bandwidthGBpsMax: 34,
    efficiencyFactorRange: [0.5, 0.68],
    targetSummary: "0.5B–1.5B compact GGUF (Q4)",
  },
  {
    maxRamGb: 6,
    maxParamBillions: 2.5,
    bandwidthGBpsMin: 34,
    bandwidthGBpsMax: 51,
    efficiencyFactorRange: [0.5, 0.68],
    targetSummary: "1B–2B GGUF (Q4) · BitNet 1.58-bit",
  },
  {
    maxRamGb: 8,
    maxParamBillions: 4.5,
    bandwidthGBpsMin: 40,
    bandwidthGBpsMax: 68,
    efficiencyFactorRange: [0.55, 0.72],
    targetSummary: "1.5B–4B GGUF (Q4) · Gemma E2B–E4B",
  },
  {
    maxRamGb: 12,
    maxParamBillions: 7.5,
    bandwidthGBpsMin: 68,
    bandwidthGBpsMax: 85,
    efficiencyFactorRange: [0.55, 0.72],
    targetSummary: "3B–4B Q4 · Compact 7B Q4 (short ctx)",
  },
  {
    maxRamGb: 16,
    maxParamBillions: 9.5,
    bandwidthGBpsMin: 68,
    bandwidthGBpsMax: 100,
    efficiencyFactorRange: [0.58, 0.74],
    targetSummary: "4B–8B GGUF (Q4_K_M / Q8_0)",
  },
  {
    maxRamGb: Number.POSITIVE_INFINITY,
    maxParamBillions: 14.5,
    bandwidthGBpsMin: 77,
    bandwidthGBpsMax: 85,
    efficiencyFactorRange: [0.58, 0.74],
    targetSummary: "7B–14B GGUF (Q4_K_M) on 24 GB+ devices",
  },
];

/**
 * Canonical mobile/edge usable app memory calculation accounting for iOS Jetsam / Android LMK
 * (~35–45% reserve on modern phones, capped cleanly for smaller 4–6 GiB devices).
 */
export function computeCanonicalMobileUsableMemoryGb(
  installedRamGb: number,
  osFamily?: "ios" | "android"
): { totalPrimaryGb: number; usableGb: number; reserveGb: number } {
  const safeRam = Math.max(4, installedRamGb);
  const baseRatio = osFamily === "ios" ? 0.44 : 0.42;
  const minReserve = osFamily === "ios" ? 2.4 : 2.2;
  const reserve = Math.max(minReserve, safeRam * baseRatio);
  const usable = Math.max(1.5, safeRam - reserve);
  const roundOne = (n: number) => Math.round(n * 10) / 10;
  const usableGb = roundOne(usable);
  return {
    totalPrimaryGb: safeRam,
    usableGb,
    reserveGb: roundOne(Math.max(0, safeRam - usableGb)),
  };
}

export function resolveCanonicalMobileProfileForRam(
  ramGb: number,
  osFamily?: "ios" | "android"
): CanonicalMobileProfile {
  const safeRam = Number.isFinite(ramGb) ? Math.max(4, Math.round(ramGb)) : 8;
  const { usableGb, reserveGb } = computeCanonicalMobileUsableMemoryGb(
    safeRam,
    osFamily
  );
  const tier =
    CANONICAL_MOBILE_THRESHOLDS.find((t) => safeRam <= t.maxRamGb) ??
    CANONICAL_MOBILE_THRESHOLDS[CANONICAL_MOBILE_THRESHOLDS.length - 1]!;

  return {
    ramGb: safeRam,
    usableGb,
    reserveGb,
    maxParamBillions: tier.maxParamBillions,
    bandwidthGBpsMin: tier.bandwidthGBpsMin,
    bandwidthGBpsMax: tier.bandwidthGBpsMax,
    efficiencyFactorRange: tier.efficiencyFactorRange,
    sustainedBandwidthGbPerSec: Math.round(
      ((tier.bandwidthGBpsMin + tier.bandwidthGBpsMax) / 2) *
        ((tier.efficiencyFactorRange[0] + tier.efficiencyFactorRange[1]) / 2) *
        1.45
    ),
    targetSummary: tier.targetSummary,
  };
}
