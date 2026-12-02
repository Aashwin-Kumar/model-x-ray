"use client";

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
  /** Label for the hatched OS/wired zone. */
  readonly osLabel?: string;
  /** Label for the KV cache zone (e.g. "KV at 8K"). */
  readonly kvLabel?: string;
  /** Compact mode for dense comparison rows. */
  readonly compact?: boolean;
}

function fmt(val: number): string {
  if (val >= 100) return String(Math.round(val));
  const rounded = Math.round(val * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded}.0` : String(rounded);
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
 * headroom — or highlights exact overflow past physical device limits.
 */
export function XRayMemoryBar({
  installedTotal,
  osReserved,
  weights,
  kvCache,
  runtimeBuffers = 0,
  unit,
  osLabel = "OS & system reserve",
  kvLabel = "KV cache",
  compact = false,
}: XRayMemoryBarProps) {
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

  const overflowPct = isOverflow ? pct(overflowAmount) : 0;
  const installedCeilingPct = isOverflow ? pct(safeInstalled) : 100;
  const ticks = buildScaleTicks(scaleMax);

  if (compact) {
    return (
      <div className="space-y-1.5">
        <div
          aria-hidden="true"
          className="relative flex h-2.5 w-full overflow-hidden rounded-xs border border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
        >
          {osPct > 0 && (
            <div
              className="mxr-os-hatch h-full border-r border-[var(--border-subtle)]"
              style={{ width: `${osPct}%` }}
            />
          )}
          {weightsPct > 0 && (
            <div
              className="h-full bg-[var(--accent)]"
              style={{ width: `${weightsPct}%` }}
            />
          )}
          {kvPct + bufPct > 0 && (
            <div
              className="h-full bg-[var(--kv-segment)]"
              style={{ width: `${kvPct + bufPct}%` }}
            />
          )}
          {overflowPct > 0 && (
            <div
              className="mxr-overflow-stripes h-full border-l border-[#f5b72a]"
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
      <div
        aria-hidden="true"
        className="relative flex h-6 w-full overflow-hidden rounded-xs border border-[var(--border-subtle)] bg-[var(--bg-canvas)]"
      >
        {osPct > 0 && (
          <div
            title={`${osLabel}: ${fmt(safeOs)} ${unit}`}
            className="mxr-os-hatch h-full border-r border-[var(--border-hover)] transition-all duration-300"
            style={{ width: `${osPct}%` }}
          />
        )}
        {weightsPct > 0 && (
          <div
            title={`Model weights: ${fmt(safeWeights)} ${unit}`}
            className="h-full bg-[var(--accent)] transition-all duration-300"
            style={{ width: `${weightsPct}%` }}
          />
        )}
        {kvPct > 0 && (
          <div
            title={`${kvLabel}: ${fmt(safeKv)} ${unit}`}
            className="h-full border-l border-[var(--bg-canvas)]/40 bg-[var(--kv-segment)] transition-all duration-300"
            style={{ width: `${kvPct}%` }}
          />
        )}
        {bufPct > 0 && (
          <div
            title={`Runtime & activation buffers: ${fmt(safeBuf)} ${unit}`}
            className="h-full border-l border-[var(--bg-canvas)]/40 bg-[var(--buf-segment)] transition-all duration-300"
            style={{ width: `${bufPct}%` }}
          />
        )}
        {overflowPct > 0 && (
          <div
            title={`Exceeds ${fmt(safeInstalled)} ${unit} physical capacity by ${fmt(overflowAmount)} ${unit}`}
            className="mxr-overflow-stripes h-full border-l-2 border-[#f5b72a] transition-all duration-300"
            style={{ width: `${overflowPct}%` }}
          />
        )}
        {isOverflow && (
          <div
            className="pointer-events-none absolute inset-y-0 border-r-2 border-[#f5b72a]"
            style={{ left: `${installedCeilingPct}%` }}
          />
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

      {/* Compact Inline Swatch Legend with Middle-Dot Micro-Syntax */}
      <div className="font-tech tabular-nums flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-0.5 text-[11px] leading-snug text-[var(--text-secondary)]">
        {safeOs > 0 && (
          <span className="inline-flex items-center gap-1.5">
            <span className="mxr-os-hatch inline-block h-2.5 w-2.5 shrink-0 border border-[var(--border-hover)]" />
            <span>
              {osLabel}{" "}
              <span className="text-[var(--text-primary)]">
                {fmt(safeOs)} {unit}
              </span>
            </span>
          </span>
        )}

        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 shrink-0 bg-[var(--accent)]" />
          <span>
            Weights{" "}
            <span className="font-medium text-[var(--text-primary)]">
              {fmt(safeWeights)} {unit}
            </span>
          </span>
        </span>

        {safeKv > 0 && (
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 shrink-0 bg-[var(--kv-segment)]" />
            <span>
              {kvLabel}{" "}
              <span className="text-[var(--text-primary)]">
                {fmt(safeKv)} {unit}
              </span>
            </span>
          </span>
        )}

        {safeBuf > 0 && (
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 shrink-0 bg-[var(--buf-segment)]" />
            <span>
              Buffers{" "}
              <span className="text-[var(--text-primary)]">
                {fmt(safeBuf)} {unit}
              </span>
            </span>
          </span>
        )}

        {isOverflow ? (
          <span className="inline-flex items-center gap-1.5 text-[#f5b72a]">
            <span className="mxr-overflow-stripes inline-block h-2.5 w-2.5 shrink-0 border border-[#f5b72a]" />
            <span className="font-semibold">
              +{fmt(overflowAmount)} {unit} over {fmt(safeInstalled)} {unit} cap
            </span>
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]">
            <span className="inline-block h-2.5 w-2.5 shrink-0 border border-[var(--border-subtle)] bg-[var(--bg-canvas)]" />
            <span>
              {fmt(freeHeadroom)} {unit} free
            </span>
          </span>
        )}
      </div>
    </div>
  );
}
