"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  Cpu,
  Info,
  Laptop,
  Monitor,
  RotateCcw,
  Server,
  Sparkles,
  X,
} from "lucide-react";
import type {
  CompatibilityReport,
  HardwareCheckInput,
} from "@/lib/analyzer/compatibility-engine";
import {
  getPresetsForPlatform,
  type InferenceBackendId,
} from "@/lib/analyzer/hardware-catalog";
import type { SmartAlternativeMatch } from "@/lib/analyzer/smart-alternatives";
import type {
  CompatibilityLevel,
  CompatibilityOutcome,
  DataBasis,
  HardwareTierId,
  VerifiedModelMetadata,
  WorkloadFamily,
} from "@/lib/analyzer/types";
import { formatGBDecimal, formatGiB } from "@/lib/analyzer/units";

const SYSTEM_TYPES: ReadonlyArray<{
  readonly id: HardwareTierId;
  readonly title: string;
  readonly subtitle: string;
  readonly icon: typeof Laptop;
}> = [
  {
    id: "standard-pc",
    title: "Laptop / PC (CPU only)",
    subtitle: "Integrated graphics only — runs on System RAM",
    icon: Laptop,
  },
  {
    id: "apple-silicon",
    title: "Apple Silicon Mac",
    subtitle: "M1–M4 Base, Pro, Max, or Ultra",
    icon: Cpu,
  },
  {
    id: "gaming-gpu",
    title: "Dedicated GPU (Laptop / PC)",
    subtitle: "Has NVIDIA RTX (4–32 GB) or AMD Radeon (8–24 GB)",
    icon: Monitor,
  },
  {
    id: "workstation-cloud",
    title: "Cloud / Pro GPU",
    subtitle: "L4, L40S, A100, H100, DGX Spark, H200, B200",
    icon: Server,
  },
];

export function getVerdictDotClass(level: CompatibilityLevel): string {
  switch (level) {
    case "instant":
    case "smooth":
      return "bg-[var(--accent)]";
    case "usable":
    case "unknown":
      return "bg-[var(--text-muted)]";
    case "heavy":
      return "bg-[var(--text-primary)]";
  }
}

export function getVerdictTextClass(level: CompatibilityLevel): string {
  switch (level) {
    case "instant":
    case "smooth":
    case "usable":
    case "heavy":
      return "text-[var(--text-primary)]";
    case "unknown":
      return "text-[var(--text-secondary)]";
  }
}

function getOutcomeStyles(outcome: CompatibilityOutcome): {
  pill: string;
  dot: string;
} {
  switch (outcome) {
    case "compatible":
      return {
        pill: "bg-[var(--accent-soft)] text-[var(--accent-text)] border-[var(--accent-border)]",
        dot: "bg-[var(--accent)]",
      };
    case "limited":
      return {
        pill: "bg-[var(--bg-surface)] text-[var(--text-primary)] border-[var(--border-hover)]",
        dot: "bg-[var(--text-primary)]",
      };
    case "not-recommended":
      return {
        pill: "bg-[#f5b72a]/12 text-[#f5b72a] border-[#f5b72a]/55",
        dot: "bg-[#f5b72a] mxr-breathe",
      };
    case "insufficient-metadata":
      return {
        pill: "bg-[var(--bg-surface)] text-[var(--text-secondary)] border-[var(--border-subtle)]",
        dot: "bg-[var(--text-muted)]",
      };
  }
}

function formatBasisTag(basis: DataBasis): string {
  switch (basis) {
    case "measured":
      return "Measured";
    case "sourced":
      return "Sourced";
    case "estimated":
      return "Estimated";
    case "unknown":
      return "Unknown";
  }
}

interface InfoTooltipProps {
  readonly label: string;
  readonly align?: "left" | "right";
  readonly children: ReactNode;
}

/**
 * Accessible hover + tap/click tooltip that fits cleanly on mobile and desktop screens.
 */
function InfoTooltip({ label, align = "left", children }: InfoTooltipProps) {
  const [pinnedOpen, setPinnedOpen] = useState(false);
  const [hovered, setHovered] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const isOpen = pinnedOpen || hovered;

  useEffect(() => {
    if (!pinnedOpen) return;

    const handleOutside = (event: MouseEvent | TouchEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setPinnedOpen(false);
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPinnedOpen(false);
      }
    };

    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("touchstart", handleOutside);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("touchstart", handleOutside);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [pinnedOpen]);

  return (
    <div
      ref={containerRef}
      className="relative inline-flex items-center"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <button
        type="button"
        aria-label={`More info about ${label}`}
        aria-expanded={isOpen}
        onClick={() => setPinnedOpen((prev) => !prev)}
        className="inline-flex h-5 w-5 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--accent-text)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
      >
        <Info className="h-3 w-3" aria-hidden="true" />
      </button>

      {isOpen && (
        <div
          role="tooltip"
          className={`absolute bottom-full z-30 mb-2 w-72 max-w-[calc(100vw-3rem)] rounded-xl border border-[var(--border-hover)] bg-[var(--bg-elevated)] p-3.5 text-xs font-normal leading-relaxed text-[var(--text-secondary)] shadow-xl sm:w-80 ${
            align === "right" ? "right-0 sm:left-0 sm:right-auto lg:left-auto lg:right-0" : "left-0"
          }`}
        >
          {children}
        </div>
      )}
    </div>
  );
}

const BACKEND_PLAIN_GUIDE: Record<InferenceBackendId, { name: string; desc: string }> = {
  mlx: {
    name: "MLX",
    desc: "Made for Apple Silicon Macs (M1, M2, M3, M4).",
  },
  ollama: {
    name: "Ollama",
    desc: "Easy to use. Good for beginners who want to run AI models locally.",
  },
  "llama.cpp": {
    name: "llama.cpp",
    desc: "For advanced users who want more control over how AI models run.",
  },
  vllm: {
    name: "vLLM",
    desc: "Fast server software for running models on NVIDIA or AMD GPUs.",
  },
  sglang: {
    name: "SGLang",
    desc: "High-speed GPU serving engine for advanced deployments.",
  },
  "tensorrt-llm": {
    name: "TensorRT-LLM",
    desc: "NVIDIA's performance engine for supported NVIDIA GPUs.",
  },
  transformers: {
    name: "Transformers",
    desc: "Standard Python library from Hugging Face for testing or research.",
  },
  "faster-whisper": {
    name: "faster-whisper",
    desc: "Lightweight engine built specifically for fast speech transcription.",
  },
  "sentence-transformers": {
    name: "Sentence Transformers",
    desc: "Standard Python toolkit for text search and embedding models.",
  },
};

type FlowStage = "pick-system" | "ask-details" | "results";

interface HardwareSelectorProps {
  meta: VerifiedModelMetadata;
  workloadFamily: WorkloadFamily;
  checkInput: HardwareCheckInput | null;
  compatibility: CompatibilityReport | null;
  onApplyInput: (input: HardwareCheckInput) => void;
  onClearInput: () => void;
  smartMatches: readonly SmartAlternativeMatch[];
  isLoadingSmartMatches: boolean;
  onSelectModel: (repoId: string) => void;
}

export function HardwareSelector({
  meta,
  workloadFamily,
  checkInput,
  compatibility,
  onApplyInput,
  onClearInput,
  smartMatches,
  isLoadingSmartMatches,
  onSelectModel,
}: HardwareSelectorProps) {
  const [stage, setStage] = useState<FlowStage>(
    checkInput && compatibility ? "results" : "pick-system"
  );
  const [pickedPlatform, setPickedPlatform] = useState<HardwareTierId | null>(
    checkInput?.platformId ?? null
  );

  const platformPresets = pickedPlatform
    ? getPresetsForPlatform(pickedPlatform)
    : [];

  const [presetId, setPresetId] = useState<string>(
    checkInput?.devicePresetId ?? ""
  );
  const activePreset =
    platformPresets.find((p) => p.id === presetId) ?? platformPresets[0] ?? null;

  const [installedGiB, setInstalledGiB] = useState<number>(
    checkInput?.installedMemoryGiB ?? 16
  );
  const [customInstalled, setCustomInstalled] = useState<string>("");
  const [useCustomInstalled, setUseCustomInstalled] = useState<boolean>(false);

  const [measuredAvailableInput, setMeasuredAvailableInput] = useState<string>(
    checkInput?.measuredAvailableGiB ? String(checkInput.measuredAvailableGiB) : ""
  );
  const [pcSystemRamGiB, setPcSystemRamGiB] = useState<number>(
    checkInput?.pcSystemRamGiB ?? 16
  );
  const [gpuCount, setGpuCount] = useState<number>(checkInput?.gpuCount ?? 1);
  const [contextTokens, setContextTokens] = useState<number>(
    checkInput?.contextTokens ?? 4096
  );
  const [backend, setBackend] = useState<InferenceBackendId>(
    checkInput?.backend ?? "llama.cpp"
  );
  const [selectedVariantId, setSelectedVariantId] = useState<string>(
    checkInput?.variantId ?? ""
  );
  const [showAllVariants, setShowAllVariants] = useState<boolean>(false);
  const sectionRef = useRef<HTMLElement | null>(null);

  const scrollToSectionTop = () => {
    if (typeof window === "undefined") return;
    window.requestAnimationFrame(() => {
      sectionRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    });
  };

  const syncStageHistory = (nextStage: FlowStage, push: boolean) => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (nextStage === "pick-system") {
      url.searchParams.delete("hw");
    } else if (nextStage === "ask-details") {
      url.searchParams.set("hw", "details");
    } else {
      url.searchParams.set("hw", "results");
    }
    const nextHref = url.toString();
    const nextState = {
      ...(typeof window.history.state === "object" && window.history.state !== null
        ? window.history.state
        : {}),
      mxrHwStage: nextStage,
    };
    if (push && nextHref !== window.location.href) {
      window.history.pushState(nextState, "", nextHref);
    } else {
      window.history.replaceState(nextState, "", nextHref);
    }
  };

  const navigateStage = (nextStage: FlowStage, push: boolean = true) => {
    setStage(nextStage);
    syncStageHistory(nextStage, push);
    scrollToSectionTop();
  };

  // Sync browser/Android Back & Forward navigation across hardware stages
  useEffect(() => {
    if (typeof window === "undefined") return;
    const handlePopState = (event: PopStateEvent) => {
      const params = new URLSearchParams(window.location.search);
      const hwParam = params.get("hw");
      const stateStage = (event.state as { mxrHwStage?: FlowStage } | null)
        ?.mxrHwStage;

      if (hwParam === "results" || stateStage === "results") {
        if (compatibility) {
          setStage("results");
        } else if (pickedPlatform) {
          setStage("ask-details");
        } else {
          setStage("pick-system");
        }
        return;
      }

      if (hwParam === "details" || stateStage === "ask-details") {
        if (pickedPlatform) {
          setStage("ask-details");
        } else {
          setStage("pick-system");
        }
        return;
      }

      setStage("pick-system");
    };

    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("popstate", handlePopState);
    };
  }, [compatibility, pickedPlatform]);

  // Reset manual variant override whenever switching to a different model
  useEffect(() => {
    setSelectedVariantId("");
    setShowAllVariants(false);
  }, [meta.repoId]);

  const handleChoosePlatform = (id: HardwareTierId) => {
    setPickedPlatform(id);
    setSelectedVariantId("");
    const presets = getPresetsForPlatform(id);
    const first = presets[0];
    if (first) {
      setPresetId(first.id);
      setInstalledGiB(first.defaultMemoryGiB);
      setBackend(first.defaultBackend);
      setUseCustomInstalled(false);
      setCustomInstalled("");
      setGpuCount(1);
    }

    // Advance immediately on selection without requiring a second button click
    navigateStage("ask-details", true);
  };

  const handleSwitchCpuToDedicatedGpu = () => {
    // Carry the laptop's System RAM cleanly into pcSystemRamGiB for hybrid GPU+RAM offload!
    const currentRam = useCustomInstalled
      ? Number.parseFloat(customInstalled) || installedGiB
      : installedGiB;
    const validRam = Number.isFinite(currentRam)
      ? Math.max(8, Math.min(128, Math.round(currentRam)))
      : 16;
    setPcSystemRamGiB(validRam);
    setPickedPlatform("gaming-gpu");
    setSelectedVariantId("");
    const gpuPresets = getPresetsForPlatform("gaming-gpu");
    const laptopDefault =
      gpuPresets.find((p) => p.id === "gpu-rtx-4050-6") ?? gpuPresets[0];
    if (laptopDefault) {
      setPresetId(laptopDefault.id);
      setInstalledGiB(laptopDefault.defaultMemoryGiB);
      setBackend(laptopDefault.defaultBackend);
      setUseCustomInstalled(false);
      setCustomInstalled("");
      setGpuCount(1);
    }
  };

  const handleChoosePreset = (id: string) => {
    setPresetId(id);
    setSelectedVariantId("");
    const found = platformPresets.find((p) => p.id === id);
    if (found) {
      setInstalledGiB(found.defaultMemoryGiB);
      setBackend(found.defaultBackend);
      setUseCustomInstalled(false);
      setCustomInstalled("");
      if (!found.supportsMultiGpu) setGpuCount(1);
    }
  };

  const handleRunCheck = (overrideVariantId?: string) => {
    if (!pickedPlatform || !activePreset) return;

    let effectiveInstalled = installedGiB;
    if (useCustomInstalled) {
      const parsed = Number.parseFloat(customInstalled);
      if (Number.isFinite(parsed) && parsed >= 2 && parsed <= 4096) {
        effectiveInstalled = Math.round(parsed);
      }
    }

    const parsedMeasured = Number.parseFloat(measuredAvailableInput);
    const measuredAvailableGiB =
      Number.isFinite(parsedMeasured) && parsedMeasured > 0
        ? parsedMeasured
        : null;

    // Only force a specific variant when the user clicked one; otherwise let the engine
    // pick the best fitting checkpoint for their backend & memory budget!
    const nextVariantId =
      overrideVariantId ??
      (selectedVariantId && meta.variants.some((v) => v.id === selectedVariantId)
        ? selectedVariantId
        : undefined);

    onApplyInput({
      platformId: pickedPlatform,
      devicePresetId: activePreset.id,
      installedMemoryGiB: effectiveInstalled,
      measuredAvailableGiB,
      pcSystemRamGiB: pickedPlatform === "gaming-gpu" ? pcSystemRamGiB : null,
      gpuCount: activePreset.supportsMultiGpu ? gpuCount : 1,
      contextTokens,
      batchSize: 1,
      backend,
      variantId: nextVariantId,
    });
    navigateStage("results", stage !== "results");
  };

  const handleReset = () => {
    onClearInput();
    navigateStage("pick-system", true);
  };

  return (
    <section
      ref={sectionRef}
      aria-label="System compatibility checker"
      className="scroll-mt-6 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 sm:p-8"
    >
      {/* STAGE 1: System Selection Only */}
      {stage === "pick-system" && (
        <div className="space-y-6">
          <div>
            <span className="inline-block rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-[0.1em] text-[var(--accent-text)]">
              Hardware Compatibility
            </span>
            <h3 className="mt-3 text-xl font-bold tracking-tight text-[var(--text-primary)] sm:text-2xl">
              Which system are you running?
            </h3>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Select your hardware category first. We will ask only the details
              needed for an accurate check.
            </p>
          </div>

          <div
            role="radiogroup"
            aria-label="Choose system category"
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-3.5 lg:grid-cols-4"
          >
            {SYSTEM_TYPES.map((sys) => {
              const Icon = sys.icon;
              const isSelected = pickedPlatform === sys.id;
              return (
                <button
                  key={sys.id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => handleChoosePlatform(sys.id)}
                  className={`flex flex-col justify-between rounded-xl border-2 p-3.5 text-left transition-all active:scale-[0.98] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] focus:ring-offset-2 focus:ring-offset-[var(--bg-card)] sm:p-4 ${
                    isSelected
                      ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--text-primary)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--border-hover)] hover:bg-[var(--bg-elevated)]"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border ${
                        isSelected
                          ? "border-[var(--accent-border)] bg-[var(--accent)] text-[var(--accent-ink)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-secondary)]"
                      }`}
                    >
                      <Icon aria-hidden="true" className="h-4 w-4" />
                    </span>
                    {isSelected ? (
                      <span className="inline-flex h-5 w-5 items-center justify-center rounded-md bg-[var(--accent)] text-[var(--accent-ink)]">
                        <Check className="h-3.5 w-3.5 stroke-[2.5]" aria-hidden="true" />
                      </span>
                    ) : (
                      <ArrowRight
                        className="h-4 w-4 text-[var(--text-muted)] sm:hidden"
                        aria-hidden="true"
                      />
                    )}
                  </div>
                  <div className="mt-3 sm:mt-4">
                    <p className="text-sm font-bold text-[var(--text-primary)]">{sys.title}</p>
                    <p className="mt-0.5 text-xs font-medium leading-snug text-[var(--text-secondary)]">
                      {sys.subtitle}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>

          {pickedPlatform && (
            <div className="hidden pt-1 sm:block">
              <button
                type="button"
                onClick={() => navigateStage("ask-details", true)}
                className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-6 py-3 text-sm font-bold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] focus:ring-offset-2 focus:ring-offset-[var(--bg-card)] sm:w-auto"
              >
                <span>Check if my system is compatible with this model</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* STAGE 2: Real Hardware Selection & System-Specific Fields */}
      {stage === "ask-details" && pickedPlatform && activePreset && (
        <div className="space-y-6">
          <div className="flex flex-col gap-2 border-b border-[var(--border-subtle)] pb-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <span className="inline-block rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-[0.1em] text-[var(--accent-text)]">
                Hardware Specifications
              </span>
              <h3 className="mt-2.5 text-xl font-extrabold tracking-tight text-[var(--text-primary)]">
                Select your exact hardware
              </h3>
            </div>
            <button
              type="button"
              onClick={() => navigateStage("pick-system", true)}
              className="w-fit rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
            >
              Change system type
            </button>
          </div>

          {/* Helpful 1-click rescue banner if a laptop user has an RTX / Radeon dGPU */}
          {pickedPlatform === "standard-pc" && (
            <div className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 sm:flex-row sm:items-center">
              <p className="text-xs font-medium text-[var(--text-secondary)]">
                Does this laptop or PC also have a dedicated{" "}
                <span className="font-bold text-[var(--text-primary)]">NVIDIA RTX</span> or{" "}
                <span className="font-bold text-[var(--text-primary)]">AMD Radeon</span> graphics card?
              </p>
              <button
                type="button"
                onClick={handleSwitchCpuToDedicatedGpu}
                className="inline-flex w-fit shrink-0 items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 py-1.5 text-xs font-bold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
              >
                <span>Use Dedicated GPU + RAM</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          )}

          {/* 1. Concrete Real Hardware Preset */}
          <div className="space-y-2.5">
            <label className="block text-sm font-semibold text-[var(--text-primary)]">
              Hardware model
            </label>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {platformPresets.map((preset) => {
                const active = preset.id === activePreset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleChoosePreset(preset.id)}
                    className={`rounded-xl border px-3.5 py-3 text-left transition-colors ${
                      active
                        ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--text-primary)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--border-hover)] hover:bg-[var(--bg-elevated)]"
                    }`}
                  >
                    <p className="text-sm font-bold">{preset.name}</p>
                    <p className="mt-0.5 text-xs font-medium text-[var(--text-secondary)]">
                      {preset.detail}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Installed Memory (GiB) + Optional Measured Available Memory */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div className="space-y-2.5">
              <div className="flex items-center gap-1.5">
                <label className="block text-sm font-semibold text-[var(--text-primary)]">
                  Installed {activePreset.memoryKind} (GiB)
                </label>
                <InfoTooltip label={`Installed ${activePreset.memoryKind}`}>
                  {pickedPlatform === "apple-silicon" ? (
                    <p>
                      This is the total RAM in your Mac. Choose the amount your
                      Mac has, such as 8 GB, 16 GB or 32 GB. You can find this
                      under{" "}
                      <span className="font-semibold text-[var(--text-primary)]">
                        Apple menu → About This Mac
                      </span>
                      .
                    </p>
                  ) : pickedPlatform === "standard-pc" ? (
                    <p>
                      This is the total RAM in your computer (for example, 8 GB,
                      16 GB or 32 GB). On Windows you can check this in Settings
                      → System → About.
                    </p>
                  ) : (
                    <p>
                      This is the total memory on your graphics card (VRAM),
                      such as 8 GB, 12 GB or 24 GB.
                    </p>
                  )}
                </InfoTooltip>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {activePreset.memoryOptionsGiB.map((gib) => {
                  const active = !useCustomInstalled && installedGiB === gib;
                  return (
                    <button
                      key={gib}
                      type="button"
                      onClick={() => {
                        setUseCustomInstalled(false);
                        setInstalledGiB(gib);
                      }}
                      className={`rounded-lg border px-4 py-1.5 text-sm font-semibold tabular-nums transition-colors ${
                        active
                          ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {gib} GiB
                    </button>
                  );
                })}
                <div className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 focus-within:border-[var(--accent-border)] focus-within:bg-[var(--bg-card)]">
                  <input
                    type="number"
                    min={2}
                    max={4096}
                    inputMode="numeric"
                    placeholder="Custom"
                    aria-label={`Custom installed ${activePreset.memoryKind} in GiB`}
                    value={customInstalled}
                    onChange={(e) => {
                      setCustomInstalled(e.target.value);
                      setUseCustomInstalled(e.target.value.trim().length > 0);
                    }}
                    className="w-16 bg-transparent text-sm font-semibold tabular-nums text-[var(--text-primary)] placeholder:font-normal placeholder:text-[var(--text-muted)] focus:outline-none"
                  />
                  <span className="text-xs font-semibold text-[var(--text-secondary)]">
                    GiB
                  </span>
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <div className="flex items-center gap-1.5">
                <label
                  htmlFor="measured-available-memory"
                  className="block text-sm font-semibold text-[var(--text-primary)]"
                >
                  Currently available {activePreset.memoryKind} (optional)
                </label>
                <InfoTooltip
                  label={`Currently available ${activePreset.memoryKind}`}
                >
                  {pickedPlatform === "apple-silicon" ? (
                    <p>
                      How much of your Mac&apos;s memory is free right now? This
                      memory is shared between your apps and AI models. Leave
                      this empty if you don&apos;t know.
                    </p>
                  ) : pickedPlatform === "standard-pc" ? (
                    <p>
                      How much of your computer&apos;s RAM is free right now
                      after your open apps? Leave this empty if you don&apos;t
                      know.
                    </p>
                  ) : (
                    <p>
                      How much graphics card memory is free right now? Leave
                      this empty if you don&apos;t know.
                    </p>
                  )}
                </InfoTooltip>
              </div>
              <div className="flex items-center gap-2">
                <input
                  id="measured-available-memory"
                  type="number"
                  min={1}
                  max={4096}
                  step="0.5"
                  inputMode="decimal"
                  placeholder="Leave blank for a safe estimate"
                  value={measuredAvailableInput}
                  onChange={(e) => setMeasuredAvailableInput(e.target.value)}
                  className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 text-sm font-medium tabular-nums text-[var(--text-primary)] placeholder:font-normal placeholder:text-[var(--text-muted)] focus:border-[var(--accent-border)] focus:bg-[var(--bg-card)] focus:outline-none"
                />
                <span className="shrink-0 text-xs font-semibold text-[var(--text-secondary)]">
                  GiB
                </span>
              </div>
              <p className="text-xs font-medium text-[var(--text-muted)]">
                Not sure? Leave this empty and we&apos;ll make a safe estimate
                for you.
              </p>
            </div>
          </div>

          {/* 3. Conditional System-Specific & Inference Options */}
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {/* Dedicated GPU Only: PC System RAM for offloading */}
            {pickedPlatform === "gaming-gpu" && (
              <div className="space-y-2">
                <label className="block text-sm font-semibold text-[var(--text-primary)]">
                  PC System RAM (for GPU+RAM sharing)
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {[8, 16, 24, 32, 64, 128].map((ram) => (
                    <button
                      key={ram}
                      type="button"
                      onClick={() => setPcSystemRamGiB(ram)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-semibold tabular-nums transition-colors ${
                        pcSystemRamGiB === ram
                          ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {ram} GiB
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Multi-GPU Count */}
            {activePreset.supportsMultiGpu && (
              <div className="space-y-2">
                <label className="block text-sm font-semibold text-[var(--text-primary)]">
                  Number of GPUs
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {[1, 2, 4, 8].map((count) => (
                    <button
                      key={count}
                      type="button"
                      onClick={() => setGpuCount(count)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-semibold tabular-nums transition-colors ${
                        gpuCount === count
                          ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {count}× GPU{count > 1 ? "s" : ""}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Inference Backend */}
            <div className="space-y-2">
              <div className="flex items-center gap-1.5">
                <label className="block text-sm font-semibold text-[var(--text-primary)]">
                  Inference backend
                </label>
                <InfoTooltip label="Inference backend">
                  <div className="space-y-2">
                    <p>
                      {pickedPlatform === "apple-silicon"
                        ? "This is the software used to run AI models on your Mac. Choose the one you already use. Not sure? Here is a simple guide:"
                        : "This is the software used to run AI models on your hardware. Choose the one you already use. Not sure? Here is a simple guide:"}
                    </p>
                    <ul className="space-y-1.5 text-[var(--text-secondary)]">
                      {activePreset.supportedBackends.map((b) => {
                        const info = BACKEND_PLAIN_GUIDE[b];
                        return (
                          <li key={b}>
                            <span className="font-bold text-[var(--text-primary)]">
                              {info.name}:
                            </span>{" "}
                            {info.desc}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                </InfoTooltip>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {activePreset.supportedBackends.map((b) => (
                  <button
                    key={b}
                    type="button"
                    onClick={() => {
                      setBackend(b);
                      setSelectedVariantId("");
                    }}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                      backend === b
                        ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {b}
                  </button>
                ))}
              </div>
            </div>

            {/* Context Length (LLMs only) */}
            {workloadFamily === "llm" && (
              <div className="space-y-2">
                <div className="flex items-center gap-1.5">
                  <label className="block text-sm font-semibold text-[var(--text-primary)]">
                    Target context length
                  </label>
                  <InfoTooltip label="Target context length" align="right">
                    <div className="space-y-2">
                      <p>
                        This is how much text the AI can remember in one
                        conversation (including your prompt, uploaded text, and
                        its reply). Longer memory uses more RAM. Not sure? Pick{" "}
                        <span className="font-bold text-[var(--text-primary)]">4K</span>{" "}
                        or{" "}
                        <span className="font-bold text-[var(--text-primary)]">8K</span>.
                      </p>
                      <ul className="space-y-1 text-[var(--text-secondary)]">
                        <li>
                          <span className="font-bold text-[var(--text-primary)]">4K:</span>{" "}
                          Everyday chat &amp; quick questions (~6 pages of text).
                        </li>
                        <li>
                          <span className="font-bold text-[var(--text-primary)]">8K:</span>{" "}
                          Longer chats or short articles (~12 pages).
                        </li>
                        <li>
                          <span className="font-bold text-[var(--text-primary)]">16K:</span>{" "}
                          Multiple files or long documents (~25 pages).
                        </li>
                        <li>
                          <span className="font-bold text-[var(--text-primary)]">32K:</span>{" "}
                          Large documents or codebases (~50 pages, uses more
                          memory).
                        </li>
                      </ul>
                    </div>
                  </InfoTooltip>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[4096, 8192, 16384, 32768].map((ctx) => (
                    <button
                      key={ctx}
                      type="button"
                      onClick={() => setContextTokens(ctx)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-semibold tabular-nums transition-colors ${
                        contextTokens === ctx
                          ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {ctx / 1024}K
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <div className="pt-1">
            <button
              type="button"
              onClick={() => handleRunCheck()}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--accent)] px-6 py-3 text-sm font-bold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] focus:ring-offset-2 focus:ring-offset-[var(--bg-card)]"
            >
              <span>Check compatibility</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* STAGE 3: Transparent, Technically Accurate Results */}
      {stage === "results" && compatibility && (
        <div aria-live="polite" className="space-y-6">
          {/* Header Bar */}
          <div className="flex flex-col gap-3 border-b border-[var(--border-subtle)] pb-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--text-muted)]">
                Hardware Checked
              </p>
              <p className="text-sm font-bold text-[var(--text-primary)]">
                {compatibility.deviceName} · {compatibility.backend}
                {workloadFamily === "llm"
                  ? ` · ${compatibility.contextTokensUsed.toLocaleString()} token context`
                  : ""}
              </p>
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => navigateStage("ask-details", true)}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--border-hover)] hover:bg-[var(--bg-elevated)]"
              >
                Edit specs
              </button>
              <button
                type="button"
                onClick={handleReset}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Change system</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
            {/* Left Column: Verdict, Operational Readiness, Key Figures, Expandable Breakdown */}
            <div className="space-y-6 lg:col-span-7">
              <div
                className={
                  compatibility.outcome === "not-recommended"
                    ? "space-y-4 rounded-lg border-2 border-[#f5b72a]/50 bg-[var(--bg-surface)] p-5 shadow-[4px_4px_0_0_var(--border-subtle)]"
                    : "space-y-3"
                }
              >
                <span
                  className={`inline-flex items-center gap-2 rounded-md border px-3 py-1 text-xs font-bold uppercase tracking-wide ${
                    getOutcomeStyles(compatibility.outcome).pill
                  }`}
                >
                  <span
                    aria-hidden="true"
                    className={`h-2 w-2 rounded-full ${
                      getOutcomeStyles(compatibility.outcome).dot
                    }`}
                  />
                  {compatibility.outcomeLabel}
                </span>

                <h3 className="text-2xl font-extrabold tracking-tight text-[var(--text-primary)] sm:text-3xl">
                  {compatibility.headline}
                </h3>

                <p className="text-[15px] leading-relaxed text-[var(--text-secondary)]">
                  {compatibility.explanation}
                </p>

                {/* Purposeful Visual Memory-Fit Bar (especially clear for Not Recommended / Limited) */}
                {compatibility.memory.totalInferenceBytes !== null &&
                  compatibility.memoryBudgetBytes > 0 && (() => {
                    const required = compatibility.memory.totalInferenceBytes;
                    const budget = compatibility.memoryBudgetBytes;
                    const isOver = required > budget;
                    const shortfallBytes = Math.max(0, required - budget);
                    const headroomBytes = Math.max(0, budget - required);
                    const budgetPct = isOver
                      ? Math.max(12, Math.min(82, Math.round((budget / required) * 100)))
                      : 100;
                    const usedPct = isOver
                      ? 100
                      : Math.max(8, Math.min(100, Math.round((required / budget) * 100)));

                    return (
                      <div className="space-y-2 pt-1">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-semibold tabular-nums">
                          <span className="text-[var(--text-secondary)]">
                            {isOver
                              ? `Needs ${formatGiB(required)} vs ${formatGiB(budget)} available`
                              : `Uses ${formatGiB(required)} of ${formatGiB(budget)} budget`}
                          </span>
                          <span
                            className={
                              isOver
                                ? "font-tech font-bold text-[#f5b72a]"
                                : "font-tech font-bold text-[var(--accent-text)]"
                            }
                          >
                            {isOver
                              ? `Short by ${formatGiB(shortfallBytes)}`
                              : `${formatGiB(headroomBytes)} headroom`}
                          </span>
                        </div>

                        <div
                          aria-hidden="true"
                          className="relative h-3 w-full overflow-hidden rounded-md border-2 border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
                        >
                          {isOver ? (
                            <>
                              <div
                                className="mxr-overflow-stripes h-full w-full"
                              />
                              <div
                                className="absolute inset-y-0 left-0 border-r-2 border-[#f5b72a] bg-[var(--text-primary)]/20 transition-all duration-500 ease-out"
                                style={{ width: `${budgetPct}%` }}
                              />
                            </>
                          ) : (
                            <div
                              className="h-full bg-[var(--accent)] transition-all duration-500 ease-out"
                              style={{ width: `${usedPct}%` }}
                            />
                          )}
                        </div>

                        {compatibility.outcome === "not-recommended" && (
                          <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-[var(--text-secondary)]">
                            <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 py-1 font-semibold text-[var(--text-primary)]">
                              Try a smaller match below
                            </span>
                            <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 py-1 font-medium">
                              Or run via Cloud / Hosted API
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })()}
              </div>

              {/* 4 Explicit Operational Capability Checks */}
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {(
                  [
                    { label: "Can download", ok: compatibility.capabilities.canDownload },
                    { label: "Can load", ok: compatibility.capabilities.canLoad },
                    { label: "Run inference", ok: compatibility.capabilities.canRunInference },
                    {
                      label:
                        workloadFamily === "llm"
                          ? `At ${compatibility.contextTokensUsed / 1024}K context`
                          : "Full precision",
                      ok: compatibility.capabilities.canRunAtRequestedContext,
                    },
                  ] as const
                ).map((cap) => (
                  <div
                    key={cap.label}
                    className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)]"
                  >
                    {cap.ok ? (
                      <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]">
                        <Check className="h-3 w-3 stroke-[2.5]" aria-hidden="true" />
                      </span>
                    ) : (
                      <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--badge-negative-bg)] text-[var(--text-muted)]">
                        <X className="h-3 w-3 stroke-[2.5]" aria-hidden="true" />
                      </span>
                    )}
                    <span className="break-words leading-snug">{cap.label}</span>
                  </div>
                ))}
              </div>

              {/* Core Memory & Performance Figures */}
              <dl className="grid grid-cols-2 gap-3.5 sm:grid-cols-3">
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                  <dt className="text-xs font-semibold text-[var(--text-secondary)]">
                    {compatibility.memoryBudgetSource === "user-measured"
                      ? `Available ${compatibility.memoryKindLabel}`
                      : `Est. ${compatibility.memoryKindLabel} Budget`}
                  </dt>
                  <dd className="mt-1.5 text-2xl font-extrabold tracking-tight tabular-nums text-[var(--text-primary)]">
                    {formatGiB(compatibility.memoryBudgetBytes)}
                  </dd>
                  <dd className="mt-0.5 text-xs font-medium tabular-nums text-[var(--text-muted)]">
                    of {formatGiB(compatibility.installedMemoryBytes)} installed
                  </dd>
                </div>

                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                  <dt className="text-xs font-semibold text-[var(--text-secondary)]">
                    Est. Inference Memory
                  </dt>
                  <dd className="mt-1.5 text-2xl font-extrabold tracking-tight tabular-nums text-[var(--text-primary)]">
                    {compatibility.memory.totalInferenceBytes !== null
                      ? formatGiB(compatibility.memory.totalInferenceBytes)
                      : "Unknown"}
                  </dd>
                  <dd className="mt-0.5 text-xs font-medium tabular-nums text-[var(--text-muted)]">
                    {compatibility.memory.checkpointStorageBytes !== null
                      ? `Checkpoint: ${formatGiB(compatibility.memory.checkpointStorageBytes)} (${formatGBDecimal(compatibility.memory.checkpointStorageBytes)})`
                      : "Checkpoint size unlisted"}
                  </dd>
                </div>

                {compatibility.memory.gpuResidentBytes !== null &&
                compatibility.memory.cpuResidentBytes !== null &&
                compatibility.memory.cpuResidentBytes > 0 ? (
                  <div className="col-span-2 rounded-xl border border-[var(--accent-border)] bg-[var(--accent-soft)] p-4 sm:col-span-1">
                    <dt className="text-xs font-semibold text-[var(--accent-text)]">
                      GPU + RAM Split
                    </dt>
                    <dd className="mt-1.5 text-xl font-extrabold tracking-tight tabular-nums text-[var(--text-primary)]">
                      {formatGiB(compatibility.memory.gpuResidentBytes)} GPU
                    </dd>
                    <dd className="mt-0.5 text-xs font-medium tabular-nums text-[var(--text-secondary)]">
                      + {formatGiB(compatibility.memory.cpuResidentBytes)} in{" "}
                      {checkInput?.pcSystemRamGiB ?? pcSystemRamGiB} GiB RAM
                    </dd>
                  </div>
                ) : (
                  <div
                    className={`col-span-2 rounded-xl border p-4 sm:col-span-1 ${
                      compatibility.headroomBytes !== null &&
                      compatibility.headroomBytes >= 0
                        ? "border-[var(--accent-border)] bg-[var(--accent-soft)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)]"
                    }`}
                  >
                    <dt
                      className={`text-xs font-semibold ${
                        compatibility.headroomBytes !== null &&
                        compatibility.headroomBytes >= 0
                          ? "text-[var(--accent-text)]"
                          : "text-[var(--text-secondary)]"
                      }`}
                    >
                      {compatibility.headroomBytes !== null &&
                      compatibility.headroomBytes >= 0
                        ? "Memory Headroom"
                        : "Memory Shortage"}
                    </dt>
                    <dd
                      className={`mt-1.5 text-2xl font-extrabold tracking-tight tabular-nums ${
                        compatibility.headroomBytes === null
                          ? "text-[var(--text-muted)]"
                          : compatibility.headroomBytes >= 0
                            ? "text-[var(--accent-text)]"
                            : "text-[var(--text-primary)]"
                      }`}
                    >
                      {compatibility.headroomBytes === null
                        ? "Unknown"
                        : compatibility.headroomBytes >= 0
                          ? `+${formatGiB(compatibility.headroomBytes)}`
                          : `-${formatGiB(Math.abs(compatibility.headroomBytes))}`}
                    </dd>
                    <dd className="mt-0.5 text-xs font-medium text-[var(--text-secondary)]">
                      {compatibility.performance.available
                        ? compatibility.performance.displayText
                        : "Speed benchmark unavailable"}
                    </dd>
                  </div>
                )}
              </dl>

              {/* Honest Performance Benchmark Disclosure */}
              <p className="text-xs font-medium text-[var(--text-muted)]">
                {compatibility.performance.displayText}
              </p>

              {/* Expandable Transparent Memory Breakdown */}
              {compatibility.memory.items.length > 0 && (
                <details className="group rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                  <summary className="flex cursor-pointer list-none items-center justify-between text-xs font-bold uppercase tracking-[0.08em] text-[var(--text-primary)]">
                    <span>How this memory estimate was calculated</span>
                    <ChevronDown
                      aria-hidden="true"
                      className="h-4 w-4 text-[var(--text-secondary)] transition-transform group-open:rotate-180"
                    />
                  </summary>

                  <div className="mt-4 space-y-3 border-t border-[var(--border-subtle)] pt-3.5">
                    {compatibility.memory.items.map((item) => (
                      <div
                        key={item.label}
                        className="flex items-start justify-between gap-4 text-xs"
                      >
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-[var(--text-primary)]">
                              {item.label}
                            </span>
                            <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)]">
                              {formatBasisTag(item.basis)}
                            </span>
                          </div>
                          <p className="text-[var(--text-secondary)]">{item.detail}</p>
                        </div>
                        <span className="shrink-0 font-bold tabular-nums text-[var(--text-primary)]">
                          {item.bytes !== null ? formatGiB(item.bytes) : "Unknown"}
                        </span>
                      </div>
                    ))}

                    {compatibility.assumptions.length > 0 && (
                      <div className="border-t border-[var(--border-subtle)] pt-3 text-[11px] leading-relaxed text-[var(--text-secondary)]">
                        <p className="font-bold text-[var(--text-primary)]">
                          Assumptions &amp; notes:
                        </p>
                        <ul className="mt-1 space-y-1">
                          {compatibility.assumptions.map((a) => (
                            <li key={a}>• {a}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                </details>
              )}
            </div>

            {/* Right Column: Official vs Theoretical Quantization Variants */}
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 sm:p-6 lg:col-span-5">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--text-primary)]">
                  Checkpoints &amp; Formats
                </h4>
                <span className="shrink-0 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2 py-0.5 text-xs font-semibold tabular-nums text-[var(--text-secondary)]">
                  {formatGiB(compatibility.memoryBudgetBytes)} budget
                </span>
              </div>

              {meta.variants.length > 0 ? (
                <div className="mt-4 space-y-3">
                  {(showAllVariants
                    ? meta.variants
                    : meta.variants.slice(0, 5)
                  ).map((variant) => {
                    const isSelected =
                      compatibility.selectedVariant?.id === variant.id;
                    const weightBytes = variant.weightMemoryBytes ?? 0;
                    const estTotalWithOverhead =
                      weightBytes +
                      (compatibility.memory.kvCacheBytes ?? 0) +
                      compatibility.memory.computeBufferBytes +
                      compatibility.memory.runtimeOverheadBytes;
                    const fits =
                      estTotalWithOverhead <= compatibility.memoryBudgetBytes;
                    const sysRamGiB =
                      checkInput?.pcSystemRamGiB ?? pcSystemRamGiB;
                    const usableSysRamBytes =
                      compatibility.platformId === "gaming-gpu" &&
                      sysRamGiB > 0 &&
                      (compatibility.backend === "llama.cpp" ||
                        compatibility.backend === "ollama" ||
                        compatibility.backend === "transformers")
                        ? Math.max(
                            0,
                            (sysRamGiB -
                              (sysRamGiB <= 8
                                ? 3.5
                                : sysRamGiB <= 16
                                  ? 4.5
                                  : 6.0)) *
                              1024 ** 3
                          )
                        : 0;
                    const fitsViaOffload =
                      !fits &&
                      usableSysRamBytes > 0 &&
                      compatibility.memoryBudgetBytes >= 2 * 1024 ** 3 &&
                      estTotalWithOverhead <=
                        compatibility.memoryBudgetBytes + usableSysRamBytes;
                    const ratio = Math.min(
                      100,
                      Math.max(
                        6,
                        Math.round(
                          (estTotalWithOverhead /
                            Math.max(1, compatibility.memoryBudgetBytes)) *
                            100
                        )
                      )
                    );

                    return (
                      <button
                        key={variant.id}
                        type="button"
                        onClick={() => {
                          setSelectedVariantId(variant.id);
                          handleRunCheck(variant.id);
                        }}
                        className={`block w-full rounded-xl border p-3.5 text-left transition-colors ${
                          isSelected
                            ? "border-[var(--accent-border)] bg-[var(--bg-card)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-card)]/65 hover:border-[var(--border-hover)] hover:bg-[var(--bg-card)]"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <p className="break-words [overflow-wrap:anywhere] text-sm font-bold leading-snug text-[var(--text-primary)]">
                              {variant.label}
                            </p>
                            <p className="mt-1 text-[11px] font-medium text-[var(--text-muted)]">
                              {fitsViaOffload
                                ? `${variant.provenanceLabel} · GPU + RAM offload`
                                : variant.provenanceLabel}
                            </p>
                          </div>
                          <span
                            className={`shrink-0 rounded-md border px-2 py-0.5 text-xs font-bold tabular-nums ${
                              fits
                                ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                                : fitsViaOffload
                                  ? "border-[var(--border-hover)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                                  : "border-[var(--border-subtle)] bg-[var(--badge-negative-bg)] text-[var(--text-secondary)]"
                            }`}
                          >
                            {formatGiB(estTotalWithOverhead)}
                          </span>
                        </div>

                        <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                          <div
                            className={`h-full transition-all duration-300 ${
                              !fits && !fitsViaOffload
                                ? "bg-[var(--text-muted)]"
                                : fitsViaOffload
                                  ? "bg-[var(--accent)]/55"
                                  : "bg-[var(--accent)]"
                            }`}
                            style={{ width: `${ratio}%` }}
                          />
                        </div>

                        <p className="mt-2 text-xs leading-snug text-[var(--text-secondary)]">
                          {variant.note}
                        </p>
                      </button>
                    );
                  })}
                  {meta.variants.length > 5 && (
                    <button
                      type="button"
                      onClick={() => setShowAllVariants((prev) => !prev)}
                      className="w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] py-2 text-xs font-semibold text-[var(--text-secondary)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
                    >
                      {showAllVariants
                        ? "Show fewer checkpoints"
                        : `Show all ${meta.variants.length} checkpoints`}
                    </button>
                  )}
                </div>
              ) : (
                <p className="mt-3 text-xs font-medium leading-relaxed text-[var(--text-secondary)]">
                  No verified weight checkpoints were listed in this repository.
                </p>
              )}
            </div>
          </div>

          {/* Smart Hardware-Matched Alternatives When Incompatible or Limited */}
          {(compatibility.outcome === "not-recommended" ||
            compatibility.outcome === "limited") && (
              <div className="space-y-4 border-t border-[var(--border-subtle)] pt-6">
                <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-2">
                    <span className="inline-flex h-6 w-6 items-center justify-center rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]">
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                    <h4 className="text-base font-extrabold tracking-tight text-[var(--text-primary)] sm:text-lg">
                      Verified alternatives for {compatibility.backend} (
                      {formatGiB(compatibility.memoryBudgetBytes)} budget)
                    </h4>
                  </div>
                </div>

                {isLoadingSmartMatches ? (
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                    {Array.from({ length: 3 }).map((_, idx) => (
                      <div
                        key={idx}
                        className="h-36 animate-pulse rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
                      />
                    ))}
                  </div>
                ) : smartMatches.length === 0 ? (
                  <div className="rounded-lg border-2 border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
                    <p className="text-sm font-bold text-[var(--text-primary)]">
                      No verified compatible alternatives found for this hardware
                      and backend.
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                      Try switching the inference backend in{" "}
                      <button
                        type="button"
                        onClick={() => navigateStage("ask-details", true)}
                        className="font-semibold text-[var(--accent-text)] underline underline-offset-2 hover:opacity-80"
                      >
                        Edit specs
                      </button>{" "}
                      (for example, faster-whisper or transformers for speech
                      models, or sentence-transformers for embeddings).
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                    {smartMatches.map((match) => (
                      <button
                        key={match.repoId}
                        type="button"
                        onClick={() => onSelectModel(match.repoId)}
                        className={`group flex flex-col justify-between rounded-xl border p-5 text-left transition-colors focus:outline-none focus:ring-2 focus:ring-[var(--accent)] focus:ring-offset-2 focus:ring-offset-[var(--bg-card)] ${
                          match.isTopPick
                            ? "border-[var(--accent-border)] bg-[var(--accent-soft)] hover:border-[var(--accent)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:border-[var(--border-hover)] hover:bg-[var(--bg-elevated)]"
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <span className="break-words [overflow-wrap:anywhere] text-xs font-semibold text-[var(--text-secondary)]">
                              {match.author}
                            </span>
                            {match.isTopPick ? (
                              <span className="shrink-0 rounded-md bg-[var(--accent)] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[var(--accent-ink)]">
                                {match.confidenceLabel}
                              </span>
                            ) : (
                              <span className="shrink-0 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-[var(--text-secondary)]">
                                {match.confidenceLabel}
                              </span>
                            )}
                          </div>

                          <h5 className="mt-1.5 line-clamp-1 text-base font-extrabold tracking-tight text-[var(--text-primary)]">
                            {match.modelName}
                          </h5>

                          <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                            {match.whyBestForYou}
                          </p>
                        </div>

                        <div className="mt-4 flex items-center justify-between border-t border-[var(--border-subtle)] pt-3 text-xs tabular-nums">
                          <span className="inline-flex items-center gap-1.5 font-bold text-[var(--text-primary)]">
                            <span className="h-2 w-2 rounded-full bg-[var(--accent)]" />
                            {match.requiredMemoryGb} GB ({match.chosenFormatTitle.split(" ")[0]})
                          </span>
                          <span className="font-semibold text-[var(--accent-text)] group-hover:underline">
                            Inspect →
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
        </div>
      )}
    </section>
  );
}
