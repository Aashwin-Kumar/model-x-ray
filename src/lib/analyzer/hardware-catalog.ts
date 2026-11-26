import type { HardwareTierId } from "./types";

export type InferenceBackendId =
  | "llama.cpp"
  | "ollama"
  | "mlx"
  | "vllm"
  | "transformers"
  | "sglang"
  | "tensorrt-llm"
  | "faster-whisper"
  | "sentence-transformers";

export type GpuArchitectureFamily =
  | "nvidia-blackwell"
  | "nvidia-hopper"
  | "nvidia-ada"
  | "nvidia-ampere"
  | "nvidia-turing"
  | "amd-rdna3"
  | "apple-metal"
  | "cpu-x86_64"
  | "cpu-arm64"
  | "unknown";

export interface RealDevicePreset {
  readonly id: string;
  readonly platformId: HardwareTierId;
  readonly name: string;
  readonly detail: string;
  readonly architecture: GpuArchitectureFamily;
  readonly defaultMemoryGiB: number;
  readonly memoryOptionsGiB: readonly number[];
  readonly memoryKind: "System RAM" | "Unified Memory" | "GPU VRAM";
  /** True when the GPU has native FP8 / FP4 tensor cores. */
  readonly supportsNativeFp8: boolean;
  readonly supportsNativeNvfp4: boolean;
  readonly defaultBackend: InferenceBackendId;
  readonly supportedBackends: readonly InferenceBackendId[];
  /** Whether multi-GPU scaling is applicable on this preset. */
  readonly supportsMultiGpu: boolean;
}

export const REAL_DEVICE_PRESETS: readonly RealDevicePreset[] = [
  // --- Laptop / Desktop CPU ---
  {
    id: "cpu-intel-core",
    platformId: "standard-pc",
    name: "Intel Core / Core Ultra (x86-64)",
    detail: "Windows or Linux PC without dedicated GPU acceleration",
    architecture: "cpu-x86_64",
    defaultMemoryGiB: 16,
    memoryOptionsGiB: [8, 16, 32, 64, 128],
    memoryKind: "System RAM",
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
    defaultMemoryGiB: 16,
    memoryOptionsGiB: [8, 16, 32, 64, 128, 256],
    memoryKind: "System RAM",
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
    defaultMemoryGiB: 16,
    memoryOptionsGiB: [16, 32, 64],
    memoryKind: "System RAM",
    supportsNativeFp8: false,
    supportsNativeNvfp4: false,
    defaultBackend: "llama.cpp",
    supportedBackends: ["llama.cpp", "ollama"],
    supportsMultiGpu: false,
  },

  // --- Apple Silicon Mac ---
  {
    id: "apple-m-base",
    platformId: "apple-silicon",
    name: "Apple M1 / M2 / M3 / M4 (Base)",
    detail: "MacBook Air, MacBook Pro 14\", Mac mini, iMac",
    architecture: "apple-metal",
    defaultMemoryGiB: 16,
    memoryOptionsGiB: [8, 16, 24, 32],
    memoryKind: "Unified Memory",
    supportsNativeFp8: false,
    supportsNativeNvfp4: false,
    defaultBackend: "mlx",
    supportedBackends: ["mlx", "ollama", "llama.cpp"],
    supportsMultiGpu: false,
  },
  {
    id: "apple-m-pro",
    platformId: "apple-silicon",
    name: "Apple M2 / M3 / M4 Pro",
    detail: "MacBook Pro or Mac mini with Pro unified memory",
    architecture: "apple-metal",
    defaultMemoryGiB: 36,
    memoryOptionsGiB: [16, 18, 24, 32, 36, 48],
    memoryKind: "Unified Memory",
    supportsNativeFp8: false,
    supportsNativeNvfp4: false,
    defaultBackend: "mlx",
    supportedBackends: ["mlx", "ollama", "llama.cpp"],
    supportsMultiGpu: false,
  },
  {
    id: "apple-m-max",
    platformId: "apple-silicon",
    name: "Apple M2 / M3 / M4 Max",
    detail: "MacBook Pro or Mac Studio with Max unified memory",
    architecture: "apple-metal",
    defaultMemoryGiB: 64,
    memoryOptionsGiB: [32, 36, 48, 64, 96, 128],
    memoryKind: "Unified Memory",
    supportsNativeFp8: false,
    supportsNativeNvfp4: false,
    defaultBackend: "mlx",
    supportedBackends: ["mlx", "ollama", "llama.cpp"],
    supportsMultiGpu: false,
  },
  {
    id: "apple-m-ultra",
    platformId: "apple-silicon",
    name: "Apple M2 / M3 Ultra",
    detail: "Mac Studio or Mac Pro workstation",
    architecture: "apple-metal",
    defaultMemoryGiB: 128,
    memoryOptionsGiB: [64, 96, 128, 192, 256, 512],
    memoryKind: "Unified Memory",
    supportsNativeFp8: false,
    supportsNativeNvfp4: false,
    defaultBackend: "mlx",
    supportedBackends: ["mlx", "ollama", "llama.cpp"],
    supportsMultiGpu: false,
  },

  // --- Dedicated GPU (Laptop & Desktop PC — NVIDIA & AMD) ---
  {
    id: "gpu-rtx-entry-4-6",
    platformId: "gaming-gpu",
    name: "NVIDIA RTX 2050 / 3050 (4–6 GiB)",
    detail: "Entry gaming/creator laptop GPU (4 or 6 GiB VRAM)",
    architecture: "nvidia-ampere",
    defaultMemoryGiB: 4,
    memoryOptionsGiB: [4, 6],
    memoryKind: "GPU VRAM",
    supportsNativeFp8: false,
    supportsNativeNvfp4: false,
    defaultBackend: "llama.cpp",
    supportedBackends: ["llama.cpp", "ollama", "transformers", "vllm"],
    supportsMultiGpu: false,
  },
  {
    id: "gpu-rtx-4050-6",
    platformId: "gaming-gpu",
    name: "NVIDIA RTX 4050 / 3060 Laptop (6 GiB)",
    detail: "6 GiB GDDR6 laptop GPU (Ada / Ampere)",
    architecture: "nvidia-ada",
    defaultMemoryGiB: 6,
    memoryOptionsGiB: [6],
    memoryKind: "GPU VRAM",
    supportsNativeFp8: true,
    supportsNativeNvfp4: false,
    defaultBackend: "llama.cpp",
    supportedBackends: ["llama.cpp", "ollama", "transformers", "vllm"],
    supportsMultiGpu: false,
  },
  {
    id: "gpu-rtx-4060-8",
    platformId: "gaming-gpu",
    name: "NVIDIA RTX 4060 / 3070 / 5060 (8 GiB)",
    detail: "8 GiB consumer laptop or desktop GPU",
    architecture: "nvidia-ada",
    defaultMemoryGiB: 8,
    memoryOptionsGiB: [8],
    memoryKind: "GPU VRAM",
    supportsNativeFp8: true,
    supportsNativeNvfp4: false,
    defaultBackend: "llama.cpp",
    supportedBackends: ["llama.cpp", "ollama", "transformers", "vllm"],
    supportsMultiGpu: false,
  },
  {
    id: "gpu-rtx-4070-12",
    platformId: "gaming-gpu",
    name: "NVIDIA RTX 4070 / 3060 12GB / 5070",
    detail: "12 GiB GDDR6X / GDDR7 desktop or laptop GPU",
    architecture: "nvidia-ada",
    defaultMemoryGiB: 12,
    memoryOptionsGiB: [12],
    memoryKind: "GPU VRAM",
    supportsNativeFp8: true,
    supportsNativeNvfp4: false,
    defaultBackend: "llama.cpp",
    supportedBackends: ["llama.cpp", "ollama", "transformers", "vllm"],
    supportsMultiGpu: false,
  },
  {
    id: "gpu-rtx-4080-16",
    platformId: "gaming-gpu",
    name: "NVIDIA RTX 4080 / 4070 Ti S / 5070 Ti / 5080",
    detail: "16 GiB high-end GPU",
    architecture: "nvidia-ada",
    defaultMemoryGiB: 16,
    memoryOptionsGiB: [16],
    memoryKind: "GPU VRAM",
    supportsNativeFp8: true,
    supportsNativeNvfp4: false,
    defaultBackend: "vllm",
    supportedBackends: ["vllm", "llama.cpp", "ollama", "transformers"],
    supportsMultiGpu: true,
  },
  {
    id: "gpu-rtx-4090-24",
    platformId: "gaming-gpu",
    name: "NVIDIA RTX 4090 / 3090 (24 GiB)",
    detail: "24 GiB flagship desktop GPU",
    architecture: "nvidia-ada",
    defaultMemoryGiB: 24,
    memoryOptionsGiB: [24],
    memoryKind: "GPU VRAM",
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
    defaultMemoryGiB: 32,
    memoryOptionsGiB: [32],
    memoryKind: "GPU VRAM",
    supportsNativeFp8: true,
    supportsNativeNvfp4: true,
    defaultBackend: "vllm",
    supportedBackends: ["vllm", "sglang", "tensorrt-llm", "llama.cpp", "ollama", "transformers"],
    supportsMultiGpu: true,
  },
  {
    id: "gpu-amd-rx7600-8",
    platformId: "gaming-gpu",
    name: "AMD Radeon RX 6600 / 7600 / 7600 XT",
    detail: "8 or 16 GiB mainstream RDNA GPU (Vulkan / ROCm)",
    architecture: "amd-rdna3",
    defaultMemoryGiB: 8,
    memoryOptionsGiB: [8, 16],
    memoryKind: "GPU VRAM",
    supportsNativeFp8: false,
    supportsNativeNvfp4: false,
    defaultBackend: "llama.cpp",
    supportedBackends: ["llama.cpp", "ollama", "transformers"],
    supportsMultiGpu: false,
  },
  {
    id: "gpu-amd-rx7800xt-16",
    platformId: "gaming-gpu",
    name: "AMD Radeon RX 6700 XT / 7700 XT / 7800 XT / 9070 XT",
    detail: "12 or 16 GiB mid-to-high RDNA GPU (ROCm / Vulkan)",
    architecture: "amd-rdna3",
    defaultMemoryGiB: 16,
    memoryOptionsGiB: [12, 16],
    memoryKind: "GPU VRAM",
    supportsNativeFp8: false,
    supportsNativeNvfp4: false,
    defaultBackend: "llama.cpp",
    supportedBackends: ["llama.cpp", "ollama", "vllm", "transformers"],
    supportsMultiGpu: false,
  },
  {
    id: "gpu-amd-7900xtx-24",
    platformId: "gaming-gpu",
    name: "AMD Radeon RX 7900 XT / 7900 XTX",
    detail: "20 or 24 GiB flagship RDNA 3 GPU (ROCm / Vulkan)",
    architecture: "amd-rdna3",
    defaultMemoryGiB: 24,
    memoryOptionsGiB: [20, 24],
    memoryKind: "GPU VRAM",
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
    defaultMemoryGiB: 8,
    memoryOptionsGiB: [4, 6, 8, 10, 12, 16, 20, 24, 32, 48],
    memoryKind: "GPU VRAM",
    supportsNativeFp8: false,
    supportsNativeNvfp4: false,
    defaultBackend: "llama.cpp",
    supportedBackends: ["llama.cpp", "ollama", "vllm", "transformers"],
    supportsMultiGpu: true,
  },

  // --- Cloud / Pro GPU ---
  {
    id: "cloud-l4-24",
    platformId: "workstation-cloud",
    name: "NVIDIA L4 / A10G (24 GiB)",
    detail: "Cloud inference GPU (Ada / Ampere)",
    architecture: "nvidia-ada",
    defaultMemoryGiB: 24,
    memoryOptionsGiB: [24],
    memoryKind: "GPU VRAM",
    supportsNativeFp8: true,
    supportsNativeNvfp4: false,
    defaultBackend: "vllm",
    supportedBackends: ["vllm", "sglang", "transformers"],
    supportsMultiGpu: true,
  },
  {
    id: "cloud-l40s-48",
    platformId: "workstation-cloud",
    name: "NVIDIA L40S / RTX 6000 Ada (48 GiB)",
    detail: "Data-center & workstation Ada Lovelace GPU",
    architecture: "nvidia-ada",
    defaultMemoryGiB: 48,
    memoryOptionsGiB: [48],
    memoryKind: "GPU VRAM",
    supportsNativeFp8: true,
    supportsNativeNvfp4: false,
    defaultBackend: "vllm",
    supportedBackends: ["vllm", "sglang", "tensorrt-llm", "transformers"],
    supportsMultiGpu: true,
  },
  {
    id: "cloud-h100-80",
    platformId: "workstation-cloud",
    name: "NVIDIA H100 / A100 (80 GiB)",
    detail: "80 GiB HBM3 / HBM2e enterprise accelerator",
    architecture: "nvidia-hopper",
    defaultMemoryGiB: 80,
    memoryOptionsGiB: [40, 80],
    memoryKind: "GPU VRAM",
    supportsNativeFp8: true,
    supportsNativeNvfp4: false,
    defaultBackend: "vllm",
    supportedBackends: ["vllm", "sglang", "tensorrt-llm", "transformers"],
    supportsMultiGpu: true,
  },
  {
    id: "cloud-dgx-spark-128",
    platformId: "workstation-cloud",
    name: "NVIDIA DGX Spark (128 GiB Unified)",
    detail: "Grace Blackwell desktop AI supercomputer (native NVFP4/FP8)",
    architecture: "nvidia-blackwell",
    defaultMemoryGiB: 128,
    memoryOptionsGiB: [128],
    memoryKind: "Unified Memory",
    supportsNativeFp8: true,
    supportsNativeNvfp4: true,
    defaultBackend: "vllm",
    supportedBackends: ["vllm", "sglang", "tensorrt-llm", "llama.cpp", "transformers"],
    supportsMultiGpu: false,
  },
  {
    id: "cloud-h200-141",
    platformId: "workstation-cloud",
    name: "NVIDIA H200 (141 GiB)",
    detail: "141 GiB HBM3e Hopper accelerator",
    architecture: "nvidia-hopper",
    defaultMemoryGiB: 141,
    memoryOptionsGiB: [141],
    memoryKind: "GPU VRAM",
    supportsNativeFp8: true,
    supportsNativeNvfp4: false,
    defaultBackend: "vllm",
    supportedBackends: ["vllm", "sglang", "tensorrt-llm", "transformers"],
    supportsMultiGpu: true,
  },
  {
    id: "cloud-b200-192",
    platformId: "workstation-cloud",
    name: "NVIDIA B200 (192 GiB)",
    detail: "192 GiB HBM3e Blackwell accelerator (native NVFP4 & FP8)",
    architecture: "nvidia-blackwell",
    defaultMemoryGiB: 192,
    memoryOptionsGiB: [192],
    memoryKind: "GPU VRAM",
    supportsNativeFp8: true,
    supportsNativeNvfp4: true,
    defaultBackend: "vllm",
    supportedBackends: ["vllm", "sglang", "tensorrt-llm", "transformers"],
    supportsMultiGpu: true,
  },
];

export function getPresetsForPlatform(
  platformId: HardwareTierId
): readonly RealDevicePreset[] {
  return REAL_DEVICE_PRESETS.filter((p) => p.platformId === platformId);
}

export function findDevicePreset(deviceId: string): RealDevicePreset | undefined {
  return REAL_DEVICE_PRESETS.find((p) => p.id === deviceId);
}
