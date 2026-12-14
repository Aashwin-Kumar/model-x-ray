/**
 * Mobile/edge RAM presets (4–24 GB+), runtime ecosystem routing, and step-by-step setup.
 * OS memory caps and bandwidth ranges delegate directly to canonical `@/core/sizing-engine`.
 */
import {
  computeCanonicalMobileUsableMemoryGb,
  resolveCanonicalMobileProfileForRam,
  type CanonicalMobileProfile,
} from "@/core/sizing-engine";

export interface MobileMemoryPreset {
  readonly ramGb: number;
  readonly label: string;
  readonly examples: string;
}

/**
 * 2026 mobile & tablet RAM market options (entry phones -> 24 GB gaming flagships).
 * Users can also enter any custom integer GB value.
 */
export const MOBILE_RAM_PRESETS: readonly MobileMemoryPreset[] = [
  { ramGb: 4, label: "4 GB", examples: "Entry Android / older iPhone" },
  { ramGb: 6, label: "6 GB", examples: "Base iPhone / mid-range phone" },
  { ramGb: 8, label: "8 GB", examples: "iPhone Pro / standard flagship" },
  { ramGb: 12, label: "12 GB", examples: "Flagship Android / Pro tablet" },
  { ramGb: 16, label: "16 GB", examples: "Pro gaming phone / M-series iPad" },
  { ramGb: 24, label: "24 GB", examples: "2026 Ultra gaming phone / top tablet" },
];

export type MobileCapabilityProfile = CanonicalMobileProfile;

/**
 * Delegates directly to canonical `@/core/sizing-engine` mobile usable memory calculation.
 */
export function computeMobileUsableMemoryGb(
  installedRamGb: number,
  osFamily?: "ios" | "android"
): { totalPrimaryGb: number; usableGb: number; reserveGb: number } {
  return computeCanonicalMobileUsableMemoryGb(installedRamGb, osFamily);
}

/**
 * Delegates directly to canonical `@/core/sizing-engine` mobile profile & bandwidth range registry.
 */
export function resolveMobileProfileForRam(
  ramGb: number,
  osFamily?: "ios" | "android"
): MobileCapabilityProfile {
  return resolveCanonicalMobileProfileForRam(ramGb, osFamily);
}

export interface MobileRuntimeRecommendation {
  readonly formatTag: string;
  readonly exactQuantTag: string;
  readonly appLabel: string;
  readonly storeHint: string;
  readonly appUrl: string;
  readonly secondaryAppLabel?: string;
  readonly secondaryAppUrl?: string;
  readonly searchHint: string;
  readonly summary: string;
  readonly downloadTip: string;
  readonly isConsumerAppReady: boolean;
}

/**
 * Maps a model's repo ID & exact evaluated precision deterministically to verified
 * 2026 mobile apps, keeping the displayed quant and search hint 100% consistent.
 */
export function resolveMobileRuntimeRecommendation(
  repoId: string,
  precisionLabel: string,
  osFamily?: "ios" | "android" | null
): MobileRuntimeRecommendation {
  const lower = `${repoId} ${precisionLabel}`.toLowerCase();
  const shortName = repoId.split("/")[1] ?? repoId;

  if (lower.includes("bitnet") || lower.includes("1.58")) {
    return {
      formatTag: "BitNet 1.58-bit",
      exactQuantTag: "1.58-bit (i2_s)",
      appLabel: "Termux + bitnet.cpp (Android only)",
      storeHint: "Install Termux from F-Droid (Play Store version is deprecated)",
      appUrl: "https://github.com/microsoft/BitNet",
      searchHint: repoId,
      summary:
        "Can run on Android today via Termux + Debian proot + compiling microsoft/BitNet (i2_s ARM64, ~1.2 GB RAM). Not yet supported in Play Store / App Store GUI apps or on iPhone.",
      downloadTip:
        "Runs via bitnet.cpp setup script in Termux; compilation takes ~10–15 min on phone CPUs.",
      isConsumerAppReady: false,
    };
  }

  if (lower.includes("gemma-3n") || /\be[24]b\b/i.test(lower)) {
    const exactQuant = precisionLabel.includes("8") ? "Q8_0" : "Q4_K_M";
    return {
      formatTag: "LiteRT / GGUF",
      exactQuantTag: exactQuant,
      appLabel: "Google AI Edge Gallery",
      storeHint: "Search 'Google AI Edge Gallery' on Google Play or App Store",
      appUrl: "https://github.com/google-ai-edge/gallery",
      secondaryAppLabel: "PocketPal AI",
      secondaryAppUrl: "https://github.com/a-ghorbani/pocketpal-ai",
      searchHint: `${shortName} ${exactQuant}`,
    summary:
      "Use Google AI Edge Gallery (LiteRT) on Android or iPhone for offline chat, or import the GGUF build inside PocketPal AI.",
    downloadTip:
      "Download over Wi-Fi. If in-app speed stalls, download the file in Chrome/Safari first and import via + -> Local Model.",
    isConsumerAppReady: true,
  };
}

const isAndroid = osFamily === "android";
const isQ8 = /q8|8-bit/i.test(precisionLabel);
const exactQuantTag = isQ8 ? "Q8_0" : "Q4_K_M";

return {
  formatTag: `GGUF (${exactQuantTag})`,
  exactQuantTag,
  appLabel: "PocketPal AI",
  storeHint: "Search 'PocketPal AI' on App Store or Google Play",
  appUrl: "https://github.com/a-ghorbani/pocketpal-ai",
  secondaryAppLabel: isAndroid ? "ChatterUI" : "Google AI Edge Gallery",
  secondaryAppUrl: isAndroid
    ? "https://github.com/Vali-98/ChatterUI"
    : "https://github.com/google-ai-edge/gallery",
  searchHint: `${shortName} ${exactQuantTag}`,
  summary: `Get PocketPal AI from your phone's app store, search for "${shortName} ${exactQuantTag}", and run it completely offline.`,
  downloadTip: isQ8
    ? "Download over Wi-Fi. Switching to Q4_K_M cuts download size in half, or save the .gguf in your browser first if in-app speed stalls."
    : "Download over Wi-Fi and tap Load Model. If in-app speed stalls, save the .gguf in Chrome/Safari and import via + -> Local Model.",
  isConsumerAppReady: true,
};
}

export const MOBILE_ONE_BIT_POSSIBILITY = {
  title: "Experimental: Run a 1-bit LLM on Android (BitNet)",
  subtitle: "~1.2 GB RAM · Android ARM64 · No root required",
  note:
    "100% open-source software (MIT / GPLv3). Requires terminal setup on Android—not yet available inside Play Store / App Store apps or on iPhone.",
  steps: [
    {
      step: "01",
      title: "Install Termux",
      detail: "Get open-source Termux from F-Droid (the Play Store build is outdated).",
    },
    {
      step: "02",
      title: "Setup Linux & Build BitNet",
      detail: "Install Debian via proot-distro and compile microsoft/BitNet with ARM64 i2_s kernels.",
    },
    {
      step: "03",
      title: "Load 2B 1.58-bit Weights",
      detail: "Run 2B ternary weights locally in ~1.2 GB RAM directly from the Termux shell.",
    },
  ],
  repoUrl: "https://github.com/microsoft/BitNet",
  repoLabel: "Official microsoft/BitNet Repo",
} as const;
