"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronDown,
  Globe,
  Info,
  Loader2,
  RotateCcw,
  ScanLine,
  ShieldCheck,
  SlidersHorizontal,
  X,
  XCircle,
} from "lucide-react";
import type {
  AdvisorComputeMode,
  AdvisorDataSensitivity,
  AdvisorDeploymentMode,
  AdvisorOriginFilter,
  AdvisorPriority,
  AdvisorResponse,
  AdvisorTaskId,
} from "@/lib/advisor/advisor-engine";
import {
  DEFAULT_CLOUD_GPU_VRAM_GB,
  getAllowedDeploymentsForCompute,
  getRamOptionsForCompute,
  getVramOptionsForCompute,
  MAX_CUSTOM_MEMORY_GB,
  MIN_CUSTOM_RAM_GB,
  MIN_CUSTOM_VRAM_GB,
  reconcileAdvisorState,
  validateAdvisorSpec,
} from "@/lib/advisor/spec-validator";
import {
  MOBILE_RAM_PRESETS,
  resolveMobileProfileForRam,
} from "@/lib/advisor/mobile-tiers";
import { findDevicePreset } from "@/lib/analyzer/hardware-catalog";
import { detectClientOsFromNavigator } from "@/lib/analyzer/platform-detection";
import {
  AppleSiliconChipIcon,
  CpuProcessorIcon,
  EthernetPortIcon,
  GraphicsCardIcon,
  type HardwareIconProps,
  IPhoneDeviceIcon,
  PcCaseIcon,
  RamModuleIcon,
  ServerRackIcon,
} from "./HardwareIcons";
import { AdvisorResultsPanel } from "./AdvisorResultsPanel";
import { detectLocalHardwareInBrowserAsync } from "./XRayHardwareSchematics";
import { AdvisorResultsSkeleton } from "./PageSkeletons";

const TASKS: ReadonlyArray<{
  readonly id: AdvisorTaskId;
  readonly label: string;
  readonly tag: string;
}> = [
  { id: "chat", label: "Chat & Assistant", tag: "LLM" },
  { id: "coding", label: "Coding & Debug", tag: "CODE" },
  { id: "speech", label: "Speech-to-Text", tag: "ASR" },
  { id: "embeddings", label: "Embeddings & RAG", tag: "VEC" },
  { id: "image", label: "Image Generation", tag: "IMG" },
];

const COMPUTE_MODES: ReadonlyArray<{
  readonly id: AdvisorComputeMode;
  readonly label: string;
  readonly Icon: (props: HardwareIconProps) => ReactNode;
}> = [
  { id: "cpu-only", label: "CPU Only", Icon: CpuProcessorIcon },
  { id: "apple-silicon", label: "Apple Silicon", Icon: AppleSiliconChipIcon },
  { id: "dedicated-gpu", label: "Dedicated GPU", Icon: GraphicsCardIcon },
  { id: "cloud-gpu", label: "Cloud GPU", Icon: ServerRackIcon },
  { id: "mobile-edge", label: "Mobile / Edge", Icon: IPhoneDeviceIcon },
];

const DEPLOYMENT_MODES: ReadonlyArray<{
  readonly id: AdvisorDeploymentMode;
  readonly label: string;
  readonly Icon: (props: HardwareIconProps) => ReactNode;
}> = [
  { id: "local-offline", label: "Local / Offline", Icon: PcCaseIcon },
  { id: "private-cloud", label: "Private Cloud", Icon: ServerRackIcon },
  { id: "hosted-api", label: "Hosted API", Icon: EthernetPortIcon },
];

const SENSITIVITY_OPTIONS: ReadonlyArray<{
  readonly id: AdvisorDataSensitivity;
  readonly label: string;
}> = [
  { id: "public", label: "Public" },
  { id: "internal", label: "Internal" },
  { id: "confidential", label: "Confidential" },
];

const PRIORITY_OPTIONS: ReadonlyArray<{
  readonly id: AdvisorPriority;
  readonly label: string;
}> = [
  { id: "balanced", label: "Balanced" },
  { id: "speed", label: "Low Latency" },
  { id: "quality", label: "Max Quality" },
  { id: "low-cost", label: "Low Cost" },
];

const CLIENT_ADVISOR_CACHE = new Map<
  string,
  { readonly expiresAt: number; readonly data: AdvisorResponse }
>();
const CLIENT_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const SESSION_CACHE_PREFIX = "mxr_advisor_v1:";

function readClientAdvisorCache(key: string): AdvisorResponse | null {
  const now = Date.now();
  const mem = CLIENT_ADVISOR_CACHE.get(key);
  if (mem && mem.expiresAt > now) return mem.data;
  if (mem) CLIENT_ADVISOR_CACHE.delete(key);

  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(SESSION_CACHE_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { expiresAt: number; data: AdvisorResponse };
    if (parsed && parsed.expiresAt > now && parsed.data) {
      CLIENT_ADVISOR_CACHE.set(key, parsed);
      return parsed.data;
    }
    window.sessionStorage.removeItem(SESSION_CACHE_PREFIX + key);
  } catch {
    // Ignore storage quota / privacy mode errors
  }
  return null;
}

function writeClientAdvisorCache(key: string, data: AdvisorResponse): void {
  const entry = { expiresAt: Date.now() + CLIENT_CACHE_TTL_MS, data };
  CLIENT_ADVISOR_CACHE.set(key, entry);
  if (CLIENT_ADVISOR_CACHE.size > 40) {
    const oldest = CLIENT_ADVISOR_CACHE.keys().next().value;
    if (oldest !== undefined) CLIENT_ADVISOR_CACHE.delete(oldest);
  }
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(
      SESSION_CACHE_PREFIX + key,
      JSON.stringify(entry)
    );
  } catch {
    // Ignore storage quota errors
  }
}

const EXCLUDABLE_REGIONS: ReadonlyArray<{
  readonly code: string;
  readonly label: string;
}> = [
  { code: "US", label: "US" },
  { code: "FR", label: "FR" },
  { code: "DE", label: "DE" },
  { code: "GB", label: "UK" },
  { code: "CA", label: "CA" },
  { code: "CN", label: "CN" },
  { code: "IN", label: "IN" },
  { code: "JP", label: "JP" },
  { code: "KR", label: "KR" },
  { code: "AE", label: "AE" },
  { code: "UNKNOWN", label: "Unverified" },
];

function formatCleanGpuName(raw: string): string {
  return raw
    .replace(/\s*\(0x[0-9a-f]+\)/gi, "")
    .replace(/\(R\)|\(TM\)|®|™/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

interface DetectedDevicePreview {
  readonly hardwareLabel: string;
  readonly osLabel: string;
  readonly gpuLabel: string | null;
  readonly cpuThreads: number | null;
  readonly browserMemoryHintGb: number | null;
  readonly suggestedCompute: AdvisorComputeMode;
  readonly suggestedComputeLabel: string;
  readonly suggestedVramGb: number | null;
  readonly isRamBrowserCapped: boolean;
  readonly isMobilePhone?: boolean;
  readonly detectedOs?: "ios" | "android" | null;
}

export function AdvisorClient() {
  const [task, setTask] = useState<AdvisorTaskId>("chat");
  const [secondaryTasks, setSecondaryTasks] = useState<AdvisorTaskId[]>([]);
  const [useCase, setUseCase] = useState("");
  const [notes, setNotes] = useState("");
  const [computeMode, setComputeMode] = useState<AdvisorComputeMode>("cpu-only");
  const [ramGb, setRamGb] = useState<number>(16);
  const [isCustomRam, setIsCustomRam] = useState<boolean>(false);
  const [customRamText, setCustomRamText] = useState<string>("16");
  const [vramGb, setVramGb] = useState<number>(8);
  const [isCustomVram, setIsCustomVram] = useState<boolean>(false);
  const [customVramText, setCustomVramText] = useState<string>("24");
  const [deploymentMode, setDeploymentMode] =
    useState<AdvisorDeploymentMode>("local-offline");
  const [dataSensitivity, setDataSensitivity] =
    useState<AdvisorDataSensitivity>("internal");
  const [priority, setPriority] = useState<AdvisorPriority>("balanced");
  const [strictPrivacy, setStrictPrivacy] = useState<boolean>(false);
  const [originFilter, setOriginFilter] = useState<AdvisorOriginFilter>("any");
  const [excludedRegions, setExcludedRegions] = useState<string[]>([]);
  const [showAdvancedOptions, setShowAdvancedOptions] = useState(false);

  const [isLoading, setIsLoading] = useState(false);
  const [isScanningGpu, setIsScanningGpu] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<AdvisorResponse | null>(null);
  const [detectedDevice, setDetectedDevice] =
    useState<DetectedDevicePreview | null>(null);
  const [detectedMobileOs, setDetectedMobileOs] = useState<"ios" | "android" | null>(null);
  const [mobileForkDismissed, setMobileForkDismissed] = useState(false);
  const [gpuHintNote, setGpuHintNote] = useState<string | null>(null);
  const [adjustmentNote, setAdjustmentNote] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const resultsAnchorRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (typeof navigator === "undefined") return;
    const os = detectClientOsFromNavigator(
      navigator.userAgent || "",
      navigator.platform || "",
      "",
      navigator.maxTouchPoints ?? 0
    );
    if (os === "ios" || os === "android") {
      setDetectedMobileOs(os);
    }
  }, []);

  const scrollToResults = () => {
    window.requestAnimationFrame(() => {
      resultsAnchorRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "start",
      });
    });
  };

  const isHostedApi = deploymentMode === "hosted-api";
  const needsVram =
    !isHostedApi &&
    (computeMode === "dedicated-gpu" || computeMode === "cloud-gpu");
  const needsSystemRam = !isHostedApi && computeMode !== "cloud-gpu";

  const ramOptions = useMemo(
    () => getRamOptionsForCompute(computeMode),
    [computeMode]
  );
  const vramOptions = useMemo(
    () => getVramOptionsForCompute(computeMode),
    [computeMode]
  );
  const allowedDeployments = useMemo(
    () => getAllowedDeploymentsForCompute(computeMode),
    [computeMode]
  );

  const specValidation = useMemo(
    () =>
      validateAdvisorSpec({
        task,
        computeMode,
        ramGb,
        vramGb: needsVram ? vramGb : null,
        deploymentMode,
        dataSensitivity,
      }),
    [task, computeMode, ramGb, vramGb, needsVram, deploymentMode, dataSensitivity]
  );

  const patchSpec = (
    patch: Partial<{
      task: AdvisorTaskId;
      computeMode: AdvisorComputeMode;
      ramGb: number;
      vramGb: number;
      deploymentMode: AdvisorDeploymentMode;
      dataSensitivity: AdvisorDataSensitivity;
    }>
  ) => {
    const next = reconcileAdvisorState(
      { task, computeMode, ramGb, vramGb, deploymentMode, dataSensitivity },
      patch
    );
    setTask(next.task);
    setComputeMode(next.computeMode);
    setRamGb(next.ramGb);
    setVramGb(next.vramGb);
    if (patch.computeMode) {
      setIsCustomVram(false);
      setCustomVramText(String(next.vramGb));
      setIsCustomRam(false);
      setCustomRamText(String(next.ramGb));
    }
    setDeploymentMode(next.deploymentMode);
    setDataSensitivity(next.dataSensitivity);
    setAdjustmentNote(next.adjustmentNote);
  };

  const handleScanAdvisorGpu = async () => {
    setIsScanningGpu(true);
    setGpuHintNote(null);
    setDetectedDevice(null);
    try {
      const [hint] = await Promise.all([
        detectLocalHardwareInBrowserAsync(),
        new Promise<void>((resolve) => window.setTimeout(resolve, 350)),
      ]);
      if (!hint) {
        setDetectedDevice(null);
        setGpuHintNote(
          "Your browser hid GPU and chip details for privacy. Select your device type and RAM below."
        );
        return;
      }

      const preset = findDevicePreset(hint.suggestedPresetId);
      const cleanLabel = formatCleanGpuName(
        hint.architectureLabel || hint.rendererSummary
      );
      const cleanGpu = hint.rendererSummary
        ? formatCleanGpuName(hint.rendererSummary)
        : null;
      const isRamBrowserCapped =
        hint.approximateRamGb === null || hint.approximateRamGb >= 8;

      if (hint.osFamily === "ios" || hint.osFamily === "android") {
        const isIos = hint.osFamily === "ios";
        setDetectedMobileOs(hint.osFamily);
        setMobileForkDismissed(true);
        setDetectedDevice({
          hardwareLabel: isIos ? "iPhone / iPad" : "Android Phone / Tablet",
          osLabel: isIos ? "iOS / iPadOS" : "Android ARM64",
          gpuLabel: cleanGpu,
          cpuThreads: hint.cpuThreads ?? null,
          browserMemoryHintGb: isIos ? null : hint.approximateRamGb,
          suggestedCompute: "mobile-edge",
          suggestedComputeLabel: "Mobile / Edge",
          suggestedVramGb: null,
          isRamBrowserCapped: true,
          isMobilePhone: true,
          detectedOs: hint.osFamily,
        });
        if (computeMode !== "mobile-edge") {
          patchSpec({ computeMode: "mobile-edge" });
        }
      } else if (hint.platformId === "apple-silicon") {
        setDetectedDevice({
          hardwareLabel: cleanLabel,
          osLabel: "macOS",
          gpuLabel: cleanGpu,
          cpuThreads: hint.cpuThreads ?? null,
          browserMemoryHintGb: hint.approximateRamGb,
          suggestedCompute: "apple-silicon",
          suggestedComputeLabel: "Apple Silicon",
          suggestedVramGb: null,
          isRamBrowserCapped,
        });
      } else if (hint.platformId === "workstation-cloud") {
        setDetectedDevice({
          hardwareLabel: cleanLabel,
          osLabel: "Linux / Cloud",
          gpuLabel: cleanGpu,
          cpuThreads: hint.cpuThreads ?? null,
          browserMemoryHintGb: hint.approximateRamGb,
          suggestedCompute: "cloud-gpu",
          suggestedComputeLabel: "Cloud GPU",
          suggestedVramGb: preset?.defaultMemoryGiB ?? DEFAULT_CLOUD_GPU_VRAM_GB,
          isRamBrowserCapped,
        });
      } else if (hint.platformId === "gaming-gpu") {
        setDetectedDevice({
          hardwareLabel: cleanLabel,
          osLabel:
            hint.osFamily === "linux"
              ? "Linux"
              : hint.osFamily === "windows"
                ? "Windows"
                : "Desktop PC",
          gpuLabel: cleanGpu,
          cpuThreads: hint.cpuThreads ?? null,
          browserMemoryHintGb: hint.approximateRamGb,
          suggestedCompute: "dedicated-gpu",
          suggestedComputeLabel: "Dedicated GPU",
          suggestedVramGb: preset?.defaultMemoryGiB ?? 8,
          isRamBrowserCapped,
        });
      } else {
        setDetectedDevice({
          hardwareLabel: cleanLabel,
          osLabel:
            hint.osFamily === "linux"
              ? "Linux"
              : hint.osFamily === "windows"
                ? "Windows"
                : "Desktop PC",
          gpuLabel: cleanGpu,
          cpuThreads: hint.cpuThreads ?? null,
          browserMemoryHintGb: hint.approximateRamGb,
          suggestedCompute: "cpu-only",
          suggestedComputeLabel: "CPU Only",
          suggestedVramGb: null,
          isRamBrowserCapped,
        });
      }
    } finally {
      setIsScanningGpu(false);
    }
  };

  const handleApplyDetectedDevice = () => {
    if (!detectedDevice) return;
    // Never overwrite System RAM with the browser's privacy-capped 8 GB value
    patchSpec({
      computeMode: detectedDevice.suggestedCompute,
      ...(detectedDevice.suggestedVramGb !== null
        ? { vramGb: detectedDevice.suggestedVramGb }
        : {}),
    });
    setDetectedDevice(null);
  };

  const handleSelectTask = (clicked: AdvisorTaskId) => {
    setSecondaryTasks([]);
    patchSpec({ task: clicked });
  };

  const hybridPartnerTask: AdvisorTaskId | null =
    task === "chat" ? "coding" : task === "coding" ? "chat" : null;
  const isHybridEnabled =
    hybridPartnerTask !== null && secondaryTasks.includes(hybridPartnerTask);

  const handleToggleHybrid = () => {
    if (!hybridPartnerTask) return;
    setSecondaryTasks(isHybridEnabled ? [] : [hybridPartnerTask]);
  };

  const handleToggleStrictPrivacy = () => {
    const nextStrict = !strictPrivacy;
    setStrictPrivacy(nextStrict);
    if (nextStrict && deploymentMode === "hosted-api") {
      const nextDeploy: AdvisorDeploymentMode =
        computeMode === "cloud-gpu" ? "private-cloud" : "local-offline";
      patchSpec({ deploymentMode: nextDeploy });
      setAdjustmentNote(
        `Strict Privacy Mode enabled: locked deployment to ${
          nextDeploy === "private-cloud" ? "Private Cloud" : "Local / Offline"
        } and restricted to official publishers, safetensors/GGUF, and Apache/MIT licenses.`
      );
    }
  };

  const handleToggleExcludedRegion = (code: string) => {
    setExcludedRegions((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code]
    );
  };

  const runQuery = async (overrides?: {
    readonly originFilter?: AdvisorOriginFilter;
  }) => {
    if (!specValidation.valid) return;

    const effectiveOriginFilter = overrides?.originFilter ?? originFilter;
    const effectiveExcluded =
      effectiveOriginFilter === "exclude-regions" ? excludedRegions : [];

    const payload = {
      task,
      secondaryTasks: secondaryTasks.length > 0 ? secondaryTasks : undefined,
      useCase: useCase.trim() || undefined,
      notes: notes.trim() || undefined,
      deploymentMode,
      computeMode,
      ramGb,
      vramGb: needsVram ? vramGb : null,
      mobileOs:
        computeMode === "mobile-edge"
          ? (detectedMobileOs ?? undefined)
          : undefined,
      dataSensitivity,
      priority,
      strictPrivacy,
      originFilter: effectiveOriginFilter,
      excludedRegions:
        effectiveExcluded.length > 0 ? effectiveExcluded : undefined,
    };

    const cacheKey = JSON.stringify([
      payload.task,
      [...(payload.secondaryTasks ?? [])].sort(),
      payload.deploymentMode,
      payload.computeMode,
      payload.ramGb,
      payload.vramGb,
      payload.mobileOs ?? null,
      payload.dataSensitivity,
      payload.priority,
      payload.strictPrivacy,
      payload.originFilter,
      [...effectiveExcluded].sort(),
      (payload.useCase ?? "").toLowerCase(),
      (payload.notes ?? "").toLowerCase(),
    ]);

    // Zero-API-hit client & session cache check
    const cached = readClientAdvisorCache(cacheKey);
    if (cached) {
      setError(null);
      setResult(cached);
      scrollToResults();
      return;
    }

    // Abort any overlapping in-flight request
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setIsLoading(true);
    setError(null);
    scrollToResults();

    try {
      const res = await fetch("/api/advisor", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify(payload),
      });

      const data = (await res.json()) as AdvisorResponse & {
        error?: { message?: string };
      };
      if (!res.ok) {
        setError(
          data.error?.message ?? "Could not fetch model recommendations."
        );
        setResult(null);
        return;
      }

      writeClientAdvisorCache(cacheKey, data);
      setResult(data);
      scrollToResults();
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      setError("Network error while loading recommendations. Please retry.");
      setResult(null);
    } finally {
      if (abortRef.current === controller) {
        setIsLoading(false);
      }
    }
  };

  const showColabT4Guardrail =
    !isHostedApi &&
    computeMode === "cloud-gpu" &&
    !isCustomVram &&
    vramGb === 15 &&
    (dataSensitivity === "internal" ||
      dataSensitivity === "confidential" ||
      strictPrivacy);

  const customRamError = useMemo(() => {
    if (!isCustomRam || !needsSystemRam) return null;
    if (!/^\d+$/.test(customRamText)) {
      return `Enter a whole number between ${MIN_CUSTOM_RAM_GB} and ${MAX_CUSTOM_MEMORY_GB} GB`;
    }
    const val = Number.parseInt(customRamText, 10);
    if (
      !Number.isInteger(val) ||
      val < MIN_CUSTOM_RAM_GB ||
      val > MAX_CUSTOM_MEMORY_GB
    ) {
      return `Enter a whole number between ${MIN_CUSTOM_RAM_GB} and ${MAX_CUSTOM_MEMORY_GB} GB`;
    }
    return null;
  }, [isCustomRam, needsSystemRam, customRamText]);

  const customVramError = useMemo(() => {
    if (!isCustomVram || !needsVram) return null;
    if (!/^\d+$/.test(customVramText)) {
      return `Enter a whole number between ${MIN_CUSTOM_VRAM_GB} and ${MAX_CUSTOM_MEMORY_GB} GB`;
    }
    const val = Number.parseInt(customVramText, 10);
    if (
      !Number.isInteger(val) ||
      val < MIN_CUSTOM_VRAM_GB ||
      val > MAX_CUSTOM_MEMORY_GB
    ) {
      return `Enter a whole number between ${MIN_CUSTOM_VRAM_GB} and ${MAX_CUSTOM_MEMORY_GB} GB`;
    }
    return null;
  }, [isCustomVram, needsVram, customVramText]);

  const isNonStandardCustomRam =
    isCustomRam &&
    needsSystemRam &&
    !customRamError &&
    !ramOptions.some((o) => o.value === ramGb);

  const canSubmit =
    specValidation.valid && !customRamError && !customVramError;

  const blockNonIntegerKeys = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (["e", "E", "+", "-", "."].includes(e.key)) {
      e.preventDefault();
    }
  };

  const handleCustomRamChange = (raw: string) => {
    const cleaned = raw.replace(/\D/g, "").replace(/^0+/, "");
    setCustomRamText(cleaned);
    if (cleaned.length > 0) {
      const parsed = Number.parseInt(cleaned, 10);
      if (Number.isInteger(parsed)) setRamGb(parsed);
    }
  };

  const handleResetCustomRam = () => {
    setIsCustomRam(false);
    const fallback = ramOptions.some((o) => o.value === ramGb)
      ? ramGb
      : ramOptions[1]?.value ?? 16;
    setRamGb(fallback);
    setCustomRamText(String(fallback));
  };

  const handleCustomVramChange = (raw: string) => {
    const cleaned = raw.replace(/\D/g, "").replace(/^0+/, "");
    setCustomVramText(cleaned);
    if (cleaned.length > 0) {
      const parsed = Number.parseInt(cleaned, 10);
      if (Number.isInteger(parsed)) setVramGb(parsed);
    }
  };

  const handleResetCustomVram = () => {
    setIsCustomVram(false);
    const fallback =
      computeMode === "cloud-gpu"
        ? DEFAULT_CLOUD_GPU_VRAM_GB
        : vramOptions.some((o) => o.value === vramGb)
          ? vramGb
          : 8;
    setVramGb(fallback);
    setCustomVramText(String(fallback));
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void runQuery();
  };

  const handleSwapToUsEu = () => {
    setOriginFilter("us-eu");
    void runQuery({ originFilter: "us-eu" });
  };

  return (
    <div className="space-y-8">
      {/* Precision 1px Hairline Specification Sheet Form */}
      <form
        onSubmit={handleSubmit}
        className="overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)]"
      >
        {/* Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2.5 sm:px-5">
          <span className="font-tech text-[11px] font-medium uppercase tracking-[0.12em] text-[var(--text-primary)]">
            System &amp; Workload Specification
          </span>
        </div>

        <div className="divide-y divide-[var(--border-subtle)]">
          {/* Row 1: Task */}
          <div className="px-4 py-3.5 sm:px-5 sm:py-4">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="lg:w-44 lg:shrink-0">
                <p className="font-tech text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--accent-text)]">
                  01 / Workload
                </p>
                <p className="mt-0.5 text-sm font-semibold text-[var(--text-primary)]">
                  Intended AI task
                </p>
              </div>

              <div className="flex-1 space-y-2">
                <div className="grid grid-cols-2 gap-px overflow-hidden rounded-sm border border-[var(--border-subtle)] bg-[var(--border-subtle)] sm:grid-cols-6 lg:grid-cols-5">
                  {TASKS.map((t, idx) => {
                    const active = task === t.id;
                    const isSecondary = secondaryTasks.includes(t.id);
                    const taskSpan =
                      idx === 4
                        ? "col-span-2 sm:col-span-3 lg:col-span-1"
                        : idx === 3
                          ? "col-span-1 sm:col-span-3 lg:col-span-1"
                          : "col-span-1 sm:col-span-2 lg:col-span-1";
                    return (
                      <button
                        key={t.id}
                        type="button"
                        aria-pressed={active || isSecondary}
                        onClick={() => handleSelectTask(t.id)}
                        className={`${taskSpan} flex flex-col justify-between px-3 py-2.5 text-left transition-colors focus:z-10 focus:outline-none focus:ring-1 focus:ring-inset focus:ring-[var(--accent)] ${
                          active
                            ? "bg-[var(--bg-surface)] text-[var(--text-primary)] ring-1 ring-inset ring-[var(--accent-border)]"
                            : isSecondary
                              ? "bg-[var(--accent-soft)]/50 text-[var(--text-primary)]"
                              : "bg-[var(--bg-card)] text-[var(--text-primary)] hover:bg-[var(--bg-surface)]"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span
                            className={`font-tech text-[10px] font-medium uppercase tracking-wider ${
                              active || isSecondary
                                ? "text-[var(--accent-text)]"
                                : "text-[var(--text-muted)]"
                            }`}
                          >
                            {t.tag}
                          </span>
                          {isSecondary && (
                            <span className="font-tech text-[9px] uppercase tracking-wider text-[var(--accent-text)]">
                              + Hybrid
                            </span>
                          )}
                        </div>
                        <span className="mt-1.5 text-xs font-semibold leading-tight">
                          {t.label}
                        </span>
                      </button>
                    );
                  })}
                </div>

                {hybridPartnerTask && (
                  <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
                    <input
                      type="checkbox"
                      checked={isHybridEnabled}
                      onChange={handleToggleHybrid}
                      className="h-3.5 w-3.5 rounded-xs border border-[var(--border-subtle)] bg-[var(--bg-surface)] accent-[var(--accent)]"
                    />
                    <span>
                      Also handle{" "}
                      <strong className="font-medium text-[var(--text-primary)]">
                        {hybridPartnerTask === "coding"
                          ? "Coding & Debug"
                          : "Chat & Assistant"}
                      </strong>{" "}
                      with the same model
                    </span>
                  </label>
                )}
              </div>
            </div>
          </div>

          {/* Row 2: Compute & Memory */}
          <div className="grid grid-cols-1 divide-y divide-[var(--border-subtle)] lg:grid-cols-12 lg:divide-x lg:divide-y-0">
            <div className={`px-4 py-3.5 sm:px-5 sm:py-4 lg:col-span-7 transition-opacity ${isHostedApi ? "opacity-55" : ""}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-tech text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--accent-text)]">
                  02 / Hardware Target
                </p>
                {isHostedApi ? (
                  <span className="font-tech text-[11px] text-[var(--text-muted)]">
                    Managed remotely (Hosted API)
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={isScanningGpu}
                    onClick={() => void handleScanAdvisorGpu()}
                    className="font-tech inline-flex items-center gap-1.5 text-[11px] text-[var(--accent-text)] hover:underline disabled:opacity-55"
                  >
                    {isScanningGpu ? (
                      <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                    ) : (
                      <ScanLine className="h-3 w-3" aria-hidden="true" />
                    )}
                    <span>
                      {isScanningGpu ? "Scanning..." : "Detect my device"}
                    </span>
                  </button>
                )}
              </div>
              <div className="mt-3 grid grid-cols-2 gap-px overflow-hidden rounded-sm border border-[var(--border-subtle)] bg-[var(--border-subtle)] sm:grid-cols-3 lg:grid-cols-5">
                {COMPUTE_MODES.map((c, idx) => {
                  const active = !isHostedApi && computeMode === c.id;
                  const ComputeIcon = c.Icon;
                  const blockedForImage =
                    !isHostedApi &&
                    task === "image" &&
                    (c.id === "cpu-only" || c.id === "mobile-edge");
                  const spanClass =
                    idx === 4 ? "col-span-2 sm:col-span-1" : "";
                  return (
                    <button
                      key={c.id}
                      type="button"
                      disabled={isHostedApi}
                      title={
                        isHostedApi
                          ? "Hardware is managed by the remote API provider"
                          : blockedForImage
                            ? "Image diffusion exceeds CPU-only and phone limits"
                            : undefined
                      }
                      onClick={() => patchSpec({ computeMode: c.id })}
                      className={`${spanClass} group flex flex-col items-start justify-between gap-2 px-3 py-3 text-left text-xs font-semibold transition-colors focus:z-10 focus:outline-none focus:ring-1 focus:ring-inset focus:ring-[var(--accent)] disabled:cursor-not-allowed ${
                        active
                          ? "bg-[var(--bg-surface)] text-[var(--accent-text)] ring-1 ring-inset ring-[var(--accent-border)]"
                          : blockedForImage
                            ? "bg-[var(--bg-card)] text-[var(--text-muted)] opacity-60 hover:bg-[var(--bg-surface)]"
                            : "bg-[var(--bg-card)] text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <ComputeIcon
                        className={`h-6 w-6 transition-colors ${
                          active
                            ? "text-[var(--accent-text)]"
                            : "text-[var(--text-muted)] group-hover:text-[var(--text-primary)]"
                        }`}
                      />
                      <span>{c.label}</span>
                    </button>
                  );
                })}
              </div>
              {/* Clean 2-way Mobile Visitor Fork */}
              {detectedMobileOs &&
                !mobileForkDismissed &&
                computeMode !== "mobile-edge" &&
                !isHostedApi && (
                  <div className="mt-3 flex flex-col justify-between gap-2.5 rounded-sm border border-[var(--accent-border)]/40 bg-[var(--accent-soft)]/50 p-3 sm:flex-row sm:items-center">
                    <div className="min-w-0 text-xs">
                      <p className="font-semibold text-[var(--text-primary)]">
                        Browsing from {detectedMobileOs === "ios" ? "iPhone / iPad" : "Android"}?
                      </p>
                      <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">
                        Switch to Mobile / Edge presets for compact phone models, or stay here for PC / Mac recommendations.
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          patchSpec({ computeMode: "mobile-edge", ramGb: 8 });
                          setMobileForkDismissed(true);
                        }}
                        className="font-tech rounded-xs bg-[var(--accent)] px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)]"
                      >
                        Run on Mobile
                      </button>
                      <button
                        type="button"
                        onClick={() => setMobileForkDismissed(true)}
                        className="font-tech rounded-xs border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 py-1 text-[10px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                      >
                        Checking for PC / Mac
                      </button>
                    </div>
                  </div>
                )}

              {/* Interactive Device Detection Panel (Scanning + Auto-Detected vs Needs Confirmation) */}
              {isScanningGpu && !isHostedApi && (
                <div
                  role="status"
                  aria-live="polite"
                  className="mt-3 flex items-center gap-2.5 rounded-sm border border-[var(--accent-border)]/40 bg-[var(--accent-soft)]/40 px-3 py-2.5 text-xs text-[var(--accent-text)]"
                >
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
                  <span>
                    Scanning your device OS, graphics chip, and browser capabilities...
                  </span>
                </div>
              )}

              {detectedDevice && !isScanningGpu && !isHostedApi && (
                <div
                  aria-live="polite"
                  className="mt-3 space-y-2.5 rounded-sm border border-[var(--accent-border)]/45 bg-[var(--bg-surface)]/80 p-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-tech inline-flex items-center gap-1 rounded-xs bg-[var(--accent)] px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[var(--accent-ink)]">
                        <Check className="h-3 w-3 stroke-[2.5]" aria-hidden="true" />
                        <span>Device Detected</span>
                      </span>
                      <span className="font-semibold text-[var(--text-primary)]">
                        {detectedDevice.hardwareLabel}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setDetectedDevice(null)}
                      aria-label="Dismiss detected hardware"
                      className="rounded-xs p-1 text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 gap-2 border-t border-[var(--border-subtle)] pt-2 text-[11px] sm:grid-cols-2">
                    <div>
                      <p className="font-tech text-[9px] font-semibold uppercase tracking-wider text-[var(--accent-text)]">
                        Auto-detected
                      </p>
                      <p className="mt-0.5 text-[var(--text-secondary)]">
                        OS: <strong className="text-[var(--text-primary)]">{detectedDevice.osLabel}</strong>
                        {detectedDevice.gpuLabel ? ` · ${detectedDevice.gpuLabel}` : ""}
                        {detectedDevice.cpuThreads ? ` · ${detectedDevice.cpuThreads} threads` : ""}
                      </p>
                    </div>
                    <div>
                      <p className="font-tech text-[9px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                        Needs your confirmation
                      </p>
                      <p className="mt-0.5 text-[var(--text-secondary)]">
                        {detectedDevice.isMobilePhone
                          ? detectedDevice.browserMemoryHintGb
                            ? `Browser reports ~${detectedDevice.browserMemoryHintGb} GB (capped at 8 GB on Android) — confirm your real phone RAM (4–24 GB).`
                            : "Safari hides iPhone/iPad RAM for privacy — confirm your real device RAM (4–16 GB)."
                          : detectedDevice.suggestedVramGb !== null
                            ? `Confirm exact GPU VRAM (~${detectedDevice.suggestedVramGb} GB est.) & System RAM.`
                            : detectedDevice.isRamBrowserCapped
                              ? "Browsers hide RAM >= 8 GB — confirm your exact System RAM."
                              : "Confirm exact System RAM on the right."}
                      </p>
                    </div>
                  </div>

                  {detectedDevice.isMobilePhone ? (
                    <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--border-subtle)] pt-2">
                      <span className="font-tech mr-1 text-[10px] text-[var(--text-muted)]">
                        Quick-set RAM:
                      </span>
                      {MOBILE_RAM_PRESETS.map((preset) => (
                        <button
                          key={preset.ramGb}
                          type="button"
                          onClick={() => {
                            setIsCustomRam(false);
                            patchSpec({ computeMode: "mobile-edge", ramGb: preset.ramGb });
                          }}
                          className={`font-tech rounded-xs border px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                            computeMode === "mobile-edge" && !isCustomRam && ramGb === preset.ramGb
                              ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                              : "border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  ) : (
                    computeMode !== detectedDevice.suggestedCompute && (
                      <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-2">
                        <button
                          type="button"
                          onClick={handleApplyDetectedDevice}
                          className="font-tech whitespace-nowrap rounded-xs bg-[var(--accent-soft)] px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--accent-text)] transition-colors hover:bg-[var(--accent)] hover:text-[var(--accent-ink)]"
                        >
                          Switch to {detectedDevice.suggestedComputeLabel}
                        </button>
                      </div>
                    )
                  )}
                </div>
              )}

              {gpuHintNote && !detectedDevice && !isHostedApi && (
                <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
                  <span>{gpuHintNote}</span>
                  <button
                    type="button"
                    onClick={() => setGpuHintNote(null)}
                    aria-label="Dismiss hardware scan note"
                    className="shrink-0 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>

            <div className="min-w-0 space-y-2.5 px-4 py-3.5 sm:px-5 sm:py-4 lg:col-span-5">
              {computeMode === "mobile-edge" && !isHostedApi ? (() => {
                const mobileProfile = resolveMobileProfileForRam(
                  ramGb,
                  detectedMobileOs ?? undefined
                );
                return (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-tech inline-flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--text-muted)]">
                      <IPhoneDeviceIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
                      <span>Phone / Tablet RAM (Unified)</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        if (isCustomRam) {
                          setIsCustomRam(false);
                        } else {
                          setIsCustomRam(true);
                          setCustomRamText(String(ramGb));
                        }
                      }}
                      className="font-tech text-[10px] font-medium text-[var(--accent-text)] hover:underline"
                    >
                      {isCustomRam ? "Quick Presets" : "Custom RAM"}
                    </button>
                  </div>

                  {isCustomRam ? (
                    <div
                      className={`flex items-center overflow-hidden rounded-sm border bg-[var(--bg-surface)] focus-within:ring-1 ${
                        customRamError
                          ? "border-[#ff6b6b] focus-within:ring-[#ff6b6b]"
                          : "border-[var(--accent-border)] focus-within:ring-[var(--accent)]"
                      }`}
                    >
                      <input
                        id="advisor-ram"
                        type="number"
                        inputMode="numeric"
                        min={MIN_CUSTOM_RAM_GB}
                        max={MAX_CUSTOM_MEMORY_GB}
                        step={1}
                        value={customRamText}
                        onKeyDown={blockNonIntegerKeys}
                        onChange={(e) => handleCustomRamChange(e.target.value)}
                        className="font-tech tabular-nums min-w-0 flex-1 bg-transparent py-2 pl-3 pr-2 text-sm font-medium text-[var(--text-primary)] focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                      />
                      <span className="font-tech shrink-0 border-l border-[var(--border-subtle)] px-2.5 py-2 text-xs text-[var(--text-muted)]">
                        GB
                      </span>
                    </div>
                  ) : (
                    <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6 lg:grid-cols-3 xl:grid-cols-6">
                      {MOBILE_RAM_PRESETS.map((preset) => {
                        const active = ramGb === preset.ramGb;
                        return (
                          <button
                            key={preset.ramGb}
                            type="button"
                            title={preset.examples}
                            onClick={() => patchSpec({ ramGb: preset.ramGb })}
                            className={`font-tech rounded-sm border px-2 py-2 text-center text-xs font-semibold transition-colors ${
                              active
                                ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                                : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
                            }`}
                          >
                            {preset.label}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {!customRamError && (
                    <div className="rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 px-3 py-2 text-[11px]">
                      <div className="flex flex-wrap items-center justify-between gap-1">
                        <span className="font-semibold text-[var(--text-primary)]">
                          ~{mobileProfile.usableGb} GB usable for AI apps
                        </span>
                        <span className="font-tech text-[10px] text-[var(--accent-text)]">
                          of {mobileProfile.ramGb} GB total
                        </span>
                      </div>
                      <p className="font-tech mt-0.5 text-[10px] text-[var(--text-muted)]">
                        Fits: {mobileProfile.targetSummary}
                      </p>
                    </div>
                  )}

                  <p className="text-[10px] leading-snug text-[var(--text-muted)]">
                    Phones reserve ~50% RAM for the OS and active apps. Tap your device&apos;s real RAM (2026 phones span 4 GB to 24 GB+).
                  </p>
                </div>
                );
              })() : (
              <div className="grid grid-cols-2 gap-3">
                <div className={`min-w-0 ${needsSystemRam ? "" : "opacity-45"}`}>
                  <div className="flex items-center justify-between gap-1">
                    <label
                      htmlFor="advisor-ram"
                      className="font-tech inline-flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--text-muted)]"
                    >
                      <RamModuleIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
                      <span className="truncate">
                        {computeMode === "apple-silicon" && !isHostedApi
                          ? "Unified Memory"
                          : "System RAM"}
                      </span>
                    </label>
                    {isCustomRam && needsSystemRam && (
                      <button
                        type="button"
                        onClick={handleResetCustomRam}
                        title="Back to RAM presets"
                        className="font-tech inline-flex items-center gap-1 text-[10px] text-[var(--accent-text)] hover:underline"
                      >
                        <RotateCcw className="h-2.5 w-2.5" aria-hidden="true" />
                        <span>Presets</span>
                      </button>
                    )}
                  </div>

                  {isCustomRam && needsSystemRam ? (
                    <div
                      className={`mt-2 flex items-center overflow-hidden rounded-sm border bg-[var(--bg-surface)] focus-within:ring-1 ${
                        customRamError
                          ? "border-[#ff6b6b] focus-within:ring-[#ff6b6b]"
                          : "border-[var(--accent-border)] focus-within:ring-[var(--accent)]"
                      }`}
                    >
                      <input
                        id="advisor-ram"
                        type="number"
                        inputMode="numeric"
                        min={MIN_CUSTOM_RAM_GB}
                        max={MAX_CUSTOM_MEMORY_GB}
                        step={1}
                        value={customRamText}
                        onKeyDown={blockNonIntegerKeys}
                        onChange={(e) => handleCustomRamChange(e.target.value)}
                        className="font-tech tabular-nums min-w-0 flex-1 bg-transparent py-2 pl-3 pr-2 text-sm font-medium text-[var(--text-primary)] focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                      />
                      <span className="font-tech shrink-0 border-l border-[var(--border-subtle)] px-2.5 py-2 text-xs text-[var(--text-muted)]">
                        GB
                      </span>
                    </div>
                  ) : (
                    <select
                      id="advisor-ram"
                      disabled={!needsSystemRam}
                      value={ramGb}
                      onChange={(e) => {
                        if (e.target.value === "__custom__") {
                          setIsCustomRam(true);
                          setCustomRamText(String(ramGb));
                          return;
                        }
                        patchSpec({ ramGb: Number(e.target.value) });
                      }}
                      className="font-tech mt-2 w-full truncate rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-2 pl-3 pr-8 text-sm font-medium text-[var(--text-primary)] focus:border-[var(--accent-border)] focus:outline-none disabled:cursor-not-allowed"
                    >
                      {needsSystemRam ? (
                        <>
                          {ramOptions.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                          <option value="__custom__">Custom RAM (GB)...</option>
                        </>
                      ) : (
                        <option value={ramGb}>
                          {isHostedApi ? "N/A · Provider-managed" : "Host-managed"}
                        </option>
                      )}
                    </select>
                  )}
                </div>

                <div className={`min-w-0 ${needsVram ? "" : "opacity-45"}`}>
                  <div className="flex items-center justify-between gap-1">
                    <label
                      htmlFor="advisor-vram"
                      className="font-tech inline-flex items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--text-muted)]"
                    >
                      <GraphicsCardIcon className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
                      <span>GPU VRAM</span>
                    </label>
                    {isCustomVram && needsVram && (
                      <button
                        type="button"
                        onClick={handleResetCustomVram}
                        title="Back to VRAM presets"
                        className="font-tech inline-flex items-center gap-1 text-[10px] text-[var(--accent-text)] hover:underline"
                      >
                        <RotateCcw className="h-2.5 w-2.5" aria-hidden="true" />
                        <span>Presets</span>
                      </button>
                    )}
                  </div>

                  {isCustomVram && needsVram ? (
                    <div
                      className={`mt-2 flex items-center overflow-hidden rounded-sm border bg-[var(--bg-surface)] focus-within:ring-1 ${
                        customVramError
                          ? "border-[#ff6b6b] focus-within:ring-[#ff6b6b]"
                          : "border-[var(--accent-border)] focus-within:ring-[var(--accent)]"
                      }`}
                    >
                      <input
                        id="advisor-vram"
                        type="number"
                        inputMode="numeric"
                        min={MIN_CUSTOM_VRAM_GB}
                        max={MAX_CUSTOM_MEMORY_GB}
                        step={1}
                        value={customVramText}
                        onKeyDown={blockNonIntegerKeys}
                        onChange={(e) => handleCustomVramChange(e.target.value)}
                        className="font-tech tabular-nums min-w-0 flex-1 bg-transparent py-2 pl-3 pr-2 text-sm font-medium text-[var(--text-primary)] focus:outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                      />
                      <span className="font-tech shrink-0 border-l border-[var(--border-subtle)] px-2.5 py-2 text-xs text-[var(--text-muted)]">
                        GB
                      </span>
                    </div>
                  ) : (
                    <select
                      id="advisor-vram"
                      disabled={!needsVram}
                      value={vramGb}
                      onChange={(e) => {
                        if (e.target.value === "__custom__") {
                          setIsCustomVram(true);
                          setCustomVramText(String(vramGb));
                          return;
                        }
                        patchSpec({ vramGb: Number(e.target.value) });
                      }}
                      className="font-tech mt-2 w-full truncate rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] py-2 pl-3 pr-8 text-sm font-medium text-[var(--text-primary)] focus:border-[var(--accent-border)] focus:outline-none disabled:cursor-not-allowed"
                    >
                      {needsVram ? (
                        <>
                          {vramOptions.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                          <option value="__custom__">
                            Custom VRAM (GB)...
                          </option>
                        </>
                      ) : (
                        <option value={vramGb}>
                          {isHostedApi
                            ? "N/A · Provider-managed"
                            : "N/A (Unified / CPU)"}
                        </option>
                      )}
                    </select>
                  )}
                </div>
              </div>
              )}

              {customRamError && (
                <p role="alert" className="text-[11px] font-medium text-[#ff6b6b]">
                  {customRamError}
                </p>
              )}
              {customVramError && (
                <p role="alert" className="text-[11px] font-medium text-[#ff6b6b]">
                  {customVramError}
                </p>
              )}
              {isCustomVram && needsVram && !customVramError && (
                <p className="text-[11px] leading-snug text-[var(--text-muted)]">
                  Enter total VRAM across 1 or more GPUs (e.g., 160 for 2× H100).
                </p>
              )}
              {isNonStandardCustomRam && (
                <p className="text-[11px] leading-snug text-[var(--text-muted)]">
                  Custom memory cap (e.g., VM, container, or usable RAM).
                </p>
              )}
              {isCustomRam &&
                needsSystemRam &&
                !customRamError &&
                !isNonStandardCustomRam && (
                  <p className="text-[11px] leading-snug text-[var(--text-muted)]">
                    Enter total{" "}
                    {computeMode === "apple-silicon"
                      ? "Unified Memory"
                      : "System RAM"}{" "}
                    in GB (e.g., 48, 96, 512).
                  </p>
                )}
            </div>
          </div>

          {/* Smart Privacy Guardrail for Colab Free T4 */}
          {showColabT4Guardrail && (
            <div
              role="note"
              className="flex items-start gap-2.5 bg-[#f5b72a]/10 px-5 py-3 text-xs leading-relaxed text-[#f5b72a] sm:px-6"
            >
              <AlertTriangle
                className="mt-0.5 h-3.5 w-3.5 shrink-0"
                aria-hidden="true"
              />
              <span>
                Colab Free T4 is a temporary public sandbox and not suitable for
                private/internal production workloads. For private cloud, use a
                dedicated T4/L4 instance (AWS, GCP, or RunPod Secure Cloud).
              </span>
            </div>
          )}

          {/* Row 3: Deployment, Sensitivity, Priority */}
          <div className="grid grid-cols-1 divide-y divide-[var(--border-subtle)] md:grid-cols-3 md:divide-x md:divide-y-0">
            <div className="px-4 py-3.5 sm:px-5 sm:py-4">
              <p className="font-tech text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--accent-text)]">
                03 / Deployment
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {DEPLOYMENT_MODES.filter(
                  (d) => !(strictPrivacy && d.id === "hosted-api")
                ).map((d) => {
                  const active = deploymentMode === d.id;
                  const DeployIcon = d.Icon;
                  const isDisabledOnCloud =
                    computeMode === "cloud-gpu" && d.id === "local-offline";
                  const requiresSwitch =
                    !allowedDeployments.includes(d.id) ||
                    (d.id === "hosted-api" && dataSensitivity === "confidential");
                  return (
                    <button
                      key={d.id}
                      type="button"
                      disabled={isDisabledOnCloud}
                      title={
                        isDisabledOnCloud
                          ? "Cloud GPUs cannot run Local / Offline. Use Private Cloud or select local hardware."
                          : requiresSwitch
                            ? "Will auto-adjust incompatible hardware or privacy setting"
                            : undefined
                      }
                      onClick={() => patchSpec({ deploymentMode: d.id })}
                      className={`inline-flex items-center gap-1.5 rounded-sm border px-2 py-1.5 text-[11px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                        active
                          ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                          : requiresSwitch
                            ? "border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)]/50 text-[var(--text-muted)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
                            : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <DeployIcon className="h-3.5 w-3.5 shrink-0" />
                      <span>{d.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="px-4 py-3.5 sm:px-5 sm:py-4">
              <p className="font-tech text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--accent-text)]">
                04 / Data Sensitivity
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {SENSITIVITY_OPTIONS.map((s) => {
                  const active = dataSensitivity === s.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => patchSpec({ dataSensitivity: s.id })}
                      className={`rounded-sm border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                        active
                          ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {s.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="px-4 py-3.5 sm:px-5 sm:py-4">
              <p className="font-tech text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--accent-text)]">
                05 / Optimization
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {PRIORITY_OPTIONS.map((p) => {
                  const active = priority === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setPriority(p.id)}
                      className={`rounded-sm border px-2 py-1.5 text-[11px] font-medium transition-colors ${
                        active
                          ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                          : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      {p.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Progressive Disclosure: Advanced Privacy, Origin & Custom Notes */}
          {showAdvancedOptions && (
            <div className="divide-y divide-[var(--border-subtle)] bg-[var(--bg-surface)]/35">
              <div className="grid grid-cols-1 divide-y divide-[var(--border-subtle)] md:grid-cols-2 md:divide-x md:divide-y-0">
                <div className="flex items-center justify-between gap-4 px-4 py-3.5 sm:px-5">
                  <div className="min-w-0">
                    <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                      <ShieldCheck
                        className={`h-4 w-4 shrink-0 ${
                          strictPrivacy
                            ? "text-[var(--accent-text)]"
                            : "text-[var(--text-muted)]"
                        }`}
                        aria-hidden="true"
                      />
                      <span>Strict Privacy Mode</span>
                    </p>
                    <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                      Official publishers, safe weight formats, Apache/MIT, no remote code, no Hosted APIs.
                    </p>
                  </div>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={strictPrivacy}
                    onClick={handleToggleStrictPrivacy}
                    className={`font-tech shrink-0 rounded-sm border px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider transition-colors ${
                      strictPrivacy
                        ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                        : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {strictPrivacy ? "On" : "Off"}
                  </button>
                </div>

                <div className="flex flex-col justify-center gap-2 px-4 py-3.5 sm:px-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <label
                      htmlFor="advisor-origin-filter"
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]"
                    >
                      <Globe
                        className="h-4 w-4 shrink-0 text-[var(--text-muted)]"
                        aria-hidden="true"
                      />
                      <span>Model Origin Filter</span>
                    </label>
                    <select
                      id="advisor-origin-filter"
                      value={originFilter}
                      onChange={(e) =>
                        setOriginFilter(e.target.value as AdvisorOriginFilter)
                      }
                      className="font-tech rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] focus:border-[var(--accent-border)] focus:outline-none"
                    >
                      <option value="any">Any Origin</option>
                      <option value="us-eu">US &amp; EU Only</option>
                      <option value="exclude-regions">
                        Exclude Specific Regions
                      </option>
                    </select>
                  </div>

                  {originFilter === "exclude-regions" && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <span className="font-tech text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                        Exclude:
                      </span>
                      {EXCLUDABLE_REGIONS.map((reg) => {
                        const excluded = excludedRegions.includes(reg.code);
                        return (
                          <button
                            key={reg.code}
                            type="button"
                            aria-pressed={excluded}
                            onClick={() => handleToggleExcludedRegion(reg.code)}
                            className={`font-tech rounded-xs border px-2 py-0.5 text-[10px] font-medium transition-colors ${
                              excluded
                                ? "border-[#f5b72a]/50 bg-[#f5b72a]/12 text-[#f5b72a]"
                                : "border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                            }`}
                          >
                            {excluded ? `✕ ${reg.label}` : reg.label}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 px-4 py-3.5 sm:px-5 lg:grid-cols-2">
                <div>
                  <label
                    htmlFor="advisor-usecase"
                    className="font-tech block text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--text-muted)]"
                  >
                    What are you building? (optional)
                  </label>
                  <input
                    id="advisor-usecase"
                    type="text"
                    value={useCase}
                    onChange={(e) => setUseCase(e.target.value)}
                    placeholder="e.g. Internal codebase Q&A tool"
                    className="mt-1 w-full rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-border)] focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="advisor-notes"
                    className="font-tech block text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--text-muted)]"
                  >
                    Extra rules (optional)
                  </label>
                  <input
                    id="advisor-notes"
                    type="text"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="e.g. commercial Apache/MIT license, air-gapped, low latency"
                    className="mt-1 w-full rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-border)] focus:outline-none"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Spec Adjustment / Validation Feedback Strip */}
          {(adjustmentNote ||
            specValidation.errors.length > 0 ||
            specValidation.warnings.length > 0) && (
            <div className="space-y-1.5 bg-[var(--bg-surface)]/80 px-4 py-3 sm:px-5">
              {adjustmentNote && (
                <div className="flex items-start justify-between gap-3 text-xs text-[var(--text-secondary)]">
                  <div className="flex items-start gap-2">
                    <Info
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]"
                      aria-hidden="true"
                    />
                    <span>{adjustmentNote}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setAdjustmentNote(null)}
                    aria-label="Dismiss adjustment note"
                    className="shrink-0 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
              )}

              {specValidation.errors.map((err) => (
                <div
                  key={err}
                  role="alert"
                  className="flex items-start gap-2 text-xs font-medium text-[#ff6b6b]"
                >
                  <XCircle
                    className="mt-0.5 h-3.5 w-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{err}</span>
                </div>
              ))}

              {specValidation.warnings.map((warn) => (
                <div
                  key={warn}
                  className="flex items-start gap-2 text-xs text-[#f5b72a]"
                >
                  <AlertTriangle
                    className="mt-0.5 h-3.5 w-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{warn}</span>
                </div>
              ))}
            </div>
          )}

          {/* Docked Action Footer (Always Above the Fold) */}
          <div className="flex flex-col gap-3 bg-[var(--bg-surface)]/65 px-4 py-3 sm:flex-row sm:items-center sm:justify-between sm:px-5">
            <button
              type="button"
              aria-expanded={showAdvancedOptions}
              onClick={() => setShowAdvancedOptions((prev) => !prev)}
              className="inline-flex items-center gap-2 self-start rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--text-primary)] sm:self-auto"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
              <span>Privacy, Origin &amp; Notes</span>
              {(strictPrivacy ||
                originFilter !== "any" ||
                useCase.trim().length > 0 ||
                notes.trim().length > 0) && (
                <span className="font-tech rounded-xs bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-text)]">
                  Active
                </span>
              )}
              <ChevronDown
                className={`h-3.5 w-3.5 shrink-0 transition-transform ${
                  showAdvancedOptions ? "rotate-180" : ""
                }`}
                aria-hidden="true"
              />
            </button>

            <button
              type="submit"
              disabled={isLoading || !canSubmit}
              className="font-tech inline-flex w-full items-center justify-center gap-2 rounded-sm bg-[var(--accent)] px-6 py-2.5 text-xs font-semibold uppercase tracking-[0.08em] text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45 sm:w-auto sm:min-w-[180px]"
            >
              {isLoading && (
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
              )}
              <span>{isLoading ? "Matching Models..." : "Run Match"}</span>
              {!isLoading && (
                <ArrowRight className="h-3.5 w-3.5 shrink-0 stroke-[2.25]" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
      </form>

      {/* Error State */}
      {error && (
        <div
          role="alert"
          className="flex flex-col items-start justify-between gap-3 rounded-md border border-[#f5b72a]/60 bg-[var(--bg-card)] p-5 sm:flex-row sm:items-center"
        >
          <p className="text-sm font-medium text-[var(--text-primary)]">
            {error}
          </p>
          <button
            type="button"
            onClick={() => void runQuery()}
            className="font-tech shrink-0 rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-1.5 text-xs font-medium uppercase tracking-wider text-[var(--text-primary)] hover:border-[var(--border-hover)]"
          >
            Retry
          </button>
        </div>
      )}

      {/* Results Anchor: smooth-scrolls into view when user runs a match */}
      <div ref={resultsAnchorRef} className="scroll-mt-20 space-y-5">
        {/* Loading Skeleton while matching */}
        {isLoading && <AdvisorResultsSkeleton />}

        {/* Recommendation Results */}
        {!isLoading && result && (
          <AdvisorResultsPanel
            key={`${priority}:${deploymentMode}:${computeMode}:${ramGb}:${vramGb ?? ""}:${result.recommendations.map((r) => r.repoId).join(",") || "empty"}`}
            result={result}
            computeMode={computeMode}
            originFilter={originFilter}
            onSwapToUsEu={handleSwapToUsEu}
            advisorContext={{
              task,
              deploymentMode,
              computeMode,
              ramGb,
              vramGb: needsVram ? vramGb : null,
              mobileOs: detectedMobileOs ?? undefined,
              dataSensitivity,
              priority,
              useCase: useCase.trim() || undefined,
            }}
          />
        )}
      </div>
    </div>
  );
}
