"use client";

import { useState } from "react";
import type { ReserveMode } from "@/lib/analyzer/compatibility-engine";

type MemorySegmentId = "os" | "weights" | "kv" | "buffers" | "free" | "overflow";

interface XRayMemoryBarProps {
  /** Total installed physical memory on the device (e.g. 16 GiB or 16 GB). */
  readonly installedTotal: number;
  /** Memory reserved by OS / kernel / open apps. */
  readonly osReserved: number;
  /** Model weight memory footprint. */
  readonly weights: number;
  /** Context KV-cache footprint (0 for non-LLM encoders/ASR/diffusion). */
  readonly kvCache: number;
  /** Compute activation & framework runtime buffers. */
  readonly runtimeBuffers?: number;
  /** Unit label ("GiB" for byte-exact Analyzer, "GB" for Advisor). */
  readonly unit: "GiB" | "GB";
  /** Label for the physical memory pool (e.g. "RAM", "VRAM", "Unified Memory") so total is never mislabeled "budget". */
  readonly memoryKindLabel?: string;
  /** Label for the hatched OS/wired zone. */
  readonly osLabel?: string;
  /** Label for the KV cache zone (e.g. "KV at 8K"). */
  readonly kvLabel?: string;
  /** Optional pre-formatted exact MiB/GiB label for small KV values (e.g. `224 MiB`). */
  readonly kvExactDisplay?: string;
  /** Compact mode for dense comparison rows. */
  readonly compact?: boolean;
  /** Optional Desktop vs Headless OS reserve toggle rendered next to OS reserve. */
  readonly reserveMode?: ReserveMode;
  readonly onToggleReserveMode?: (mode: ReserveMode) => void;
}

function fmt(val: number): string {
  if (val >= 100) return String(Math.round(val));
  const rounded = Math.round(val * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded}.0` : String(rounded);
}

function fmtUnit(val: number, unit: "GiB" | "GB"): string {
  if (unit === "GiB" && val > 0 && val < 1) {
    const mib = Math.round(val * 1024);
    if (mib > 0) return `${mib.toLocaleString("en-US")} MiB`;
  }
  return `${fmt(val)} ${unit}`;
}

function buildScaleTicks(maxScale: number): readonly number[] {
  if (maxScale <= 0) return [0];
  return [
    0,
    Math.round(maxScale * 0.25 * 10) / 10,
    Math.round(maxScale * 0.5 * 10) / 10,
    Math.round(maxScale * 0.75 * 10) / 10,
    Math.round(maxScale * 10) / 10,
  ];
}

/**
 * Calibrated Full-RAM X-Ray Ruler Bar.
 * Visualizes 100% of installed physical memory divided into OS/wired reserve (hatched),
 * model weights (primary accent), KV cache (secondary phosphor), runtime buffers, and free
 * headroom — or highlights exact overflow past physical/usable budget with a dashed threshold line.
 */
export function XRayMemoryBar({
  installedTotal,
  osReserved,
  weights,
  kvCache,
  runtimeBuffers = 0,
  unit,
  memoryKindLabel = "RAM/VRAM",
  osLabel = "OS Reserve",
  kvLabel = "KV cache",
  kvExactDisplay,
  compact = false,
  reserveMode,
  onToggleReserveMode,
}: XRayMemoryBarProps) {
  const [hoveredSegment, setHoveredSegment] = useState<MemorySegmentId | null>(
    null
  );

  const safeInstalled = Math.max(1, installedTotal);
  const safeOs = Math.max(0, osReserved);
  const safeWeights = Math.max(0, weights);
  const safeKv = Math.max(0, kvCache);
  const safeBuf = Math.max(0, runtimeBuffers);

  const totalUsed = safeOs + safeWeights + safeKv + safeBuf;
  const isOverflow = totalUsed > safeInstalled + 0.02;
  const scaleMax = isOverflow ? totalUsed : safeInstalled;
  const freeHeadroom = Math.max(0, safeInstalled - totalUsed);
  const overflowAmount = Math.max(0, totalUsed - safeInstalled);

  const pct = (v: number) => Math.max(0, Math.min(100, (v / scaleMax) * 100));

  const osPct = pct(safeOs);
  const fitsWithinInstalledWeights = isOverflow
    ? Math.max(0, Math.min(safeWeights, safeInstalled - safeOs))
    : safeWeights;
  const weightsPct = pct(fitsWithinInstalledWeights);

  const remainingBeforeCapAfterWeights = Math.max(
    0,
    safeInstalled - safeOs - fitsWithinInstalledWeights
  );
  const fitsKv = isOverflow
    ? Math.min(safeKv, remainingBeforeCapAfterWeights)
    : safeKv;
  const kvPct = pct(fitsKv);

  const remainingBeforeCapAfterKv = Math.max(
    0,
    remainingBeforeCapAfterWeights - fitsKv
  );
  const fitsBuf = isOverflow
    ? Math.min(safeBuf, remainingBeforeCapAfterKv)
    : safeBuf;
  const bufPct = pct(fitsBuf);

  const freePct = !isOverflow ? pct(freeHeadroom) : 0;
  const overflowPct = isOverflow ? pct(overflowAmount) : 0;
  const installedCeilingPct = isOverflow ? pct(safeInstalled) : 100;
  const ticks = buildScaleTicks(scaleMax);

  const segStateClass = (id: MemorySegmentId): string => {
    if (!hoveredSegment) return "opacity-100";
    return hoveredSegment === id
      ? "opacity-100 brightness-110"
      : "opacity-35";
  };

  const legendStateClass = (id: MemorySegmentId): string => {
    if (!hoveredSegment) {
      return "rounded-xs px-1 -mx-1 py-0.5 transition-colors duration-150 hover:bg-[var(--bg-surface)]";
    }
    if (hoveredSegment === id) {
      return "rounded-xs px-1 -mx-1 py-0.5 bg-[var(--bg-surface)] text-[var(--text-primary)] ring-1 ring-[var(--border-hover)] transition-colors duration-150";
    }
    return "rounded-xs px-1 -mx-1 py-0.5 opacity-45 transition-opacity duration-150";
  };

  if (compact) {
    return (
      <div className="space-y-1.5">
        <div
          aria-hidden="true"
          className="relative flex h-2.5 w-full overflow-hidden rounded-xs border border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
        >
          {osPct > 0 && (
            <div
              className="mxr-os-hatch h-full border-r border-[var(--border-subtle)] transition-[width] duration-150 ease-out"
              style={{ width: `${osPct}%` }}
            />
          )}
          {weightsPct > 0 && (
            <div
              className="h-full bg-[var(--accent)] transition-[width] duration-150 ease-out"
              style={{ width: `${weightsPct}%` }}
            />
          )}
          {kvPct + bufPct > 0 && (
            <div
              className="h-full bg-[var(--kv-segment)] transition-[width] duration-150 ease-out"
              style={{ width: `${kvPct + bufPct}%` }}
            />
          )}
          {overflowPct > 0 && (
            <div
              className="mxr-overflow-stripes h-full border-l border-dashed border-[var(--oom-line)] transition-[width] duration-150 ease-out"
              style={{ width: `${overflowPct}%` }}
            />
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      {/* Segmented Full-RAM Diagnostic Track */}
      <div className="relative">
        <div
          onMouseLeave={() => setHoveredSegment(null)}
          className="relative flex h-6 w-full overflow-hidden rounded-xs border border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
        >
          {osPct > 0 && (
            <div
              onMouseEnter={() => setHoveredSegment("os")}
              title={`${osLabel}: ${fmt(safeOs)} ${unit}`}
              className={`mxr-os-hatch h-full cursor-default border-r border-[var(--border-hover)] transition-[width,opacity,filter] duration-150 ease-out ${segStateClass("os")}`}
              style={{ width: `${osPct}%` }}
            />
          )}
          {weightsPct > 0 && (
            <div
              onMouseEnter={() => setHoveredSegment("weights")}
              title={`Model weights: ${fmt(safeWeights)} ${unit}`}
              className={`h-full cursor-default bg-[var(--accent)] transition-[width,opacity,filter] duration-150 ease-out ${segStateClass("weights")}`}
              style={{ width: `${weightsPct}%` }}
            />
          )}
          {kvPct > 0 && (
            <div
              onMouseEnter={() => setHoveredSegment("kv")}
              title={`${kvLabel}: ${fmt(safeKv)} ${unit}`}
              className={`h-full cursor-default border-l border-[var(--bg-canvas)]/40 bg-[var(--kv-segment)] transition-[width,opacity,filter] duration-150 ease-out ${segStateClass("kv")}`}
              style={{ width: `${kvPct}%` }}
            />
          )}
          {bufPct > 0 && (
            <div
              onMouseEnter={() => setHoveredSegment("buffers")}
              title={`Runtime & activation buffers: ${fmt(safeBuf)} ${unit}`}
              className={`h-full cursor-default border-l border-[var(--bg-canvas)]/40 bg-[var(--buf-segment)] transition-[width,opacity,filter] duration-150 ease-out ${segStateClass("buffers")}`}
              style={{ width: `${bufPct}%` }}
            />
          )}
          {!isOverflow && freePct > 0 && (
            <div
              onMouseEnter={() => setHoveredSegment("free")}
              title={`Free headroom: ${fmt(freeHeadroom)} ${unit}`}
              className={`h-full cursor-default transition-[width,opacity,background-color] duration-150 ease-out ${
                hoveredSegment === "free"
                  ? "bg-[var(--text-muted)]/18"
                  : "bg-transparent"
              }`}
              style={{ width: `${freePct}%` }}
            />
          )}
          {overflowPct > 0 && (
            <div
              onMouseEnter={() => setHoveredSegment("overflow")}
              title={`Exceeds ${fmt(safeInstalled)} ${unit} Total ${memoryKindLabel} by +${fmt(overflowAmount)} ${unit}`}
              className={`mxr-overflow-stripes h-full cursor-default transition-[width,opacity,filter] duration-150 ease-out ${segStateClass("overflow")}`}
              style={{ width: `${overflowPct}%` }}
            />
          )}
          {isOverflow && (
            <div
              aria-hidden="true"
              title={`Total ${memoryKindLabel} (${fmt(safeInstalled)} ${unit})`}
              className="pointer-events-none absolute inset-y-0 z-10 border-r-2 border-dashed border-[var(--oom-line)] transition-[left] duration-150 ease-out"
              style={{ left: `${installedCeilingPct}%` }}
            />
          )}
        </div>

        {/* Explicit +X.X GiB over callout tag anchored on OOM */}
        {isOverflow && (
          <div className="mt-1 flex items-center justify-between gap-2 text-[10px] font-tech tabular-nums">
            <span className="text-[var(--text-muted)]">
              Dashed line = Total {memoryKindLabel} ({fmt(safeInstalled)} {unit})
            </span>
            <span className="rounded-xs bg-[var(--oom-soft)] px-1.5 py-0.5 font-semibold text-[var(--oom-text)]">
              +{fmt(overflowAmount)} {unit} over
            </span>
          </div>
        )}
      </div>

      {/* Calibrated Scale Ticks */}
      <div
        aria-hidden="true"
        className="font-tech tabular-nums flex items-center justify-between text-[10px] text-[var(--text-muted)]"
      >
        {ticks.map((t, idx) => (
          <span key={idx}>
            {idx === ticks.length - 1
              ? `${Number.isInteger(t) ? t : t.toFixed(1)} ${unit}`
              : Number.isInteger(t)
                ? t
                : t.toFixed(1)}
          </span>
        ))}
      </div>

      {/* Compact Inline Swatch Legend with Bidirectional Cross-Highlighting */}
      <div
        onMouseLeave={() => setHoveredSegment(null)}
        className="font-tech tabular-nums flex flex-wrap items-center gap-x-3 gap-y-2 pt-0.5 text-[11px] leading-snug text-[var(--text-secondary)]"
      >
        {safeOs > 0 && (
          <div
            onMouseEnter={() => setHoveredSegment("os")}
            className={`flex min-w-0 cursor-default ${
              onToggleReserveMode && reserveMode
                ? "w-full flex-col items-start gap-2 sm:w-auto sm:flex-row sm:items-center sm:gap-2"
                : "inline-flex items-center gap-1.5"
            } ${legendStateClass("os")}`}
          >
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <span className="mxr-os-hatch inline-block h-2.5 w-2.5 shrink-0 border border-[var(--border-hover)]" />
              <span className="min-w-0">
                <span className="sm:hidden">OS reserve:</span>
                <span className="hidden sm:inline">{osLabel}</span>{" "}
                <span className="whitespace-nowrap text-[var(--text-primary)]">
                  {fmt(safeOs)} {unit}
                </span>
              </span>
            </span>
            {onToggleReserveMode && reserveMode && (
              <span
                role="group"
                aria-label="OS reserve profile"
                className="inline-flex shrink-0 items-center overflow-hidden rounded-xs border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[10px]"
              >
                <button
                  type="button"
                  onClick={() => onToggleReserveMode("desktop")}
                  className={`cursor-pointer whitespace-nowrap px-2 py-0.5 font-semibold transition-colors ${
                    reserveMode === "desktop"
                      ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  Desktop
                </button>
                <button
                  type="button"
                  onClick={() => onToggleReserveMode("headless")}
                  className={`cursor-pointer whitespace-nowrap border-l border-[var(--border-subtle)] px-2 py-0.5 font-semibold transition-colors ${
                    reserveMode === "headless"
                      ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  Headless
                </button>
              </span>
            )}
          </div>
        )}

        <span
          onMouseEnter={() => setHoveredSegment("weights")}
          className={`inline-flex cursor-default items-center gap-1.5 ${legendStateClass("weights")}`}
        >
          <span className="inline-block h-2.5 w-2.5 shrink-0 bg-[var(--accent)]" />
          <span>
            Weights{" "}
            <span className="whitespace-nowrap font-medium text-[var(--text-primary)]">
              {fmt(safeWeights)} {unit}
            </span>
          </span>
        </span>

        {safeKv > 0 && (
          <span
            onMouseEnter={() => setHoveredSegment("kv")}
            className={`inline-flex cursor-default items-center gap-1.5 ${legendStateClass("kv")}`}
          >
            <span className="inline-block h-2.5 w-2.5 shrink-0 bg-[var(--kv-segment)]" />
            <span>
              {kvLabel}{" "}
              <span className="whitespace-nowrap text-[var(--text-primary)]">
                {kvExactDisplay ?? fmtUnit(safeKv, unit)}
              </span>
            </span>
          </span>
        )}

        {safeBuf > 0 && (
          <span
            onMouseEnter={() => setHoveredSegment("buffers")}
            className={`inline-flex cursor-default items-center gap-1.5 ${legendStateClass("buffers")}`}
          >
            <span className="inline-block h-2.5 w-2.5 shrink-0 bg-[var(--buf-segment)]" />
            <span>
              Buffers{" "}
              <span className="whitespace-nowrap text-[var(--text-primary)]">
                {fmtUnit(safeBuf, unit)}
              </span>
            </span>
          </span>
        )}

        {isOverflow ? (
          <span
            onMouseEnter={() => setHoveredSegment("overflow")}
            className={`inline-flex cursor-default items-center gap-1.5 text-[var(--oom-text)] ${legendStateClass("overflow")}`}
          >
            <span className="mxr-overflow-stripes inline-block h-2.5 w-2.5 shrink-0 border border-[var(--oom-line)]" />
            <span className="whitespace-nowrap font-semibold">
              +{fmt(overflowAmount)} {unit} over {fmt(safeInstalled)} {unit} Total {memoryKindLabel}
            </span>
          </span>
        ) : (
          <span
            onMouseEnter={() => setHoveredSegment("free")}
            className={`inline-flex cursor-default items-center gap-1.5 text-[var(--text-muted)] ${legendStateClass("free")}`}
          >
            <span className="inline-block h-2.5 w-2.5 shrink-0 border border-[var(--border-subtle)] bg-[var(--bg-canvas)]" />
            <span className="whitespace-nowrap">
              Free Headroom ({fmt(freeHeadroom)} {unit})
            </span>
          </span>
        )}
      </div>
    </div>
  );
}
