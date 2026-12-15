import { z } from "zod";
import { computeCanonicalOsReserveGiB } from "@/core/sizing-engine";
import type {
  AdvisorComputeMode,
  AdvisorDataSensitivity,
  AdvisorDeploymentMode,
  AdvisorRequest,
  AdvisorTaskId,
} from "./advisor-engine";
import { MOBILE_RAM_PRESETS } from "./mobile-tiers";

export interface MemoryOption {
  readonly value: number;
  readonly label: string;
  readonly isPrototypingOnly?: boolean;
}

export const CPU_RAM_OPTIONS: readonly MemoryOption[] = [
  { value: 8, label: "8 GB" },
  { value: 16, label: "16 GB" },
  { value: 24, label: "24 GB" },
  { value: 32, label: "32 GB" },
  { value: 48, label: "48 GB" },
  { value: 64, label: "64 GB" },
  { value: 128, label: "128 GB" },
];

export const APPLE_UNIFIED_RAM_OPTIONS: readonly MemoryOption[] = [
  { value: 8, label: "8 GB" },
  { value: 16, label: "16 GB" },
  { value: 18, label: "18 GB" },
  { value: 24, label: "24 GB" },
  { value: 32, label: "32 GB" },
  { value: 36, label: "36 GB" },
  { value: 48, label: "48 GB" },
  { value: 64, label: "64 GB" },
  { value: 96, label: "96 GB" },
  { value: 128, label: "128 GB" },
  { value: 192, label: "192 GB" },
  { value: 256, label: "256 GB" },
  { value: 512, label: "512 GB" },
];

export const DEDICATED_GPU_VRAM_OPTIONS: readonly MemoryOption[] = [
  { value: 6, label: "6 GB" },
  { value: 8, label: "8 GB" },
  { value: 10, label: "10 GB" },
  { value: 12, label: "12 GB" },
  { value: 16, label: "16 GB" },
  { value: 24, label: "24 GB" },
  { value: 32, label: "32 GB (RTX 5090)" },
];

export const CLOUD_GPU_VRAM_OPTIONS: readonly MemoryOption[] = [
  {
    value: 15,
    label: "16 GB (T4 · ~15 GB Colab Free)",
    isPrototypingOnly: true,
  },
  { value: 24, label: "24 GB (L4 / A10G / RTX 4090)" },
  { value: 32, label: "32 GB (RTX 5090 / 5000 Ada)" },
  { value: 40, label: "40 GB (A100 40G)" },
  { value: 48, label: "48 GB (L40S / RTX 6000 Ada)" },
  { value: 80, label: "80 GB (H100 / A100 80G)" },
  { value: 96, label: "96 GB (RTX PRO 6000 / H100 NVL)" },
  { value: 141, label: "141 GB (H200)" },
  { value: 180, label: "180 GB (B200 SXM)" },
  { value: 192, label: "192 GB (MI300X / GB200)" },
];

export const MOBILE_RAM_OPTIONS: readonly MemoryOption[] =
  MOBILE_RAM_PRESETS.map((preset) => ({
    value: preset.ramGb,
    label: `${preset.label} RAM (${preset.examples})`,
  }));

export const DEFAULT_CLOUD_GPU_VRAM_GB = 24;
export const MIN_CUSTOM_RAM_GB = 2;
export const MIN_CUSTOM_VRAM_GB = 4;
export const MIN_CUSTOM_MEMORY_GB = 4;
export const MAX_CUSTOM_MEMORY_GB = 2048;

export const advisorRequestSchema = z
  .object({
    task: z.enum(["chat", "coding", "speech", "embeddings", "image"]),
    secondaryTasks: z
      .array(z.enum(["chat", "coding", "speech", "embeddings", "image"]))
      .max(1)
      .optional(),
    useCase: z.string().max(240).optional(),
    notes: z.string().max(500).optional(),
    deploymentMode: z.enum(["local-offline", "private-cloud", "hosted-api"]),
    computeMode: z.enum([
      "cpu-only",
      "apple-silicon",
      "dedicated-gpu",
      "cloud-gpu",
      "mobile-edge",
    ]),
    ramGb: z.number().int().min(MIN_CUSTOM_RAM_GB).max(MAX_CUSTOM_MEMORY_GB),
    availableRamGb: z
      .number()
      .positive()
      .max(MAX_CUSTOM_MEMORY_GB)
      .nullable()
      .optional(),
    contextTokens: z.number().int().min(256).max(2_000_000).optional(),
    licenseAllowlist: z.array(z.string().min(1).max(64)).max(20).optional(),
    mobileOs: z.enum(["ios", "android"]).optional(),
    vramGb: z
      .number()
      .int()
      .min(MIN_CUSTOM_VRAM_GB)
      .max(MAX_CUSTOM_MEMORY_GB)
      .nullable()
      .optional(),
    dataSensitivity: z.enum(["public", "internal", "confidential"]),
    priority: z.enum(["balanced", "speed", "quality", "low-cost"]),
    strictPrivacy: z.boolean().optional(),
    originFilter: z.enum(["any", "us-eu", "exclude-regions"]).optional(),
    excludedRegions: z.array(z.string().max(16)).max(12).optional(),
  })
  .refine(
    (data) =>
      data.availableRamGb == null || data.availableRamGb <= data.ramGb,
    {
      message: "Available RAM cannot exceed installed System RAM.",
      path: ["availableRamGb"],
    }
  );

export function getRamOptionsForCompute(
  computeMode: AdvisorComputeMode
): readonly MemoryOption[] {
  if (computeMode === "mobile-edge") return MOBILE_RAM_OPTIONS;
  return computeMode === "apple-silicon"
    ? APPLE_UNIFIED_RAM_OPTIONS
    : CPU_RAM_OPTIONS;
}

export function getVramOptionsForCompute(
  computeMode: AdvisorComputeMode
): readonly MemoryOption[] {
  if (computeMode === "cloud-gpu") return CLOUD_GPU_VRAM_OPTIONS;
  if (computeMode === "dedicated-gpu") return DEDICATED_GPU_VRAM_OPTIONS;
  return [];
}

export function getAllowedDeploymentsForCompute(
  computeMode: AdvisorComputeMode
): readonly AdvisorDeploymentMode[] {
  switch (computeMode) {
    case "cloud-gpu":
      return ["private-cloud", "hosted-api"];
    case "apple-silicon":
    case "mobile-edge":
      return ["local-offline", "hosted-api"];
    case "cpu-only":
    case "dedicated-gpu":
      return ["local-offline", "private-cloud", "hosted-api"];
  }
}

export interface AdvisorSpecValidation {
  readonly valid: boolean;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
}

/**
 * Single source of truth validating logical, hardware, deployment, workload,
 * and privacy consistency for Advisor requests (shared by UI + API + engine).
 */
export function validateAdvisorSpec(
  req: Pick<
    AdvisorRequest,
    "task" | "computeMode" | "ramGb" | "vramGb" | "deploymentMode" | "dataSensitivity"
  > & { readonly availableRamGb?: number | null }
): AdvisorSpecValidation {
  const errors: string[] = [];
  const warnings: string[] = [];

  // 1. Privacy × Deployment
  if (
    req.dataSensitivity === "confidential" &&
    req.deploymentMode === "hosted-api"
  ) {
    errors.push(
      "Confidential data on a Hosted API leaves your network. Switch to Local / Offline or Private Cloud for zero-egress control."
    );
  }

  // 2. Hardware × Deployment (only applies when not using remote Hosted API)
  if (req.deploymentMode !== "hosted-api") {
    if (req.computeMode === "cloud-gpu" && req.deploymentMode === "local-offline") {
      errors.push(
        "Cloud GPUs run in remote datacenters and cannot operate Local / Offline. Switch deployment to Private Cloud or select local hardware."
      );
    }

    if (
      req.computeMode === "apple-silicon" &&
      req.deploymentMode === "private-cloud"
    ) {
      errors.push(
        "Apple Silicon is local desktop/laptop hardware and is not a standard Private Cloud target. Switch to Local / Offline or select Cloud GPU."
      );
    }

    if (
      req.computeMode === "mobile-edge" &&
      req.deploymentMode === "private-cloud"
    ) {
      errors.push(
        "Mobile devices are on-device edge targets, not Private Cloud servers. Switch to Local / Offline or select Cloud GPU."
      );
    }

    // 3. Hardware × Memory Realism
    if (req.computeMode !== "cloud-gpu") {
      if (
        !Number.isInteger(req.ramGb) ||
        req.ramGb < MIN_CUSTOM_RAM_GB ||
        req.ramGb > MAX_CUSTOM_MEMORY_GB
      ) {
        errors.push(
          `Enter a whole number between ${MIN_CUSTOM_RAM_GB} and ${MAX_CUSTOM_MEMORY_GB} GB for System RAM.`
        );
      }
      if (req.availableRamGb !== undefined && req.availableRamGb !== null) {
        if (!Number.isFinite(req.availableRamGb) || req.availableRamGb <= 0) {
          errors.push("Currently available System RAM must be greater than 0 GiB.");
        } else if (req.availableRamGb > req.ramGb) {
          errors.push(
            `Available RAM cannot exceed installed System RAM (${req.ramGb} GiB).`
          );
        }
      }
    }

    if (req.computeMode === "cloud-gpu") {
      const vram = req.vramGb ?? 0;
      if (!Number.isInteger(vram) || vram < 15 || vram > MAX_CUSTOM_MEMORY_GB) {
        errors.push(
          `Cloud datacenter GPUs start at 15 GB VRAM (T4) up to ${MAX_CUSTOM_MEMORY_GB} GB multi-GPU. ${vram} GB is not a valid cloud GPU tier.`
        );
      }
    }

    if (req.computeMode === "dedicated-gpu") {
      const vram = req.vramGb ?? 0;
      if (
        !Number.isInteger(vram) ||
        vram < MIN_CUSTOM_VRAM_GB ||
        vram > MAX_CUSTOM_MEMORY_GB
      ) {
        errors.push(
          `Enter a whole number between ${MIN_CUSTOM_VRAM_GB} and ${MAX_CUSTOM_MEMORY_GB} GB for GPU VRAM.`
        );
      } else if (vram > 32) {
        warnings.push(
          `Multi-GPU / workstation VRAM (${vram} GB) detected. Ensure tensor parallelism (e.g. vLLM or llama.cpp split) is configured across GPUs.`
        );
      }
      if (vram >= 16 && vram <= 64 && req.ramGb < 16) {
        warnings.push(
          `Host System RAM (${req.ramGb} GB) is smaller than GPU VRAM (${vram} GB). Checkpoint loading may bottleneck on system RAM.`
        );
      }
    }

    // 4. Workload × Hardware Feasibility
    if (req.task === "image" && req.computeMode === "cpu-only") {
      errors.push(
        "Modern image diffusion models are impractical on CPU-only hardware (minutes per image). Select Dedicated GPU, Apple Silicon, Cloud GPU, or Hosted API."
      );
    }

    if (req.task === "image" && req.computeMode === "mobile-edge") {
      errors.push(
        "Image diffusion pipelines exceed phone memory and thermal limits. Switch to Hosted API or Dedicated/Cloud GPU."
      );
    }

    if (
      req.task === "image" &&
      req.computeMode === "dedicated-gpu" &&
      (req.vramGb ?? 0) < 8
    ) {
      warnings.push(
        `Under 8 GB VRAM (${req.vramGb} GB) restricts image generation to compact or heavily quantized diffusion checkpoints.`
      );
    }

    if (
      (req.task === "chat" || req.task === "coding") &&
      req.computeMode === "cpu-only" &&
      req.ramGb <= 8
    ) {
      const reserveMode =
        req.deploymentMode === "private-cloud" ? "headless" : "desktop";
      const osReserve = computeCanonicalOsReserveGiB({
        presetId: "cpu-intel-core",
        platformId: "standard-pc",
        memoryKind: "System RAM",
        totalInstalledGiB: req.ramGb,
        gpuCount: 1,
        reserveMode,
      });
      const usableEst = Math.max(1.5, Math.round((req.ramGb - osReserve) * 10) / 10);
      if (reserveMode === "headless") {
        warnings.push(
          `${req.ramGb} GB System RAM leaves ~${usableEst.toFixed(1)} GB usable after headless Linux overhead (~${osReserve.toFixed(1)} GB). Best for compact quantized models.`
        );
      } else {
        warnings.push(
          `${req.ramGb} GB System RAM leaves ~${usableEst.toFixed(1)} GB usable after desktop OS overhead (~${osReserve.toFixed(1)} GB). Limited to compact <=3B quantized models.`
        );
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

export interface ReconciledAdvisorState {
  readonly task: AdvisorTaskId;
  readonly computeMode: AdvisorComputeMode;
  readonly ramGb: number;
  readonly vramGb: number;
  readonly deploymentMode: AdvisorDeploymentMode;
  readonly dataSensitivity: AdvisorDataSensitivity;
  readonly adjustmentNote: string | null;
}

function snapToNearest(value: number, options: readonly MemoryOption[]): number {
  if (options.length === 0) return value;
  let best = options[0]!.value;
  let bestDist = Math.abs(value - best);
  for (const opt of options) {
    const d = Math.abs(value - opt.value);
    if (d < bestDist) {
      best = opt.value;
      bestDist = d;
    }
  }
  return best;
}

/**
 * Automatically reconciles conflicting Advisor UI selections when a user changes
 * one field (e.g., switching to Cloud GPU auto-selects Private Cloud & valid VRAM),
 * returning an explicit `adjustmentNote` so nothing happens silently.
 */
export function reconcileAdvisorState(
  current: Omit<ReconciledAdvisorState, "adjustmentNote">,
  patch: Partial<Omit<ReconciledAdvisorState, "adjustmentNote">>
): ReconciledAdvisorState {
  let next = { ...current, ...patch };
  const notes: string[] = [];

  // Switching computeMode -> enforce valid deployment & memory options
  if (patch.computeMode) {
    if (patch.computeMode === "cloud-gpu") {
      if (next.deploymentMode === "local-offline") {
        next.deploymentMode = "private-cloud";
        notes.push("Switched deployment to Private Cloud for Cloud GPU");
      }
      // Never default Cloud GPU to Colab T4 (15 GB); always default to 24 GB (L4 / A10G / RTX 4090)
      if (
        next.vramGb <= 15 ||
        !CLOUD_GPU_VRAM_OPTIONS.some((o) => o.value === next.vramGb)
      ) {
        next.vramGb =
          next.vramGb <= 24
            ? DEFAULT_CLOUD_GPU_VRAM_GB
            : snapToNearest(
                next.vramGb,
                CLOUD_GPU_VRAM_OPTIONS.filter((o) => !o.isPrototypingOnly)
              );
        notes.push(`Adjusted VRAM to ${next.vramGb} GB cloud tier`);
      }
    } else if (patch.computeMode === "dedicated-gpu") {
      if (!DEDICATED_GPU_VRAM_OPTIONS.some((o) => o.value === next.vramGb)) {
        next.vramGb = snapToNearest(next.vramGb, DEDICATED_GPU_VRAM_OPTIONS);
        notes.push(`Adjusted VRAM to ${next.vramGb} GB desktop GPU tier`);
      }
    } else if (patch.computeMode === "apple-silicon") {
      if (next.deploymentMode === "private-cloud") {
        next.deploymentMode = "local-offline";
        notes.push("Switched deployment to Local / Offline for Apple Silicon");
      }
      if (!APPLE_UNIFIED_RAM_OPTIONS.some((o) => o.value === next.ramGb)) {
        next.ramGb = snapToNearest(next.ramGb, APPLE_UNIFIED_RAM_OPTIONS);
      }
    } else if (patch.computeMode === "cpu-only") {
      if (!CPU_RAM_OPTIONS.some((o) => o.value === next.ramGb)) {
        next.ramGb = snapToNearest(next.ramGb, CPU_RAM_OPTIONS);
      }
    } else if (patch.computeMode === "mobile-edge") {
      if (next.deploymentMode === "private-cloud") {
        next.deploymentMode = "local-offline";
        notes.push("Switched deployment to Local / Offline for Mobile / Edge");
      }
      if (next.ramGb < MIN_CUSTOM_RAM_GB) {
        next.ramGb = 8;
      }
      if (next.task === "image" && next.deploymentMode !== "hosted-api") {
        next.deploymentMode = "hosted-api";
        notes.push("Switched deployment to Hosted API for mobile image generation");
      }
    }
  }

  // Switching deploymentMode -> enforce compatible compute & privacy
  if (patch.deploymentMode) {
    if (
      patch.deploymentMode === "local-offline" &&
      next.computeMode === "cloud-gpu"
    ) {
      next.computeMode = "dedicated-gpu";
      next.vramGb = snapToNearest(next.vramGb, DEDICATED_GPU_VRAM_OPTIONS);
      notes.push("Switched hardware to Dedicated GPU for Local / Offline");
    } else if (
      patch.deploymentMode === "private-cloud" &&
      (next.computeMode === "apple-silicon" || next.computeMode === "mobile-edge")
    ) {
      next.computeMode = "cloud-gpu";
      next.vramGb =
        next.vramGb <= 24
          ? DEFAULT_CLOUD_GPU_VRAM_GB
          : snapToNearest(
              next.vramGb,
              CLOUD_GPU_VRAM_OPTIONS.filter((o) => !o.isPrototypingOnly)
            );
      notes.push("Switched hardware to Cloud GPU for Private Cloud");
    } else if (
      patch.deploymentMode === "hosted-api" &&
      next.dataSensitivity === "confidential"
    ) {
      next.dataSensitivity = "internal";
      notes.push("Adjusted sensitivity to Internal (Confidential data cannot use public Hosted API)");
    }
  }

  // Switching dataSensitivity -> confidential blocks hosted-api
  if (
    patch.dataSensitivity === "confidential" &&
    next.deploymentMode === "hosted-api"
  ) {
    next.deploymentMode =
      next.computeMode === "cloud-gpu" ? "private-cloud" : "local-offline";
    notes.push(
      `Switched deployment to ${
        next.deploymentMode === "private-cloud" ? "Private Cloud" : "Local / Offline"
      } for Confidential data`
    );
  }

  // Switching task to image generation on CPU-only / mobile-edge -> suggest Dedicated GPU
  if (
    patch.task === "image" &&
    (next.computeMode === "cpu-only" || next.computeMode === "mobile-edge") &&
    next.deploymentMode !== "hosted-api"
  ) {
    next.computeMode = "dedicated-gpu";
    next.vramGb = Math.max(8, snapToNearest(next.vramGb, DEDICATED_GPU_VRAM_OPTIONS));
    notes.push("Switched hardware to Dedicated GPU (image diffusion requires GPU acceleration)");
  }

  return {
    ...next,
    adjustmentNote: notes.length > 0 ? notes.join(". ") + "." : null,
  };
}
