import type { ModelXRayReport } from "@/lib/analyzer/types";

export const SITE_NAME = "MODELXRAY";
export const SITE_TITLE_DEFAULT =
  "MODELXRAY — Know Any AI Model Before You Run It";
export const SITE_DESCRIPTION =
  "Analyze any Hugging Face AI model in seconds. Check hardware compatibility, VRAM requirements, licence terms, benchmarks, and plain-English capabilities.";

export function getSiteUrl(): string {
  const configured =
    process.env.NEXT_PUBLIC_SITE_URL?.trim() ||
    (process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
      : "");
  if (configured) {
    return configured.replace(/\/+$/, "");
  }
  return "https://modelxray.com";
}

export function absoluteUrl(path: string): string {
  const base = getSiteUrl();
  const normalized = path.startsWith("/") ? path : `/${path}`;
  return `${base}${normalized}`;
}

export function getModelPagePath(repoId: string): string {
  const segments = repoId
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");
  return `/models/${segments}`;
}

/**
 * Curated high-signal open-source models included in the directory and sitemap.
 * Dynamic trending models from Hugging Face are also merged into the sitemap.
 */
export const CURATED_INDEXABLE_MODELS: ReadonlyArray<{
  readonly repoId: string;
  readonly label: string;
  readonly category: string;
}> = [
  {
    repoId: "Qwen/Qwen3.5-0.8B",
    label: "Qwen 3.5 0.8B",
    category: "Compact LLM",
  },
  {
    repoId: "mistralai/Mistral-7B-Instruct-v0.3",
    label: "Mistral 7B Instruct v0.3",
    category: "Instruction LLM",
  },
  {
    repoId: "openai/whisper-large-v3",
    label: "Whisper Large v3",
    category: "Speech Recognition",
  },
  {
    repoId: "BAAI/bge-large-en-v1.5",
    label: "BGE Large EN v1.5",
    category: "Text Embeddings",
  },
  {
    repoId: "meta-llama/Llama-3.1-8B-Instruct",
    label: "Llama 3.1 8B Instruct",
    category: "Instruction LLM",
  },
  {
    repoId: "google/gemma-2-9b-it",
    label: "Gemma 2 9B IT",
    category: "Instruction LLM",
  },
  {
    repoId: "Qwen/Qwen2.5-Coder-7B-Instruct",
    label: "Qwen 2.5 Coder 7B Instruct",
    category: "Code Generation",
  },
  {
    repoId: "deepseek-ai/DeepSeek-R1-Distill-Qwen-7B",
    label: "DeepSeek R1 Distill Qwen 7B",
    category: "Reasoning LLM",
  },
];

export interface IndexabilityAssessment {
  readonly indexable: boolean;
  readonly reason: string;
}

/**
 * Quality gate to prevent thin or incomplete model pages from being indexed.
 * Pages failing this check receive `noindex, follow`.
 */
export function assessModelIndexability(
  report: ModelXRayReport
): IndexabilityAssessment {
  const hasSummary = report.understanding.plainSummary.trim().length >= 40;
  if (!hasSummary) {
    return {
      indexable: false,
      reason: "Insufficient model description or summary text.",
    };
  }

  let signals = 0;
  if (report.hardware.parameterCount !== null) signals += 1;
  if (report.taxonomy.architecture !== null) signals += 1;
  if (report.license.status !== "unknown") signals += 1;
  if (report.benchmarks.length > 0) signals += 1;
  if (report.understanding.taskFit.length > 0) signals += 1;
  if (report.downloads > 0 || report.likes > 0) signals += 1;

  if (signals < 2) {
    return {
      indexable: false,
      reason: "Too few verified metadata signals for a standalone indexed page.",
    };
  }

  return {
    indexable: true,
    reason: "Meets verified metadata and summary quality threshold.",
  };
}
