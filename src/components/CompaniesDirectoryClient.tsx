"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ArrowRight,
  ArrowUpRight,
  Building2,
  Loader2,
  Search,
  ShieldCheck,
  X,
} from "lucide-react";
import type { CompanyOrgSearchHit } from "@/lib/company-profile";
import { triggerRouteProgress } from "./RouteProgressBar";

function formatCompact(value: number): string {
  return new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);
}

const QUICK_COMPANIES = [
  "Meta",
  "Google",
  "OpenAI",
  "NVIDIA",
  "Microsoft",
  "Mistral",
  "Anthropic",
  "DeepSeek",
  "Qwen",
] as const;

interface CompaniesDirectoryClientProps {
  readonly featured: readonly CompanyOrgSearchHit[];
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

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (results && results.length > 0) {
      const targetOrg = results[0]!;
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

  const displayedOrgs = results !== null ? results : featured;
  const isSearchView = trimmed.length >= 2 && results !== null;

  return (
    <div className="space-y-6">
      {/* Live Company Search Bar */}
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
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search any AI company or lab (e.g., Meta, Google, NVIDIA)…"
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

        {/* Quick-Access Company Chips */}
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

      {/* Section Heading */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
        <p className="font-tech inline-flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.12em] text-[var(--accent-text)]">
          {searching ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              <span>Searching organizations…</span>
            </>
          ) : isSearchView ? (
            `${displayedOrgs.length} matching organization${displayedOrgs.length === 1 ? "" : "s"} for "${trimmed}"`
          ) : (
            "Featured AI Labs & Research Organizations"
          )}
        </p>
        <span className="font-tech text-[11px] text-[var(--text-muted)]">
          Live registry counts
        </span>
      </div>

      {/* Loading Shimmer Cards while querying Hugging Face */}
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
              <div className="grid grid-cols-4 gap-2 border-t border-[var(--border-subtle)] pt-3">
                <div className="mxr-shimmer h-7 rounded-xs" />
                <div className="mxr-shimmer h-7 rounded-xs" />
                <div className="mxr-shimmer h-7 rounded-xs" />
                <div className="mxr-shimmer h-7 rounded-xs" />
              </div>
            </div>
          ))}
        </div>
      ) : isSearchView && displayedOrgs.length === 0 ? (
        <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 text-center sm:p-8">
          <Building2
            className="mx-auto h-7 w-7 text-[var(--text-muted)]"
            aria-hidden="true"
          />
          <h2 className="mt-3 text-base font-semibold text-[var(--text-primary)]">
            No matching organization found for &ldquo;{trimmed}&rdquo;
          </h2>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            Try searching by organization handle (e.g.,{" "}
            <code className="font-tech text-[var(--text-primary)]">facebook</code>,{" "}
            <code className="font-tech text-[var(--text-primary)]">meta-llama</code>,{" "}
            <code className="font-tech text-[var(--text-primary)]">mistralai</code>).
          </p>
        </div>
      ) : (
        /* Responsive 1 / 2 / 3 Column Clickable Organization Grid */
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {displayedOrgs.map((org) => (
            <Link
              key={org.name}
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
                        className="h-10 w-10 shrink-0 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] object-cover"
                      />
                    ) : (
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]">
                        <Building2 className="h-5 w-5" aria-hidden="true" />
                      </div>
                    )}
                    <div className="min-w-0">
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
                      <p className="font-tech truncate text-xs text-[var(--text-muted)]">
                        @{org.name}
                        {org.plan ? ` · ${org.plan}` : ""}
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
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-[var(--border-subtle)] pt-3 font-tech text-[11px] tabular-nums text-[var(--text-secondary)]">
                <span>{formatCompact(org.numModels)} models</span>
                <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                <span>{formatCompact(org.numDatasets)} datasets</span>
                <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                <span>{formatCompact(org.numFollowers)} followers</span>
              </div>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
