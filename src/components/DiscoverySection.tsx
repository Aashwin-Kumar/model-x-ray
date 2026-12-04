"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Activity,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Heart,
  RefreshCw,
  Scale,
  Zap,
} from "lucide-react";
import type { HardwareCheckInput } from "@/lib/analyzer/compatibility-engine";
import type { DiscoveryFeed, DiscoveryModelItem } from "@/lib/analyzer/types";
import { getCachedDiscoveryFeed, setCachedDiscoveryFeed } from "@/lib/client-cache";
import { loadHardwareProfile } from "@/lib/hardware-persistence";
import { estimateQuickHardwareBudget } from "@/lib/shortlist-store";

interface DiscoverySectionProps {
  onSelectModel: (repoId: string) => void;
}

function formatCompact(value: number): string {
  return new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);
}

function formatShortDate(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(date);
}

function cleanTaskName(taskLabel: string): string {
  return taskLabel.replace(/\s*\([^)]*\)\s*/g, "").trim();
}

function formatProviderName(provider: string | null): string {
  if (!provider) return "Live endpoint";
  if (provider === "hf-inference") return "HF Inference";
  return provider
    .split(/[-_]/)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function DiscoverySection({ onSelectModel }: DiscoverySectionProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [items, setItems] = useState<readonly DiscoveryModelItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(true);
  const [savedHardware, setSavedHardware] = useState<HardwareCheckInput | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);

  // Hydrate saved user hardware once on mount for O(1) per-card fit badges
  useEffect(() => {
    setSavedHardware(loadHardwareProfile());
  }, []);

  const quickBudget = useMemo(
    () => (savedHardware ? estimateQuickHardwareBudget(savedHardware) : null),
    [savedHardware]
  );

  const updateScrollButtons = useCallback(() => {
    const el = trackRef.current;
    if (!el) return;
    setCanScrollLeft(el.scrollLeft > 8);
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 8);
  }, []);

  useEffect(() => {
    if (!isExpanded || hasLoadedOnce) {
      return;
    }

    let cancelled = false;
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 15000);

    const applyFeed = (data: DiscoveryFeed) => {
      const trending =
        data.collections.find((c) => c.id === "trending")?.items ??
        data.collections[0]?.items ??
        [];
      if (!cancelled) {
        setItems(trending);
        setHasLoadedOnce(true);
      }
    };

    const cached = getCachedDiscoveryFeed();
    if (cached) {
      window.clearTimeout(timeoutId);
      applyFeed(cached);
      setLoading(false);
      setLoadFailed(false);
      return () => {
        cancelled = true;
      };
    }

    setLoading(true);
    setLoadFailed(false);

    async function load() {
      try {
        const res = await fetch("/api/discover", { signal: controller.signal });
        if (!res.ok) {
          if (!cancelled) setLoadFailed(true);
          return;
        }
        const data = (await res.json()) as DiscoveryFeed;
        if ((data.collections[0]?.items.length ?? 0) > 0) {
          setCachedDiscoveryFeed(data);
        }
        applyFeed(data);
      } catch {
        if (!cancelled) setLoadFailed(true);
      } finally {
        window.clearTimeout(timeoutId);
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
      controller.abort();
    };
  }, [isExpanded, hasLoadedOnce, retryCount]);

  useEffect(() => {
    if (!isExpanded) return;
    updateScrollButtons();
    const el = trackRef.current;
    if (!el) return;
    el.addEventListener("scroll", updateScrollButtons, { passive: true });
    window.addEventListener("resize", updateScrollButtons);
    return () => {
      el.removeEventListener("scroll", updateScrollButtons);
      window.removeEventListener("resize", updateScrollButtons);
    };
  }, [isExpanded, items, updateScrollButtons]);

  const scrollByCards = (direction: -1 | 1) => {
    const el = trackRef.current;
    if (!el) return;
    const distance = Math.max(340, Math.round(el.clientWidth * 0.8));
    el.scrollBy({ left: direction * distance, behavior: "smooth" });
  };

  return (
    <section
      aria-labelledby="trending-models-heading"
      className="space-y-4 pt-4"
    >
      {/* Prominent Immediate Headline + Expandable Trigger */}
      <button
        type="button"
        onClick={() => setIsExpanded((prev) => !prev)}
        aria-expanded={isExpanded}
        aria-controls="trending-models-panel"
        className="group flex w-full items-center justify-between gap-3 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 py-3.5 text-left transition-colors hover:border-[var(--border-hover)] hover:bg-[var(--bg-surface)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] sm:gap-4 sm:px-6 sm:py-4"
      >
        <div className="min-w-0 flex-1">
          <p className="font-tech text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--accent-text)]">
            Live Model Telemetry
          </p>
          <h2
            id="trending-models-heading"
            className="mt-1 text-base font-semibold tracking-tight text-[var(--text-primary)] sm:text-xl"
          >
            Trending Open-Weight Models
          </h2>
          <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-secondary)] sm:text-sm">
            Explore what is gaining momentum across open-weight models right now
          </p>
        </div>

        <span className="font-tech inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors group-hover:border-[var(--accent-border)] group-hover:text-[var(--accent-text)]">
          <span>{isExpanded ? "Hide" : "Explore"}</span>
          <ChevronDown
            className={`h-4 w-4 transition-transform duration-200 ${
              isExpanded ? "rotate-180" : ""
            }`}
            aria-hidden="true"
          />
        </span>
      </button>

      {/* Expandable Dropdown Panel */}
      {isExpanded && (
        <div
          id="trending-models-panel"
          className="mxr-fade-in space-y-4 pt-1"
        >
          {loading && (
            <div
              role="status"
              aria-live="polite"
              className="flex items-center gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-5 py-4 text-sm text-[var(--text-secondary)]"
            >
              <span
                aria-hidden="true"
                className="mxr-breathe inline-block h-2 w-2 rounded-full bg-[var(--accent)]"
              />
              <span>Loading trending models from Hugging Face…</span>
            </div>
          )}

          {!loading && loadFailed && items.length === 0 && (
            <div className="flex flex-col items-start justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5 sm:flex-row sm:items-center">
              <p className="text-sm text-[var(--text-secondary)]">
                Couldn’t load trending models right now.
              </p>
              <button
                type="button"
                onClick={() => setRetryCount((c) => c + 1)}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--border-hover)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Retry
              </button>
            </div>
          )}

          {!loading && !loadFailed && items.length === 0 && (
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-5 py-4 text-sm text-[var(--text-secondary)]">
              No trending models are available right now.
            </div>
          )}

          {items.length > 0 && (
            <>
              {/* Subtitle + Carousel Controls */}
              <div className="flex items-center justify-between gap-4">
                <p className="text-xs text-[var(--text-secondary)] sm:text-sm">
                  Ranked by live Hugging Face momentum · Community activity
                  reflects recent interest, not benchmark quality
                </p>

                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => scrollByCards(-1)}
                    disabled={!canScrollLeft}
                    aria-label="Previous trending models"
                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-primary)] transition-colors hover:border-[var(--border-hover)] hover:bg-[var(--bg-surface)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] focus:ring-offset-2 focus:ring-offset-[var(--bg-canvas)] disabled:pointer-events-none disabled:opacity-35"
                  >
                    <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => scrollByCards(1)}
                    disabled={!canScrollRight}
                    aria-label="Next trending models"
                    className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-primary)] transition-colors hover:border-[var(--border-hover)] hover:bg-[var(--bg-surface)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] focus:ring-offset-2 focus:ring-offset-[var(--bg-canvas)] disabled:pointer-events-none disabled:opacity-35"
                  >
                    <ChevronRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* Horizontal Carousel of Spec Cards */}
      <div
        ref={trackRef}
        className="flex snap-x snap-mandatory gap-4 overflow-x-auto pb-3 pt-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:-mx-2 sm:gap-5 sm:px-2"
      >
        {items.map((item, index) => {
          const rankLabel = `#${String(index + 1).padStart(2, "0")}`;
          const hasSize = item.parameterDisplay !== "Unknown";
          const taskDisplay =
            item.taskLabel !== "Unspecified Task"
              ? cleanTaskName(item.taskLabel)
              : null;
          const updatedDate = formatShortDate(item.lastModified);

          // Build clean snapshot cells dynamically so unavailable metadata is never forced
          const snapshotCells: Array<{
            label: string;
            Icon: typeof Activity;
            value: ReactNode;
          }> = [];

          if (item.downloads30d > 0 || item.likes > 0) {
            snapshotCells.push({
              label: "30d Activity",
              Icon: Activity,
              value: (
                <span className="inline-flex flex-wrap items-center gap-2.5">
                  {item.downloads30d > 0 && (
                    <span
                      title="30-day downloads"
                      className="inline-flex items-center gap-1"
                    >
                      <Download className="h-3 w-3 text-[var(--accent)]" aria-hidden="true" />
                      <span>{formatCompact(item.downloads30d)}</span>
                    </span>
                  )}
                  {item.likes > 0 && (
                    <span
                      title="Likes"
                      className="inline-flex items-center gap-1 text-[var(--text-secondary)]"
                    >
                      <Heart className="h-3 w-3 fill-[var(--accent)] text-[var(--accent)]" aria-hidden="true" />
                      <span>{formatCompact(item.likes)}</span>
                    </span>
                  )}
                </span>
              ),
            });
          }

          if (item.licenseName) {
            snapshotCells.push({
              label: "License",
              Icon: Scale,
              value: item.licenseName,
            });
          }

          if (item.hostedInference) {
            snapshotCells.push({
              label: "Hosted API",
              Icon: Zap,
              value: formatProviderName(item.hostedProviderName),
            });
          }

          if (updatedDate) {
            snapshotCells.push({
              label: "Updated",
              Icon: Clock,
              value: updatedDate,
            });
          }

          return (
            <button
              key={item.repoId}
              type="button"
              onClick={() => onSelectModel(item.repoId)}
              className="group flex w-[calc(100vw-2.5rem)] max-w-[340px] shrink-0 snap-start flex-col justify-between overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] text-left transition-colors duration-150 hover:border-[var(--border-hover)] hover:bg-[var(--bg-surface)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] sm:w-[356px] sm:max-w-none"
            >
              {/* Zone 1: Top Trending Rank & Publisher Bar */}
              <div>
                <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-2.5 text-xs transition-colors">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="font-tech rounded bg-[var(--accent-soft)] px-1.5 py-0.5 text-[11px] font-semibold text-[var(--accent-text)]">
                      {rankLabel}
                    </span>
                    <span className="truncate font-medium text-[var(--text-secondary)]">
                      {item.author}
                    </span>
                  </div>

                  {quickBudget && item.parameterBillions !== null ? (() => {
                    const estQ4Gb = Math.max(
                      0.4,
                      Math.round((item.parameterBillions * 0.62 + 0.5) * 10) / 10
                    );
                    const fits = estQ4Gb <= quickBudget.usableGiB;
                    return (
                      <span
                        title={`Estimated Q4 footprint (~${estQ4Gb} GB) vs. ${quickBudget.usableGiB} GiB usable on ${quickBudget.shortDeviceLabel}`}
                        className={`font-tech tabular-nums shrink-0 rounded-xs px-1.5 py-0.5 text-[10px] font-semibold ${
                          fits
                            ? "bg-[var(--accent-soft)] text-[var(--accent-text)]"
                            : "bg-[var(--badge-negative-bg)] text-[var(--text-muted)]"
                        }`}
                      >
                        {fits ? "Fits your device" : `Needs ~${estQ4Gb} GB`}
                      </span>
                    );
                  })() : item.trendingScore !== null && item.trendingScore > 0 ? (
                    <span className="font-tech tabular-nums shrink-0 text-[11px] font-medium text-[var(--text-muted)]">
                      Score {Math.round(item.trendingScore).toLocaleString()}
                    </span>
                  ) : null}
                </div>

                {/* Zone 2: Model Name + Core Capability & Size */}
                <div className="px-5 pb-4 pt-4">
                  <h3 className="line-clamp-1 text-[18px] font-bold leading-snug tracking-tight text-[var(--text-primary)] group-hover:text-[var(--accent-text)]">
                    {item.modelName}
                  </h3>

                  {(taskDisplay || hasSize) && (
                    <div className="mt-2.5 flex flex-wrap items-center gap-2 text-xs">
                      {taskDisplay && (
                        <span className="font-medium text-[var(--text-secondary)]">
                          {taskDisplay}
                        </span>
                      )}
                      {taskDisplay && hasSize && (
                        <span aria-hidden="true" className="text-[var(--text-muted)]">
                          ·
                        </span>
                      )}
                      {hasSize && (
                        <span className="font-tech font-semibold text-[var(--text-primary)]">
                          {item.parameterDisplay} params
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Zone 3: Architectural Model Snapshot Grid */}
              {snapshotCells.length > 0 && (
                <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-[var(--border-subtle)] bg-[var(--bg-card)] px-5 py-3.5">
                  {snapshotCells.slice(0, 4).map((cell) => {
                    const CellIcon = cell.Icon;
                    return (
                      <div key={cell.label} className="min-w-0">
                        <dt className="font-tech inline-flex items-center gap-1 text-[10px] font-medium uppercase tracking-[0.06em] text-[var(--text-muted)]">
                          <CellIcon className="h-3 w-3 opacity-80" aria-hidden="true" />
                          <span>{cell.label}</span>
                        </dt>
                        <dd className="mt-0.5 text-xs font-semibold tabular-nums leading-snug text-[var(--text-primary)]">
                          {cell.value}
                        </dd>
                      </div>
                    );
                  })}
                </dl>
              )}
            </button>
          );
        })}
      </div>
            </>
          )}
        </div>
      )}
    </section>
  );
}
