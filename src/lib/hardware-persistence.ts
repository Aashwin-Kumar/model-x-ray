import type { HardwareCheckInput } from "./analyzer/compatibility-engine";
import {
  findDevicePreset,
  getPresetsForPlatform,
  type InferenceBackendId,
} from "./analyzer/hardware-catalog";
import type { ClientOsFamily } from "./analyzer/platform-detection";
import type { HardwareTierId } from "./analyzer/types";

export const HARDWARE_PROFILE_STORAGE_KEY = "mxr:hardware-profile:v1";

export const HARDWARE_QUERY_KEYS = [
  "arch",
  "tier",
  "ram",
  "backend",
  "ctx",
  "kv",
  "quant",
  "sysram",
  "gpus",
  "wired",
  "headless",
  "os",
] as const;

const VALID_OS_FAMILIES = new Set<ClientOsFamily>([
  "ios",
  "android",
  "macos",
  "windows",
  "linux",
  "unknown",
]);

const VALID_PLATFORMS = new Set<HardwareTierId>([
  "standard-pc",
  "apple-silicon",
  "gaming-gpu",
  "workstation-cloud",
]);

const VALID_BACKENDS = new Set<InferenceBackendId>([
  "llama.cpp",
  "ollama",
  "mlx",
  "vllm",
  "transformers",
  "sglang",
  "tensorrt-llm",
  "faster-whisper",
  "sentence-transformers",
  "bitnet.cpp",
]);

function isValidPlatform(value: unknown): value is HardwareTierId {
  return (
    typeof value === "string" &&
    VALID_PLATFORMS.has(value as HardwareTierId)
  );
}

function isValidBackend(value: unknown): value is InferenceBackendId {
  return (
    typeof value === "string" &&
    VALID_BACKENDS.has(value as InferenceBackendId)
  );
}

function clampInt(
  raw: unknown,
  min: number,
  max: number
): number | null {
  const num =
    typeof raw === "number"
      ? raw
      : typeof raw === "string" && raw.trim().length > 0
        ? Number.parseFloat(raw)
        : Number.NaN;
  if (!Number.isFinite(num)) return null;
  const rounded = Math.round(num);
  if (rounded < min || rounded > max) return null;
  return rounded;
}

function normalizeHardwareInput(raw: {
  platformId?: unknown;
  devicePresetId?: unknown;
  installedMemoryGiB?: unknown;
  measuredAvailableGiB?: unknown;
  pcSystemRamGiB?: unknown;
  gpuCount?: unknown;
  contextTokens?: unknown;
  kvPrecision?: unknown;
  backend?: unknown;
  variantId?: unknown;
  unlockWiredLimit?: unknown;
  reserveMode?: unknown;
  osFamily?: unknown;
}): HardwareCheckInput | null {
  const presetFromTier =
    typeof raw.devicePresetId === "string"
      ? findDevicePreset(raw.devicePresetId)
      : undefined;

  const platformId: HardwareTierId | null = isValidPlatform(raw.platformId)
    ? raw.platformId
    : presetFromTier?.platformId ?? null;

  if (!platformId) return null;

  const preset =
    presetFromTier && presetFromTier.platformId === platformId
      ? presetFromTier
      : getPresetsForPlatform(platformId)[0];

  if (!preset) return null;

  const installedMemoryGiB =
    clampInt(raw.installedMemoryGiB, 2, 4096) ?? preset.defaultMemoryGiB;

  const rawBackend = raw.backend;
  const backend: InferenceBackendId =
    isValidBackend(rawBackend) && preset.supportedBackends.includes(rawBackend)
      ? rawBackend
      : isValidBackend(rawBackend)
        ? rawBackend
        : preset.defaultBackend;

  const contextTokens = clampInt(raw.contextTokens, 512, 2_097_152) ?? 4096;
  const kvPrecision: "fp16" | "q8" | "q4" =
    raw.kvPrecision === "q8" || raw.kvPrecision === "q4"
      ? raw.kvPrecision
      : "fp16";

  const pcSystemRamGiB =
    platformId === "gaming-gpu" && preset.memoryKind !== "Unified Memory"
      ? clampInt(raw.pcSystemRamGiB, 4, 2048) ?? 16
      : null;

  const gpuCount = preset.supportsMultiGpu
    ? clampInt(raw.gpuCount, 1, 16) ?? 1
    : 1;

  const measuredAvailableNum =
    typeof raw.measuredAvailableGiB === "number"
      ? raw.measuredAvailableGiB
      : typeof raw.measuredAvailableGiB === "string" &&
          raw.measuredAvailableGiB.trim().length > 0
        ? Number.parseFloat(raw.measuredAvailableGiB)
        : Number.NaN;
  const measuredAvailableGiB =
    Number.isFinite(measuredAvailableNum) &&
    measuredAvailableNum > 0 &&
    measuredAvailableNum <= 4096
      ? measuredAvailableNum
      : null;

  const variantId =
    typeof raw.variantId === "string" && raw.variantId.trim().length > 0
      ? raw.variantId.trim()
      : undefined;

  const unlockWiredLimit =
    raw.unlockWiredLimit === true || raw.unlockWiredLimit === "1" || raw.unlockWiredLimit === "true";

  const reserveMode: "desktop" | "headless" =
    raw.reserveMode === "headless" || raw.reserveMode === "1" || raw.reserveMode === true
      ? "headless"
      : raw.reserveMode === "desktop" || raw.reserveMode === "0" || raw.reserveMode === false
        ? "desktop"
        : preset.defaultEnvironment;

  const osFamily: ClientOsFamily | undefined =
    typeof raw.osFamily === "string" &&
    VALID_OS_FAMILIES.has(raw.osFamily as ClientOsFamily)
      ? (raw.osFamily as ClientOsFamily)
      : undefined;

  return {
    platformId,
    devicePresetId: preset.id,
    installedMemoryGiB,
    measuredAvailableGiB,
    pcSystemRamGiB,
    gpuCount,
    contextTokens,
    kvPrecision,
    batchSize: 1,
    backend,
    variantId,
    unlockWiredLimit,
    reserveMode,
    ...(osFamily ? { osFamily } : {}),
  };
}

/**
 * Strips model-specific checkpoint variant selection when carrying a hardware
 * profile across to a different model.
 */
export function stripModelSpecificFields(
  input: HardwareCheckInput | null
): HardwareCheckInput | null {
  if (!input) return null;
  if (!input.variantId) return input;
  return {
    ...input,
    variantId: undefined,
  };
}

/**
 * Persists the user's hardware profile to localStorage so subsequent models
 * automatically land on `03 · DIAGNOSTIC VERDICT`.
 */
export function saveHardwareProfile(input: HardwareCheckInput): void {
  if (typeof window === "undefined") return;
  try {
    const portable = stripModelSpecificFields(input);
    window.localStorage.setItem(
      HARDWARE_PROFILE_STORAGE_KEY,
      JSON.stringify(portable)
    );
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

/**
 * Loads and validates the user's saved hardware profile from localStorage.
 */
export function loadHardwareProfile(): HardwareCheckInput | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(HARDWARE_PROFILE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return null;
    return stripModelSpecificFields(normalizeHardwareInput(parsed));
  } catch {
    return null;
  }
}

/**
 * Parses a HardwareCheckInput from URL query parameters:
 * `arch`, `tier`, `ram`, `backend`, `ctx`, `quant` (+ optional `sysram`, `gpus`, `wired`).
 */
export function parseHardwareFromSearchParams(
  params: URLSearchParams
): HardwareCheckInput | null {
  const arch = params.get("arch");
  const tier = params.get("tier");
  if (!arch && !tier) return null;

  return normalizeHardwareInput({
    platformId: arch,
    devicePresetId: tier,
    installedMemoryGiB: params.get("ram"),
    backend: params.get("backend"),
    contextTokens: params.get("ctx"),
    kvPrecision: params.get("kv"),
    variantId: params.get("quant"),
    pcSystemRamGiB: params.get("sysram"),
    gpuCount: params.get("gpus"),
    unlockWiredLimit: params.get("wired"),
    reserveMode:
      params.get("headless") === "1"
        ? "headless"
        : params.get("headless") === "0"
          ? "desktop"
          : undefined,
    osFamily: params.get("os"),
  });
}

/**
 * Resolves initial hardware configuration following the strict priority order:
 * 1. URL query params (shareable verdict links)
 * 2. localStorage saved hardware profile
 * 3. null (default `01 · HARDWARE X-RAY` state)
 */
export function resolveInitialHardwareInput(
  params: URLSearchParams
): HardwareCheckInput | null {
  const fromUrl = parseHardwareFromSearchParams(params);
  if (fromUrl) return fromUrl;
  return loadHardwareProfile();
}

/**
 * Writes or clears hardware query parameters on a URLSearchParams instance.
 */
export function applyHardwareToUrlSearchParams(
  params: URLSearchParams,
  input: HardwareCheckInput | null,
  options?: { readonly includeQuant?: boolean }
): void {
  for (const key of HARDWARE_QUERY_KEYS) {
    params.delete(key);
  }
  if (!input) return;

  params.set("arch", input.platformId);
  params.set("tier", input.devicePresetId);
  params.set("ram", String(input.installedMemoryGiB));
  if (input.backend) {
    params.set("backend", input.backend);
  }
  if (input.contextTokens) {
    params.set("ctx", String(input.contextTokens));
  }
  if (input.kvPrecision && input.kvPrecision !== "fp16") {
    params.set("kv", input.kvPrecision);
  }
  if (options?.includeQuant !== false && input.variantId) {
    params.set("quant", input.variantId);
  }
  if (input.pcSystemRamGiB && input.pcSystemRamGiB > 0) {
    params.set("sysram", String(input.pcSystemRamGiB));
  }
  if (input.gpuCount && input.gpuCount > 1) {
    params.set("gpus", String(input.gpuCount));
  }
  if (input.unlockWiredLimit) {
    params.set("wired", "1");
  }
  if (input.reserveMode === "headless") {
    params.set("headless", "1");
  }
  if (input.osFamily && input.osFamily !== "unknown") {
    params.set("os", input.osFamily);
  }
}

/**
 * Syncs active hardware state to the browser URL via `history.replaceState`
 * without triggering a full navigation or adding noisy history entries.
 */
export function syncHardwareToBrowserUrl(
  input: HardwareCheckInput | null,
  options?: { readonly includeQuant?: boolean }
): void {
  if (typeof window === "undefined") return;
  const url = new URL(window.location.href);
  applyHardwareToUrlSearchParams(url.searchParams, input, options);
  const nextHref = url.toString();
  if (nextHref !== window.location.href) {
    window.history.replaceState(window.history.state, "", nextHref);
  }
}

export interface AdvisorHardwareBridgeContext {
  readonly task: string;
  readonly deploymentMode: "local-offline" | "private-cloud" | "hosted-api";
  readonly computeMode:
    | "cpu-only"
    | "apple-silicon"
    | "dedicated-gpu"
    | "cloud-gpu"
    | "mobile-edge";
  readonly ramGb: number;
  readonly vramGb?: number | null;
  readonly mobileOs?: "ios" | "android";
}

/**
 * Converts Advisor's selected hardware & deployment parameters into a unified
 * `HardwareCheckInput` so Compare and X-Ray pages evaluate the exact same
 * device, memory budget, and quantized runtime instead of falling back to
 * stale `localStorage` hardware profiles (such as full-precision `transformers`).
 */
export function buildHardwareInputFromAdvisor(
  ctx: AdvisorHardwareBridgeContext | null | undefined
): HardwareCheckInput | null {
  if (!ctx || ctx.deploymentMode === "hosted-api") return null;

  const isLlmTask =
    ctx.task === "chat" || ctx.task === "reasoning" || ctx.task === "coding";
  const reserveMode: "desktop" | "headless" =
    ctx.deploymentMode === "private-cloud" ? "headless" : "desktop";

  switch (ctx.computeMode) {
    case "cpu-only":
      return {
        platformId: "standard-pc",
        devicePresetId: "cpu-intel-core",
        installedMemoryGiB: Math.max(8, Math.round(ctx.ramGb)),
        backend: isLlmTask ? "llama.cpp" : undefined,
        contextTokens: 4096,
        reserveMode,
      };
    case "apple-silicon": {
      const ram = Math.max(8, Math.round(ctx.ramGb));
      const presetId =
        ram >= 96
          ? "apple-m-ultra"
          : ram >= 48
            ? "apple-m-max"
            : ram >= 24
              ? "apple-m-pro"
              : "apple-m-base";
      return {
        platformId: "apple-silicon",
        devicePresetId: presetId,
        installedMemoryGiB: ram,
        backend: isLlmTask ? "mlx" : undefined,
        contextTokens: 4096,
        reserveMode,
      };
    }
    case "dedicated-gpu": {
      const vram = Math.max(4, Math.round(ctx.vramGb ?? 8));
      const sysRam = Math.max(8, Math.round(ctx.ramGb));
      const presetId =
        vram <= 6
          ? "gpu-rtx-4050-6"
          : vram <= 8
            ? "gpu-rtx-4060-8"
            : vram <= 12
              ? "gpu-rtx-4070-12"
              : vram <= 16
                ? "gpu-rtx-4080-16"
                : vram <= 24
                  ? "gpu-rtx-4090-24"
                  : vram <= 32
                    ? "gpu-rtx-5090-32"
                    : "gpu-custom";
      return {
        platformId: "gaming-gpu",
        devicePresetId: presetId,
        installedMemoryGiB: vram,
        pcSystemRamGiB: sysRam,
        backend: isLlmTask ? "llama.cpp" : undefined,
        contextTokens: 4096,
        reserveMode,
      };
    }
    case "cloud-gpu": {
      const vram = Math.max(15, Math.round(ctx.vramGb ?? 24));
      const presetId =
        vram <= 15
          ? "cloud-colab-t4-15"
          : vram <= 24
            ? "cloud-l4-24"
            : vram <= 48
              ? "cloud-l40s-48"
              : vram <= 80
                ? "cloud-h100-80"
                : vram <= 96
                  ? "cloud-rtx-pro-6000-96"
                  : vram <= 141
                    ? "cloud-h200-141"
                    : "cloud-b200-192";
      return {
        platformId: "workstation-cloud",
        devicePresetId: presetId,
        installedMemoryGiB: vram,
        backend: isLlmTask ? (vram <= 16 ? "llama.cpp" : "vllm") : undefined,
        contextTokens: 4096,
        reserveMode: "headless",
        osFamily: "linux",
      };
    }
    case "mobile-edge": {
      const isIos = ctx.mobileOs === "ios";
      const safeRam = Math.min(64, Math.max(4, Math.round(ctx.ramGb)));
      const presetId = isIos
        ? safeRam >= 12
          ? "ios-ipad-pro"
          : "ios-iphone-pro"
        : safeRam >= 24
          ? "android-ultra-tablet"
          : safeRam >= 12
            ? "android-flagship"
            : "android-midrange";
      return {
        platformId: isIos ? "apple-silicon" : "standard-pc",
        devicePresetId: presetId,
        installedMemoryGiB: safeRam,
        backend: isLlmTask ? "llama.cpp" : undefined,
        contextTokens: 4096,
        reserveMode: "desktop",
        osFamily: isIos ? "ios" : "android",
      };
    }
  }
}
