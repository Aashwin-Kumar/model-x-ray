/**
 * Single Source of Truth (SSOT) for all AI provider endpoints, active model slugs,
 * and strict timeout budgets used across production synthesis, Advisor explanations,
 * and the weekly GitHub Actions AI Healthcheck Watchdog.
 */

export const HF_ROUTER_URL =
  "https://router.huggingface.co/v1/chat/completions" as const;

export const HF_PRIMARY_MODEL = "google/gemma-4-31B-it:cheapest" as const;
export const HF_FALLBACK_MODEL = "openai/gpt-oss-120b:cheapest" as const;

export const HF_ROUTER_MODELS = [
  HF_PRIMARY_MODEL,
  HF_FALLBACK_MODEL,
] as const;

export const GEMINI_API_BASE_URL =
  "https://generativelanguage.googleapis.com/v1beta" as const;

export const GEMINI_PRIMARY_MODEL = "gemini-3.5-flash-lite" as const;
export const GEMINI_FALLBACK_MODEL = "gemini-3.8-flash" as const;

export const GEMINI_MODELS = [
  GEMINI_PRIMARY_MODEL,
  GEMINI_FALLBACK_MODEL,
] as const;

/** Per-model timeout budgets (<= 6s each, <= 12s per provider cascade). */
export const HF_MODEL_TIMEOUT_MS = 5_000;
export const GEMINI_MODEL_TIMEOUT_MS = 6_000;
export const PROVIDER_CASCADE_MAX_TIMEOUT_MS = 12_000;

/** Cooldown duration after a 401/402 auth/credit failure on HF Router. */
export const HF_TOKEN_COOLDOWN_MS = 30 * 60 * 1000;

export const AI_PROVIDER_CONFIG = {
  hfRouter: {
    url: HF_ROUTER_URL,
    models: HF_ROUTER_MODELS,
    timeoutMs: HF_MODEL_TIMEOUT_MS,
    cascadeMaxMs: PROVIDER_CASCADE_MAX_TIMEOUT_MS,
  },
  gemini: {
    baseUrl: GEMINI_API_BASE_URL,
    models: GEMINI_MODELS,
    timeoutMs: GEMINI_MODEL_TIMEOUT_MS,
    cascadeMaxMs: PROVIDER_CASCADE_MAX_TIMEOUT_MS,
  },
} as const;
