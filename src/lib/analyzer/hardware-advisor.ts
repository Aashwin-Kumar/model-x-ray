import {
  calculateCpuPrefillWarning,
  calculateDecodeSpeedRange,
  computeCanonicalOsReserveGiB,
  findCanonicalDevicePreset,
  type CpuPrefillWarning,
} from "@/core/sizing-engine";
import type {
  CompatibilityLevel,
  HardwareTierId,
  MemoryPrecisionOption,
  ModelXRayReport,
  WorkloadFamily,
} from "./types";
import {
  computeMobileUsableMemoryGb,
  resolveMobileProfileForRam,
} from "@/lib/advisor/mobile-tiers";

export type CpuMemoryGeneration = "ddr4" | "ddr5";
export type AppleChipTier = "base" | "pro" | "max" | "ultra";
export type WeightQuantFormatId =
  | "fp32"
  | "fp16"
  | "int8"
  | "int4"
  | "mxfp4"
  | "bitnet_1_58";

export interface UserHardwareSpec {
  readonly platformId: HardwareTierId;
  /** Primary memory in GB (System RAM for CPU, Unified Memory for Mac, GPU VRAM per card for GPU/Cloud). */
  readonly primaryMemoryGb: number;
  /** CPU only: DDR4 vs DDR5 bandwidth. */
  readonly cpuMemoryGen?: CpuMemoryGeneration;
  /** Optional explicit theoretical memory bandwidth in GB/s (e.g. 76 GB/s DDR5 dual-channel). */
  readonly bandwidthGbPerSec?: number;
  /** Apple Silicon only: Base, Pro, Max, or Ultra memory bus. */
  readonly appleChipTier?: AppleChipTier;
  /** Dedicated GPU PC only: System RAM available for hybrid CPU+GPU layer overflow. */
  readonly pcSystemRamGb?: number;
  /** Cloud / Pro GPU only: number of GPUs (1, 2, 4, 8). */
  readonly gpuCount?: number;
  /** CPU Private Cloud only: headless Linux server OS reserve (~1.0 GB instead of ~3.5 GB desktop GUI). */
  readonly headlessLinux?: boolean;
  /** Mobile / Edge mode: enforces strict mobile OS Jetsam/LMK memory cap (~46% usable) and LPDDR bandwidth. */
  readonly mobileMode?: boolean;
  readonly mobileOs?: "ios" | "android";
}

export interface SystemCategoryMeta {
  readonly id: HardwareTierId;
  readonly title: string;
  readonly subtitle: string;
  readonly memoryLabel: "System RAM" | "Unified Memory" | "GPU VRAM";
  readonly presetMemoryGb: readonly number[];
  readonly defaultSpec: UserHardwareSpec;
}

export const SYSTEM_CATEGORIES: readonly SystemCategoryMeta[] = [
  {
    id: "standard-pc",
    title: "Laptop / Desktop CPU",
    subtitle: "Windows or Linux running on system memory",
    memoryLabel: "System RAM",
    presetMemoryGb: [8, 16, 32, 64, 128],
    defaultSpec: {
      platformId: "standard-pc",
      primaryMemoryGb: 16,
      cpuMemoryGen: "ddr5",
    },
  },
  {
    id: "apple-silicon",
    title: "Apple Silicon Mac",
    subtitle: "MacBook, Mac mini, iMac or Mac Studio (M-series)",
    memoryLabel: "Unified Memory",
    presetMemoryGb: [8, 16, 24, 36, 48, 64, 128],
    defaultSpec: {
      platformId: "apple-silicon",
      primaryMemoryGb: 16,
      appleChipTier: "base",
    },
  },
  {
    id: "gaming-gpu",
    title: "Dedicated GPU",
    subtitle: "PC with NVIDIA or AMD graphics card",
    memoryLabel: "GPU VRAM",
    presetMemoryGb: [6, 8, 12, 16, 24, 32, 48],
    defaultSpec: {
      platformId: "gaming-gpu",
      primaryMemoryGb: 12,
      pcSystemRamGb: 32,
    },
  },
  {
    id: "workstation-cloud",
    title: "Cloud / Pro GPU",
    subtitle: "A100, H100, L40S, RTX Pro or multi-GPU server",
    memoryLabel: "GPU VRAM",
    presetMemoryGb: [24, 40, 48, 80, 141],
    defaultSpec: {
      platformId: "workstation-cloud",
      primaryMemoryGb: 48,
      gpuCount: 1,
    },
  },
];

export interface EvaluatedFormatOption {
  readonly id: MemoryPrecisionOption["id"];
  readonly title: string;
  readonly description: string;
  readonly requiredGb: number;
  readonly fitsInPrimary: boolean;
  readonly isRecommended: boolean;
}

export interface CustomHardwareEvaluation {
  readonly platformId: HardwareTierId;
  readonly systemSummary: string;
  readonly memoryKindLabel: "System RAM" | "Unified Memory" | "GPU VRAM";
  readonly totalPrimaryMemoryGb: number;
  readonly usableMemoryGb: number;
  readonly level: CompatibilityLevel;
  readonly verdictBadge: string;
  readonly headline: string;
  readonly explanation: string;
  readonly chosenFormatTitle: string | null;
  readonly requiredMemoryGb: number | null;
  readonly headroomGb: number | null;
  readonly utilizationPercent: number | null;
  /** Estimated generation speed midpoint for LLMs ONLY; null for embeddings/ASR/diffusion. */
  readonly estimatedTokPerSec: number | null;
  /** Explicit `[min, max]` decode speed range backed by `@/core/sizing-engine`. */
  readonly estimatedTokPerSecRange?: readonly [number, number] | null;
  /** Honest range display e.g. `est. 9–16 tok/s (DDR4–DDR5 range)`. */
  readonly speedDisplayText?: string | null;
  readonly speedFormulaText?: string | null;
  /** CPU Prefill (TTFT) warning when CPU-only + ctx >= 2048 + activeParams >= 3B. */
  readonly cpuPrefillWarning?: CpuPrefillWarning | null;
  readonly performanceLabel: string | null;
  /** Estimated max context tokens that safely fit in remaining memory (LLMs only). */
  readonly safeContextTokens: number | null;
  readonly recommendedInstallId: string | null;
  readonly formatOptions: readonly EvaluatedFormatOption[];
}

function roundOne(val: number): number {
  return Math.round(val * 10) / 10;
}

/**
 * Computes realistic usable memory via `@/core/sizing-engine` (Single Source of Truth
 * shared with X-Ray Diagnostic).
 */
function computeUsableMemoryGb(spec: UserHardwareSpec): {
  totalPrimaryGb: number;
  usableGb: number;
} {
  const raw = Math.max(2, spec.primaryMemoryGb);

  if (spec.mobileMode) {
    return computeMobileUsableMemoryGb(raw, spec.mobileOs);
  }

  const count =
    spec.platformId === "workstation-cloud"
      ? Math.max(1, spec.gpuCount ?? 1)
      : 1;
  const totalPrimaryGb = raw * count;
  const reserveMode =
    spec.platformId === "workstation-cloud" || spec.headlessLinux
      ? "headless"
      : "desktop";
  const memoryKind =
    spec.platformId === "standard-pc"
      ? "System RAM"
      : spec.platformId === "apple-silicon"
        ? "Unified Memory"
        : "GPU VRAM";

  const reserveGiB = computeCanonicalOsReserveGiB({
    presetId:
      spec.platformId === "workstation-cloud" && raw === 15
        ? "cloud-colab-t4-15"
        : spec.platformId === "standard-pc"
          ? "cpu-intel-core"
          : spec.platformId === "apple-silicon"
            ? `apple-m-${spec.appleChipTier ?? "base"}`
            : "gpu-custom",
    platformId: spec.platformId,
    memoryKind,
    totalInstalledGiB: totalPrimaryGb,
    gpuCount: count,
    reserveMode,
  });

  const minFloor =
    spec.platformId === "workstation-cloud"
      ? 4.0
      : spec.platformId === "apple-silicon"
        ? 2.5
        : spec.platformId === "gaming-gpu"
          ? 1.5
          : 2.0;

  return {
    totalPrimaryGb,
    usableGb: roundOne(Math.max(minFloor, totalPrimaryGb - reserveGiB)),
  };
}

export const CPU_SUSTAINED_EFFICIENCY = 0.55;

export function getBytesPerParamForFormat(format: WeightQuantFormatId): number {
  switch (format) {
    case "fp32":
      return 4.0;
    case "fp16":
      return 2.0;
    case "int8":
      return 1.0625;
    case "int4":
    case "mxfp4":
      return 0.60625;
    case "bitnet_1_58":
      return 0.22;
  }
}

function resolveCanonicalBandwidthSpec(spec: UserHardwareSpec): {
  readonly bwMin: number;
  readonly bwMax: number;
  readonly effRange: readonly [number, number];
  readonly isGenericRange: boolean;
  readonly memoryType: string;
  readonly gpuCount: number;
} {
  if (spec.mobileMode) {
    const mobile = resolveMobileProfileForRam(spec.primaryMemoryGb, spec.mobileOs);
    return {
      bwMin: mobile.bandwidthGBpsMin,
      bwMax: mobile.bandwidthGBpsMax,
      effRange: mobile.efficiencyFactorRange,
      isGenericRange: true,
      memoryType: "LPDDR5 / LPDDR5X Mobile",
      gpuCount: 1,
    };
  }

  if (
    typeof spec.bandwidthGbPerSec === "number" &&
    Number.isFinite(spec.bandwidthGbPerSec) &&
    spec.bandwidthGbPerSec > 0
  ) {
    const isCpu = spec.platformId === "standard-pc";
    return {
      bwMin: spec.bandwidthGbPerSec,
      bwMax: spec.bandwidthGbPerSec,
      effRange: isCpu ? [0.55, 0.72] : [0.68, 0.82],
      isGenericRange: false,
      memoryType: isCpu ? "Specified System RAM" : "Specified Memory Bus",
      gpuCount: Math.max(1, spec.gpuCount ?? 1),
    };
  }

  switch (spec.platformId) {
    case "standard-pc": {
      if (spec.cpuMemoryGen === "ddr4") {
        return {
          bwMin: 25,
          bwMax: 42,
          effRange: [0.45, 0.65],
          isGenericRange: true,
          memoryType: "DDR4-3200",
          gpuCount: 1,
        };
      }
      if (spec.cpuMemoryGen === "ddr5") {
        return {
          bwMin: 40,
          bwMax: 65,
          effRange: [0.45, 0.65],
          isGenericRange: true,
          memoryType: "DDR5-4800",
          gpuCount: 1,
        };
      }
      // Generic unknown CPU RAM tier -> realistic DDR4–DDR5 bounds (25–55 GB/s)
      const preset = findCanonicalDevicePreset("cpu-intel-core")!;
      return {
        bwMin: preset.bandwidthGBpsMin ?? 25,
        bwMax: preset.bandwidthGBpsMax ?? 55,
        effRange: preset.efficiencyFactorRange,
        isGenericRange: true,
        memoryType: preset.memoryType,
        gpuCount: 1,
      };
    }
    case "apple-silicon": {
      const presetId =
        spec.appleChipTier === "ultra"
          ? "apple-m-ultra"
          : spec.appleChipTier === "max"
            ? "apple-m-max"
            : spec.appleChipTier === "pro"
              ? "apple-m-pro"
              : "apple-m-base";
      const preset = findCanonicalDevicePreset(presetId)!;
      return {
        bwMin: preset.bandwidthGBpsMin ?? 100,
        bwMax: preset.bandwidthGBpsMax ?? 120,
        effRange: preset.efficiencyFactorRange,
        isGenericRange: false,
        memoryType: preset.memoryType,
        gpuCount: 1,
      };
    }
    case "gaming-gpu": {
      const vram = spec.primaryMemoryGb;
      const presetId =
        vram >= 32
          ? "gpu-rtx-5090-32"
          : vram >= 24
            ? "gpu-rtx-4090-24"
            : vram >= 16
              ? "gpu-rtx-4080-16"
              : vram >= 12
                ? "gpu-rtx-4070-12"
                : "gpu-rtx-4060-8";
      const preset = findCanonicalDevicePreset(presetId)!;
      return {
        bwMin: preset.bandwidthGBpsMin ?? 256,
        bwMax: preset.bandwidthGBpsMax ?? 272,
        effRange: preset.efficiencyFactorRange,
        isGenericRange: false,
        memoryType: preset.memoryType,
        gpuCount: 1,
      };
    }
    case "workstation-cloud": {
      const count = Math.max(1, spec.gpuCount ?? 1);
      const presetId =
        spec.primaryMemoryGb >= 180
          ? "cloud-b200-192"
          : spec.primaryMemoryGb >= 140
            ? "cloud-h200-141"
            : spec.primaryMemoryGb >= 80
              ? "cloud-h100-80"
              : spec.primaryMemoryGb >= 48
                ? "cloud-l40s-48"
                : spec.primaryMemoryGb <= 15
                  ? "cloud-colab-t4-15"
                  : "cloud-l4-24";
      const preset = findCanonicalDevicePreset(presetId)!;
      return {
        bwMin: preset.bandwidthGBpsMin ?? 280,
        bwMax: preset.bandwidthGBpsMax ?? 320,
        effRange: preset.efficiencyFactorRange,
        isGenericRange: false,
        memoryType: preset.memoryType,
        gpuCount: count,
      };
    }
  }
}

function formatSystemSummary(spec: UserHardwareSpec): string {
  if (spec.mobileMode) {
    const profile = resolveMobileProfileForRam(spec.primaryMemoryGb, spec.mobileOs);
    return `Mobile / Edge · ${profile.ramGb} GB Unified RAM`;
  }
  switch (spec.platformId) {
    case "standard-pc": {
      const gen = spec.cpuMemoryGen === "ddr4" ? "DDR4" : "DDR5";
      return `Laptop / Desktop CPU · ${spec.primaryMemoryGb} GB ${gen} RAM`;
    }
    case "apple-silicon": {
      const tierName =
        spec.appleChipTier === "ultra"
          ? "M-Series Ultra"
          : spec.appleChipTier === "max"
            ? "M-Series Max"
            : spec.appleChipTier === "pro"
              ? "M-Series Pro"
              : "M-Series";
      return `Apple Silicon (${tierName}) · ${spec.primaryMemoryGb} GB Unified Memory`;
    }
    case "gaming-gpu": {
      const sysRam = spec.pcSystemRamGb ? ` + ${spec.pcSystemRamGb} GB System RAM` : "";
      return `Dedicated GPU · ${spec.primaryMemoryGb} GB VRAM${sysRam}`;
    }
    case "workstation-cloud": {
      const count = Math.max(1, spec.gpuCount ?? 1);
      return count > 1
        ? `Cloud / Pro GPU · ${count}× ${spec.primaryMemoryGb} GB (${count * spec.primaryMemoryGb} GB Total VRAM)`
        : `Cloud / Pro GPU · ${spec.primaryMemoryGb} GB VRAM`;
    }
  }
}

/**
 * Clean, human-readable precision titles tailored to the selected system
 * (zero raw underscore code slugs like `Q4_K_M / AWQ` on a CPU!).
 */
function formatHumanPrecisionOption(
  opt: MemoryPrecisionOption,
  platformId: HardwareTierId,
  workloadFamily: WorkloadFamily
): { title: string; description: string } {
  const memWord =
    platformId === "standard-pc"
      ? "system RAM"
      : platformId === "apple-silicon"
        ? "unified memory"
        : "GPU VRAM";

  if (workloadFamily === "embedding" || workloadFamily === "classifier") {
    if (opt.id === "fp16") {
      return {
        title: "16-bit Standard",
        description: `Recommended half-precision: full accuracy with low ${memWord} usage`,
      };
    }
    return {
      title: "32-bit Uncompressed",
      description: `Default single-precision weights`,
    };
  }

  if (workloadFamily === "audio") {
    if (opt.id === "int8") {
      return {
        title: "8-bit Compact",
        description: `Halves ${memWord} usage with virtually identical transcription accuracy`,
      };
    }
    return {
      title: "16-bit Standard",
      description: "Native half-precision audio weights",
    };
  }

  if (workloadFamily === "diffusion") {
    if (opt.id === "int8") {
      return {
        title: "8-bit Compressed",
        description: `Reduced ${memWord} footprint with minimal visual difference`,
      };
    }
    return {
      title: "16-bit Studio Quality",
      description: "Uncompressed image weights + text encoder & decoder",
    };
  }

  // Generative LLMs
  if (opt.id === "int4") {
    return {
      title: "4-bit Compressed",
      description:
        platformId === "standard-pc"
          ? "Best choice for CPU: smallest RAM footprint and fastest response speed"
          : `Best balance of quality, speed, and ${memWord} efficiency`,
    };
  }
  if (opt.id === "int8") {
    return {
      title: "8-bit Near-Lossless",
      description: `Preserves full nuance when you have spare ${memWord}`,
    };
  }
  return {
    title: "16-bit Full Precision",
    description: "Original uncompressed model weights",
  };
}

/**
 * Evaluates compatibility, memory usage, and expected speed for the user's exact selected
 * system configuration, surfacing ONLY system-relevant and task-relevant information.
 */
export function evaluateCustomHardware(
  report: ModelXRayReport,
  specOrPlatform: UserHardwareSpec | HardwareTierId,
  legacyMemoryGb?: number
): CustomHardwareEvaluation {
  const spec: UserHardwareSpec =
    typeof specOrPlatform === "string"
      ? {
          platformId: specOrPlatform,
          primaryMemoryGb: legacyMemoryGb ?? 16,
        }
      : specOrPlatform;

  const category =
    SYSTEM_CATEGORIES.find((c) => c.id === spec.platformId) ??
    SYSTEM_CATEGORIES[0]!;
  const { totalPrimaryGb, usableGb } = computeUsableMemoryGb(spec);
  const systemSummary = formatSystemSummary(spec);

  const memory = report.hardware.memory;
  const family = report.hardware.workloadFamily;

  if (!memory || memory.relevantOptions.length === 0) {
    return {
      platformId: spec.platformId,
      systemSummary,
      memoryKindLabel: category.memoryLabel,
      totalPrimaryMemoryGb: totalPrimaryGb,
      usableMemoryGb: usableGb,
      level: "unknown",
      verdictBadge: "Size Unlisted",
      headline: "Model weight size is not published",
      explanation:
        "This repository does not publish weight file sizes or parameter counts, so memory compatibility cannot be verified automatically.",
      chosenFormatTitle: null,
      requiredMemoryGb: null,
      headroomGb: null,
      utilizationPercent: null,
      estimatedTokPerSec: null,
      performanceLabel: null,
      safeContextTokens: null,
      recommendedInstallId: report.hostedInference.available ? "hosted-api" : null,
      formatOptions: [],
    };
  }

  const optionsDesc = [...memory.relevantOptions].sort(
    (a, b) => b.totalGb - a.totalGb
  );
  const smallestOption = optionsDesc[optionsDesc.length - 1]!;

  // Case A: Even the smallest format exceeds primary usable memory
  if (smallestOption.totalGb > usableGb) {
    const smallestHuman = formatHumanPrecisionOption(
      smallestOption,
      spec.platformId,
      family
    );
    const deficit = roundOne(smallestOption.totalGb - usableGb);

    // Realistic PC Dedicated GPU check: can System RAM absorb partial layer overflow?
    const pcOverflowRam =
      spec.platformId === "gaming-gpu" ? (spec.pcSystemRamGb ?? 0) : 0;
    const totalHybridUsable = usableGb + Math.max(0, pcOverflowRam - 5);
    const canHybridOffload =
      spec.platformId === "gaming-gpu" &&
      family === "llm" &&
      pcOverflowRam > 0 &&
      smallestOption.totalGb <= totalHybridUsable &&
      smallestOption.totalGb <= usableGb * 1.8;

    const formatOptions: EvaluatedFormatOption[] = memory.relevantOptions.map(
      (opt) => {
        const human = formatHumanPrecisionOption(opt, spec.platformId, family);
        return {
          id: opt.id,
          title: human.title,
          description: human.description,
          requiredGb: roundOne(opt.totalGb),
          fitsInPrimary: false,
          isRecommended: false,
        };
      }
    );

    if (canHybridOffload) {
      return {
        platformId: spec.platformId,
        systemSummary,
        memoryKindLabel: category.memoryLabel,
        totalPrimaryMemoryGb: totalPrimaryGb,
        usableMemoryGb: usableGb,
        level: "usable",
        verdictBadge: "Partial GPU Offload",
        headline: `Exceeds ${totalPrimaryGb} GB VRAM: runs via RAM offload`,
        explanation: `${smallestHuman.title} needs ${roundOne(smallestOption.totalGb)} GB (${deficit} GB above your ${usableGb} GB usable VRAM). Your ${pcOverflowRam} GB System RAM can hold the remaining layers, but generation will be noticeably slower (~4–9 tok/s).`,
        chosenFormatTitle: smallestHuman.title,
        requiredMemoryGb: roundOne(smallestOption.totalGb),
        headroomGb: 0,
        utilizationPercent: 100,
        estimatedTokPerSec: 6,
        performanceLabel: "4–9 tok/s (Hybrid CPU+GPU)",
        safeContextTokens: 4096,
        recommendedInstallId: "llama-cpp",
        formatOptions,
      };
    }

    return {
      platformId: spec.platformId,
      systemSummary,
      memoryKindLabel: category.memoryLabel,
      totalPrimaryMemoryGb: totalPrimaryGb,
      usableMemoryGb: usableGb,
      level: "heavy",
      verdictBadge: "Not Compatible Locally",
      headline: `Too large for ${totalPrimaryGb} GB ${category.memoryLabel}`,
      explanation: `Even in ${smallestHuman.title.toLowerCase()} (${roundOne(smallestOption.totalGb)} GB), this model needs ${deficit} GB more than your ${usableGb} GB available ${category.memoryLabel.toLowerCase()}.${
        report.hostedInference.available
          ? " You can use the Hosted API instead or pick a smaller alternative below."
          : ""
      }`,
      chosenFormatTitle: smallestHuman.title,
      requiredMemoryGb: roundOne(smallestOption.totalGb),
      headroomGb: null,
      utilizationPercent: 100,
      estimatedTokPerSec: null,
      performanceLabel: null,
      safeContextTokens: null,
      recommendedInstallId: report.hostedInference.available ? "hosted-api" : null,
      formatOptions,
    };
  }

  // Case B: Model fits! Pick the optimal precision considering BOTH memory headroom & speed.
  // Smart Quantization Default: on CPU-only systems with <= 16 GiB RAM (or mobile), ALWAYS prefer
  // Q4_K_M (best speed-per-quality & swap safety) over Q8_0 for models > 0.8B. Never bump a 1.7B
  // model up to Q8_0 where it rivals a 4B Q4_K_M model's footprint!
  const bwSpec = resolveCanonicalBandwidthSpec(spec);
  const totalParamsB = report.hardware.parameterBillions ?? 1;
  const activeBillions =
    report.hardware.activeParameterBillions ??
    report.hardware.parameterBillions ??
    1;
  const kv4kBytesForEval = Math.round((memory.kvCache4kGb ?? 0) * 1024 ** 3);

  const preferQ4OnConstrainedCpu =
    family === "llm" &&
    (spec.mobileMode ||
      (spec.platformId === "standard-pc" && totalPrimaryGb <= 16)) &&
    totalParamsB > 0.8;

  const comfortableOption = preferQ4OnConstrainedCpu
    ? smallestOption
    : optionsDesc.find((opt) => {
        if (opt.totalGb > usableGb * 0.84) return false;
        if (family !== "llm" || opt.id === smallestOption.id) return true;
        const bpp =
          opt.id === "fp32"
            ? 4.0
            : opt.id === "fp16"
              ? 2.0
              : opt.id === "int8"
                ? 1.0625
                : 0.60625;
        const candRange = calculateDecodeSpeedRange({
          bandwidthGBpsMin: bwSpec.bwMin,
          bandwidthGBpsMax: bwSpec.bwMax,
          efficiencyFactorRange: bwSpec.effRange,
          memoryType: bwSpec.memoryType,
          isGenericBandwidthRange: bwSpec.isGenericRange,
          residentWeightBytes: Math.round(totalParamsB * 1e9 * bpp),
          totalParameters: Math.round(totalParamsB * 1e9),
          activeParameters: Math.round(activeBillions * 1e9),
          kvCacheBytes: kv4kBytesForEval,
          gpuCount: bwSpec.gpuCount,
        });
        const estMid = candRange
          ? (candRange.tokPerSecMin + candRange.tokPerSecMax) / 2
          : 0;
        return estMid >= 18;
      });

  const chosen =
    comfortableOption ??
    optionsDesc.find((opt) => opt.totalGb <= usableGb && opt.id === smallestOption.id) ??
    optionsDesc.find((opt) => opt.totalGb <= usableGb) ??
    smallestOption;

  const chosenHuman = formatHumanPrecisionOption(chosen, spec.platformId, family);
  const requiredGb = roundOne(chosen.totalGb);
  const headroomGb = roundOne(Math.max(0, usableGb - chosen.totalGb));
  const utilizationPercent = Math.min(
    100,
    Math.max(4, Math.round((chosen.totalGb / usableGb) * 100))
  );

  const formatOptions: EvaluatedFormatOption[] = memory.relevantOptions.map(
    (opt) => {
      const human = formatHumanPrecisionOption(opt, spec.platformId, family);
      const fits = opt.totalGb <= usableGb;
      return {
        id: opt.id,
        title: human.title,
        description: human.description,
        requiredGb: roundOne(opt.totalGb),
        fitsInPrimary: fits,
        isRecommended: fits && opt.id === chosen.id,
      };
    }
  );

  const pickLocalInstallId = (): string | null => {
    const ids = new Set(report.installation.map((s) => s.id));
    if (
      (spec.platformId === "standard-pc" || spec.platformId === "apple-silicon") &&
      ids.has("llama-cpp")
    ) {
      return "llama-cpp";
    }
    if (spec.platformId === "workstation-cloud" && ids.has("vllm")) {
      return "vllm";
    }
    return report.installation.find((s) => s.id !== "hosted-api")?.id ?? null;
  };

  // Non-LLM workloads (Embeddings, Classifiers, Speech, Diffusion)
  if (family !== "llm") {
    const cpuSlow =
      spec.platformId === "standard-pc" &&
      (family === "diffusion" || (report.hardware.parameterBillions ?? 0) >= 1.0);
    const tightFit = utilizationPercent > 86;

    const level: CompatibilityLevel = cpuSlow
      ? "usable"
      : tightFit
        ? "smooth"
        : "instant";

    const verdictBadge =
      level === "instant"
        ? "Compatible · Fast"
        : level === "smooth"
          ? "Compatible"
          : "Compatible · Slow on CPU";

    const headline =
      level === "usable"
        ? "Fits in memory, though CPU processing is slow"
        : `Compatible with your ${totalPrimaryGb} GB ${category.memoryLabel}`;

    const perfNote =
      family === "embedding"
        ? "Fast batch encoding"
        : family === "audio"
          ? cpuSlow
            ? "Slower than GPU transcription"
            : "Faster than real-time audio"
          : family === "diffusion"
            ? cpuSlow
              ? "Very slow on CPU (minutes/image)"
              : "GPU-accelerated generation"
            : "Ready for local inference";

    return {
      platformId: spec.platformId,
      systemSummary,
      memoryKindLabel: category.memoryLabel,
      totalPrimaryMemoryGb: totalPrimaryGb,
      usableMemoryGb: usableGb,
      level,
      verdictBadge,
      headline,
      explanation: `Uses ${requiredGb} GB of your ${usableGb} GB available ${category.memoryLabel.toLowerCase()} in ${chosenHuman.title.toLowerCase()}, leaving ${headroomGb} GB free.`,
      chosenFormatTitle: chosenHuman.title,
      requiredMemoryGb: requiredGb,
      headroomGb,
      utilizationPercent,
      estimatedTokPerSec: null,
      performanceLabel: perfNote,
      safeContextTokens: null,
      recommendedInstallId: pickLocalInstallId(),
      formatOptions,
    };
  }

  // Generative LLMs: MoE-aware bandwidth-bound decode speed & context limit
  const chosenFormatId: WeightQuantFormatId =
    report.hardware.nativePrecision === "Native MXFP4"
      ? "mxfp4"
      : report.hardware.nativePrecision === "Native 1.58-bit"
        ? "bitnet_1_58"
        : chosen.id === "fp32"
          ? "fp32"
          : chosen.id === "fp16"
            ? "fp16"
            : chosen.id === "int8"
              ? "int8"
              : "int4";

  const bytesPerParam = getBytesPerParamForFormat(chosenFormatId);
  const residentWeightBytes = Math.round(totalParamsB * 1e9 * bytesPerParam);
  const kv4kBytes = Math.round((memory.kvCache4kGb ?? 0) * 1024 ** 3);
  const speedRange = calculateDecodeSpeedRange({
    bandwidthGBpsMin: bwSpec.bwMin,
    bandwidthGBpsMax: bwSpec.bwMax,
    efficiencyFactorRange: bwSpec.effRange,
    memoryType: bwSpec.memoryType,
    isGenericBandwidthRange: bwSpec.isGenericRange,
    residentWeightBytes,
    totalParameters: Math.round(totalParamsB * 1e9),
    activeParameters: Math.round(activeBillions * 1e9),
    kvCacheBytes: kv4kBytes,
    gpuCount: bwSpec.gpuCount,
  });

  const estimatedTokPerSec = speedRange
    ? Math.round((speedRange.tokPerSecMin + speedRange.tokPerSecMax) / 2)
    : null;

  const cpuPrefillWarning = calculateCpuPrefillWarning({
    isCpuOnly: spec.platformId === "standard-pc",
    contextTokens: 4096,
    activeParameterBillions: activeBillions,
  });

  const estimatedTokPerSecRange: readonly [number, number] | null = speedRange
    ? [speedRange.tokPerSecMin, speedRange.tokPerSecMax]
    : null;
  const speedDisplayText = speedRange?.displayText ?? null;
  const speedFormulaText = speedRange?.formulaText ?? null;

  let safeContextTokens: number | null = null;
  if (memory.kvCache4kGb > 0) {
    const extra4kBlocks = headroomGb / memory.kvCache4kGb;
    const rawMaxTokens = Math.floor(4096 * (1 + Math.max(0, extra4kBlocks * 0.8)));
    const modelCap = report.taxonomy.contextWindow?.tokens ?? 131_072;
    safeContextTokens = Math.min(modelCap, Math.max(2048, rawMaxTokens));
  }

  let level: CompatibilityLevel;
  let verdictBadge: string;
  let headline: string;

  if ((estimatedTokPerSec ?? 0) >= 35 && utilizationPercent <= 84) {
    level = "instant";
    verdictBadge = "Compatible · Fast";
    headline = "Runs effortlessly on your system";
  } else if ((estimatedTokPerSec ?? 0) >= 14) {
    level = "smooth";
    verdictBadge = "Compatible · Smooth";
    headline = "Runs smoothly on your system";
  } else {
    level = "usable";
    verdictBadge = "Fits · Slow Speed";
    headline = `Fits in memory, but CPU bandwidth limits speed`;
  }

  const moeNote =
    report.hardware.isMoE && report.hardware.activeParameterBillions
      ? ` Because this is a Mixture-of-Experts model, only ${report.hardware.activeParameterBillions}B active parameters are read per token.`
      : "";

  return {
    platformId: spec.platformId,
    systemSummary,
    memoryKindLabel: category.memoryLabel,
    totalPrimaryMemoryGb: totalPrimaryGb,
    usableMemoryGb: usableGb,
    level,
    verdictBadge,
    headline,
    explanation: `Recommended in ${chosenHuman.title}: uses ${requiredGb} GB of ${usableGb} GB available ${category.memoryLabel.toLowerCase()}, leaving ${headroomGb} GB free.${moeNote}`,
    chosenFormatTitle: chosenHuman.title,
    requiredMemoryGb: requiredGb,
    headroomGb,
    utilizationPercent,
    estimatedTokPerSec,
    estimatedTokPerSecRange,
    speedDisplayText,
    speedFormulaText,
    cpuPrefillWarning,
    performanceLabel: speedDisplayText,
    safeContextTokens,
    recommendedInstallId: pickLocalInstallId(),
    formatOptions,
  };
}
