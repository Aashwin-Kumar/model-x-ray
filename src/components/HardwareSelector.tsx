"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Award,
  Check,
  ChevronDown,
  Copy,
  FileCheck2,
  Info,
  Link2,
  RotateCcw,
  ScanLine,
  Sparkles,
  Terminal,
  X,
} from "lucide-react";
import {
  buildReadmeCompatibilityBadge,
  buildSyncedRunCommand,
  estimateCloudGpuCost,
  estimateDownloadTimes,
  formatDetectionBanner,
  getBackendGuardrailWarning,
  getVariantDisplayLabel,
  isMobilePresetId,
  resolveCompatibleBackends,
  resolveDeviceClass,
  type CompatibilityReport,
  type DiagnosticStatus,
  type HardwareCheckInput,
  type KvCachePrecision,
  type ReserveMode,
} from "@/lib/analyzer/compatibility-engine";
import {
  CLIENT_OS_OPTIONS,
  detectClientOsFromNavigator,
  getOsPlatformInfo,
  inferOsFromPresetId,
  type ClientOsFamily,
} from "@/lib/analyzer/platform-detection";
import { formatConfidenceLabel } from "@/core/sizing-engine";
import {
  evaluateBackendsForOsAndPreset,
  findDevicePreset,
  getCanonicalPresetsForOs,
  getMemoryInputLabels,
  getPresetsForPlatform,
  type InferenceBackendId,
  type RealDevicePreset,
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
import {
  bytesToGiB,
  formatGBDecimal,
  formatGiB,
  formatMemoryAuto,
} from "@/lib/analyzer/units";
import {
  AppleSiliconChipIcon,
  CoolingFanIcon,
  CpuProcessorIcon,
  GraphicsCardIcon,
  type HardwareIconProps,
  IntegratedCircuitIcon,
  IPhoneDeviceIcon,
  MicrochipCircuitIcon,
  MotherboardIcon,
  RamModuleIcon,
  ServerRackIcon,
  SolidStateDriveIcon,
} from "./HardwareIcons";
import { detectLocalHardwareInBrowserAsync } from "./XRayHardwareSchematics";
import { XRayMemoryBar } from "./XRayMemoryBar";

const SYSTEM_TYPES: ReadonlyArray<{
  readonly id: HardwareTierId;
  readonly title: string;
  readonly specChain: string;
  readonly Icon: (props: HardwareIconProps) => ReactNode;
}> = [
    {
      id: "standard-pc",
      title: "CPU & System RAM",
      specChain: "DDR4/DDR5 · x86-64 & ARM",
      Icon: CpuProcessorIcon,
    },
    {
      id: "apple-silicon",
      title: "Apple Silicon",
      specChain: "M1–M4 · Unified SoC · Mobile",
      Icon: AppleSiliconChipIcon,
    },
    {
      id: "gaming-gpu",
      title: "Dedicated & Halo GPU",
      specChain: "RTX · Radeon · Strix Halo APU",
      Icon: GraphicsCardIcon,
    },
    {
      id: "workstation-cloud",
      title: "Cloud & Datacenter GPU",
      specChain: "L40S · H100 · DGX Spark · B200",
      Icon: ServerRackIcon,
    },
  ];

function getPresetIconComponent(
  preset: RealDevicePreset
): (props: HardwareIconProps) => ReactNode {
  if (isMobilePresetId(preset.id)) return IPhoneDeviceIcon;
  if (preset.platformId === "apple-silicon") return AppleSiliconChipIcon;
  if (
    preset.id === "apu-amd-strix-halo" ||
    preset.id === "cpu-snapdragon-arm"
  ) {
    return MicrochipCircuitIcon;
  }
  if (preset.id === "cloud-dgx-spark-128") return MotherboardIcon;
  if (preset.platformId === "workstation-cloud") return ServerRackIcon;
  if (preset.platformId === "gaming-gpu") return GraphicsCardIcon;
  return CpuProcessorIcon;
}

/**
 * Computes responsive 6-column Bento spans so every row fills 100% width
 * with zero empty/orphan skeleton cells for any item count (1, 2, 3, 4, 5, 6, 7, 12...).
 */
function getPresetBentoSpan(index: number, total: number): string {
  const smSpan =
    total % 2 === 1 && index === total - 1 ? "sm:col-span-6" : "sm:col-span-3";

  let lgSpan = "lg:col-span-2";
  if (total === 1) {
    lgSpan = "lg:col-span-6";
  } else if (total === 2 || total === 4) {
    lgSpan = "lg:col-span-3";
  } else if (total % 3 === 2 && index >= total - 2) {
    lgSpan = "lg:col-span-3";
  } else if (total % 3 === 1 && total >= 7 && index >= total - 4) {
    lgSpan = "lg:col-span-3";
  }

  return `${smSpan} ${lgSpan}`;
}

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
        pill: "border-transparent bg-[var(--accent-soft)] text-[var(--accent-text)]",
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
  readonly placement?: "top" | "bottom";
  readonly children: ReactNode;
}

/**
 * Accessible hover + tap/click tooltip rendered in a document-root Portal with fixed
 * viewport coordinates so ancestor `overflow: hidden` containers never clip it.
 */
function InfoTooltip({
  label,
  align = "left",
  placement = "bottom",
  children,
}: InfoTooltipProps) {
  const [pinnedOpen, setPinnedOpen] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [coords, setCoords] = useState<{
    readonly top: number;
    readonly left: number;
    readonly placeBelow: boolean;
  } | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const buttonRef = useRef<HTMLButtonElement | null>(null);

  const isOpen = pinnedOpen || hovered;

  useEffect(() => {
    if (!isOpen) return;

    const updatePosition = () => {
      const btn = buttonRef.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      const tooltipWidth = Math.min(320, window.innerWidth - 24);
      const spaceBelow = window.innerHeight - rect.bottom;
      const spaceAbove = rect.top;
      const placeBelow =
        placement === "bottom"
          ? spaceBelow >= 140 || spaceBelow >= spaceAbove
          : spaceAbove < 160 && spaceBelow > spaceAbove;

      let left =
        align === "right" ? rect.right - tooltipWidth : rect.left;
      left = Math.max(
        12,
        Math.min(left, window.innerWidth - tooltipWidth - 12)
      );

      setCoords({
        top: placeBelow ? rect.bottom + 8 : rect.top - 8,
        left,
        placeBelow,
      });
    };

    updatePosition();
    window.addEventListener("scroll", updatePosition, true);
    window.addEventListener("resize", updatePosition);
    return () => {
      window.removeEventListener("scroll", updatePosition, true);
      window.removeEventListener("resize", updatePosition);
    };
  }, [isOpen, align, placement]);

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
        ref={buttonRef}
        type="button"
        aria-label={`More info about ${label}`}
        aria-expanded={isOpen}
        onClick={() => setPinnedOpen((prev) => !prev)}
        className="inline-flex h-5 w-5 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--accent-text)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
      >
        <Info className="h-3 w-3" aria-hidden="true" />
      </button>

      {isOpen &&
        coords &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="tooltip"
            style={{
              position: "fixed",
              top: coords.top,
              left: coords.left,
              transform: coords.placeBelow ? "none" : "translateY(-100%)",
            }}
            className="z-[9999] w-72 max-w-[calc(100vw-24px)] rounded-xl border border-[var(--border-hover)] bg-[var(--bg-elevated)] p-3.5 text-xs font-normal leading-relaxed text-[var(--text-secondary)] shadow-xl sm:w-80"
          >
            {children}
          </div>,
          document.body
        )}
    </div>
  );
}

/**
 * Hover + tap tooltip for transparent bandwidth-bound tok/s range math.
 */
function TokPerSecTooltip({
  displayText,
  formulaText,
}: {
  readonly displayText: string;
  readonly formulaText: string;
}) {
  const [pinned, setPinned] = useState(false);
  const [hovered, setHovered] = useState(false);
  const ref = useRef<HTMLSpanElement | null>(null);
  const isOpen = pinned || hovered;

  useEffect(() => {
    if (!pinned) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setPinned(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPinned(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("touchstart", handleOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("touchstart", handleOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [pinned]);

  return (
    <span
      ref={ref}
      className="relative inline-flex items-center"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <button
        type="button"
        onClick={() => setPinned((p) => !p)}
        aria-expanded={isOpen}
        className="font-tech tabular-nums cursor-help border-b border-dotted border-[var(--text-muted)] font-medium text-[var(--accent-text)] transition-colors hover:border-[var(--accent)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
      >
        {displayText}
      </button>
      {isOpen && (
        <span
          role="tooltip"
          className="absolute bottom-full right-0 z-30 mb-2 w-80 max-w-[calc(100vw-3rem)] rounded-lg border border-[var(--border-hover)] bg-[var(--bg-elevated)] p-3 text-left font-sans text-xs font-normal leading-relaxed text-[var(--text-secondary)] shadow-xl"
        >
          <span className="font-tech mb-1 block text-[10px] font-semibold uppercase tracking-wider text-[var(--text-primary)]">
            Bandwidth-bound decode formula (Estimated range)
          </span>
          <span className="font-tech tabular-nums text-[11px] text-[var(--text-secondary)]">
            {formulaText}
          </span>
        </span>
      )}
    </span>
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
    desc: "Standard Python library for running safetensors, vision, and custom architectures.",
  },
  diffusers: {
    name: "Diffusers",
    desc: "Standard Python library for image and video diffusion pipelines.",
  },
  "faster-whisper": {
    name: "faster-whisper",
    desc: "Lightweight engine built specifically for fast speech transcription.",
  },
  "sentence-transformers": {
    name: "Sentence Transformers",
    desc: "Standard Python toolkit for text search and embedding models.",
  },
  "bitnet.cpp": {
    name: "bitnet.cpp",
    desc: "Official 1.58-bit ternary CPU inference engine using fast lookup-table kernels (TL1 / I2_S / TL2).",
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

function renderPreventOrphanHeadline(headline: string): ReactNode {
  // Keep compact parenthesized tags like `(x86-64)`, `(ARM64)`, `(24 GiB)` intact so
  // browsers never split inside a badge/spec token across lines.
  const parts = headline.split(/(\([^)]{1,22}\))/g);
  return parts.map((part, idx) =>
    part.startsWith("(") && part.endsWith(")") ? (
      <span key={idx} className="inline-block whitespace-nowrap">
        {part}
      </span>
    ) : (
      <span key={idx}>{part}</span>
    )
  );
}

const BANDWIDTH_CHIP_CLASS = "whitespace-nowrap";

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
  const [osFamily, setOsFamily] = useState<ClientOsFamily>(
    checkInput?.osFamily ??
      inferOsFromPresetId(checkInput?.devicePresetId)
  );
  const [presetId, setPresetId] = useState<string>(
    checkInput?.devicePresetId ?? ""
  );

  // Cascading OS -> Hardware filter so impossible combos (e.g. Android + NVIDIA T4) cannot appear
  const platformPresets = useMemo(() => {
    if (!pickedPlatform) return [];
    const effectiveFilterOs: ClientOsFamily =
      osFamily !== "unknown" ? osFamily : "unknown";
    if (
      effectiveFilterOs === "android" ||
      effectiveFilterOs === "ios" ||
      effectiveFilterOs === "macos"
    ) {
      return getCanonicalPresetsForOs(effectiveFilterOs);
    }
    return getCanonicalPresetsForOs(effectiveFilterOs, pickedPlatform);
  }, [pickedPlatform, osFamily]);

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
  const [kvPrecision, setKvPrecision] = useState<KvCachePrecision>(
    checkInput?.kvPrecision ?? "fp16"
  );
  const [copiedShareLink, setCopiedShareLink] = useState<boolean>(false);
  const [backend, setBackend] = useState<InferenceBackendId>(
    checkInput?.backend ?? "llama.cpp"
  );
  const [selectedVariantId, setSelectedVariantId] = useState<string>(
    checkInput?.variantId ?? ""
  );
  const [unlockWiredLimit, setUnlockWiredLimit] = useState<boolean>(
    checkInput?.unlockWiredLimit ?? false
  );
  const [reserveMode, setReserveMode] = useState<ReserveMode>(
    checkInput?.reserveMode ?? activePreset?.defaultEnvironment ?? "desktop"
  );
  const [offloadLookupTables, setOffloadLookupTables] = useState<boolean>(
    Boolean(checkInput?.offloadLookupTables)
  );
  const [copiedVerifyCmd, setCopiedVerifyCmd] = useState<boolean>(false);
  const [batchSize, setBatchSize] = useState<number>(
    checkInput?.batchSize ?? 1
  );
  const [copiedRunCmd, setCopiedRunCmd] = useState<boolean>(false);
  const [copiedBadge, setCopiedBadge] = useState<boolean>(false);
  const [detectedRendererBanner, setDetectedRendererBanner] = useState<
    string | null
  >(null);
  const [detectedIsMobile, setDetectedIsMobile] = useState<boolean>(false);
  const [highlightMemoryPicker, setHighlightMemoryPicker] =
    useState<boolean>(false);
  const [isScanningDevice, setIsScanningDevice] = useState<boolean>(false);
  const [copiedSysctl, setCopiedSysctl] = useState<boolean>(false);
  const [copiedStorageEnv, setCopiedStorageEnv] = useState<boolean>(false);
  const [showAllVariants, setShowAllVariants] = useState<boolean>(false);
  const sectionRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (checkInput?.osFamily || osFamily !== "unknown") return;
    if (typeof navigator === "undefined") return;
    const detected = detectClientOsFromNavigator(
      navigator.userAgent || "",
      navigator.platform || "",
      "",
      navigator.maxTouchPoints ?? 0
    );
    if (detected !== "unknown") {
      setOsFamily(detected);
      if (detected === "ios" || detected === "android") {
        setDetectedIsMobile(true);
      }
    }
  }, [checkInput?.osFamily, osFamily]);

  const resolvedBackends = useMemo(
    () =>
      activePreset
        ? resolveCompatibleBackends(meta, workloadFamily, activePreset)
        : null,
    [meta, workloadFamily, activePreset]
  );

  const effectiveOsForValidation: ClientOsFamily = activePreset?.isCloud
    ? "linux"
    : activePreset && activePreset.supportedOs.length === 1
      ? activePreset.supportedOs[0]!
      : inferOsFromPresetId(activePreset?.id, osFamily);

  const osBackendEvaluation = useMemo(
    () =>
      activePreset
        ? evaluateBackendsForOsAndPreset(
            effectiveOsForValidation,
            activePreset,
            resolvedBackends?.compatible ?? activePreset.supportedBackends
          )
        : null,
    [activePreset, effectiveOsForValidation, resolvedBackends]
  );

  // Keep selected backend strictly within the cascading OS × device × model compatible set
  useEffect(() => {
    if (!osBackendEvaluation || osBackendEvaluation.enabledBackends.length === 0) {
      return;
    }
    if (!osBackendEvaluation.enabledBackends.includes(backend)) {
      setBackend(osBackendEvaluation.recommendedDefault);
      setSelectedVariantId("");
    }
  }, [osBackendEvaluation, backend]);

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

  // Sync external hardware profile hydration (URL params or localStorage) into wizard state
  useEffect(() => {
    if (!checkInput) return;
    setPickedPlatform(checkInput.platformId);
    setPresetId(checkInput.devicePresetId);
    setInstalledGiB(checkInput.installedMemoryGiB);
    if (checkInput.backend) setBackend(checkInput.backend);
    if (checkInput.contextTokens) setContextTokens(checkInput.contextTokens);
    setKvPrecision(checkInput.kvPrecision ?? "fp16");
    if (checkInput.pcSystemRamGiB) setPcSystemRamGiB(checkInput.pcSystemRamGiB);
    if (checkInput.gpuCount) setGpuCount(checkInput.gpuCount);
    setUnlockWiredLimit(Boolean(checkInput.unlockWiredLimit));
    const hydratedPreset = findDevicePreset(checkInput.devicePresetId);
    setReserveMode(
      checkInput.reserveMode ?? hydratedPreset?.defaultEnvironment ?? "desktop"
    );
    setOffloadLookupTables(Boolean(checkInput.offloadLookupTables));
    setSelectedVariantId(checkInput.variantId ?? "");
    setUseCustomInstalled(false);
    setCustomInstalled("");
    if (compatibility && stage === "pick-system") {
      setStage("results");
    }
  }, [checkInput, compatibility, stage]);

  // Reset manual variant override whenever switching to a different model
  useEffect(() => {
    setSelectedVariantId(checkInput?.variantId ?? "");
    setShowAllVariants(false);
  }, [meta.repoId, checkInput?.variantId]);

  const handleChoosePlatform = (id: HardwareTierId) => {
    setPickedPlatform(id);
    setSelectedVariantId("");
    setDetectedRendererBanner(null);
    setDetectedIsMobile(false);
    setHighlightMemoryPicker(false);

    // Align OS cleanly when switching hardware architecture categories
    let nextOs: ClientOsFamily = osFamily;
    if (id === "apple-silicon") {
      nextOs = "macos";
    } else if (id === "workstation-cloud") {
      nextOs = "linux";
    } else if (
      nextOs === "android" ||
      nextOs === "ios" ||
      nextOs === "macos"
    ) {
      nextOs = "windows";
    }
    setOsFamily(nextOs);

    const presets = getCanonicalPresetsForOs(nextOs, id);
    const first = presets[0] ?? getPresetsForPlatform(id)[0];
    if (first) {
      setPresetId(first.id);
      setInstalledGiB(first.defaultMemoryGiB);
      setReserveMode(first.defaultEnvironment);
      const modelCompat = resolveCompatibleBackends(meta, workloadFamily, first);
      const osBackends = evaluateBackendsForOsAndPreset(
        nextOs,
        first,
        modelCompat.compatible
      );
      setBackend(osBackends.recommendedDefault);
      setUseCustomInstalled(false);
      setCustomInstalled("");
      setGpuCount(1);
    }

    // Advance immediately on selection without requiring a second button click
    navigateStage("ask-details", true);
  };

  const handleSelectOs = (nextOs: ClientOsFamily) => {
    if (activePreset?.isCloud) return; // Cloud VM locks target OS to Linux (Cloud)
    setOsFamily(nextOs);
    setDetectedIsMobile(nextOs === "ios" || nextOs === "android");
    setSelectedVariantId("");

    const validPresets = getCanonicalPresetsForOs(
      nextOs,
      nextOs === "android" || nextOs === "ios" || nextOs === "macos"
        ? undefined
        : pickedPlatform ?? undefined
    );
    const keepCurrent =
      activePreset && validPresets.some((p) => p.id === activePreset.id);
    const targetPreset = keepCurrent ? activePreset : validPresets[0];

    if (targetPreset) {
      setPickedPlatform(targetPreset.platformId);
      setPresetId(targetPreset.id);
      if (!keepCurrent) {
        setInstalledGiB(targetPreset.defaultMemoryGiB);
        setReserveMode(targetPreset.defaultEnvironment);
        setUseCustomInstalled(false);
        setCustomInstalled("");
        if (!targetPreset.supportsMultiGpu) setGpuCount(1);
      }
      const modelCompat = resolveCompatibleBackends(
        meta,
        workloadFamily,
        targetPreset
      );
      const osBackends = evaluateBackendsForOsAndPreset(
        nextOs,
        targetPreset,
        modelCompat.compatible
      );
      setBackend(osBackends.recommendedDefault);
    }
  };

  const handleTestDetectedPhone = () => {
    const isIos = osFamily === "ios";
    const targetPlatform: HardwareTierId = isIos ? "apple-silicon" : "standard-pc";
    const targetPresetId = isIos ? "ios-iphone-pro" : "android-flagship";
    const preset = findDevicePreset(targetPresetId);
    setPickedPlatform(targetPlatform);
    setOsFamily(isIos ? "ios" : "android");
    setDetectedIsMobile(true);
    setSelectedVariantId("");
    setDetectedRendererBanner(null);
    if (preset) {
      setPresetId(preset.id);
      setInstalledGiB(preset.defaultMemoryGiB);
      setReserveMode(preset.defaultEnvironment);
      setBackend("llama.cpp");
      setUseCustomInstalled(false);
      setCustomInstalled("");
      setGpuCount(1);
    }
    navigateStage("ask-details", true);
  };

  const handleAutoDetectDevice = async () => {
    setIsScanningDevice(true);
    try {
      const [hint] = await Promise.all([
        detectLocalHardwareInBrowserAsync(),
        new Promise<void>((resolve) => window.setTimeout(resolve, 350)),
      ]);
      if (!hint) {
        setDetectedRendererBanner(
          "Your browser masked device/GPU metadata for privacy. Select your machine category and RAM below."
        );
        return;
      }

      setPickedPlatform(hint.platformId);
      setSelectedVariantId("");
      if (hint.osFamily !== "unknown") {
        setOsFamily(hint.osFamily);
      }
      const matchedPreset =
        findDevicePreset(hint.suggestedPresetId) ??
        getPresetsForPlatform(hint.platformId)[0];

      if (matchedPreset) {
        setPresetId(matchedPreset.id);
        setInstalledGiB(matchedPreset.defaultMemoryGiB);
        setReserveMode(matchedPreset.defaultEnvironment);
        setBackend(
          resolveCompatibleBackends(meta, workloadFamily, matchedPreset).defaultBackend
        );
        setUseCustomInstalled(false);
        setCustomInstalled("");
        setGpuCount(1);
      }

      setDetectedIsMobile(hint.isMobileDevice);
      const osLabel = getOsPlatformInfo(hint.osFamily).label;
      const threadNote = hint.cpuThreads ? `${hint.cpuThreads} threads` : null;
      setDetectedRendererBanner(
        formatDetectionBanner(
          [hint.architectureLabel, osLabel, threadNote],
          "confirm your exact device RAM below (browsers hide RAM above 8 GB for privacy)"
        )
      );
      setHighlightMemoryPicker(true);
      navigateStage("ask-details", true);
    } finally {
      setIsScanningDevice(false);
    }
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
      setBackend(
        resolveCompatibleBackends(meta, workloadFamily, laptopDefault).defaultBackend
      );
      setUseCustomInstalled(false);
      setCustomInstalled("");
      setGpuCount(1);
    }
  };

  const handleChoosePreset = (id: string) => {
    setPresetId(id);
    setSelectedVariantId("");
    const found =
      platformPresets.find((p) => p.id === id) ?? findDevicePreset(id);
    if (found) {
      setPickedPlatform(found.platformId);
      setInstalledGiB(found.defaultMemoryGiB);
      setReserveMode(found.defaultEnvironment);
      setUseCustomInstalled(false);
      setCustomInstalled("");
      if (!found.supportsMultiGpu) setGpuCount(1);

      let nextOs: ClientOsFamily = osFamily;
      if (found.isCloud) {
        nextOs = "linux";
      } else if (found.supportedOs.length === 1) {
        nextOs = found.supportedOs[0]!;
      } else if (
        nextOs === "unknown" ||
        !found.supportedOs.includes(nextOs)
      ) {
        nextOs = found.supportedOs[0] ?? "linux";
      }
      setOsFamily(nextOs);
      setDetectedIsMobile(nextOs === "ios" || nextOs === "android");

      const modelCompat = resolveCompatibleBackends(meta, workloadFamily, found);
      const osBackends = evaluateBackendsForOsAndPreset(
        nextOs,
        found,
        modelCompat.compatible
      );
      setBackend(osBackends.recommendedDefault);
    }
  };

  const effectiveInstalledForValidation = useMemo(() => {
    if (!useCustomInstalled) return installedGiB;
    if (!/^\d+$/.test(customInstalled.trim())) return null;
    const parsed = Number.parseInt(customInstalled.trim(), 10);
    return Number.isInteger(parsed) ? parsed : null;
  }, [useCustomInstalled, customInstalled, installedGiB]);

  const isVramPreset = activePreset?.memoryKind === "GPU VRAM";
  const minCustomGiB = isVramPreset ? 4 : 2;
  const maxCustomGiB = 2048;

  const customInstalledError = useMemo(() => {
    if (!useCustomInstalled) return null;
    if (
      effectiveInstalledForValidation === null ||
      effectiveInstalledForValidation < minCustomGiB ||
      effectiveInstalledForValidation > maxCustomGiB
    ) {
      return `Enter a whole number between ${minCustomGiB} and ${maxCustomGiB} GiB`;
    }
    return null;
  }, [useCustomInstalled, effectiveInstalledForValidation, minCustomGiB]);

  const availableMemoryError = useMemo(() => {
    const trimmed = measuredAvailableInput.trim();
    if (trimmed.length === 0) return null;
    if (!/^\d+(\.\d)?$/.test(trimmed)) {
      return "Enter a valid number (up to 1 decimal place, e.g. 11.5)";
    }
    const parsed = Number.parseFloat(trimmed);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      return "Currently available memory must be greater than 0 GiB.";
    }
    const installedLimit = effectiveInstalledForValidation ?? installedGiB;
    if (parsed > installedLimit) {
      return `Available RAM cannot exceed installed ${activePreset?.memoryKind ?? "System RAM"} (${installedLimit} GiB).`;
    }
    return null;
  }, [
    measuredAvailableInput,
    effectiveInstalledForValidation,
    installedGiB,
    activePreset?.memoryKind,
  ]);

  const isNonStandardCustomInstalled =
    useCustomInstalled &&
    !customInstalledError &&
    effectiveInstalledForValidation !== null &&
    !(activePreset?.memoryOptionsGiB ?? []).includes(
      effectiveInstalledForValidation
    );

  const hasStep2ValidationError = Boolean(
    customInstalledError || availableMemoryError
  );

  const handleRunCheck = (
    overrideVariantId?: string,
    overrideUnlockWired?: boolean,
    overrides?: {
      readonly backend?: InferenceBackendId;
      readonly contextTokens?: number;
      readonly kvPrecision?: KvCachePrecision;
      readonly batchSize?: number;
      readonly reserveMode?: ReserveMode;
      readonly offloadLookupTables?: boolean;
      readonly skipScroll?: boolean;
    }
  ) => {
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

    const effectiveUnlock =
      overrideUnlockWired !== undefined
        ? overrideUnlockWired
        : unlockWiredLimit;

    const effectiveBackend = overrides?.backend ?? backend;
    const effectiveCtx = overrides?.contextTokens ?? contextTokens;
    const effectiveKvPrecision = overrides?.kvPrecision ?? kvPrecision;
    const effectiveBatchSize = overrides?.batchSize ?? batchSize;
    const effectiveReserveMode =
      overrides?.reserveMode ?? reserveMode ?? activePreset.defaultEnvironment;
    const effectiveOffloadLookupTables =
      overrides?.offloadLookupTables ?? offloadLookupTables;

    onApplyInput({
      platformId: pickedPlatform,
      devicePresetId: activePreset.id,
      installedMemoryGiB: effectiveInstalled,
      measuredAvailableGiB,
      pcSystemRamGiB:
        pickedPlatform === "gaming-gpu" &&
          activePreset.memoryKind !== "Unified Memory"
          ? pcSystemRamGiB
          : null,
      gpuCount: activePreset.supportsMultiGpu ? gpuCount : 1,
      contextTokens: effectiveCtx,
      kvPrecision: effectiveKvPrecision,
      batchSize: effectiveBatchSize,
      backend: effectiveBackend,
      variantId: nextVariantId,
      unlockWiredLimit: effectiveUnlock,
      reserveMode: effectiveReserveMode,
      offloadLookupTables: effectiveOffloadLookupTables,
      osFamily: inferOsFromPresetId(activePreset.id, osFamily),
    });

    if (overrides?.skipScroll) {
      if (stage !== "results") {
        setStage("results");
        syncStageHistory("results", false);
      }
    } else {
      navigateStage("results", stage !== "results");
    }
  };

  const handleReset = () => {
    onClearInput();
    navigateStage("pick-system", true);
  };

  return (
    <section
      ref={sectionRef}
      aria-label="System compatibility checker"
      className="scroll-mt-6 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5 sm:p-7"
    >
      {/* STAGE 1: Architecture Selection + Honest Mobile Routing */}
      {stage === "pick-system" && (() => {
        const phonePlausible =
          workloadFamily === "llm" &&
          meta.totalParameters !== null &&
          meta.totalParameters <= 14_500_000_000;
        const phoneSmall =
          meta.totalParameters !== null && meta.totalParameters <= 4_500_000_000;
        const mobileLabel = osFamily === "ios" ? "iPhone / iPad" : "Android";
        return (
        <div className="space-y-6">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div>
              <p className="font-tech text-[11px] font-medium uppercase tracking-[0.12em] text-[var(--accent-text)]">
                01 · Device Compatibility
              </p>
              <h3 className="mt-1.5 text-xl font-semibold tracking-tight text-[var(--text-primary)] sm:text-2xl">
                Which machine do you want to run this on?
              </h3>
              <p className="mt-1 text-sm text-[var(--text-secondary)]">
                Pick a phone, computer, GPU, or server to check memory fit, speed, and software needed.
              </p>
            </div>

            {!(detectedIsMobile && !phonePlausible) && (
              <button
                type="button"
                disabled={isScanningDevice}
                onClick={() => void handleAutoDetectDevice()}
                className="font-tech inline-flex w-fit shrink-0 items-center gap-2 rounded-sm border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3.5 py-2 text-xs font-medium text-[var(--accent-text)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--accent-ink)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] disabled:opacity-60"
              >
                <ScanLine className={`h-3.5 w-3.5 ${isScanningDevice ? "animate-pulse" : ""}`} aria-hidden="true" />
                <span>{isScanningDevice ? "Detecting..." : "Detect this device"}</span>
              </button>
            )}
          </div>

          {detectedIsMobile && (
            <div className="flex flex-col justify-between gap-3 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 sm:flex-row sm:items-center">
              <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                <span className="font-semibold text-[var(--text-primary)]">
                  Browsing on {mobileLabel}:{" "}
                </span>
                {phoneSmall
                  ? "This compact model fits well inside phone apps (PocketPal AI / Google AI Edge Gallery), or you can check a PC / Mac below."
                  : phonePlausible
                    ? "7B–14B models need a high-RAM 12–24 GB flagship/gaming phone (with ~50% OS reserve), or pick a PC / Mac below."
                    : `${meta.modelName} is too heavy for phones—pick the PC, Mac, or cloud GPU you plan to use below, or check online options further down.`}
              </p>
              {phonePlausible && (
                <button
                  type="button"
                  onClick={handleTestDetectedPhone}
                  className="font-tech inline-flex w-fit shrink-0 items-center gap-1.5 rounded-sm bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
                >
                  <span>Check on {mobileLabel}</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          )}

          {detectedRendererBanner && (
            <p className="font-tech border-l-2 border-[var(--accent)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs text-[var(--text-secondary)]">
              {detectedRendererBanner}
            </p>
          )}

          {/* Collapsed 1px Hairline Hardware Component Bento Grid */}
          <div
            role="radiogroup"
            aria-label="Choose system category"
            className="grid grid-cols-1 gap-px overflow-hidden rounded-sm border border-[var(--border-subtle)] bg-[var(--border-subtle)] sm:grid-cols-2 lg:grid-cols-4"
          >
            {SYSTEM_TYPES.map((sys) => {
              const isSelected = pickedPlatform === sys.id;
              const CategoryIcon = sys.Icon;
              return (
                <button
                  key={sys.id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  onClick={() => handleChoosePlatform(sys.id)}
                  className={`group flex flex-col justify-between p-5 text-left transition-colors focus:z-10 focus:outline-none focus:ring-1 focus:ring-inset focus:ring-[var(--accent)] ${isSelected
                    ? "bg-[var(--bg-surface)] text-[var(--text-primary)]"
                    : "bg-[var(--bg-card)] text-[var(--text-primary)] hover:bg-[var(--bg-surface)]"
                    }`}
                >
                  <div className="flex h-24 w-full items-center justify-center py-2">
                    <CategoryIcon
                      className={`h-14 w-14 transition-all duration-200 group-hover:scale-[1.05] ${isSelected
                        ? "text-[var(--accent-text)]"
                        : "text-[var(--text-secondary)] group-hover:text-[var(--accent-text)]"
                        }`}
                    />
                  </div>
                  <div className="mt-4 border-t border-[var(--border-subtle)] pt-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[15px] font-semibold tracking-tight text-[var(--text-primary)]">
                        {sys.title}
                      </p>
                      <ArrowRight
                        className={`h-3.5 w-3.5 shrink-0 transition-transform group-hover:translate-x-0.5 ${isSelected
                          ? "text-[var(--accent-text)]"
                          : "text-[var(--text-muted)] group-hover:text-[var(--accent-text)]"
                          }`}
                        aria-hidden="true"
                      />
                    </div>
                    <p className="font-tech mt-1 text-[11px] text-[var(--text-muted)]">
                      {sys.specChain}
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
                className="inline-flex w-full items-center justify-center gap-2 rounded-sm bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] sm:w-auto"
              >
                <span>Configure selected hardware</span>
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          )}
        </div>
        );
      })()}

      {/* STAGE 2: Real Hardware Selection & System-Specific Fields */}
      {stage === "ask-details" && pickedPlatform && activePreset && (
        <div className="space-y-6">
          <div className="flex flex-col gap-2 border-b border-[var(--border-subtle)] pb-5 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-tech text-[11px] font-medium uppercase tracking-[0.12em] text-[var(--accent-text)]">
                02 · Hardware Specifications
              </p>
              <h3 className="mt-1.5 text-xl font-semibold tracking-tight text-[var(--text-primary)]">
                Select your exact hardware
              </h3>
            </div>
            <button
              type="button"
              onClick={() => navigateStage("pick-system", true)}
              className="font-tech w-fit shrink-0 whitespace-nowrap rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
            >
              ← Architecture
            </button>
          </div>

          {detectedRendererBanner && (
            <div className="flex items-center justify-between gap-3 rounded-md bg-[var(--accent-soft)] px-3.5 py-2 text-xs text-[var(--accent-text)]">
              <p className="font-tech flex items-center gap-2 font-medium">
                <ScanLine className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{detectedRendererBanner}</span>
              </p>
              <button
                type="button"
                onClick={() => {
                  setDetectedRendererBanner(null);
                  setHighlightMemoryPicker(false);
                }}
                aria-label="Dismiss detection banner"
                className="shrink-0 opacity-75 transition-opacity hover:opacity-100"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {/* Helpful 1-click rescue banner (hidden for mobile GPUs where desktop GPU upsells are irrelevant) */}
          {pickedPlatform === "standard-pc" && (
            detectedIsMobile ? (
              <div className="rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-xs text-[var(--text-secondary)]">
                Testing a different machine? Select target desktop hardware below.
              </div>
            ) : (
              <div className="flex flex-col justify-between gap-3 rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 sm:flex-row sm:items-center">
                <p className="text-xs text-[var(--text-secondary)]">
                  Does this machine also have a dedicated{" "}
                  <span className="font-semibold text-[var(--text-primary)]">
                    NVIDIA RTX
                  </span>
                  ,{" "}
                  <span className="font-semibold text-[var(--text-primary)]">
                    AMD Radeon
                  </span>
                  , or{" "}
                  <span className="font-semibold text-[var(--text-primary)]">
                    Strix Halo
                  </span>{" "}
                  GPU?
                </p>
                <button
                  type="button"
                  onClick={handleSwitchCpuToDedicatedGpu}
                  className="font-tech inline-flex w-fit shrink-0 items-center gap-1.5 rounded-sm bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
                >
                  <span>Use GPU + RAM</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            )
          )}

          {/* Operating System Override (Cascades into Hardware Tiers, Memory Labels & Backends) */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="font-tech block text-[11px] font-medium uppercase tracking-[0.1em] text-[var(--text-muted)]">
                {activePreset.isCloud
                  ? "Target Operating System (Cloud VM)"
                  : "Operating System (Filters Hardware & Backends)"}
              </label>
              <span className="font-tech text-[11px] text-[var(--text-secondary)]">
                {activePreset.isCloud
                  ? "Linux (Cloud)"
                  : getOsPlatformInfo(effectiveOsForValidation).label}
              </span>
            </div>
            {activePreset.isCloud ? (
              <div className="flex flex-wrap items-center gap-2 rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-xs">
                <span className="font-tech rounded-xs border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent-text)]">
                  Linux (Cloud)
                </span>
                <span className="text-[var(--text-secondary)]">
                  Cloud VM runs Linux regardless of your local device.
                </span>
              </div>
            ) : (
              <div
                role="group"
                aria-label="Select operating system"
                className="flex flex-wrap gap-1.5"
              >
                {CLIENT_OS_OPTIONS.map((opt) => {
                  const active = effectiveOsForValidation === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleSelectOs(opt.id)}
                      className={`font-tech whitespace-nowrap rounded-sm border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        active
                          ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {opt.shortLabel}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* 1. Concrete Real Hardware Preset (Dynamic 6-Col Hairline Bento Grid — Zero Orphan Cells) */}
          <div className="space-y-2.5">
            <label className="font-tech block text-[11px] font-medium uppercase tracking-[0.1em] text-[var(--text-muted)]">
              Hardware Tier &amp; Bus Profile
            </label>
            <div className="grid grid-cols-1 gap-px overflow-hidden rounded-sm border border-[var(--border-subtle)] bg-[var(--border-subtle)] sm:grid-cols-6">
              {platformPresets.map((preset, idx) => {
                const active = preset.id === activePreset.id;
                const PresetIcon = getPresetIconComponent(preset);
                const spanClasses = getPresetBentoSpan(
                  idx,
                  platformPresets.length
                );
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleChoosePreset(preset.id)}
                    className={`${spanClasses} group flex flex-col justify-between p-3.5 text-left transition-colors ${
                      active
                        ? "bg-[var(--bg-surface)] ring-1 ring-inset ring-[var(--accent-border)]"
                        : "bg-[var(--bg-card)] hover:bg-[var(--bg-surface)]"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
                        <div className="flex min-w-0 flex-1 items-start gap-2">
                          <PresetIcon
                            className={`mt-0.5 h-4 w-4 shrink-0 transition-colors ${active
                              ? "text-[var(--accent-text)]"
                              : "text-[var(--text-muted)] group-hover:text-[var(--text-primary)]"
                              }`}
                          />
                          <p
                            className={`break-words text-sm font-semibold leading-snug ${active
                              ? "text-[var(--accent-text)]"
                              : "text-[var(--text-primary)]"
                              }`}
                          >
                            {preset.name}
                          </p>
                        </div>
                        {preset.bandwidthGBpsMin !== null &&
                          preset.bandwidthGBpsMax !== null && (
                            <span className="font-tech tabular-nums shrink-0 whitespace-nowrap text-[11px] text-[var(--text-muted)]">
                              {preset.bandwidthGBpsMin === preset.bandwidthGBpsMax
                                ? `${preset.bandwidthGBpsMax.toLocaleString("en-US")}\u00A0GB/s`
                                : `${preset.bandwidthGBpsMin.toLocaleString("en-US")}–${preset.bandwidthGBpsMax.toLocaleString("en-US")}\u00A0GB/s`}
                            </span>
                          )}
                      </div>
                      <p className="mt-1 pl-6 text-xs text-[var(--text-secondary)]">
                        {preset.detail}
                      </p>
                    </div>
                    {preset.formFactorTag && (
                      <p className="font-tech mt-2.5 pl-6 text-[10px] text-[var(--text-muted)]">
                        {preset.formFactorTag}
                      </p>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Installed Memory (GiB) + Optional Measured Available Memory */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <div
              className={`space-y-2.5 transition-all duration-200 ${
                highlightMemoryPicker
                  ? "rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] p-3.5"
                  : ""
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <RamModuleIcon className="h-4 w-4 shrink-0 text-[var(--accent-text)]" />
                  <label className="block text-sm font-semibold text-[var(--text-primary)]">
                    {getMemoryInputLabels(activePreset.memoryKindCode).installedLabel}
                  </label>
                  <InfoTooltip label={getMemoryInputLabels(activePreset.memoryKindCode).installedLabel}>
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
                {highlightMemoryPicker && (
                  <span className="font-tech text-[10px] font-semibold uppercase tracking-wider text-[var(--accent-text)]">
                    Select your memory
                  </span>
                )}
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
                        setHighlightMemoryPicker(false);
                      }}
                      className={`rounded-lg border px-4 py-1.5 text-sm font-semibold tabular-nums transition-colors ${active
                        ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
                        }`}
                    >
                      {gib} GiB
                    </button>
                  );
                })}
                <div
                  className={`inline-flex items-center gap-1.5 rounded-lg border bg-[var(--bg-surface)] px-3 py-1.5 focus-within:bg-[var(--bg-card)] ${
                    customInstalledError
                      ? "border-[#ff6b6b]"
                      : "border-[var(--border-subtle)] focus-within:border-[var(--accent-border)]"
                  }`}
                >
                  <input
                    type="number"
                    min={minCustomGiB}
                    max={maxCustomGiB}
                    step={1}
                    inputMode="numeric"
                    placeholder="Custom"
                    aria-label={`Custom installed ${activePreset.memoryKind} in GiB`}
                    value={customInstalled}
                    onKeyDown={(e) => {
                      if (["e", "E", "+", "-", "."].includes(e.key)) {
                        e.preventDefault();
                      }
                    }}
                    onChange={(e) => {
                      const cleaned = e.target.value
                        .replace(/\D/g, "")
                        .replace(/^0+/, "");
                      setCustomInstalled(cleaned);
                      setUseCustomInstalled(cleaned.length > 0);
                      setHighlightMemoryPicker(false);
                    }}
                    className="w-16 bg-transparent text-sm font-semibold tabular-nums text-[var(--text-primary)] placeholder:font-normal placeholder:text-[var(--text-muted)] focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                  />
                  <span className="text-xs font-semibold text-[var(--text-secondary)]">
                    GiB
                  </span>
                </div>
              </div>
              {customInstalledError && (
                <p role="alert" className="text-xs font-medium text-[#ff6b6b]">
                  {customInstalledError}
                </p>
              )}
              {isNonStandardCustomInstalled && (
                <p className="text-xs text-[var(--text-muted)]">
                  Custom memory cap (e.g., VM, container, or usable RAM).
                </p>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex items-center gap-1.5">
                <label
                  htmlFor="measured-available-memory"
                  className="block text-sm font-semibold text-[var(--text-primary)]"
                >
                  {getMemoryInputLabels(activePreset.memoryKindCode).availableLabel}
                </label>
                <InfoTooltip
                  label={getMemoryInputLabels(activePreset.memoryKindCode).availableLabel}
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
                  min={0.5}
                  max={effectiveInstalledForValidation ?? installedGiB}
                  step="0.1"
                  inputMode="decimal"
                  placeholder="Leave blank for a safe estimate"
                  value={measuredAvailableInput}
                  onKeyDown={(e) => {
                    if (["e", "E", "+", "-"].includes(e.key)) {
                      e.preventDefault();
                    }
                  }}
                  onChange={(e) => setMeasuredAvailableInput(e.target.value)}
                  className={`w-full rounded-lg border bg-[var(--bg-surface)] px-3.5 py-2 text-sm font-medium tabular-nums text-[var(--text-primary)] placeholder:font-normal placeholder:text-[var(--text-muted)] focus:bg-[var(--bg-card)] focus:outline-none ${
                    availableMemoryError
                      ? "border-[#ff6b6b]"
                      : "border-[var(--border-subtle)] focus:border-[var(--accent-border)]"
                  }`}
                />
                <span className="shrink-0 text-xs font-semibold text-[var(--text-secondary)]">
                  GiB
                </span>
              </div>
              {availableMemoryError ? (
                <p role="alert" className="text-xs font-medium text-[#ff6b6b]">
                  {availableMemoryError}
                </p>
              ) : (
                <p className="text-xs font-medium text-[var(--text-muted)]">
                  Not sure? Leave this empty and we&apos;ll make a safe estimate
                  for you.
                </p>
              )}
            </div>
          </div>

          {/* 3. Conditional System-Specific & Inference Options */}
          <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {/* Discrete GPU Only (Exclude Unified Memory APUs): PC System RAM for offloading */}
            {pickedPlatform === "gaming-gpu" &&
              activePreset.memoryKind !== "Unified Memory" && (
                <div className="space-y-2">
                  <label className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
                    <RamModuleIcon className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                    <span>PC System RAM (for GPU+RAM sharing)</span>
                  </label>
                  <div className="flex flex-wrap gap-1.5">
                    {[8, 16, 24, 32, 64, 128].map((ram) => (
                      <button
                        key={ram}
                        type="button"
                        onClick={() => setPcSystemRamGiB(ram)}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-semibold tabular-nums transition-colors ${pcSystemRamGiB === ram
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
                <label className="flex items-center gap-1.5 text-sm font-semibold text-[var(--text-primary)]">
                  <GraphicsCardIcon className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                  <span>Number of GPUs</span>
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {[1, 2, 4, 8].map((count) => (
                    <button
                      key={count}
                      type="button"
                      onClick={() => setGpuCount(count)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-semibold tabular-nums transition-colors ${gpuCount === count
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

            {/* Inference Backend (filtered upfront to model × device compatible runtimes) */}
            <div className="space-y-2">
              <div className="flex items-center gap-1.5">
                <label className="block text-sm font-semibold text-[var(--text-primary)]">
                  Inference backend
                </label>
                <InfoTooltip label="Inference backend">
                  <div className="space-y-2">
                    <p>
                      Only runtimes compatible with both{" "}
                      <span className="font-bold text-[var(--text-primary)]">
                        {meta.modelName}
                      </span>{" "}
                      and your selected hardware are shown:
                    </p>
                    <ul className="space-y-1.5 text-[var(--text-secondary)]">
                      {(resolvedBackends?.compatible ?? activePreset.supportedBackends).map(
                        (b) => {
                          const info = BACKEND_PLAIN_GUIDE[b];
                          return (
                            <li key={b}>
                              <span className="font-bold text-[var(--text-primary)]">
                                {info.name}:
                              </span>{" "}
                              {info.desc}
                            </li>
                          );
                        }
                      )}
                    </ul>
                    {resolvedBackends &&
                      resolvedBackends.excludedDeviceBackends.length > 0 && (
                        <p className="border-t border-[var(--border-subtle)] pt-2 text-[11px] text-[var(--text-muted)]">
                          Hidden ({resolvedBackends.excludedDeviceBackends.map((e) => e.backend).join(", ")}): not supported by this model&apos;s architecture or weight format.
                        </p>
                      )}
                  </div>
                </InfoTooltip>
              </div>
              {resolvedBackends?.noSupportedBackendOnDevice ? (() => {
                const modelBackends = new Set(
                  meta.variants.flatMap((v) => v.supportedBackends)
                );
                const isMlxOnly =
                  modelBackends.size > 0 &&
                  Array.from(modelBackends).every((b) => b === "mlx");
                const isGpuOnly =
                  modelBackends.size > 0 &&
                  Array.from(modelBackends).every((b) =>
                    ["vllm", "sglang", "tensorrt-llm", "diffusers"].includes(b)
                  );
                const advice = isMlxOnly
                  ? "This checkpoint requires Apple Silicon (MLX). Go back to Step 01 and choose Apple Silicon."
                  : isGpuOnly
                    ? "Go back to Step 01 and choose Gaming / Creator GPU or Workstation / Cloud GPU."
                    : "Go back to Step 01 and choose Apple Silicon, Gaming / Creator GPU, or Workstation / Cloud GPU.";

                return (
                  <p className="rounded-lg border border-[#f5b72a]/40 bg-[#f5b72a]/10 px-3 py-2 text-xs text-[#f5b72a]">
                    {activePreset.name} does not support any runtime compatible with{" "}
                    {meta.modelName} ({meta.nativeWeightFormat ?? "published format"}). {advice}
                  </p>
                );
              })() : (
                <>
                  <div className="flex flex-wrap gap-1.5">
                    {(osBackendEvaluation?.options ?? []).map((opt) => (
                      <button
                        key={opt.backend}
                        type="button"
                        disabled={!opt.enabled}
                        title={opt.tooltip}
                        onClick={() => {
                          if (!opt.enabled) return;
                          setBackend(opt.backend);
                          setSelectedVariantId("");
                        }}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                          !opt.enabled
                            ? "cursor-not-allowed border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] opacity-50"
                            : backend === opt.backend
                              ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                              : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        {opt.displayLabel}
                      </button>
                    ))}
                  </div>
                  {(() => {
                    const step2Guardrail = getBackendGuardrailWarning(
                      resolveDeviceClass(pickedPlatform, activePreset),
                      backend,
                      resolvedBackends?.compatible ?? activePreset.supportedBackends,
                      workloadFamily
                    );
                    if (!step2Guardrail) return null;
                    return (
                      <div
                        role="status"
                        className="flex flex-col items-start justify-between gap-2.5 rounded-lg border border-[#f5b72a]/45 bg-[#f5b72a]/10 px-3.5 py-2.5 text-xs text-[#f5b72a] sm:flex-row sm:items-center"
                      >
                        <p className="leading-relaxed">
                          {step2Guardrail.message}
                        </p>
                        <button
                          type="button"
                          onClick={() => {
                            setBackend(step2Guardrail.recommendedBackend);
                            setSelectedVariantId("");
                          }}
                          className="font-tech inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-xs border border-[#f5b72a]/50 bg-[var(--bg-card)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--accent-text)]"
                        >
                          <span>Switch to {step2Guardrail.recommendedBackend}</span>
                        </button>
                      </div>
                    );
                  })()}
                  {resolvedBackends &&
                    resolvedBackends.excludedDeviceBackends.length > 0 && (
                      <p className="text-[11px] text-[var(--text-muted)]">
                        Showing only backends compatible with {meta.modelName}
                        {meta.nativeWeightFormat ? ` (${meta.nativeWeightFormat})` : ""}.
                      </p>
                    )}
                </>
              )}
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
                      className={`rounded-lg border px-3 py-1.5 text-xs font-semibold tabular-nums transition-colors ${contextTokens === ctx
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

          {/* Optional Unified Wired-Memory Ceiling Override (macOS / Strix Halo) */}
          {!isMobilePresetId(activePreset.id) &&
            (pickedPlatform === "apple-silicon" ||
              activePreset.memoryKind === "Unified Memory") && (
              <details className="group rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3">
                <summary className="font-tech flex cursor-pointer list-none items-center justify-between text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
                  <span>▸ Advanced unified memory limit (optional)</span>
                  <span className="text-[11px] text-[var(--accent-text)]">
                    {unlockWiredLimit ? "Raised (~90%)" : "Default OS cap"}
                  </span>
                </summary>
                <div className="mt-3 space-y-2.5 border-t border-[var(--border-subtle)] pt-3 text-xs text-[var(--text-secondary)]">
                  <label className="flex cursor-pointer items-start gap-2.5">
                    <input
                      type="checkbox"
                      checked={unlockWiredLimit}
                      onChange={(e) => setUnlockWiredLimit(e.target.checked)}
                      className="mt-0.5 h-4 w-4 accent-[var(--accent)]"
                    />
                    <span>
                      <span className="font-semibold text-[var(--text-primary)]">
                        Evaluate with raised GPU wired-memory ceiling (~90% of
                        installed RAM)
                      </span>
                      <span className="mt-0.5 block text-[var(--text-muted)]">
                        {pickedPlatform === "apple-silicon"
                          ? "macOS reserves ~25% of Unified Memory by default. Power users can raise Metal's wired limit temporarily in Terminal."
                          : "Unified APUs default to conservative UMA/GTT splits unless raised in BIOS or kernel parameters."}
                      </span>
                    </span>
                  </label>
                </div>
              </details>
            )}

          <div className="pt-1">
            <button
              type="button"
              disabled={hasStep2ValidationError}
              onClick={() => {
                if (hasStep2ValidationError) return;
                handleRunCheck();
              }}
              className="inline-flex items-center justify-center gap-2 rounded-sm bg-[var(--accent)] px-6 py-2.5 text-sm font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <span>Run X-Ray compatibility check</span>
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {/* STAGE 3: Transparent, Technically Accurate Results */}
      {stage === "results" && compatibility && (
        <div aria-live="polite" className="space-y-6">
          {/* Header Bar */}
          <div className="flex flex-col gap-3 border-b border-[var(--border-subtle)] pb-5 lg:flex-row lg:items-start lg:justify-between">
            <div className="min-w-0 space-y-1.5">
              <p className="font-tech text-[11px] font-medium uppercase tracking-[0.12em] text-[var(--accent-text)]">
                03 · Diagnostic Verdict
              </p>
              <div className="font-tech flex flex-wrap items-center gap-x-2 gap-y-1 tabular-nums text-xs text-[var(--text-secondary)]">
                <span className="font-medium text-[var(--text-primary)]">
                  {compatibility.deviceName}
                </span>
                <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                <span className="whitespace-nowrap">{compatibility.backend}</span>
                {workloadFamily === "llm" && (
                  <>
                    <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                    <span className="whitespace-nowrap">
                      {compatibility.contextTokensUsed.toLocaleString()} ctx
                    </span>
                  </>
                )}
                {compatibility.deviceBandwidthGBps !== null && (
                  <>
                    <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                    <span className={BANDWIDTH_CHIP_CLASS}>
                      {compatibility.deviceBandwidthGBps}&nbsp;GB/s
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {compatibility.capabilities.canCopyRunCmd ? (
                <button
                  type="button"
                  title={buildSyncedRunCommand(meta, compatibility)}
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(
                        buildSyncedRunCommand(meta, compatibility)
                      );
                      setCopiedRunCmd(true);
                      setTimeout(() => setCopiedRunCmd(false), 1800);
                    } catch {
                      setCopiedRunCmd(false);
                    }
                  }}
                  className="font-tech inline-flex min-w-[122px] shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--accent-text)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
                >
                  {copiedRunCmd ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                      <span>Cmd copied</span>
                    </>
                  ) : (
                    <>
                      <Terminal className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                      <span>Copy Run Cmd</span>
                    </>
                  )}
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled
                    aria-disabled="true"
                    title={
                      compatibility.selectedVariant?.provenance === "theoretical-estimate"
                        ? "Disabled: theoretical unverified checkpoint (not published in this repository)"
                        : "Disabled: configuration exceeds usable memory or backend is unsupported"
                    }
                    className="font-tech inline-flex shrink-0 cursor-not-allowed items-center justify-center gap-1.5 whitespace-nowrap rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-muted)] opacity-50"
                  >
                    <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Copy Run Cmd</span>
                  </button>
                  {compatibility.recommendations.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => {
                        const fix = compatibility.recommendations[0]!;
                        setBackend(fix.backend);
                        setSelectedVariantId(fix.variantId);
                        handleRunCheck(fix.variantId, undefined, {
                          backend: fix.backend,
                          skipScroll: true,
                        });
                      }}
                      className="font-tech inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-sm bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
                    >
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Switch to Fitting Quant</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => navigateStage("pick-system", true)}
                      className="font-tech inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-sm bg-[var(--accent)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
                    >
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Find Compatible Hardware</span>
                    </button>
                  )}
                </>
              )}
              <button
                type="button"
                title="Copy Markdown compatibility badge for GitHub READMEs"
                onClick={async () => {
                  try {
                    const origin =
                      typeof window !== "undefined"
                        ? window.location.origin
                        : "https://modelxray.com";
                    await navigator.clipboard.writeText(
                      buildReadmeCompatibilityBadge(meta, compatibility, origin)
                    );
                    setCopiedBadge(true);
                    setTimeout(() => setCopiedBadge(false), 1800);
                  } catch {
                    setCopiedBadge(false);
                  }
                }}
                className="font-tech inline-flex min-w-[84px] shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--accent-text)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
              >
                {copiedBadge ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Award className="h-3.5 w-3.5 text-[var(--text-secondary)]" aria-hidden="true" />
                    <span>Badge</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(window.location.href);
                    setCopiedShareLink(true);
                    setTimeout(() => setCopiedShareLink(false), 1500);
                  } catch {
                    setCopiedShareLink(false);
                  }
                }}
                className="font-tech inline-flex min-w-[98px] shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--accent-text)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
              >
                {copiedShareLink ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Link2 className="h-3.5 w-3.5 text-[var(--text-secondary)]" aria-hidden="true" />
                    <span>Share link</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => navigateStage("ask-details", true)}
                className="font-tech shrink-0 cursor-pointer whitespace-nowrap rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-hover)]"
              >
                Edit specs
              </button>
              <button
                type="button"
                onClick={handleReset}
                className="font-tech inline-flex shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
              >
                <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>Change device</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
            {/* Left Column: Verdict, Calibrated X-Ray Memory Ruler, Key Ledger, Disclosures */}
            <div className="min-w-0 space-y-6 lg:col-span-7">
              {/* Hardware Capability Gate Warnings (runs BEFORE memory fit) */}
              {compatibility.capabilityWarnings.length > 0 && (
                <div className="space-y-2">
                  {compatibility.capabilityWarnings.map((warn) => (
                    <div
                      key={warn.code}
                      role="alert"
                      className={`rounded-sm border p-3.5 text-xs leading-relaxed ${
                        warn.severity === "critical"
                          ? "border-[var(--oom-line)]/60 bg-[var(--oom-soft)] text-[var(--oom-text)]"
                          : "border-[#f5b72a]/50 bg-[#f5b72a]/10 text-[#f5b72a]"
                      }`}
                    >
                      <p className="font-tech flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{warn.title}</span>
                      </p>
                      <p className="mt-1 text-[var(--text-primary)]">
                        {warn.detail}
                      </p>
                    </div>
                  ))}
                </div>
              )}

              <div
                className={
                  compatibility.diagnosticStatus === "INSUFFICIENT_MEMORY" ||
                  compatibility.diagnosticStatus === "BACKEND_UNSUPPORTED"
                    ? "space-y-4 rounded-sm border border-[var(--oom-line)]/55 bg-[var(--bg-surface)] p-5"
                    : compatibility.outcome === "not-recommended" ||
                        compatibility.diagnosticStatus === "COMPATIBLE_WITH_CAVEATS"
                      ? "space-y-4 rounded-sm border border-[#f5b72a]/55 bg-[var(--bg-surface)] p-5"
                      : "space-y-3"
                }
              >
                {(() => {
                  const statusStyles: Record<
                    DiagnosticStatus,
                    { readonly pill: string; readonly dot: string }
                  > = {
                    COMPATIBLE: {
                      pill: "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]",
                      dot: "bg-[var(--accent)]",
                    },
                    COMPATIBLE_WITH_CAVEATS: {
                      pill: "border-[#f5b72a]/50 bg-[#f5b72a]/12 text-[#f5b72a]",
                      dot: "bg-[#f5b72a]",
                    },
                    NEEDS_QUANTIZATION: {
                      pill: "border-[#f5b72a]/50 bg-[#f5b72a]/12 text-[#f5b72a]",
                      dot: "bg-[#f5b72a]",
                    },
                    BACKEND_UNSUPPORTED: {
                      pill: "border-[var(--oom-line)]/55 bg-[var(--oom-soft)] text-[var(--oom-text)]",
                      dot: "bg-[var(--oom-line)]",
                    },
                    SLOW_ON_HARDWARE: {
                      pill: "border-[#f5b72a]/50 bg-[#f5b72a]/12 text-[#f5b72a]",
                      dot: "bg-[#f5b72a]",
                    },
                    INSUFFICIENT_MEMORY: {
                      pill: "border-[var(--oom-line)]/55 bg-[var(--oom-soft)] text-[var(--oom-text)]",
                      dot: "bg-[var(--oom-line)]",
                    },
                    INSUFFICIENT_METADATA: {
                      pill: "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]",
                      dot: "bg-[var(--text-muted)]",
                    },
                  };
                  const style = statusStyles[compatibility.diagnosticStatus];
                  return (
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`font-tech inline-flex items-center gap-2 rounded-xs border px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider ${style.pill}`}
                      >
                        <span
                          aria-hidden="true"
                          className={`h-1.5 w-1.5 rounded-full ${style.dot}`}
                        />
                        {compatibility.outcomeLabel}
                      </span>
                      {meta.paradigm &&
                        meta.paradigm !== "transformer" &&
                        meta.paradigmLabel && (
                          <span className="font-tech inline-flex items-center rounded-xs border border-[var(--border-hover)] bg-[var(--bg-surface)] px-2.5 py-0.5 text-[11px] font-medium tracking-wide text-[var(--text-secondary)]">
                            {meta.paradigmLabel}
                          </span>
                        )}
                      {compatibility.cpuPrefillWarning && (
                        <span
                          title={compatibility.cpuPrefillWarning.formulaText}
                          className="font-tech inline-flex items-center gap-1.5 rounded-xs border border-[#f5b72a]/50 bg-[#f5b72a]/12 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider text-[#f5b72a]"
                        >
                          <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span>{compatibility.cpuPrefillWarning.badgeLabel}</span>
                        </span>
                      )}
                    </div>
                  );
                })()}

                <h3 className="text-[clamp(1.25rem,2.4vw,1.65rem)] font-semibold leading-[1.2] tracking-tight text-balance text-[var(--text-primary)]">
                  {renderPreventOrphanHeadline(compatibility.headline)}
                </h3>

                <p className="text-sm leading-relaxed text-[var(--text-secondary)] sm:text-[15px]">
                  {compatibility.explanation}
                </p>

                {compatibility.cpuPrefillWarning && (
                  <p className="flex items-start gap-2 rounded-xs border border-[#f5b72a]/40 bg-[#f5b72a]/10 px-3 py-2 text-xs leading-relaxed text-[#f5b72a]">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>{compatibility.cpuPrefillWarning.detail}</span>
                  </p>
                )}

                {/* Structural Weight Bucketing: Offload Engram / N-gram Lookup Tables Toggle */}
                {compatibility.memory.offloadableTableBytes > 0 && (
                  <div className="rounded-sm border border-[var(--accent-border)]/50 bg-[var(--bg-surface)] p-3 text-xs">
                    <label className="flex cursor-pointer items-start gap-2.5">
                      <input
                        type="checkbox"
                        checked={compatibility.offloadLookupTablesActive}
                        onChange={(e) => {
                          const next = e.target.checked;
                          setOffloadLookupTables(next);
                          handleRunCheck(undefined, undefined, {
                            offloadLookupTables: next,
                            skipScroll: true,
                          });
                        }}
                        className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
                      />
                      <span className="min-w-0">
                        <span className="font-semibold text-[var(--text-primary)]">
                          Offload Engram / N-gram tables to Host RAM/SSD
                        </span>
                        <span className="mt-0.5 block text-[11px] text-[var(--text-secondary)]">
                          Moves{" "}
                          <strong className="font-tech text-[var(--accent-text)]">
                            {formatMemoryAuto(compatibility.memory.offloadableTableBytes)}
                          </strong>{" "}
                          of lookup tables out of primary {compatibility.memoryKindLabel} (resident backbone:{" "}
                          <span className="font-tech">
                            {formatMemoryAuto(compatibility.memory.residentBackboneBytes ?? 0)}
                          </span>
                          ) with minimal throughput penalty.
                        </span>
                      </span>
                    </label>
                  </div>
                )}

                {meta.paradigm &&
                  meta.paradigm !== "transformer" &&
                  meta.paradigmNote && (
                    <p className="border-l-2 border-[var(--border-hover)] pl-3 text-xs leading-relaxed text-[var(--text-muted)]">
                      {meta.paradigmNote}
                    </p>
                  )}

                {/* SSOT Validated Atomic Recovery CTA (Guaranteed to transition directly to COMPATIBLE) */}
                {compatibility.recommendations.length > 0 && (() => {
                  const bestFix = compatibility.recommendations[0]!;
                  return (
                    <div className="pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setBackend(bestFix.backend);
                          setSelectedVariantId(bestFix.variantId);
                          handleRunCheck(bestFix.variantId, undefined, {
                            backend: bestFix.backend,
                            skipScroll: true,
                          });
                        }}
                        className="inline-flex cursor-pointer items-center gap-2 rounded-sm bg-[var(--accent)] px-4 py-2 text-xs font-semibold tabular-nums text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
                      >
                        <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>{bestFix.ctaLabel}</span>
                      </button>
                    </div>
                  );
                })()}

                {/* Calibrated 4-Segment Full-RAM X-Ray Ruler */}
                {compatibility.memory.totalInferenceBytes !== null &&
                  compatibility.installedMemoryBytes > 0 && (() => {
                    const installedGiBVal = bytesToGiB(
                      compatibility.installedMemoryBytes,
                      2
                    );
                    const osGiBVal = bytesToGiB(
                      compatibility.osReservedBytes,
                      2
                    );
                    const weightsGiBVal = bytesToGiB(
                      compatibility.memory.weightMemoryBytes ?? 0,
                      2
                    );
                    const kvBytesVal =
                      (compatibility.memory.kvCacheBytes ?? 0) +
                      compatibility.memory.recurrentStateBytes;
                    const kvGiBVal = bytesToGiB(kvBytesVal, 2);
                    const kvExactDisplay = formatMemoryAuto(kvBytesVal);
                    const bufGiBVal = bytesToGiB(
                      compatibility.memory.computeBufferBytes +
                      compatibility.memory.runtimeOverheadBytes,
                      2
                    );
                    const ctxShort =
                      compatibility.contextTokensUsed >= 1024
                        ? `${Math.round(compatibility.contextTokensUsed / 1024)}K`
                        : `${compatibility.contextTokensUsed}`;

                    const canToggleReserve =
                      compatibility.memoryBudgetSource !== "user-measured" &&
                      !isMobilePresetId(activePreset?.id);

                    return (
                      <div className="pt-2">
                        <XRayMemoryBar
                          installedTotal={installedGiBVal}
                          osReserved={osGiBVal}
                          weights={weightsGiBVal}
                          kvCache={kvGiBVal}
                          kvExactDisplay={kvExactDisplay}
                          runtimeBuffers={bufGiBVal}
                          unit="GiB"
                          memoryKindLabel={compatibility.memoryKindLabel}
                          osLabel={
                            compatibility.memoryBudgetSource === "user-measured"
                              ? "In use by OS/apps"
                              : compatibility.platformId === "apple-silicon"
                                ? "macOS & apps"
                                : "OS Reserve"
                          }
                          kvLabel={
                            meta.paradigm === "pure-ssm"
                              ? "SSM state (O(1))"
                              : compatibility.memory.recurrentStateBytes > 0
                                ? `KV (${ctxShort}) + State`
                                : `KV at ${ctxShort}${compatibility.kvPrecisionUsed !== "fp16" ? ` (${compatibility.kvPrecisionUsed.toUpperCase()})` : ""}`
                          }
                          reserveMode={
                            canToggleReserve ? compatibility.reserveMode : undefined
                          }
                          onToggleReserveMode={
                            canToggleReserve
                              ? (nextMode) => {
                                  setReserveMode(nextMode);
                                  handleRunCheck(undefined, undefined, {
                                    reserveMode: nextMode,
                                    skipScroll: true,
                                  });
                                }
                              : undefined
                          }
                        />
                      </div>
                    );
                  })()}
              </div>

              {/* Precision Hairline Telemetry Ledger (Two-Stop Luminance + Hardware Icons) */}
              <dl className="divide-y divide-[var(--border-subtle)] border-y border-[var(--border-subtle)] text-xs tabular-nums">
                {compatibility.deviceBandwidthGBps !== null && (
                  <div className="flex items-baseline justify-between gap-4 py-2.5">
                    <dt className="inline-flex items-center gap-2 text-[var(--text-secondary)]">
                      {compatibility.deviceFormFactorTag &&
                        /thermal|fanless|passive/i.test(
                          compatibility.deviceFormFactorTag
                        ) ? (
                        <CoolingFanIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                      ) : (
                        <IntegratedCircuitIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                      )}
                      <span>Memory bandwidth</span>
                    </dt>
                    <dd className="font-tech text-right">
                      <span className="font-medium text-[var(--text-primary)]">
                        {compatibility.deviceBandwidthRangeGBps &&
                        compatibility.deviceBandwidthRangeGBps[0] !==
                          compatibility.deviceBandwidthRangeGBps[1]
                          ? `${compatibility.deviceBandwidthRangeGBps[0]}–${compatibility.deviceBandwidthRangeGBps[1]} GB/s`
                          : `${compatibility.deviceBandwidthGBps} GB/s`}
                      </span>
                      {compatibility.deviceFormFactorTag && (
                        <span className="text-[var(--text-muted)]">
                          {" "}
                          · {compatibility.deviceFormFactorTag}
                        </span>
                      )}
                    </dd>
                  </div>
                )}

                <div className="flex items-baseline justify-between gap-4 py-2.5">
                  <dt className="inline-flex items-center gap-2 text-[var(--text-secondary)]">
                    <RamModuleIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                    <span>Usable {compatibility.memoryKindLabel} Budget</span>
                  </dt>
                  <dd className="font-tech text-right">
                    <span className="font-medium text-[var(--text-primary)]">
                      {formatGiB(compatibility.memoryBudgetBytes)}
                    </span>{" "}
                    <span className="text-[var(--text-muted)]">
                      of {formatGiB(compatibility.installedMemoryBytes)} Total{" "}
                      {compatibility.memoryKindLabel} (
                      {Math.round(
                        (compatibility.memoryBudgetBytes /
                          Math.max(1, compatibility.installedMemoryBytes)) *
                        100
                      )}
                      %)
                    </span>
                  </dd>
                </div>

                <div className="flex items-baseline justify-between gap-4 py-2.5">
                  <dt className="inline-flex items-center gap-2 text-[var(--text-secondary)]">
                    <MicrochipCircuitIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                    <span>Model Footprint</span>
                  </dt>
                  <dd className="font-tech text-right">
                    <span className="font-medium text-[var(--text-primary)]">
                      {compatibility.memory.totalInferenceBytes !== null
                        ? `${formatGiB(compatibility.memory.totalInferenceBytes)} used`
                        : "Unknown"}
                    </span>{" "}
                    <span className="text-[var(--text-muted)]">
                      of {formatGiB(compatibility.memoryBudgetBytes)} usable (
                      {formatGiB(compatibility.installedMemoryBytes)} total)
                    </span>{" "}
                    {compatibility.headroomBytes !== null && (
                      <span
                        className={
                          compatibility.headroomBytes >= 0
                            ? "text-[var(--accent-text)]"
                            : "text-[#f5b72a]"
                        }
                      >
                        ·{" "}
                        {compatibility.headroomBytes >= 0
                          ? `+${formatGiB(compatibility.headroomBytes)} free`
                          : `-${formatGiB(Math.abs(compatibility.headroomBytes))} short`}
                      </span>
                    )}
                  </dd>
                </div>

                {compatibility.memory.gpuResidentBytes !== null &&
                  compatibility.memory.cpuResidentBytes !== null &&
                  compatibility.memory.cpuResidentBytes > 0 && (
                    <div className="flex items-baseline justify-between gap-4 py-2.5">
                      <dt className="inline-flex items-center gap-2 text-[var(--text-secondary)]">
                        <GraphicsCardIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                        <span>Hybrid GPU + RAM split</span>
                      </dt>
                      <dd className="font-tech text-right">
                        <span className="font-medium text-[var(--accent-text)]">
                          {formatGiB(compatibility.memory.gpuResidentBytes)} GPU
                        </span>{" "}
                        <span className="text-[var(--text-muted)]">
                          + {formatGiB(compatibility.memory.cpuResidentBytes)}{" "}
                          in {checkInput?.pcSystemRamGiB ?? pcSystemRamGiB} GiB
                          RAM
                        </span>
                      </dd>
                    </div>
                  )}

                {compatibility.bandwidthEstimate && (
                  <div className="flex items-baseline justify-between gap-4 py-2.5">
                    <dt className="inline-flex items-center gap-2 text-[var(--text-secondary)]">
                      <Sparkles className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                      <span>Est. decode speed</span>
                    </dt>
                    <dd className="font-tech text-right">
                      <TokPerSecTooltip
                        displayText={compatibility.bandwidthEstimate.displayText}
                        formulaText={compatibility.bandwidthEstimate.formulaText}
                      />{" "}
                      <span className="text-[var(--text-muted)]">
                        · Estimated range
                      </span>
                    </dd>
                  </div>
                )}

                {workloadFamily === "llm" &&
                  ((compatibility.memory.kvCacheBytes !== null &&
                    compatibility.memory.kvCacheBytes > 0) ||
                    compatibility.memory.recurrentStateBytes > 0) && (() => {
                  const modelMaxCtx = meta.maxContextTokens ?? 65_536;
                  const sliderMax = Math.max(32_768, modelMaxCtx);
                  const sliderMin = 1024;
                  const currentCtx = Math.min(
                    sliderMax,
                    Math.max(sliderMin, compatibility.contextTokensUsed)
                  );
                  const cliffTokens = compatibility.maxSafeContextTokens;
                  const showCliffMarker =
                    cliffTokens !== null &&
                    cliffTokens > sliderMin &&
                    cliffTokens < sliderMax;
                  const cliffPct = showCliffMarker
                    ? Math.min(
                        100,
                        Math.max(
                          0,
                          ((cliffTokens - sliderMin) /
                            (sliderMax - sliderMin)) *
                            100
                        )
                      )
                    : null;
                  const quickSteps = [
                    4096, 8192, 16384, 32768, 65536, 131072, 262144, 524288,
                    1048576,
                  ].filter((s) => s <= sliderMax);

                  return (
                    <div className="space-y-2.5 py-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-2.5">
                          <dt className="inline-flex items-center gap-2 text-[var(--text-secondary)]">
                            <IntegratedCircuitIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                            <span>Context length</span>
                          </dt>
                          {/* KV-Cache Quantization Segmented Pill */}
                          <span
                            role="group"
                            aria-label="KV cache precision"
                            className="font-tech inline-flex items-center overflow-hidden rounded-xs border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[10px]"
                          >
                            <span className="border-r border-[var(--border-subtle)] px-1.5 py-0.5 text-[var(--text-muted)]">
                              KV
                            </span>
                            {(["fp16", "q8", "q4"] as const).map((prec, idx) => {
                              const active = compatibility.kvPrecisionUsed === prec;
                              return (
                                <button
                                  key={prec}
                                  type="button"
                                  onClick={() => {
                                    setKvPrecision(prec);
                                    handleRunCheck(undefined, undefined, {
                                      kvPrecision: prec,
                                      skipScroll: true,
                                    });
                                  }}
                                  className={`cursor-pointer px-1.5 py-0.5 font-semibold uppercase transition-colors ${
                                    idx > 0 ? "border-l border-[var(--border-subtle)]" : ""
                                  } ${
                                    active
                                      ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                                  }`}
                                >
                                  {prec}
                                </button>
                              );
                            })}
                          </span>

                          {/* Concurrent Users / Batch Size Segmented Pill */}
                          <span
                            role="group"
                            aria-label="Concurrent users (batch size)"
                            className="font-tech inline-flex items-center overflow-hidden rounded-xs border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[10px]"
                          >
                            <span className="border-r border-[var(--border-subtle)] px-1.5 py-0.5 text-[var(--text-muted)]">
                              Batch
                            </span>
                            {([1, 4, 8, 16] as const).map((bSize, idx) => {
                              const active = compatibility.batchSizeUsed === bSize;
                              return (
                                <button
                                  key={bSize}
                                  type="button"
                                  onClick={() => {
                                    setBatchSize(bSize);
                                    handleRunCheck(undefined, undefined, {
                                      batchSize: bSize,
                                      skipScroll: true,
                                    });
                                  }}
                                  className={`cursor-pointer px-1.5 py-0.5 font-semibold tabular-nums transition-colors ${
                                    idx > 0 ? "border-l border-[var(--border-subtle)]" : ""
                                  } ${
                                    active
                                      ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                                  }`}
                                >
                                  {bSize}
                                </button>
                              );
                            })}
                          </span>
                        </div>
                        <dd className="font-tech text-right">
                          <span className="font-medium text-[var(--text-primary)]">
                            {currentCtx >= 1024
                              ? `${Math.round(currentCtx / 1024)}K`
                              : currentCtx}{" "}
                            active
                          </span>
                          {cliffTokens !== null && cliffTokens > 0 && (
                            <span
                              title={
                                compatibility.memory.maxContextAudit?.explanation ??
                                "Maximum safe context accounting for KV cache growth + scaling compute buffers."
                              }
                              className="cursor-help border-b border-dotted border-[var(--border-hover)] text-[var(--text-muted)]"
                            >
                              {" "}
                              · max ~
                              {cliffTokens >= 1000
                                ? `${Math.round(cliffTokens / 1000)}k`
                                : cliffTokens}{" "}
                              tokens
                            </span>
                          )}
                        </dd>
                      </div>

                      {/* Interactive Context Slider with OOM Cliff Tick */}
                      <div className="space-y-1.5">
                        <div className="relative flex items-center pt-1">
                          <input
                            type="range"
                            min={sliderMin}
                            max={sliderMax}
                            step={1024}
                            aria-label="Adjust target context length"
                            value={currentCtx}
                            onChange={(e) => {
                              const nextCtx = Number.parseInt(
                                e.target.value,
                                10
                              );
                              if (!Number.isFinite(nextCtx)) return;
                              setContextTokens(nextCtx);
                              handleRunCheck(undefined, undefined, {
                                contextTokens: nextCtx,
                                skipScroll: true,
                              });
                            }}
                            className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-[var(--border-subtle)] accent-[var(--accent)]"
                          />
                          {cliffPct !== null && cliffTokens !== null && (
                            <span
                              title={`OOM cliff: ~${Math.round(cliffTokens / 1000)}k tokens`}
                              className="pointer-events-none absolute top-0.5 h-3.5 w-0.5 -translate-x-1/2 rounded-full bg-[var(--oom-line)]"
                              style={{ left: `${cliffPct}%` }}
                            />
                          )}
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1">
                            {quickSteps.map((stepCtx) => {
                              const active = currentCtx === stepCtx;
                              const overCliff =
                                cliffTokens !== null && stepCtx > cliffTokens;
                              return (
                                <button
                                  key={stepCtx}
                                  type="button"
                                  onClick={() => {
                                    setContextTokens(stepCtx);
                                    handleRunCheck(undefined, undefined, {
                                      contextTokens: stepCtx,
                                      skipScroll: true,
                                    });
                                  }}
                                  className={`font-tech cursor-pointer rounded-xs border px-2 py-0.5 text-[10px] font-semibold tabular-nums transition-colors ${
                                    active
                                      ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                                      : overCliff
                                        ? "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--oom-text)] hover:border-[var(--oom-line)]"
                                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
                                  }`}
                                >
                                  {stepCtx / 1024}K
                                </button>
                              );
                            })}
                          </div>
                          {showCliffMarker && cliffTokens !== null && (
                            <span className="font-tech inline-flex items-center gap-1 text-[10px] font-medium text-[var(--oom-text)]">
                              <span
                                aria-hidden="true"
                                className="inline-block h-2 w-0.5 rounded-full bg-[var(--oom-line)]"
                              />
                              OOM cliff ~{Math.round(cliffTokens / 1000)}k
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {compatibility.memory.checkpointStorageBytes !== null && (() => {
                  const dl = estimateDownloadTimes(
                    compatibility.memory.checkpointStorageBytes
                  );
                  return (
                    <div className="flex items-baseline justify-between gap-4 py-2.5">
                      <dt className="inline-flex items-center gap-2 text-[var(--text-secondary)]">
                        <SolidStateDriveIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                        <span>Disk checkpoint size</span>
                      </dt>
                      <dd className="font-tech text-right">
                        <div>
                          <span className="font-medium text-[var(--text-primary)]">
                            {formatGiB(compatibility.memory.checkpointStorageBytes)}
                          </span>{" "}
                          <span className="text-[var(--text-muted)]">
                            (
                            {formatGBDecimal(
                              compatibility.memory.checkpointStorageBytes
                            )}
                            ) ·{" "}
                            {compatibility.audit.headerInspectionStatus === "failed" ||
                            compatibility.audit.headerInspectionStatus === "partial"
                              ? formatConfidenceLabel("ESTIMATED_FALLBACK")
                              : compatibility.memory.checkpointStorageBasis === "measured"
                                ? formatConfidenceLabel("MEASURED")
                                : formatConfidenceLabel("ESTIMATED_RANGE")}
                          </span>
                        </div>
                        <div className="mt-0.5 text-[10px] text-[var(--text-muted)]">
                          {dl.summary}
                        </div>
                      </dd>
                    </div>
                  );
                })()}

                {(() => {
                  const activePresetId =
                    checkInput?.devicePresetId ?? activePreset?.id ?? "";
                  const activeGpuCount = checkInput?.gpuCount ?? gpuCount;
                  const cloudCost = estimateCloudGpuCost(
                    activePresetId,
                    activeGpuCount
                  );
                  if (!cloudCost) return null;
                  return (
                    <div className="flex items-baseline justify-between gap-4 py-2.5">
                      <dt className="inline-flex items-center gap-2 text-[var(--text-secondary)]">
                        <ServerRackIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                        <span>Est. cloud GPU cost</span>
                      </dt>
                      <dd className="font-tech text-right">
                        <span className="font-medium text-[var(--text-primary)]">
                          {cloudCost.label}
                        </span>
                      </dd>
                    </div>
                  );
                })()}
              </dl>

              {/* Inline Apple Silicon `sysctl` Wired-Memory Limit Disclosure */}
              {compatibility.platformId === "apple-silicon" &&
                !isMobilePresetId(activePreset?.id) &&
                compatibility.memoryBudgetSource !== "user-measured" && (() => {
                  const totalGiB = bytesToGiB(
                    compatibility.installedMemoryBytes,
                    0
                  );
                  const recommendedMb = Math.round(totalGiB * 1024 * 0.9);
                  const sysctlCmd = `sudo sysctl iogpu.wired_limit_mb=${recommendedMb}`;

                  return (
                    <details className="font-tech text-xs text-[var(--text-secondary)]">
                      <summary className="cursor-pointer list-none text-[var(--accent-text)] hover:underline">
                        ▸ Advanced macOS Metal wired-memory limit (
                        {compatibility.wiredLimitUnlocked
                          ? "90% cap active"
                          : "unlock >75% RAM"}
                        )
                      </summary>
                      <div className="mt-2.5 space-y-2.5 rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 font-sans">
                        <p className="leading-relaxed text-[var(--text-secondary)]">
                          macOS caps GPU-wired allocations by default so desktop
                          apps keep headroom. You can temporarily raise the
                          ceiling to ~90% ({recommendedMb.toLocaleString()} MB)
                          before launching MLX, Ollama, or llama.cpp:
                        </p>
                        <div className="flex items-center justify-between gap-2 rounded-xs border border-[var(--code-border)] bg-[var(--code-bg)] px-3 py-2 text-[#f2f5f0]">
                          <code className="font-tech overflow-x-auto text-[11px]">
                            {sysctlCmd}
                          </code>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await navigator.clipboard.writeText(sysctlCmd);
                                setCopiedSysctl(true);
                                setTimeout(() => setCopiedSysctl(false), 2000);
                              } catch {
                                setCopiedSysctl(false);
                              }
                            }}
                            className="font-tech inline-flex shrink-0 items-center gap-1 border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--accent-text)] hover:border-[var(--accent-border)]"
                          >
                            <Copy className="h-3 w-3" aria-hidden="true" />
                            <span>{copiedSysctl ? "Copied" : "Copy"}</span>
                          </button>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px]">
                          <span className="font-tech text-[var(--text-muted)]">
                            Reset anytime: sudo sysctl iogpu.wired_limit_mb=0
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              const next = !compatibility.wiredLimitUnlocked;
                              setUnlockWiredLimit(next);
                              handleRunCheck(undefined, next);
                            }}
                            className="font-tech font-medium text-[var(--accent-text)] underline underline-offset-2"
                          >
                            {compatibility.wiredLimitUnlocked
                              ? "Re-check with default macOS cap"
                              : "Simulate 90% wired limit here →"}
                          </button>
                        </div>
                      </div>
                    </details>
                  );
                })()}

              {/* Inline External NVMe / Cache Relocation Guide (Zero Affiliate Noise) */}
              {compatibility.memory.checkpointStorageBytes !== null &&
                compatibility.memory.checkpointStorageBytes >=
                4 * 1024 ** 3 && (() => {
                  const envSnippet = `export HF_HOME="/Volumes/ExternalSSD/hf-cache"\nexport OLLAMA_MODELS="/Volumes/ExternalSSD/ollama-models"`;
                  return (
                    <details className="font-tech text-xs text-[var(--text-secondary)]">
                      <summary className="cursor-pointer list-none text-[var(--text-secondary)] hover:text-[var(--accent-text)]">
                        ▸ Store weights on an external NVMe drive (HF_HOME /
                        OLLAMA_MODELS)
                      </summary>
                      <div className="mt-2.5 space-y-2 rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5 font-sans">
                        <p className="leading-relaxed text-[var(--text-secondary)]">
                          Multi-gigabyte checkpoints quickly fill internal boot
                          drives. Point Hugging Face and Ollama caches to any
                          USB4 / Thunderbolt NVMe volume (once weights load into
                          RAM/VRAM, external drive speed does not reduce{" "}
                          <code className="font-tech">tok/s</code>):
                        </p>
                        <div className="flex items-start justify-between gap-2 rounded-xs border border-[var(--code-border)] bg-[var(--code-bg)] px-3 py-2 text-[#f2f5f0]">
                          <pre className="font-tech overflow-x-auto text-[11px] leading-relaxed">
                            <code>{envSnippet}</code>
                          </pre>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await navigator.clipboard.writeText(envSnippet);
                                setCopiedStorageEnv(true);
                                setTimeout(
                                  () => setCopiedStorageEnv(false),
                                  2000
                                );
                              } catch {
                                setCopiedStorageEnv(false);
                              }
                            }}
                            className="font-tech inline-flex shrink-0 items-center gap-1 border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--accent-text)] hover:border-[var(--accent-border)]"
                          >
                            <Copy className="h-3 w-3" aria-hidden="true" />
                            <span>{copiedStorageEnv ? "Copied" : "Copy"}</span>
                          </button>
                        </div>
                      </div>
                    </details>
                  );
                })()}

              {/* 4 Explicit Operational Capability Checks */}
              <div className="grid grid-cols-2 gap-px overflow-hidden rounded-sm border border-[var(--border-subtle)] bg-[var(--border-subtle)] sm:grid-cols-4">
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
                    className="flex items-center gap-2 bg-[var(--bg-card)] px-3 py-2.5 text-xs font-medium text-[var(--text-primary)]"
                  >
                    {cap.ok ? (
                      <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-xs bg-[var(--accent-soft)] text-[var(--accent-text)]">
                        <Check className="h-3 w-3 stroke-[2.5]" aria-hidden="true" />
                      </span>
                    ) : (
                      <span className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-xs bg-[var(--badge-negative-bg)] text-[var(--text-muted)]">
                        <X className="h-3 w-3 stroke-[2.5]" aria-hidden="true" />
                      </span>
                    )}
                    <span className="break-words leading-snug">{cap.label}</span>
                  </div>
                ))}
              </div>

              {/* Honest Performance Benchmark Disclosure */}
              {!compatibility.bandwidthEstimate && (
                <p className="font-tech tabular-nums text-[11px] text-[var(--text-muted)]">
                  {compatibility.performance.displayText}
                </p>
              )}

              {/* Expandable Transparent Memory Breakdown */}
              {compatibility.memory.items.length > 0 && (
                <details className="group rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                  <summary className="font-tech flex cursor-pointer list-none items-center justify-between text-[11px] font-medium uppercase tracking-[0.08em] text-[var(--text-primary)]">
                    <span>Byte-level memory formula breakdown</span>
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
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-bold text-[var(--text-primary)]">
                              {item.label}
                            </span>
                            <span className="font-tech rounded border border-[var(--border-subtle)] bg-[var(--bg-card)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-secondary)]">
                              {formatConfidenceLabel(item.confidence)}
                            </span>
                          </div>
                          <p className="break-words text-[var(--text-secondary)]">{item.detail}</p>
                        </div>
                        <span className="font-tech shrink-0 font-bold tabular-nums text-[var(--text-primary)]">
                          {item.bytes !== null ? formatMemoryAuto(item.bytes) : "Unknown"}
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

              {/* Collapsible "Audit Math & Provenance" Trust Shield Drawer */}
              <details className="group rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
                <summary className="font-tech flex cursor-pointer list-none items-center justify-between text-[11px] font-semibold uppercase tracking-[0.08em] text-[var(--accent-text)]">
                  <span className="inline-flex items-center gap-1.5">
                    <FileCheck2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>Audit Math &amp; Provenance</span>
                  </span>
                  <ChevronDown
                    aria-hidden="true"
                    className="h-4 w-4 text-[var(--text-secondary)] transition-transform group-open:rotate-180"
                  />
                </summary>

                <div className="mt-4 space-y-4 border-t border-[var(--border-subtle)] pt-3.5 text-xs">
                  <dl className="grid grid-cols-1 gap-2 rounded-xs border border-[var(--border-subtle)] bg-[var(--bg-card)] p-3 font-tech text-[11px] sm:grid-cols-3">
                    <div className="min-w-0">
                      <dt className="text-[10px] uppercase text-[var(--text-muted)]">HF Repo ID</dt>
                      <dd className="mt-0.5 break-all font-semibold text-[var(--text-primary)]">
                        {compatibility.audit.repoId}
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-[10px] uppercase text-[var(--text-muted)]">Pinned Commit SHA</dt>
                      <dd className="mt-0.5 break-all font-semibold text-[var(--text-primary)]">
                        {compatibility.audit.commitSha
                          ? compatibility.audit.commitSha.slice(0, 16)
                          : "Unpinned (main)"}
                      </dd>
                    </div>
                    <div className="min-w-0">
                      <dt className="text-[10px] uppercase text-[var(--text-muted)]">Files Inspected</dt>
                      <dd className="mt-0.5 font-semibold text-[var(--text-primary)]">
                        {compatibility.audit.inspectedFileCount} verified
                      </dd>
                    </div>
                  </dl>

                  {(compatibility.audit.headerInspectionStatus === "failed" ||
                    compatibility.audit.headerInspectionStatus === "partial") &&
                    compatibility.audit.headerInspectionReason && (
                      <div
                        role="alert"
                        className="rounded-xs border border-[var(--warn-border)] bg-[var(--warn-soft)] px-3 py-2 text-[11px] leading-relaxed text-[var(--warn-text)]"
                      >
                        <span className="font-tech font-bold tracking-wider">
                          Estimated fallback ·{" "}
                        </span>
                        <span>{compatibility.audit.headerInspectionReason}</span>
                      </div>
                    )}

                  <div className="space-y-1.5">
                    <p className="font-tech text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Extracted config.json &amp; Tensor Parameters
                    </p>
                    <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 rounded-xs border border-[var(--border-subtle)] bg-[var(--bg-card)] p-3 font-tech text-[11px] sm:grid-cols-3">
                      <div>
                        <dt className="text-[10px] text-[var(--text-muted)]">architecture</dt>
                        <dd className="break-words font-medium text-[var(--text-primary)]">
                          {compatibility.audit.extractedConfig.architecture ?? "—"}
                        </dd>
                      </div>
                      <div className="col-span-2 sm:col-span-2">
                        <dt className="text-[10px] text-[var(--text-muted)]">layer_types breakdown</dt>
                        <dd className="break-words font-medium text-[var(--text-primary)]">
                          {compatibility.audit.extractedConfig.layerBreakdown}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[10px] text-[var(--text-muted)]">num_kv_heads</dt>
                        <dd className="font-medium text-[var(--text-primary)]">
                          {compatibility.audit.extractedConfig.numKvHeads ?? "—"}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[10px] text-[var(--text-muted)]">head_dim</dt>
                        <dd className="font-medium text-[var(--text-primary)]">
                          {compatibility.audit.extractedConfig.headDim ?? "—"}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[10px] text-[var(--text-muted)]">active_params</dt>
                        <dd className="font-medium text-[var(--text-primary)]">
                          {compatibility.audit.extractedConfig.activeParameters !== null
                            ? `${(compatibility.audit.extractedConfig.activeParameters / 1e9).toFixed(2)}B`
                            : "—"}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[10px] text-[var(--text-muted)]">resident_backbone_bytes</dt>
                        <dd className="font-medium text-[var(--text-primary)]">
                          {compatibility.audit.extractedConfig.residentBackboneBytes !== null
                            ? formatMemoryAuto(compatibility.audit.extractedConfig.residentBackboneBytes)
                            : "—"}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[10px] text-[var(--text-muted)]">offloadable_bytes</dt>
                        <dd className="font-medium text-[var(--text-primary)]">
                          {formatMemoryAuto(compatibility.audit.extractedConfig.offloadableTableBytes)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[10px] text-[var(--text-muted)]">max_position_embeddings</dt>
                        <dd className="font-medium text-[var(--text-primary)]">
                          {compatibility.audit.extractedConfig.maxContextTokens !== null
                            ? compatibility.audit.extractedConfig.maxContextTokens.toLocaleString("en-US")
                            : "—"}
                        </dd>
                      </div>
                    </dl>
                  </div>

                  <div className="space-y-1.5">
                    <p className="font-tech text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Substituted Formulas &amp; Confidence Tags
                    </p>
                    <div className="divide-y divide-[var(--border-subtle)] rounded-xs border border-[var(--border-subtle)] bg-[var(--bg-card)]">
                      {compatibility.audit.formulas.map((row) => (
                        <div key={row.label} className="space-y-1 p-2.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-semibold text-[var(--text-primary)]">
                              {row.label}
                            </span>
                            <div className="flex items-center gap-1.5 font-tech text-[10px]">
                              <span
                                className={`rounded-xs px-1.5 py-0.5 font-semibold ${
                                  row.confidence === "MEASURED"
                                    ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                                    : row.confidence === "CALCULATED"
                                      ? "bg-[var(--bg-surface)] text-[var(--text-primary)]"
                                      : "bg-[#f5b72a]/12 text-[#f5b72a]"
                                }`}
                              >
                                {formatConfidenceLabel(row.confidence)}
                              </span>
                              <span className="font-bold text-[var(--text-primary)]">
                                {row.valueDisplay}
                              </span>
                            </div>
                          </div>
                          <p className="font-tech break-words text-[11px] text-[var(--text-secondary)]">
                            {row.formula}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <p className="font-tech text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Verify Independently on Your Machine
                    </p>
                    <div className="flex items-center justify-between gap-2 rounded-xs border border-[var(--code-border)] bg-[var(--code-bg)] px-3 py-2 text-[#f2f5f0]">
                      <code className="font-tech overflow-x-auto text-[11px]">
                        {compatibility.audit.verificationCommands.hfMem}
                        {compatibility.audit.verificationCommands.llamaBench
                          ? ` && ${compatibility.audit.verificationCommands.llamaBench}`
                          : ""}
                      </code>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(
                              compatibility.audit.verificationCommands.hfMem
                            );
                            setCopiedVerifyCmd(true);
                            setTimeout(() => setCopiedVerifyCmd(false), 1800);
                          } catch {
                            setCopiedVerifyCmd(false);
                          }
                        }}
                        className="font-tech inline-flex shrink-0 cursor-pointer items-center gap-1 border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] text-[var(--accent-text)] hover:border-[var(--accent-border)]"
                      >
                        <Copy className="h-3 w-3" aria-hidden="true" />
                        <span>{copiedVerifyCmd ? "Copied" : "Copy"}</span>
                      </button>
                    </div>
                  </div>
                </div>
              </details>
            </div>

            {/* Right Column: Model Versions */}
            <div className="min-w-0 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 sm:p-6 lg:col-span-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <h4 className="break-words text-[11px] font-bold uppercase tracking-[0.08em] text-[var(--text-primary)]">
                    Model Versions
                  </h4>
                  <InfoTooltip label="Model versions" align="right" placement="bottom">
                    <p>
                      <span className="font-bold text-[var(--text-primary)]">
                        Same AI model, different precision &amp; file sizes.
                      </span>{" "}
                      Smaller quantized versions (8-bit or 4-bit) use less memory than full-precision weights. Estimated versions are tagged until verified on Hugging Face.
                    </p>
                  </InfoTooltip>
                </div>
                <span className="shrink-0 whitespace-nowrap rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2 py-0.5 text-xs font-semibold tabular-nums text-[var(--text-secondary)]">
                  {formatGiB(compatibility.memoryBudgetBytes)} Usable Budget
                </span>
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-muted)]">
                {meta.variants.length > 1
                  ? "Pick a version to compare VRAM usage and file size."
                  : "Only the official full-precision version is available in this repo."}
              </p>

              {meta.variants.length > 0 ? (() => {
                const fixedOverhead =
                  (compatibility.memory.kvCacheBytes ?? 0) +
                  compatibility.memory.computeBufferBytes +
                  compatibility.memory.runtimeOverheadBytes;
                const headroomCeiling = compatibility.memoryBudgetBytes * 0.85;
                const bestFitCandidates = meta.variants
                  .filter(
                    (v) =>
                      v.weightMemoryBytes !== null &&
                      v.weightMemoryBytes + fixedOverhead <= headroomCeiling
                  )
                  .sort((a, b) => {
                    const aOff =
                      a.provenance === "official-checkpoint" ? 1 : 0;
                    const bOff =
                      b.provenance === "official-checkpoint" ? 1 : 0;
                    if (aOff !== bOff) return bOff - aOff;
                    return (
                      (b.weightMemoryBytes ?? 0) - (a.weightMemoryBytes ?? 0)
                    );
                  });
                const bestFitVariantId = bestFitCandidates[0]?.id ?? null;

                return (
                <div className="mt-4 space-y-3">
                  {(showAllVariants
                    ? meta.variants
                    : meta.variants.slice(0, 5)
                  ).map((variant) => {
                    const isSelected =
                      compatibility.selectedVariant?.id === variant.id;
                    const isBestFit = variant.id === bestFitVariantId;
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
                          handleRunCheck(variant.id, undefined, {
                            skipScroll: true,
                          });
                        }}
                        className={`block w-full cursor-pointer rounded-xl border p-3.5 text-left transition-colors ${isSelected
                          ? "border-[var(--accent-border)] bg-[var(--bg-card)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-card)]/65 hover:border-[var(--border-hover)] hover:bg-[var(--bg-card)]"
                          }`}
                      >
                        <div className="flex min-w-0 items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <p className="flex flex-wrap items-center gap-1.5 break-words [overflow-wrap:anywhere] text-sm font-bold leading-snug text-[var(--text-primary)]">
                              <span className="min-w-0 break-words [overflow-wrap:anywhere]">
                                {getVariantDisplayLabel(
                                  variant,
                                  compatibility.deviceClass,
                                  compatibility.backend,
                                  meta.supportsAwqGptq ?? true
                                )}
                              </span>
                              {isBestFit && (
                                <span
                                  title="Best fit with ≥15% headroom"
                                  aria-label="Best fit with at least 15 percent headroom"
                                  className="inline-block h-2 w-2 shrink-0 rounded-full bg-[var(--accent)]"
                                />
                              )}
                            </p>
                            <p className="mt-1 break-words [overflow-wrap:anywhere] text-[11px] font-medium text-[var(--text-muted)]">
                              {(() => {
                                const cleanProv =
                                  variant.provenanceLabel === "MEASURED · Official checkpoint in repository"
                                    ? "Official repo files"
                                    : variant.provenanceLabel === "MEASURED · Official GGUF in repository"
                                      ? "Official GGUF files"
                                      : variant.provenanceLabel
                                          .replace(/^MEASURED\s*·\s*/i, "")
                                          .replace(/^ESTIMATED_FALLBACK\s*·\s*/i, "Estimated fallback · ")
                                          .replace(/^THEORETICAL\s*\(Unverified — Not Published\)$/i, "Estimated · Not published in this repo");
                                return fitsViaOffload
                                  ? `${cleanProv} · GPU + RAM offload`
                                  : cleanProv;
                              })()}
                            </p>
                          </div>
                          <span
                            className={`shrink-0 rounded-md border px-2 py-0.5 text-xs font-bold tabular-nums ${fits
                              ? "border-transparent bg-[var(--accent-soft)] text-[var(--accent-text)]"
                              : fitsViaOffload
                                ? "border-[var(--border-hover)] bg-[var(--bg-surface)] text-[var(--text-primary)]"
                                : "border-[var(--border-subtle)] bg-[var(--badge-negative-bg)] text-[var(--text-secondary)]"
                              }`}
                          >
                            {formatGiB(estTotalWithOverhead)}{" "}
                            {compatibility.memoryKindLabel === "GPU VRAM"
                              ? "VRAM"
                              : compatibility.memoryKindLabel === "Unified Memory"
                                ? "Unified"
                                : "RAM"}
                          </span>
                        </div>

                        <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full border border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
                          <div
                            className={`h-full transition-[width] duration-150 ease-out ${!fits && !fitsViaOffload
                              ? "bg-[var(--text-muted)]"
                              : fitsViaOffload
                                ? "bg-[var(--accent)]/55"
                                : "bg-[var(--accent)]"
                              }`}
                            style={{ width: `${ratio}%` }}
                          />
                        </div>

                        <p className="mt-2 break-words [overflow-wrap:anywhere] text-xs leading-snug text-[var(--text-secondary)]">
                          {variant.id === "official-primary" && variant.checkpointBytes !== null
                            ? `Disk size: ${formatGiB(variant.checkpointBytes)} (${meta.primaryShardCount ?? 1} ${(meta.primaryShardCount ?? 1) === 1 ? "file" : "files"})${
                                (meta.weightBuckets?.optionalModuleBytes ?? 0) > 0
                                  ? ` + ${formatGiB(meta.weightBuckets!.optionalModuleBytes)} optional`
                                  : ""
                              }`
                            : variant.checkpointBytes !== null
                              ? `Disk size: ${formatGiB(variant.checkpointBytes)}`
                              : variant.note}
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

                  {/* Clean Action Footer: Direct download link for the selected format */}
                  {compatibility.selectedVariant && (() => {
                    const sel = compatibility.selectedVariant;
                    const selLabel = getVariantDisplayLabel(
                      sel,
                      compatibility.deviceClass,
                      compatibility.backend,
                      meta.supportsAwqGptq ?? true
                    );
                    const isOfficial = sel.provenance === "official-checkpoint";

                    let formatTag = "GGUF";
                    if (
                      compatibility.backend === "mlx" &&
                      compatibility.deviceClass === "unified_memory"
                    ) {
                      formatTag = "MLX";
                    } else if (
                      compatibility.deviceClass === "dedicated_gpu" &&
                      (compatibility.backend === "vllm" ||
                        compatibility.backend === "sglang")
                    ) {
                      formatTag =
                        sel.id === "theoretical-q8"
                          ? "FP8"
                          : meta.supportsAwqGptq !== false
                            ? "AWQ"
                            : "GGUF";
                    }

                    const encodedRepo = meta.repoId
                      .split("/")
                      .map((part) => encodeURIComponent(part))
                      .join("/");
                    const downloadHref = isOfficial
                      ? `https://huggingface.co/${encodedRepo}/tree/main`
                      : `https://huggingface.co/models?search=${encodeURIComponent(`${meta.modelName} ${formatTag}`)}`;

                    return (
                      <div className="flex flex-col justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3.5 py-2.5 text-xs sm:flex-row sm:items-center">
                        <div className="min-w-0">
                          <p className="font-semibold text-[var(--text-primary)]">
                            {isOfficial ? "Download files" : `Get ${selLabel}`}
                          </p>
                          <p className="text-[11px] text-[var(--text-muted)]">
                            {isOfficial
                              ? "Official repo files"
                              : `Community ${formatTag} build or Ollama / llama.cpp`}
                          </p>
                        </div>
                        <a
                          href={downloadHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-tech inline-flex w-fit shrink-0 items-center gap-1 rounded-xs border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent-text)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--accent-ink)]"
                        >
                          <span>
                            {isOfficial
                              ? "Open files"
                              : `Find ${formatTag} on HF`}
                          </span>
                          <ArrowUpRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                        </a>
                      </div>
                    );
                  })()}
                </div>
                );
              })() : (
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
                    <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-[var(--accent-soft)] text-[var(--accent-text)]">
                      <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    </span>
                    <h4 className="text-base font-extrabold tracking-tight tabular-nums text-[var(--text-primary)] sm:text-lg">
                      Verified alternatives for {compatibility.backend} (
                      {formatGiB(compatibility.memoryBudgetBytes)} Usable Budget)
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
                  <div
                    className={`grid grid-cols-1 gap-4 ${
                      smartMatches.length === 1
                        ? "md:grid-cols-1"
                        : smartMatches.length === 2
                          ? "md:grid-cols-2"
                          : "md:grid-cols-3"
                    }`}
                  >
                    {smartMatches.map((match) => (
                      <button
                        key={match.repoId}
                        type="button"
                        onClick={() => onSelectModel(match.repoId)}
                        className={`group flex flex-col justify-between rounded-xl border p-5 text-left transition-colors focus:outline-none focus:ring-2 focus:ring-[var(--accent)] focus:ring-offset-2 focus:ring-offset-[var(--bg-card)] ${match.isTopPick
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
