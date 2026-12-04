"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  ArrowUpRight,
  Box,
  Building2,
  Database,
  FileText,
  Filter,
  Globe,
  Info,
  Loader2,
  Lock,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  X,
  Zap,
} from "lucide-react";
import type { CompanyOrgSearchHit } from "@/lib/company-profile";
import type { WorldRegion } from "@/lib/origin-engine";
import { CountryFlag } from "./CountryFlag";
import { triggerRouteProgress } from "./RouteProgressBar";

function formatCompact(value: number): string {
  return new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);
}

const QUICK_COMPANIES = [
  "Meta",
  "Mistral",
  "DeepSeek",
  "Anthropic",
  "NVIDIA",
  "Sarvam",
  "Sakana",
  "Upstage",
  "TII",
  "Hugging Face",
] as const;

type RegionFilter = "all" | WorldRegion;
type TypeFilter = "all" | "company" | "research_consortium" | "university";
type AvailabilityFilter = "all" | "open-weights" | "hosted-api" | "verified";
type SortOption = "followers" | "models" | "datasets" | "papers" | "name";

const REGION_OPTIONS: ReadonlyArray<{
  readonly id: RegionFilter;
  readonly label: string;
}> = [
  { id: "all", label: "All Regions" },
  { id: "North America", label: "North America" },
  { id: "Europe", label: "Europe" },
  { id: "East Asia", label: "East Asia" },
  { id: "South & SE Asia", label: "South & SE Asia" },
  { id: "Middle East", label: "Middle East" },
  { id: "Global", label: "Global" },
];

const TYPE_OPTIONS: ReadonlyArray<{
  readonly id: TypeFilter;
  readonly label: string;
}> = [
  { id: "all", label: "All Types" },
  { id: "company", label: "Companies" },
  { id: "research_consortium", label: "Research Labs" },
  { id: "university", label: "Universities" },
];

const AVAILABILITY_OPTIONS: ReadonlyArray<{
  readonly id: AvailabilityFilter;
  readonly label: string;
}> = [
  { id: "all", label: "All" },
  { id: "open-weights", label: "Open Weights" },
  { id: "hosted-api", label: "Hosted API" },
  { id: "verified", label: "Verified Only" },
];

const INITIAL_PAGE_SIZE = 24;

interface CompaniesDirectoryClientProps {
  readonly featured: readonly CompanyOrgSearchHit[];
}

function formatOriginDisplay(org: CompanyOrgSearchHit): string | null {
  if (!org.origin) return null;
  const { hqCity, countryName } = org.origin;
  if (hqCity && hqCity.toLowerCase() !== countryName.toLowerCase()) {
    return `${hqCity}, ${countryName}`;
  }
  return countryName;
}

function formatEntityTypeLabel(
  entityType: CompanyOrgSearchHit["entityType"]
): string {
  switch (entityType) {
    case "university":
      return "University";
    case "research_consortium":
      return "Research Lab";
    default:
      return "Company";
  }
}

export function CompaniesDirectoryClient({
  featured,
}: CompaniesDirectoryClientProps) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<readonly CompanyOrgSearchHit[] | null>(
    null
  );
  const [searching, setSearching] = useState(false);
  const [navigatingOrg, setNavigatingOrg] = useState<string | null>(null);

  const [regionFilter, setRegionFilter] = useState<RegionFilter>("all");
  const [countryFilter, setCountryFilter] = useState<string>("all");
  const [typeFilter, setTypeFilter] = useState<TypeFilter>("all");
  const [availabilityFilter, setAvailabilityFilter] =
    useState<AvailabilityFilter>("all");
  const [sortBy, setSortBy] = useState<SortOption>("followers");
  const [visibleCount, setVisibleCount] = useState<number>(INITIAL_PAGE_SIZE);

  const trimmed = query.trim();

  useEffect(() => {
    if (trimmed.length < 2) {
      setResults(null);
      setSearching(false);
      return;
    }

    const controller = new AbortController();
    setSearching(true);

    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/companies/search?q=${encodeURIComponent(trimmed)}`,
          { signal: controller.signal }
        );
        if (!res.ok) {
          setResults([]);
          return;
        }
        const data = (await res.json()) as {
          orgs?: readonly CompanyOrgSearchHit[];
        };
        if (!controller.signal.aborted) {
          setResults(data.orgs ?? []);
        }
      } catch {
        if (!controller.signal.aborted) {
          setResults([]);
        }
      } finally {
        if (!controller.signal.aborted) {
          setSearching(false);
        }
      }
    }, 240);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [trimmed]);

  const baseDataset = results !== null ? results : featured;
  const isSearchView = trimmed.length >= 2 && results !== null;

  // Dynamic country options from the active dataset
  const countryOptions = useMemo(() => {
    const counts = new Map<
      string,
      { code: string; name: string; count: number }
    >();
    for (const org of baseDataset) {
      if (!org.origin) continue;
      if (regionFilter !== "all" && org.origin.region !== regionFilter) continue;
      const code = String(org.origin.code).toUpperCase();
      const existing = counts.get(code);
      if (existing) {
        existing.count += 1;
      } else {
        counts.set(code, {
          code,
          name: org.origin.countryName,
          count: 1,
        });
      }
    }
    return [...counts.values()].sort(
      (a, b) => b.count - a.count || a.name.localeCompare(b.name)
    );
  }, [baseDataset, regionFilter]);

  // Dynamic counts per region
  const regionCounts = useMemo(() => {
    const map = new Map<RegionFilter, number>();
    map.set("all", baseDataset.length);
    for (const org of baseDataset) {
      if (!org.origin) continue;
      const reg = org.origin.region;
      map.set(reg, (map.get(reg) ?? 0) + 1);
    }
    return map;
  }, [baseDataset]);

  // Apply filters & sorting
  const filteredOrgs = useMemo(() => {
    const filtered = baseDataset.filter((org) => {
      if (regionFilter !== "all") {
        if (!org.origin || org.origin.region !== regionFilter) return false;
      }
      if (countryFilter !== "all") {
        if (
          !org.origin ||
          String(org.origin.code).toUpperCase() !== countryFilter
        ) {
          return false;
        }
      }
      if (typeFilter !== "all" && org.entityType !== typeFilter) {
        return false;
      }
      if (availabilityFilter === "open-weights" && org.numModels === 0) {
        return false;
      }
      if (availabilityFilter === "hosted-api" && org.apiModelsCount === 0) {
        return false;
      }
      if (availabilityFilter === "verified" && !org.isVerified) {
        return false;
      }
      return true;
    });

    if (isSearchView && sortBy === "followers") {
      return filtered;
    }

    return [...filtered].sort((a, b) => {
      switch (sortBy) {
        case "models": {
          const aHasOpen = a.numModels > 0 ? 1 : 0;
          const bHasOpen = b.numModels > 0 ? 1 : 0;
          if (aHasOpen !== bHasOpen) return bHasOpen - aHasOpen;
          return (
            b.numModels +
            b.apiModelsCount -
            (a.numModels + a.apiModelsCount) ||
            b.numFollowers - a.numFollowers
          );
        }
        case "datasets":
          return b.numDatasets - a.numDatasets || b.numFollowers - a.numFollowers;
        case "papers":
          return b.numPapers - a.numPapers || b.numFollowers - a.numFollowers;
        case "name":
          return a.fullname.localeCompare(b.fullname);
        case "followers":
        default: {
          const aHasOpen = a.numModels > 0 ? 1 : 0;
          const bHasOpen = b.numModels > 0 ? 1 : 0;
          if (aHasOpen !== bHasOpen) return bHasOpen - aHasOpen;
          return (
            b.numFollowers - a.numFollowers ||
            b.numModels + b.apiModelsCount - (a.numModels + a.apiModelsCount)
          );
        }
      }
    });
  }, [
    baseDataset,
    regionFilter,
    countryFilter,
    typeFilter,
    availabilityFilter,
    sortBy,
    isSearchView,
  ]);

  const distinctCountriesCount = useMemo(() => {
    const set = new Set<string>();
    for (const org of filteredOrgs) {
      if (org.origin?.code && org.origin.code !== "GLOBAL") {
        set.add(String(org.origin.code));
      }
    }
    return set.size;
  }, [filteredOrgs]);

  const hasActiveFilters =
    regionFilter !== "all" ||
    countryFilter !== "all" ||
    typeFilter !== "all" ||
    availabilityFilter !== "all" ||
    sortBy !== "followers";

  const resetFilters = () => {
    setRegionFilter("all");
    setCountryFilter("all");
    setTypeFilter("all");
    setAvailabilityFilter("all");
    setSortBy("followers");
    setVisibleCount(INITIAL_PAGE_SIZE);
  };

  const handleSelectRegion = (nextRegion: RegionFilter) => {
    setRegionFilter(nextRegion);
    setCountryFilter("all");
    setVisibleCount(INITIAL_PAGE_SIZE);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (filteredOrgs.length > 0 && trimmed.length >= 2) {
      const targetOrg = filteredOrgs[0]!;
      setNavigatingOrg(targetOrg.name);
      triggerRouteProgress();
      router.push(targetOrg.profilePath);
      return;
    }
    if (trimmed.length >= 2) {
      const slugMatch = featured.find(
        (f) =>
          f.name.toLowerCase() === trimmed.toLowerCase() ||
          f.fullname.toLowerCase().includes(trimmed.toLowerCase())
      );
      if (slugMatch) {
        setNavigatingOrg(slugMatch.name);
        triggerRouteProgress();
        router.push(slugMatch.profilePath);
      }
    }
  };

  const visibleOrgs = isSearchView
    ? filteredOrgs
    : filteredOrgs.slice(0, visibleCount);
  const remainingCount = Math.max(0, filteredOrgs.length - visibleOrgs.length);

  return (
    <div className="space-y-6">
      {/* Live Multi-Source Company Search Bar */}
      <div className="space-y-3">
        <form onSubmit={handleSubmit} className="relative">
          <label htmlFor="company-search-input" className="sr-only">
            Search AI company or research organization
          </label>
          <div className="group flex min-w-0 items-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] p-1.5 pl-3 transition-colors focus-within:border-[var(--accent-border)] focus-within:ring-1 focus-within:ring-[var(--accent-border)] hover:border-[var(--border-hover)] sm:p-2 sm:pl-4">
            <Search
              aria-hidden="true"
              className="h-4 w-4 shrink-0 text-[var(--text-muted)] transition-colors group-focus-within:text-[var(--accent-text)] sm:h-5 sm:w-5"
            />
            <input
              id="company-search-input"
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setVisibleCount(INITIAL_PAGE_SIZE);
              }}
              placeholder="Search any AI company, startup, or lab globally (e.g., Meta, Mistral, Sarvam, Sakana, DeepSeek)…"
              autoComplete="off"
              spellCheck={false}
              className="min-w-0 flex-1 bg-transparent px-2.5 py-2 text-base font-medium text-[var(--text-primary)] placeholder:font-normal placeholder:text-[var(--text-muted)] focus:outline-none sm:px-3.5"
            />
            {query.length > 0 && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Clear company search"
                className="mr-1 rounded-sm p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
            <button
              type="submit"
              disabled={searching || navigatingOrg !== null}
              className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-sm bg-[var(--accent)] px-3.5 py-2 text-xs font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-wait disabled:opacity-75 sm:px-5 sm:text-sm"
            >
              {searching || navigatingOrg !== null ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  <span>{navigatingOrg ? "Opening…" : "Searching…"}</span>
                </>
              ) : (
                <>
                  <span>Search</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </>
              )}
            </button>
          </div>
        </form>

        {/* Quick-Access Global Company Chips */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-tech mr-1 text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--text-muted)]">
            Try:
          </span>
          {QUICK_COMPANIES.map((company) => (
            <button
              key={company}
              type="button"
              onClick={() => setQuery(company)}
              className={`font-tech min-h-[30px] rounded-xs border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                query.toLowerCase() === company.toLowerCase()
                  ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                  : "border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
              }`}
            >
              {company}
            </button>
          ))}
        </div>
      </div>

      {/* 1px Hairline Global Filters & Sorting Spec Panel */}
      <section
        aria-label="Filter and sort organizations"
        className="overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] divide-y divide-[var(--border-subtle)]"
      >
        {/* Row 1: Region Filter Pills */}
        <div className="flex items-center gap-2 overflow-x-auto bg-[var(--bg-surface)]/60 px-3.5 py-2.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:px-4">
          <span className="font-tech inline-flex shrink-0 items-center gap-1.5 text-[10px] font-medium uppercase tracking-[0.12em] text-[var(--text-muted)]">
            <Globe className="h-3.5 w-3.5 text-[var(--accent-text)]" aria-hidden="true" />
            <span>Region</span>
          </span>
          <div className="flex items-center gap-1.5" role="group" aria-label="Filter by region">
            {REGION_OPTIONS.map((reg) => {
              const count = regionCounts.get(reg.id) ?? 0;
              if (reg.id !== "all" && count === 0) return null;
              const active = regionFilter === reg.id;
              return (
                <button
                  key={reg.id}
                  type="button"
                  onClick={() => handleSelectRegion(reg.id)}
                  className={`font-tech inline-flex shrink-0 items-center gap-1.5 rounded-xs border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    active
                      ? "border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--accent-text)]"
                      : "border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-secondary)] hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  <span>{reg.label}</span>
                  <span className="tabular-nums opacity-70">{count}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Row 2: Country, Entity Type, Availability & Sort Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 sm:px-4">
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Country Dropdown with Flag Preview */}
            <div className="inline-flex items-center gap-1.5 rounded-xs border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1">
              {countryFilter !== "all" ? (
                <CountryFlag code={countryFilter} />
              ) : (
                <Filter className="h-3 w-3 text-[var(--text-muted)]" aria-hidden="true" />
              )}
              <label htmlFor="company-country-filter" className="sr-only">
                Filter by country
              </label>
              <select
                id="company-country-filter"
                value={countryFilter}
                onChange={(e) => {
                  setCountryFilter(e.target.value);
                  setVisibleCount(INITIAL_PAGE_SIZE);
                }}
                className="font-tech bg-transparent text-[11px] font-medium text-[var(--text-primary)] focus:outline-none"
              >
                <option value="all" className="bg-[var(--bg-card)] text-[var(--text-primary)]">
                  All Countries ({countryOptions.length})
                </option>
                {countryOptions.map((c) => (
                  <option
                    key={c.code}
                    value={c.code}
                    className="bg-[var(--bg-card)] text-[var(--text-primary)]"
                  >
                    {c.name} ({c.count})
                  </option>
                ))}
              </select>
            </div>

            {/* Type Segmented Control */}
            <div
              role="group"
              aria-label="Filter by organization type"
              className="inline-flex flex-wrap rounded-xs border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 font-tech text-[11px]"
            >
              {TYPE_OPTIONS.map((opt) => {
                const active = typeFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setTypeFilter(opt.id);
                      setVisibleCount(INITIAL_PAGE_SIZE);
                    }}
                    className={`rounded-xs px-2 py-1 transition-colors ${
                      active
                        ? "bg-[var(--bg-card)] font-semibold text-[var(--accent-text)]"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {/* Availability Segmented Control */}
            <div
              role="group"
              aria-label="Filter by model availability"
              className="inline-flex flex-wrap rounded-xs border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 font-tech text-[11px]"
            >
              {AVAILABILITY_OPTIONS.map((opt) => {
                const active = availabilityFilter === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setAvailabilityFilter(opt.id);
                      setVisibleCount(INITIAL_PAGE_SIZE);
                    }}
                    className={`rounded-xs px-2 py-1 transition-colors ${
                      active
                        ? "bg-[var(--bg-card)] font-semibold text-[var(--accent-text)]"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Sort & Reset */}
          <div className="flex items-center gap-2">
            <div className="inline-flex items-center gap-1.5 rounded-xs border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1">
              <SlidersHorizontal className="h-3 w-3 text-[var(--text-muted)]" aria-hidden="true" />
              <label htmlFor="company-sort-select" className="font-tech text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                Sort
              </label>
              <select
                id="company-sort-select"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortOption)}
                className="font-tech bg-transparent text-[11px] font-medium text-[var(--text-primary)] focus:outline-none"
              >
                <option value="followers" className="bg-[var(--bg-card)] text-[var(--text-primary)]">
                  Most Followers
                </option>
                <option value="models" className="bg-[var(--bg-card)] text-[var(--text-primary)]">
                  Most Models
                </option>
                <option value="datasets" className="bg-[var(--bg-card)] text-[var(--text-primary)]">
                  Most Datasets
                </option>
                <option value="papers" className="bg-[var(--bg-card)] text-[var(--text-primary)]">
                  Most Papers
                </option>
                <option value="name" className="bg-[var(--bg-card)] text-[var(--text-primary)]">
                  Name (A–Z)
                </option>
              </select>
            </div>

            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="font-tech inline-flex items-center gap-1 rounded-xs border border-[var(--border-subtle)] px-2.5 py-1 text-[11px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                <span>Reset</span>
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Section Heading */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
        <p className="font-tech inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.12em] text-[var(--accent-text)]">
          {searching ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              <span>Searching global organizations…</span>
            </>
          ) : isSearchView ? (
            <>
              <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                {filteredOrgs.length} matching organization
                {filteredOrgs.length === 1 ? "" : "s"} for &ldquo;{trimmed}&rdquo;
              </span>
            </>
          ) : (
            <>
              <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>
                Featured AI Labs &amp; Research Organizations ·{" "}
                {filteredOrgs.length} across{" "}
                {distinctCountriesCount > 0 ? `${distinctCountriesCount} countries` : "global registries"}
              </span>
            </>
          )}
        </p>
      </div>

      {/* Loading Shimmer Cards while querying */}
      {searching ? (
        <div
          aria-busy="true"
          aria-label="Searching organizations"
          className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
        >
          {Array.from({ length: 3 }).map((_, idx) => (
            <div
              key={idx}
              className="space-y-3 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4 sm:p-5"
            >
              <div className="flex items-center gap-3">
                <div className="mxr-shimmer h-10 w-10 shrink-0 rounded-md" />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="mxr-shimmer h-4 w-36 rounded-xs" />
                  <div className="mxr-shimmer h-3 w-24 rounded-xs" />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2 border-t border-[var(--border-subtle)] pt-3">
                <div className="mxr-shimmer h-7 rounded-xs" />
                <div className="mxr-shimmer h-7 rounded-xs" />
                <div className="mxr-shimmer h-7 rounded-xs" />
              </div>
            </div>
          ))}
        </div>
      ) : filteredOrgs.length === 0 ? (
        <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 text-center sm:p-8">
          <Building2
            className="mx-auto h-7 w-7 text-[var(--text-muted)]"
            aria-hidden="true"
          />
          <h2 className="mt-3 text-base font-semibold text-[var(--text-primary)]">
            {isSearchView
              ? `No matching organization found for "${trimmed}"`
              : "No organizations match the active filters"}
          </h2>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            {isSearchView ? (
              <>
                Try searching by organization name or handle (e.g.,{" "}
                <code className="font-tech text-[var(--text-primary)]">facebook</code>,{" "}
                <code className="font-tech text-[var(--text-primary)]">mistralai</code>,{" "}
                <code className="font-tech text-[var(--text-primary)]">sarvamai</code>).
              </>
            ) : (
              "Adjust your region, country, or availability filters to broaden results."
            )}
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="font-tech mt-4 inline-flex items-center gap-1.5 rounded-sm border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3.5 py-1.5 text-xs font-semibold text-[var(--accent-text)] hover:bg-[var(--accent)] hover:text-[var(--accent-ink)]"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Reset Filters</span>
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Responsive 1 / 2 / 3 Column Clickable Organization Grid */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {visibleOrgs.map((org) => {
              const originText = formatOriginDisplay(org);
              return (
                <Link
                  key={`${org.dataSource}-${org.name}`}
                  href={org.profilePath}
                  onClick={() => setNavigatingOrg(org.name)}
                  className={`group flex min-w-0 flex-col justify-between rounded-md border bg-[var(--bg-card)] p-4 text-left touch-manipulation transition-all duration-150 hover:border-[var(--accent-border)] hover:bg-[var(--bg-surface)] active:scale-[0.988] sm:p-5 ${
                    navigatingOrg === org.name
                      ? "border-[var(--accent-border)] bg-[var(--bg-surface)] opacity-85"
                      : "border-[var(--border-subtle)]"
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        {org.avatarUrl ? (
                          <img
                            src={org.avatarUrl}
                            alt=""
                            width={40}
                            height={40}
                            loading="lazy"
                            className="h-10 w-10 shrink-0 rounded-md border border-[var(--border-subtle)] bg-white p-0.5 object-contain"
                          />
                        ) : (
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]">
                            <Building2 className="h-5 w-5" aria-hidden="true" />
                          </div>
                        )}
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-1.5">
                            <h2 className="truncate text-base font-semibold tracking-tight text-[var(--text-primary)] group-hover:text-[var(--accent-text)]">
                              {org.fullname}
                            </h2>
                            {org.isVerified && (
                              <ShieldCheck
                                className="h-4 w-4 shrink-0 text-[var(--accent)]"
                                aria-label="Verified organization"
                              />
                            )}
                          </div>

                          {/* Location placed directly between organization name and handle/model metadata */}
                          {org.origin && originText ? (
                            <p className="font-tech inline-flex max-w-full items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                              <CountryFlag code={org.origin.code} />
                              <span className="truncate">{originText}</span>
                            </p>
                          ) : (
                            <p className="font-tech inline-flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                              <Globe className="h-3 w-3 shrink-0" aria-hidden="true" />
                              <span>Location unlisted</span>
                            </p>
                          )}

                          <p className="font-tech truncate text-[11px] text-[var(--text-muted)]">
                            @{org.name} · {formatEntityTypeLabel(org.entityType)}
                          </p>
                        </div>
                      </div>
                      {navigatingOrg === org.name ? (
                        <Loader2
                          className="h-4 w-4 shrink-0 animate-spin text-[var(--accent-text)]"
                          aria-label="Opening company profile"
                        />
                      ) : (
                        <ArrowUpRight
                          className="h-4 w-4 shrink-0 text-[var(--text-muted)] transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-[var(--accent-text)]"
                          aria-hidden="true"
                        />
                      )}
                    </div>

                    {/* Access & Availability Status Row */}
                    {(org.apiModelsCount > 0 || org.hasLimitedData || org.numModels > 0) && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        {org.numModels > 0 ? (
                          <span className="font-tech inline-flex items-center gap-1 rounded-xs border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">
                            <span>Open Weights</span>
                          </span>
                        ) : (
                          <span className="font-tech inline-flex items-center gap-1 rounded-xs bg-[var(--badge-negative-bg)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--badge-negative-text)]">
                            <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                            <span>Closed-Weight Only</span>
                          </span>
                        )}
                        {org.apiModelsCount > 0 && org.numModels > 0 && (
                          <span className="font-tech inline-flex items-center gap-1 rounded-xs bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent-text)]">
                            <Zap className="h-2.5 w-2.5" aria-hidden="true" />
                            <span>Hosted API</span>
                          </span>
                        )}
                        {org.hasLimitedData && org.apiModelsCount === 0 && (
                          <span className="font-tech inline-flex items-center gap-1 rounded-xs bg-[var(--warn-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--warn-text)]">
                            <Info className="h-2.5 w-2.5" aria-hidden="true" />
                            <span>Limited Public Data</span>
                          </span>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Bottom Telemetry Strip: Icons WITH Clear Small Text Labels */}
                  <div className="mt-4 flex flex-wrap items-center gap-x-3.5 gap-y-1.5 border-t border-[var(--border-subtle)] pt-3 font-tech text-[11px] tabular-nums text-[var(--text-secondary)]">
                    {org.numModels === 0 && org.apiModelsCount > 0 ? (
                      <span className="inline-flex items-center gap-1 whitespace-nowrap">
                        <Zap className="h-3 w-3 shrink-0 text-[var(--accent)]" aria-hidden="true" />
                        <span className="font-medium text-[var(--text-primary)]">
                          {formatCompact(org.apiModelsCount)}
                        </span>
                        <span className="text-[var(--text-muted)]">API models</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 whitespace-nowrap">
                        <Box className="h-3 w-3 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
                        <span className="font-medium text-[var(--text-primary)]">
                          {formatCompact(org.numModels)}
                        </span>
                        <span className="text-[var(--text-muted)]">models</span>
                      </span>
                    )}

                    <span className="inline-flex items-center gap-1 whitespace-nowrap">
                      <Database className="h-3 w-3 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                      <span className="font-medium text-[var(--text-primary)]">
                        {formatCompact(org.numDatasets)}
                      </span>
                      <span className="text-[var(--text-muted)]">datasets</span>
                    </span>

                    {org.numFollowers === 0 && org.numPapers > 0 ? (
                      <span className="inline-flex items-center gap-1 whitespace-nowrap">
                        <FileText className="h-3 w-3 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                        <span className="font-medium text-[var(--text-primary)]">
                          {formatCompact(org.numPapers)}
                        </span>
                        <span className="text-[var(--text-muted)]">papers</span>
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 whitespace-nowrap">
                        <Users className="h-3 w-3 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                        <span className="font-medium text-[var(--text-primary)]">
                          {formatCompact(org.numFollowers)}
                        </span>
                        <span className="text-[var(--text-muted)]">followers</span>
                      </span>
                    )}
                  </div>
                </Link>
              );
            })}
          </div>

          {/* Progressive Load More Controls */}
          {!isSearchView && remainingCount > 0 && (
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={() =>
                  setVisibleCount((prev) => prev + INITIAL_PAGE_SIZE)
                }
                className="font-tech inline-flex min-h-[38px] items-center gap-2 rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-card)] px-4 py-2 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--accent-text)]"
              >
                <span>
                  Show {Math.min(INITIAL_PAGE_SIZE, remainingCount)} more
                </span>
                <span className="text-[var(--text-muted)]">
                  ({remainingCount} remaining)
                </span>
              </button>
              <button
                type="button"
                onClick={() => setVisibleCount(filteredOrgs.length)}
                className="font-tech inline-flex min-h-[38px] items-center rounded-sm border border-[var(--border-subtle)] px-3.5 py-2 text-xs text-[var(--text-secondary)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
              >
                Show all {filteredOrgs.length}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
