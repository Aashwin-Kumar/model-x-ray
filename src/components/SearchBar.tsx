"use client";

import { useState, type FormEvent } from "react";
import { ArrowRight, Search, X } from "lucide-react";
import { normalizeModelInput } from "@/lib/analyzer/normalize";
import { AnalyzerError } from "@/lib/analyzer/types";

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

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    try {
      const normalized = normalizeModelInput(value);
      setValidationError(null);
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
    onChange(repoId);
    onAnalyze(repoId);
  };

  return (
    <div className="mx-auto w-full max-w-2xl">
      <form onSubmit={handleSubmit} noValidate>
        <label htmlFor="model-search-input" className="sr-only">
          Hugging Face model name or link
        </label>
        <div
          className={`group flex items-center rounded-xl border bg-[var(--bg-card)] transition-colors duration-150 focus-within:border-[var(--accent-border)] focus-within:ring-1 focus-within:ring-[var(--accent-border)] hover:border-[var(--border-hover)] ${
            validationError
              ? "border-[var(--border-hover)]"
              : "border-[var(--border-subtle)]"
          } ${compact ? "p-1.5 pl-4" : "p-2 pl-5"}`}
        >
          <Search
            aria-hidden="true"
            className="h-5 w-5 shrink-0 text-[var(--text-muted)] transition-colors group-focus-within:text-[var(--accent-text)]"
          />
          <input
            id="model-search-input"
            type="text"
            value={value}
            onChange={(event) => {
              onChange(event.target.value);
              if (validationError) setValidationError(null);
            }}
            placeholder="Paste a Hugging Face link or model name…"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={validationError !== null}
            aria-describedby={validationError ? "model-search-error" : undefined}
            className={`w-full bg-transparent px-3.5 font-medium text-[var(--text-primary)] placeholder:font-normal placeholder:text-[var(--text-muted)] focus:outline-none ${
              compact ? "py-2 text-[15px]" : "py-2.5 text-base sm:text-[17px]"
            }`}
          />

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
            className={`inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[var(--accent)] font-bold text-[var(--accent-ink)] transition-colors hover:bg-[var(--accent-hover)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] focus:ring-offset-2 focus:ring-offset-[var(--bg-card)] disabled:cursor-not-allowed disabled:opacity-50 ${
              compact ? "px-4 py-2 text-sm" : "px-5 py-2.5 text-sm sm:px-6 sm:text-[15px]"
            }`}
          >
            <span>{isLoading ? "Checking…" : "Analyze"}</span>
            {!isLoading && <ArrowRight className="h-4 w-4" aria-hidden="true" />}
          </button>
        </div>

        {validationError && (
          <p
            id="model-search-error"
            role="alert"
            className="mx-auto mt-3 w-fit rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3.5 py-1.5 text-xs font-semibold text-[var(--text-primary)]"
          >
            {validationError}
          </p>
        )}
      </form>

      {!compact && (
        <div className="mt-5 flex flex-wrap items-center justify-center gap-2 text-xs text-[var(--text-secondary)]">
          <span className="font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Try:
          </span>
          {EXAMPLE_MODELS.map((example) => (
            <button
              key={example.repoId}
              type="button"
              disabled={isLoading}
              onClick={() => handleExampleClick(example.repoId)}
              className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] px-2.5 py-1 font-semibold text-[var(--text-secondary)] transition-colors hover:border-[var(--accent-border)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] focus:outline-none focus:ring-2 focus:ring-[var(--accent)] focus:ring-offset-2 focus:ring-offset-[var(--bg-canvas)] disabled:opacity-50"
            >
              {example.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
