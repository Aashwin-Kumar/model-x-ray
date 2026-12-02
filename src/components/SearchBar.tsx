"use client";

import {
  useEffect,
  useRef,
  useState,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import { ArrowRight, Clock, Search, X } from "lucide-react";
import { normalizeModelInput } from "@/lib/analyzer/normalize";
import { AnalyzerError } from "@/lib/analyzer/types";
import {
  getRecentCachedModels,
  type RecentCachedModel,
} from "@/lib/client-cache";

/**
 * Extracts a clean `org/model` slug when the user pastes a Hugging Face URL
 * (including /tree/..., /blob/..., query params, or trailing slashes).
 * Returns null if the pasted text is not a Hugging Face URL.
 */
export function extractSlugFromPastedText(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const isHfUrl =
    /^https?:\/\/(www\.)?(huggingface\.co|hf\.co)\//i.test(trimmed) ||
    /^(www\.)?(huggingface\.co|hf\.co)\//i.test(trimmed);

  if (!isHfUrl) return null;

  try {
    return normalizeModelInput(trimmed);
  } catch {
    return null;
  }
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

  const handlePaste = (event: ClipboardEvent<HTMLInputElement>) => {
    const pasted = event.clipboardData.getData("text");
    const slug = extractSlugFromPastedText(pasted);
    if (slug) {
      event.preventDefault();
      onChange(slug);
      if (validationError) setValidationError(null);
    }
  };

  const handleInputKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      setIsFocused(false);
      inputRef.current?.blur();
    }
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    try {
      const normalized = normalizeModelInput(value);
      setValidationError(null);
      setIsFocused(false);
      inputRef.current?.blur();
      onAnalyze(normalized);
    } catch (error: unknown) {
      if (error instanceof AnalyzerError) {
        setValidationError(error.message);
      } else {
        setValidationError("Enter a valid Hugging Face model name or link.");
      }
    }
  };

  const handleExampleClick = (repoId: string) => {
    setValidationError(null);
    setIsFocused(false);
    inputRef.current?.blur();
    onChange(repoId);
    onAnalyze(repoId);
  };

  const showRecentDropdown = isFocused && !isLoading && recentModels.length > 0;

  return (
    <div className="relative mx-auto w-full max-w-2xl">
      <form onSubmit={handleSubmit} noValidate>
        <label htmlFor="model-search-input" className="sr-only">
          Hugging Face model name or link
        </label>
        <div
          className={`group flex items-center rounded-md border bg-[var(--bg-card)] transition-colors duration-150 focus-within:border-[var(--accent-border)] focus-within:ring-1 focus-within:ring-[var(--accent-border)] hover:border-[var(--border-hover)] ${
            validationError
              ? "border-[var(--border-hover)]"
              : "border-[var(--border-subtle)]"
          } ${compact ? "p-1.5 pl-4" : "p-2 pl-4 sm:pl-5"}`}
        >
          <Search
            aria-hidden="true"
            className="h-5 w-5 shrink-0 text-[var(--text-muted)] transition-colors group-focus-within:text-[var(--accent-text)]"
          />
          <input
            ref={inputRef}
            id="model-search-input"
            type="text"
            value={value}
            onChange={(event) => {
              onChange(event.target.value);
              if (validationError) setValidationError(null);
            }}
            onPaste={handlePaste}
            onKeyDown={handleInputKeyDown}
            onFocus={() => {
              setRecentModels(getRecentCachedModels(5));
              setIsFocused(true);
            }}
            onBlur={() => setIsFocused(false)}
            placeholder="Paste a Hugging Face link or model name…"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={validationError !== null}
            aria-describedby={validationError ? "model-search-error" : undefined}
            className={`w-full bg-transparent px-3.5 font-medium text-[var(--text-primary)] placeholder:font-normal placeholder:text-[var(--text-muted)] focus:outline-none ${
              compact ? "py-2 text-[15px]" : "py-2.5 text-base sm:text-[17px]"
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
            className={`inline-flex shrink-0 items-center justify-center gap-1.5 rounded-sm bg-[var(--accent)] font-semibold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-50 ${
              compact ? "px-4 py-2 text-sm" : "px-5 py-2.5 text-sm sm:px-6 sm:text-[15px]"
            }`}
          >
            <span>{isLoading ? "Scanning…" : "Analyze"}</span>
            {!isLoading && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
          </button>
        </div>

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
              {recentModels.map((item) => (
                <li key={item.repoId}>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleExampleClick(item.repoId)}
                    className="flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-[var(--bg-surface)]"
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
              ))}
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
                onClick={() => handleExampleClick(example.repoId)}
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
