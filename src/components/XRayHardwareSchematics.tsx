"use client";

import { findCanonicalDevicePreset } from "@/core/sizing-engine";
import type { HardwareTierId } from "@/lib/analyzer/types";
import {
  detectClientOsFromNavigator,
  type ClientOsFamily,
} from "@/lib/analyzer/platform-detection";

export interface DetectedLocalHardwareHint {
  readonly architectureLabel: string;
  readonly rendererSummary: string;
  readonly osFamily: ClientOsFamily;
  readonly platformId: HardwareTierId;
  readonly suggestedPresetId: string;
  readonly approximateRamGb: number | null;
  readonly cpuThreads?: number | null;
  readonly memoryMasked: boolean;
  readonly isMobileDevice: boolean;
}

export function isMobileGpuOrUa(rawRenderer: string, ua: string): boolean {
  const combined = `${rawRenderer} ${ua}`;
  return /\b(mali|adreno|powervr|immortalis|xclipse|apple mobile|iphone|ipad|android|mobile)\b/i.test(
    combined
  );
}

function classifyRendererString(
  rawRenderer: string,
  ua: string,
  navigatorPlatform: string = "",
  maxTouchPoints: number = 0
): DetectedLocalHardwareHint | null {
  const lower = `${rawRenderer} ${ua}`.toLowerCase();
  const osFamily = detectClientOsFromNavigator(
    ua,
    navigatorPlatform,
    rawRenderer,
    maxTouchPoints
  );
  const isMobile =
    osFamily === "ios" ||
    osFamily === "android" ||
    isMobileGpuOrUa(rawRenderer, ua);

  // Clean ANGLE wrapper noise e.g. "ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 Direct3D11...)"
  const cleanLabel = rawRenderer
    .replace(/^ANGLE\s*\(([^,]+,\s*)?/i, "")
    .replace(/\s*(Direct3D11|OpenGL|Metal|Vulkan|vs_\d.*|\)$).*$/i, "")
    .trim();

  // 1. Mobile iOS / iPadOS check (never claim exact RAM from UA)
  if (osFamily === "ios" || /iphone|ipad/i.test(ua)) {
    const isIpad = /ipad/i.test(ua) || (navigatorPlatform.toLowerCase().includes("mac") && maxTouchPoints > 1);
    return {
      architectureLabel: isIpad ? "Apple iPadOS" : "Apple Mobile",
      rendererSummary: cleanLabel || "Apple Mobile GPU",
      osFamily: "ios",
      platformId: "apple-silicon",
      suggestedPresetId: isIpad ? "ios-ipad-pro" : "ios-iphone-pro",
      approximateRamGb: null,
      memoryMasked: true,
      isMobileDevice: true,
    };
  }

  // 1b. Mobile Android / ARM GPUs (dedicated Android Unified RAM preset; never claim Windows laptop or exact RAM)
  if (
    osFamily === "android" ||
    /\b(mali|adreno|powervr|immortalis|xclipse)\b/i.test(lower) ||
    /android/i.test(ua)
  ) {
    return {
      architectureLabel: cleanLabel || "Android ARM64",
      rendererSummary: cleanLabel || "Android Mobile GPU",
      osFamily: "android",
      platformId: "standard-pc",
      suggestedPresetId: "android-flagship",
      approximateRamGb: null,
      memoryMasked: true,
      isMobileDevice: true,
    };
  }

  // 2. Apple Silicon Mac
  if (
    lower.includes("apple m") ||
    lower.includes("apple gpu") ||
    (lower.includes("macintosh") && lower.includes("apple"))
  ) {
    const presetId = lower.includes("ultra")
      ? "apple-m-ultra"
      : lower.includes("max")
        ? "apple-m-max"
        : lower.includes("pro")
          ? "apple-m-pro"
          : "apple-m-base";
    return {
      architectureLabel: "Apple Silicon",
      rendererSummary: cleanLabel || "Apple Silicon GPU",
      osFamily: osFamily === "unknown" ? "macos" : osFamily,
      platformId: "apple-silicon",
      suggestedPresetId: presetId,
      approximateRamGb: null,
      memoryMasked: true,
      isMobileDevice: isMobile,
    };
  }

  // 3. Datacenter / Workstation NVIDIA & AMD MI300X
  if (/\b(b200|gb200|mi300x|h200|h100|a100|l40s|rtx pro 6000|rtx 6000|a10g|nvidia l4|tesla t4|nvidia t4)\b/i.test(lower)) {
    const rawPresetId = /\bmi300x\b/i.test(lower)
      ? "cloud-mi300x-192"
      : lower.includes("b200") || lower.includes("gb200")
        ? "cloud-b200-192"
        : lower.includes("h200")
          ? "cloud-h200-141"
          : lower.includes("h100")
            ? "cloud-h100-80"
            : lower.includes("a100")
              ? "cloud-a100-80"
              : lower.includes("pro 6000")
                ? "cloud-rtx-pro-6000-96"
                : lower.includes("6000")
                  ? "cloud-rtx6000-ada-48"
                  : lower.includes("l40s")
                    ? "cloud-l40s-48"
                    : lower.includes("a10g")
                      ? "cloud-a10g-24"
                      : /\b(tesla t4|nvidia t4)\b/i.test(lower)
                        ? "cloud-colab-t4-15"
                        : "cloud-l4-24";
    const presetId = findCanonicalDevicePreset(rawPresetId)?.id ?? "cloud-l4-24";
    return {
      architectureLabel: rawPresetId === "cloud-mi300x-192" ? "AMD Instinct GPU" : "NVIDIA Datacenter GPU",
      rendererSummary: cleanLabel || "Datacenter GPU",
      osFamily: "linux",
      platformId: "workstation-cloud",
      suggestedPresetId: presetId,
      approximateRamGb: null,
      memoryMasked: true,
      isMobileDevice: false,
    };
  }

  // 4. AMD Strix Halo Unified APU
  if (/\b(8060s|8050s|ryzen ai max)\b/i.test(lower)) {
    return {
      architectureLabel: "AMD Strix Halo",
      rendererSummary: cleanLabel || "AMD Ryzen AI Max (Strix Halo)",
      osFamily,
      platformId: "gaming-gpu",
      suggestedPresetId: "apu-amd-strix-halo",
      approximateRamGb: null,
      memoryMasked: true,
      isMobileDevice: false,
    };
  }

  // 5. Consumer NVIDIA GeForce RTX / GTX
  if (/\b(rtx|geforce|nvidia)\b/i.test(lower)) {
    const presetId = lower.includes("5090")
      ? "gpu-rtx-5090-32"
      : lower.includes("4090") || lower.includes("3090")
        ? "gpu-rtx-4090-24"
        : /\b(4080|5080|5070 ti|4070 ti)\b/i.test(lower)
          ? "gpu-rtx-4080-16"
          : /\b(4070|5070|3060)\b/i.test(lower)
            ? "gpu-rtx-4070-12"
            : /\b(4060|5060|3070|3080)\b/i.test(lower)
              ? "gpu-rtx-4060-8"
              : /\b(4050|3050|2050)\b/i.test(lower)
                ? "gpu-rtx-4050-6"
                : "gpu-rtx-4060-8";
    return {
      architectureLabel: cleanLabel || "NVIDIA GeForce",
      rendererSummary: cleanLabel || "NVIDIA GeForce GPU",
      osFamily,
      platformId: "gaming-gpu",
      suggestedPresetId: presetId,
      approximateRamGb: null,
      memoryMasked: true,
      isMobileDevice: false,
    };
  }

  // 6. Discrete AMD Radeon RX
  if (
    /\bradeon\s*rx\b/i.test(lower) ||
    /\b(7900|7800|7700|7600|6800|6700|9070)\b/i.test(lower)
  ) {
    const presetId = lower.includes("7900")
      ? "gpu-amd-7900xtx-24"
      : /\b(7800|7700|6800|6700|9070)\b/i.test(lower)
        ? "gpu-amd-rx7800xt-16"
        : "gpu-amd-rx7600-8";
    return {
      architectureLabel: cleanLabel || "AMD Radeon RX",
      rendererSummary: cleanLabel || "AMD Radeon GPU",
      osFamily,
      platformId: "gaming-gpu",
      suggestedPresetId: presetId,
      approximateRamGb: null,
      memoryMasked: true,
      isMobileDevice: false,
    };
  }

  // 7. Integrated / CPU fallback
  if (cleanLabel || osFamily !== "unknown") {
    const isArm = /snapdragon|qualcomm|arm64/i.test(lower);
    const isAmd = /amd|radeon/i.test(lower);
    return {
      architectureLabel: cleanLabel
        ? cleanLabel
        : isArm
          ? "ARM / Snapdragon"
          : isAmd
            ? "AMD Ryzen CPU"
            : "Intel / System RAM",
      rendererSummary: cleanLabel || "Integrated Graphics (System RAM)",
      osFamily,
      platformId: "standard-pc",
      suggestedPresetId: isArm
        ? "cpu-snapdragon-arm"
        : isAmd
          ? "cpu-amd-ryzen"
          : "cpu-intel-core",
      approximateRamGb: null,
      memoryMasked: true,
      isMobileDevice: isMobile,
    };
  }

  return null;
}

function readWebGlRendererString(): string {
  let rawRenderer = "";
  try {
    const canvas = document.createElement("canvas");
    const gl =
      canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
    if (gl && "getExtension" in gl) {
      const dbg = gl.getExtension("WEBGL_debug_renderer_info");
      if (dbg) {
        const unmasked = gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL);
        if (typeof unmasked === "string") {
          rawRenderer = unmasked.trim();
        }
      }
      if (!rawRenderer) {
        const fallback = gl.getParameter(gl.RENDERER);
        if (typeof fallback === "string") rawRenderer = fallback.trim();
      }
    }
  } catch {
    // Ignore restricted canvas contexts
  }
  return rawRenderer;
}

/**
 * 100% client-side, zero-telemetry WebGL hardware hint detector.
 * Reads GPU renderer metadata exposed locally by the browser to pre-select the user's
 * platform & preset without sending a single byte over the network.
 */
export function detectLocalHardwareInBrowser(): DetectedLocalHardwareHint | null {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return null;
  }

  const rawRenderer = readWebGlRendererString();
  return classifyRendererString(
    rawRenderer,
    navigator.userAgent || "",
    navigator.platform || "",
    navigator.maxTouchPoints ?? 0
  );
}

/**
 * Async enhancement that also probes WebGPU adapter.info when available,
 * gracefully falling back to WebGL if WebGPU is unavailable or masked.
 */
export async function detectLocalHardwareInBrowserAsync(): Promise<DetectedLocalHardwareHint | null> {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return null;
  }

  let webGpuSummary = "";
  try {
    const navGpu = (
      navigator as Navigator & {
        gpu?: {
          requestAdapter?: () => Promise<{
            info?: {
              description?: string;
              vendor?: string;
              architecture?: string;
            };
          } | null>;
        };
      }
    ).gpu;

    if (navGpu?.requestAdapter) {
      const adapter = await navGpu.requestAdapter();
      const info = adapter?.info;
      if (info) {
        webGpuSummary = [info.description, info.vendor, info.architecture]
          .filter((v): v is string => typeof v === "string" && v.trim().length > 0)
          .join(" ")
          .trim();
      }
    }
  } catch {
    // Ignore restricted WebGPU contexts
  }

  const webGlRenderer = readWebGlRendererString();
  const combinedRenderer = webGlRenderer || webGpuSummary;

  const baseHint = classifyRendererString(
    combinedRenderer,
    navigator.userAgent || "",
    navigator.platform || "",
    navigator.maxTouchPoints ?? 0
  );
  if (!baseHint) return null;

  const rawConcurrency =
    typeof navigator.hardwareConcurrency === "number" &&
    Number.isFinite(navigator.hardwareConcurrency) &&
    navigator.hardwareConcurrency > 0
      ? Math.round(navigator.hardwareConcurrency)
      : null;

  const navMem = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const rawDeviceMemory =
    typeof navMem === "number" && Number.isFinite(navMem) && navMem > 0
      ? Math.round(navMem)
      : null;

  return {
    ...baseHint,
    approximateRamGb: rawDeviceMemory ?? baseHint.approximateRamGb,
    cpuThreads: rawConcurrency,
  };
}
