"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, Building2, Clock, Download, Loader2, Search, ShieldCheck, Sparkles, X } from "lucide-react";
import type { CompanyOrgSearchHit } from "@/lib/company-profile";
import { normalizeModelInput } from "@/lib/analyzer/normalize";
import {
  AnalyzerError,
  type ModelSearchSuggestion,
} from "@/lib/analyzer/types";
import {
  getCachedDiscoveryFeed,
  getRecentCachedModels,
  type RecentCachedModel,
} from "@/lib/client-cache";
import { getSharedModelDsaIndex } from "@/lib/search-index";

/**
 * Extracts a clean `org/model` slug when the user pastes a Hugging Face URL
 * (including /tree/..., /blob/..., query params, or trailing slashes) or CLI command.
 */
export function extractSlugFromPastedText(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const isHfUrlOrCli =
    /^https?:\/\/(www\.)?(huggingface\.co|hf\.co)\//i.test(trimmed) ||
    /^(www\.)?(huggingface\.co|hf\.co)\//i.test(trimmed) ||
    /^(?:huggingface-cli\s+download|hf\s+download|vllm\s+serve|ollama\s+(?:run|pull)|lms\s+get)\s+/i.test(
      trimmed
    );

  if (!isHfUrlOrCli) return null;

  try {
    return normalizeModelInput(trimmed);
  } catch {
    return null;
  }
}

function formatCompactCount(val: number): string {
  return new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(val);
}

export interface PresetExample {
  readonly repoId: string;
  readonly label: string;
}

export const EXAMPLE_MODELS: readonly PresetExample[] = [
  { repoId: "Qwen/Qwen3.5-0.8B", label: "Qwen3.5 0.8B" },
  { repoId: "mistralai/Mistral-7B-Instruct-v0.3", label: "Mistral 7B" },
  { repoId: "openai/whisper-large-v3", label: "Whisper Large" },
  { repoId: "BAAI/bge-large-en-v1.5", label: "BGE Large" },
];

interface SearchBarProps {
  value: string;
  onChange: (value: string) => void;
  onAnalyze: (input: string) => void;
  isLoading: boolean;
  compact?: boolean;
}

export function SearchBar({
  value,
  onChange,
  onAnalyze,
  isLoading,
  compact = false,
}: SearchBarProps) {
  const [validationError, setValidationError] = useState<string | null>(null);
  const [isFocused, setIsFocused] = useState(false);
  const [recentModels, setRecentModels] = useState<readonly RecentCachedModel[]>([]);
  const [indexRevision, setIndexRevision] = useState<number>(0);
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1);
  const [companyMatches, setCompanyMatches] = useState<readonly CompanyOrgSearchHit[]>([]);
  const [searchingCompanies, setSearchingCompanies] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  // Global "/" shortcut to focus and select the search input
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== "/" ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      ) {
        return;
      }

      const active = document.activeElement as HTMLElement | null;
      const target = event.target as HTMLElement | null;
      const isEditable = (el: HTMLElement | null): boolean => {
        if (!el) return false;
        const tag = el.tagName;
        return (
          tag === "INPUT" ||
          tag === "TEXTAREA" ||
          tag === "SELECT" ||
          el.isContentEditable
        );
      };

      if (isEditable(active) || isEditable(target)) {
        return;
      }

      event.preventDefault();
      inputRef.current?.focus();
      inputRef.current?.select();
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const trimmedQuery = value.trim();
  const isUrlInput = /^https?:\/\//i.test(trimmedQuery);
  const shouldSuggest =
    isFocused && !isLoading && !isUrlInput && trimmedQuery.length >= 2;

  // Tier 1 (0ms, 0 network calls): Synchronous in-browser DSA search
  // (Trie + Inverted Trigrams + Bounded Damerau–Levenshtein + Min-Heap Top-K)
  const localScored = useMemo(() => {
    void indexRevision; // Re-evaluate when Supabase/cache enriches the shared DSA index
    if (!shouldSuggest) return [];
    return getSharedModelDsaIndex().search(trimmedQuery, 6);
  }, [shouldSuggest, trimmedQuery, indexRevision]);

  const liveSuggestions: readonly ModelSearchSuggestion[] = useMemo(
    () => localScored.map((entry) => entry.suggestion),
    [localScored]
  );

  // Tier 2 (450ms debounce, Supabase-only, 0 Hugging Face API hits!):
  // Only fires when >= 3 chars AND in-browser DSA index has < 3 strong matches.
  const needsRemoteDbLookup =
    shouldSuggest &&
    trimmedQuery.length >= 3 &&
    (localScored.length < 3 || (localScored[0]?.score ?? 0) < 75);

  useEffect(() => {
    if (!needsRemoteDbLookup) return;

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      fetch(`/api/model-search?q=${encodeURIComponent(trimmedQuery)}`, {
        signal: controller.signal,
      })
        .then(async (res) => {
          if (!res.ok) return;
          const data = (await res.json()) as {
            suggestions?: readonly ModelSearchSuggestion[];
          };
          if (
            !controller.signal.aborted &&
            data.suggestions &&
            data.suggestions.length > 0
          ) {
            // Permanently enrich the browser's DSA index so future keystrokes cost 0 calls!
            getSharedModelDsaIndex().upsertMany(data.suggestions);
            setIndexRevision((rev) => rev + 1);
          }
        })
        .catch(() => undefined);
    }, 450);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [needsRemoteDbLookup, trimmedQuery]);

  // Parallel lightweight company/organization profile lookup for unified search
  useEffect(() => {
    if (!shouldSuggest || trimmedQuery.length < 2) {
      setCompanyMatches([]);
      setSearchingCompanies(false);
      return;
    }

    const controller = new AbortController();
    setSearchingCompanies(true);
    const timer = window.setTimeout(() => {
      fetch(`/api/companies/search?q=${encodeURIComponent(trimmedQuery)}`, {
        signal: controller.signal,
      })
        .then(async (res) => {
          if (!res.ok) return;
          const data = (await res.json()) as {
            orgs?: readonly CompanyOrgSearchHit[];
          };
          if (!controller.signal.aborted && Array.isArray(data.orgs)) {
            setCompanyMatches(data.orgs.slice(0, 2));
          }
        })
        .catch(() => undefined)
        .finally(() => {
          if (!controller.signal.aborted) {
            setSearchingCompanies(false);
          }
        });
    }, 280);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
      setSearchingCompanies(false);
    };
  }, [shouldSuggest, trimmedQuery]);

  const handleFocus = () => {
    const recents = getRecentCachedModels(10);
    setRecentModels(recents.slice(0, 5));

    // Hydrate in-browser DSA index with cached recents + cached trending feed (0 network calls)
    const dsa = getSharedModelDsaIndex();
    for (const r of recents) {
      const [author = "org", modelName = r.repoId] = r.repoId.split("/");
      dsa.upsert({
        repoId: r.repoId,
        author,
        modelName,
        taskLabel: r.taskLabel,
        parameterDisplay: r.parameterDisplay,
        downloads30d: 50_000,
        likes: 200,
        isVerifiedOrg: false,
      });
    }
    const discovery = getCachedDiscoveryFeed();
    if (discovery) {
      for (const col of discovery.collections) {
        for (const item of col.items) {
          dsa.upsert({
            repoId: item.repoId,
            author: item.author,
            modelName: item.modelName,
            taskLabel: item.taskLabel,
            parameterDisplay: item.parameterDisplay,
            downloads30d: item.downloads30d,
            likes: item.likes,
            isVerifiedOrg: false,
          });
        }
      }
    }
    setIndexRevision((rev) => rev + 1);
    setIsFocused(true);
  };

  const handlePaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = event.clipboardData.getData("text");
    const slug = extractSlugFromPastedText(pasted);
    if (slug) {
      event.preventDefault();
      onChange(slug);
      if (validationError) setValidationError(null);
    }
  };

  const handleSelectRepo = (repoId: string) => {
    setValidationError(null);
    setIsFocused(false);
    setHighlightedIndex(-1);
    inputRef.current?.blur();
    onChange(repoId);
    onAnalyze(repoId);
  };

  const showLiveDropdown =
    shouldSuggest &&
    (liveSuggestions.length > 0 || companyMatches.length > 0 || searchingCompanies);
  const showRecentDropdown =
    isFocused && !isLoading && trimmedQuery.length < 2 && recentModels.length > 0;

  const activeListLength = showLiveDropdown
    ? liveSuggestions.length
    : showRecentDropdown
      ? recentModels.length
      : 0;

  const handleInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      setIsFocused(false);
      setHighlightedIndex(-1);
      inputRef.current?.blur();
      return;
    }

    if (activeListLength > 0) {
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setHighlightedIndex((prev) =>
          prev < activeListLength - 1 ? prev + 1 : 0
        );
        return;
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setHighlightedIndex((prev) =>
          prev > 0 ? prev - 1 : activeListLength - 1
        );
        return;
      }
      if (event.key === "Enter" && highlightedIndex >= 0) {
        event.preventDefault();
        const pickedRepoId = showLiveDropdown
          ? liveSuggestions[highlightedIndex]?.repoId
          : recentModels[highlightedIndex]?.repoId;
        if (pickedRepoId) {
          handleSelectRepo(pickedRepoId);
          return;
        }
      }
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    try {
      const normalized = normalizeModelInput(value);
      setValidationError(null);
      setIsFocused(false);
      setHighlightedIndex(-1);
      inputRef.current?.blur();
      onAnalyze(normalized);
    } catch (error: unknown) {
      if (error instanceof AnalyzerError) {
        setValidationError(error.message);
      } else {
        setValidationError("Enter a valid model name or link.");
      }
    }
  };

  return (
    <div className="relative mx-auto w-full min-w-0 max-w-2xl">
      <form onSubmit={handleSubmit} noValidate>
        <label htmlFor="model-search-input" className="sr-only">
          Model link, name, or company
        </label>
        <div
          className={`group flex min-w-0 items-center rounded-md border bg-[var(--bg-card)] transition-colors duration-150 focus-within:border-[var(--accent-border)] focus-within:ring-1 focus-within:ring-[var(--accent-border)] hover:border-[var(--border-hover)] ${
            validationError
              ? "border-[var(--border-hover)]"
              : "border-[var(--border-subtle)]"
          } ${compact ? "p-1.5 pl-3 sm:pl-4" : "p-1.5 pl-3 sm:p-2 sm:pl-5"}`}
        >
          <Search
            aria-hidden="true"
            className="h-4 w-4 shrink-0 text-[var(--text-muted)] transition-colors group-focus-within:text-[var(--accent-text)] sm:h-5 sm:w-5"
          />
          <input
            ref={inputRef}
            id="model-search-input"
            type="text"
            value={value}
            onChange={(event) => {
              onChange(event.target.value);
              setHighlightedIndex(-1);
              if (validationError) setValidationError(null);
            }}
            onPaste={handlePaste}
            onKeyDown={handleInputKeyDown}
            onFocus={handleFocus}
            onBlur={() => setIsFocused(false)}
            placeholder="Paste model link or search model / company…"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={validationError !== null}
            aria-describedby={validationError ? "model-search-error" : undefined}
            className={`min-w-0 flex-1 bg-transparent px-2.5 font-medium text-[var(--text-primary)] placeholder:font-normal placeholder:text-[var(--text-muted)] focus:outline-none sm:px-3.5 ${
              compact ? "py-2 text-base sm:text-[15px]" : "py-2 text-base sm:py-2.5 sm:text-[17px]"
            }`}
          />

          {!isFocused && (
            <kbd
              aria-hidden="true"
              title="Press / to search"
              className="font-tech pointer-events-none mr-2 hidden h-6 min-w-6 shrink-0 items-center justify-center rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 text-[11px] font-medium text-[var(--text-muted)] [@media(hover:hover)]:sm:inline-flex"
            >
              /
            </kbd>
          )}

          {value.length > 0 && !isLoading && (
            <button
              type="button"
              onClick={() => {
                onChange("");
                setValidationError(null);
                setHighlightedIndex(-1);
              }}
              aria-label="Clear search"
              className="mr-1.5 rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
            >
              <X className="h-4 w-4" />
            </button>
          )}

          <button
            type="submit"
            disabled={isLoading}
            className={`inline-flex min-h-[38px] shrink-0 items-center justify-center gap-1.5 rounded-sm bg-[var(--accent)] font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] disabled:cursor-wait disabled:opacity-75 ${
              compact ? "px-3.5 py-2 text-xs sm:px-4 sm:text-sm" : "px-3.5 py-2 text-xs sm:px-6 sm:py-2.5 sm:text-[15px]"
            }`}
          >
            {isLoading && (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            )}
            <span>{isLoading ? "Scanning…" : "Analyze"}</span>
            {!isLoading && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
          </button>
        </div>

        {/* Instant In-Browser DSA Autocomplete Dropdown (Models + Company Profiles) */}
        {showLiveDropdown && (
          <div
            role="listbox"
            aria-label="Matching models and companies"
            className="mxr-fade-in absolute left-0 right-0 top-full z-30 mt-1.5 overflow-hidden rounded-md border border-[var(--border-hover)] bg-[var(--bg-card)] text-left shadow-xl"
          >
            {searchingCompanies && companyMatches.length === 0 && (
              <div className="flex items-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5 font-tech text-[11px] text-[var(--text-secondary)]">
                <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[var(--accent-text)]" aria-hidden="true" />
                <span>Searching organizations…</span>
              </div>
            )}
            {companyMatches.length > 0 && (
              <div className="border-b border-[var(--border-subtle)]">
                <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2">
                  <span className="font-tech inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--accent-text)]">
                    <Building2 className="h-3 w-3" aria-hidden="true" />
                    <span>Company Profiles</span>
                  </span>
                  <Link
                    href="/companies"
                    onMouseDown={(e) => e.preventDefault()}
                    className="font-tech text-[10px] text-[var(--text-muted)] hover:text-[var(--accent-text)]"
                  >
                    Browse all →
                  </Link>
                </div>
                <ul className="divide-y divide-[var(--border-subtle)]">
                  {companyMatches.map((org) => (
                    <li key={org.name}>
                      <Link
                        href={org.profilePath}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => setIsFocused(false)}
                        className="flex w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--bg-surface)]"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <Building2 className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="truncate text-sm font-semibold text-[var(--text-primary)]">
                                {org.fullname}
                              </span>
                              {org.isVerified && (
                                <ShieldCheck
                                  className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]"
                                  aria-label="Verified organization"
                                />
                              )}
                            </div>
                            <p className="font-tech truncate text-[11px] text-[var(--text-muted)]">
                              @{org.name} · {org.numModels} models · {formatCompactCount(org.numFollowers)} followers
                            </p>
                          </div>
                        </div>
                        <span className="font-tech inline-flex shrink-0 items-center gap-1 rounded-xs bg-[var(--accent-soft)] px-2 py-0.5 text-[10px] font-semibold text-[var(--accent-text)]">
                          <span>Profile</span>
                          <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {liveSuggestions.length > 0 && (
              <>
                <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2">
                  <span className="font-tech inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--accent-text)]">
                    <Sparkles className="h-3 w-3" aria-hidden="true" />
                    <span>Matching models</span>
                  </span>
                  <span className="font-tech hidden text-[10px] text-[var(--text-muted)] sm:inline">
                    ↑↓ to select · Esc to close
                  </span>
                </div>

                <ul className="divide-y divide-[var(--border-subtle)]">
                  {liveSuggestions.map((item, idx) => {
                    const isHighlighted = idx === highlightedIndex;
                    return (
                      <li key={item.repoId}>
                        <button
                          type="button"
                          role="option"
                          aria-selected={isHighlighted}
                          onMouseDown={(e) => e.preventDefault()}
                          onMouseEnter={() => setHighlightedIndex(idx)}
                          onClick={() => handleSelectRepo(item.repoId)}
                          className={`flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors ${
                            isHighlighted
                              ? "bg-[var(--bg-surface)]"
                              : "hover:bg-[var(--bg-surface)]/70"
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <p className="truncate text-sm font-semibold text-[var(--text-primary)]">
                                <span className="font-normal text-[var(--text-muted)]">
                                  {item.author}/
                                </span>
                                {item.modelName}
                              </p>
                              {item.isVerifiedOrg && (
                                <ShieldCheck
                                  className="h-3.5 w-3.5 shrink-0 text-[var(--accent-text)]"
                                  aria-label="Verified publisher"
                                />
                              )}
                            </div>
                            <p className="font-tech flex items-center gap-2 truncate text-[11px] text-[var(--text-muted)]">
                              <span className="truncate">{item.taskLabel}</span>
                              {item.downloads30d > 0 && (
                                <span
                                  title="30-day downloads"
                                  className="inline-flex shrink-0 items-center gap-1"
                                >
                                  <Download className="h-3 w-3 text-[var(--accent)]" aria-hidden="true" />
                                  <span>{formatCompactCount(item.downloads30d)}</span>
                                </span>
                              )}
                            </p>
                          </div>
                          {item.parameterDisplay !== "Unknown" && (
                            <span className="font-tech tabular-nums shrink-0 rounded-xs bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                              {item.parameterDisplay}
                            </span>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}
          </div>
        )}

        {/* Recent Models Dropdown */}
        {showRecentDropdown && (
          <div
            role="listbox"
            aria-label="Recently inspected models"
            className="mxr-fade-in absolute left-0 right-0 top-full z-30 mt-1.5 overflow-hidden rounded-md border border-[var(--border-hover)] bg-[var(--bg-card)] text-left shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2">
              <span className="font-tech inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                <Clock className="h-3 w-3" aria-hidden="true" />
                <span>Recently inspected</span>
              </span>
              <span className="font-tech text-[10px] text-[var(--text-muted)]">
                Esc to close
              </span>
            </div>
            <ul className="divide-y divide-[var(--border-subtle)]">
              {recentModels.map((item, idx) => {
                const isHighlighted = idx === highlightedIndex;
                return (
                  <li key={item.repoId}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={isHighlighted}
                      onMouseDown={(e) => e.preventDefault()}
                      onMouseEnter={() => setHighlightedIndex(idx)}
                      onClick={() => handleSelectRepo(item.repoId)}
                      className={`flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors ${
                        isHighlighted
                          ? "bg-[var(--bg-surface)]"
                          : "hover:bg-[var(--bg-surface)]"
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-[var(--text-primary)]">
                          {item.repoId}
                        </p>
                        <p className="font-tech truncate text-[11px] text-[var(--text-muted)]">
                          {item.taskLabel}
                        </p>
                      </div>
                      {item.parameterDisplay !== "Unknown" && (
                        <span className="font-tech tabular-nums shrink-0 rounded-xs bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                          {item.parameterDisplay}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {validationError && (
          <p
            id="model-search-error"
            role="alert"
            className="mx-auto mt-3 w-fit rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)]"
          >
            {validationError}
          </p>
        )}
      </form>

      {!compact && (
        <div className="font-tech mt-4 flex flex-wrap items-center justify-center gap-x-2 gap-y-1.5 text-xs text-[var(--text-secondary)]">
          <span className="text-[11px] uppercase tracking-[0.1em] text-[var(--text-muted)]">
            Try:
          </span>
          {EXAMPLE_MODELS.map((example, idx) => (
            <span key={example.repoId} className="inline-flex items-center gap-2">
              {idx > 0 && (
                <span aria-hidden="true" className="text-[var(--text-muted)]">
                  ·
                </span>
              )}
              <button
                type="button"
                disabled={isLoading}
                onClick={() => handleSelectRepo(example.repoId)}
                className="text-[var(--text-secondary)] transition-colors hover:text-[var(--accent-text)] focus:outline-none focus:underline disabled:opacity-50"
              >
                {example.label}
              </button>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
