import { z } from "zod";
import { SharedTtlCache } from "./server-cache";
import {
  AnalyzerError,
  hfConfigJsonSchema,
  hfModelApiResponseSchema,
  hfPaperSchema,
  hfPoolingConfigSchema,
  hfPreprocessorConfigSchema,
  hfTokenizerConfigSchema,
  type HfConfigJson,
  type HfModelApiResponse,
  type HfPaperInfo,
  type HfPoolingConfig,
  type HfPreprocessorConfig,
  type HfTokenizerConfig,
  type HostedInferenceInfo,
  type HostedInferenceProvider,
} from "./types";

const HF_BASE_URL = "https://huggingface.co";
const DEFAULT_TIMEOUT_MS = 25_000;
const MODEL_CACHE_REVALIDATE_SECONDS = 3600;
const LIST_CACHE_REVALIDATE_SECONDS = 1800;
const BUNDLE_MEMORY_TTL_MS = 30 * 60 * 1000;
const LIST_MEMORY_TTL_MS = 15 * 60 * 1000;

const hfBundleCache = new SharedTtlCache<HfRawBundle>("hf-bundles", 120);
const hfListCache = new SharedTtlCache<readonly HfModelApiResponse[]>("hf-lists", 60);
const hfAvatarCache = new SharedTtlCache<string | null>("hf-avatars", 200);
const AVATAR_MEMORY_TTL_MS = 60 * 60 * 1000;

/**
 * Fetches the official organization or user avatar URL from Hugging Face Hub API.
 */
export async function fetchHfAuthorAvatar(
  author: string
): Promise<string | null> {
  const cleanAuthor = author.trim();
  if (!cleanAuthor) return null;

  return hfAvatarCache.getOrLoad(
    cleanAuthor.toLowerCase(),
    AVATAR_MEMORY_TTL_MS,
    async () => {
      const encoded = encodeURIComponent(cleanAuthor);
      for (const kind of ["organizations", "users"] as const) {
        try {
          const res = await fetchWithTimeout(
            `${HF_BASE_URL}/api/${kind}/${encoded}/avatar`,
            2500,
            MODEL_CACHE_REVALIDATE_SECONDS
          );
          if (!res.ok) continue;
          const data = (await res.json()) as { avatarUrl?: unknown };
          if (
            typeof data.avatarUrl === "string" &&
            data.avatarUrl.startsWith("http")
          ) {
            return data.avatarUrl;
          }
        } catch {
          // Non-critical visual metadata; degrade quietly
        }
      }
      return null;
    }
  );
}

const EXPAND_FIELDS = [
  "sha",
  "trendingScore",
  "likes",
  "downloads",
  "downloadsAllTime",
  "createdAt",
  "lastModified",
  "inference",
  "inferenceProviderMapping",
  "pipeline_tag",
  "safetensors",
  "tags",
  "cardData",
  "config",
  "author",
  "library_name",
  "gated",
] as const;

const EXPAND_QUERY = EXPAND_FIELDS.map((field) => `expand[]=${field}`).join("&");
const LIST_EXPAND_QUERY = EXPAND_FIELDS.filter((field) => field !== "sha")
  .map((field) => `expand[]=${field}`)
  .join("&");

export interface HfRawBundle {
  readonly metadata: HfModelApiResponse;
  readonly config: HfConfigJson | null;
  readonly preprocessorConfig: HfPreprocessorConfig | null;
  readonly tokenizerConfig: HfTokenizerConfig | null;
  readonly poolingConfig: HfPoolingConfig | null;
  readonly hasNormalizeModule: boolean;
  readonly readme: string | null;
  readonly paper: HfPaperInfo | null;
}

type NextFetchOptions = RequestInit & {
  next?: {
    revalidate?: number;
  };
};

async function fetchWithTimeout(
  url: string,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  revalidateSeconds: number = MODEL_CACHE_REVALIDATE_SECONDS
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const options: NextFetchOptions = {
      method: "GET",
      headers: {
        Accept: "application/json, text/plain;q=0.9, */*;q=0.8",
        "User-Agent": "Model-X-Ray/1.0",
      },
      signal: controller.signal,
      next: { revalidate: revalidateSeconds },
    };
    return await fetch(url, options);
  } catch (error: unknown) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new AnalyzerError(
        "TIMEOUT",
        "Hugging Face Hub did not respond in time.",
        504,
        "Please retry in a few seconds; Hugging Face Hub may be experiencing transient latency."
      );
    }
    throw new AnalyzerError(
      "NETWORK_ERROR",
      "Could not reach Hugging Face Hub.",
      502,
      "Check your internet connection and confirm huggingface.co is accessible."
    );
  } finally {
    clearTimeout(timer);
  }
}

export function extractHostedInference(
  metadata: HfModelApiResponse
): HostedInferenceInfo {
  const providers: HostedInferenceProvider[] = [];
  const mapping = metadata.inferenceProviderMapping;

  if (Array.isArray(mapping)) {
    for (const item of mapping) {
      if (item.provider && item.status !== "error") {
        providers.push({
          provider: item.provider,
          status: item.status ?? "live",
          task: item.task ?? null,
          latencyMs: item.performance?.requestLatencyMs ?? null,
        });
      }
    }
  } else if (mapping && typeof mapping === "object") {
    for (const [providerName, item] of Object.entries(mapping)) {
      if (item && item.status !== "error") {
        providers.push({
          provider: item.provider ?? providerName,
          status: item.status ?? "live",
          task: item.task ?? null,
          latencyMs: item.performance?.requestLatencyMs ?? null,
        });
      }
    }
  }

  const warmByField = metadata.inference === "warm";
  const hasLiveProvider = providers.some((p) => p.status === "live");

  return {
    available: hasLiveProvider || warmByField,
    status: metadata.inference ?? (hasLiveProvider ? "live" : null),
    providers,
  };
}

async function fetchOptionalJson<T>(
  url: string,
  schema: z.ZodType<T>,
  timeoutMs: number = 7_000
): Promise<T | null> {
  try {
    const response = await fetchWithTimeout(url, timeoutMs);
    if (!response.ok) return null;
    const json: unknown = await response.json();
    const parsed = schema.safeParse(json);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

async function fetchOptionalReadme(repoId: string): Promise<string | null> {
  try {
    const response = await fetchWithTimeout(
      `${HF_BASE_URL}/${repoId}/raw/main/README.md`,
      8_000
    );
    if (!response.ok) {
      return null;
    }
    const text = await response.text();
    return text.length > 250_000 ? text.slice(0, 250_000) : text;
  } catch {
    return null;
  }
}

export function extractArxivId(
  metadata: HfModelApiResponse,
  readme: string | null
): string | null {
  const modelStem = (metadata.id.split("/")[1] ?? metadata.id)
    .toLowerCase()
    .split(/[-_.\s]+/)[0] ?? "";

  if (readme) {
    // Collect all arXiv mentions with their local context window so multi-project READMEs
    // (like BAAI's FlagEmbedding card) pick the paper matching THIS model, not a sibling project.
    const matches = Array.from(
      readme.matchAll(/(?:arxiv\.org\/(?:abs|pdf)\/|eprint\s*=\s*\{|\barxiv:\s*)(\d{4}\.\d{4,5})/gi)
    );
    if (matches.length > 0) {
      let bestId: string | null = null;
      let bestScore = -Infinity;
      const citationStart = readme.search(/#{1,4}\s*(citation|cite|reference)/i);

      for (const m of matches) {
        const id = m[1];
        if (!id) continue;
        const pos = m.index ?? 0;
        const windowText = readme
          .slice(Math.max(0, pos - 220), Math.min(readme.length, pos + 220))
          .toLowerCase();

        let score = 0;
        if (citationStart !== -1 && pos >= citationStart) score += 2;
        if (modelStem.length >= 3 && windowText.includes(modelStem)) score += 5;
        if (windowText.includes("c-pack") || windowText.includes("general") || windowText.includes("this model")) {
          score += 2;
        }
        if (score > bestScore) {
          bestScore = score;
          bestId = id;
        }
      }
      if (bestId) return bestId;
    }
  }

  for (const tag of metadata.tags ?? []) {
    const match = tag.match(/^arxiv:(\d{4}\.\d{4,5})/i);
    if (match?.[1]) return match[1];
  }
  return null;
}

function extractArxivIdFromTags(metadata: HfModelApiResponse): string | null {
  for (const tag of metadata.tags ?? []) {
    const match = tag.match(/^arxiv:(\d{4}\.\d{4,5})/i);
    if (match?.[1]) return match[1];
  }
  return null;
}

/**
 * Fetches model metadata, README.md, existing configuration files (checked against `siblings`
 * so we never issue blind 404 requests), and the linked arXiv paper abstract from Hugging Face.
 * Uses process-wide TTL caching and in-flight coalescing so concurrent requests never duplicate HF work.
 */
export async function fetchHfModelBundle(repoId: string): Promise<HfRawBundle> {
  return hfBundleCache.getOrLoad(
    repoId.toLowerCase(),
    BUNDLE_MEMORY_TTL_MS,
    async () => {
      const apiUrl = `${HF_BASE_URL}/api/models/${repoId}?blobs=true&${EXPAND_QUERY}`;
      const metadataResponse = await fetchWithTimeout(apiUrl);

      if (metadataResponse.status === 404) {
        throw new AnalyzerError(
          "NOT_FOUND",
          `Model "${repoId}" was not found on Hugging Face Hub.`,
          404,
          "Double-check the spelling or verify that the repository is public."
        );
      }

      if (metadataResponse.status === 401 || metadataResponse.status === 403) {
        throw new AnalyzerError(
          "GATED_OR_PRIVATE",
          `Model "${repoId}" is private or requires authentication to access.`,
          metadataResponse.status,
          "Only public Hugging Face model repositories can be inspected here."
        );
      }

      if (metadataResponse.status === 429) {
        throw new AnalyzerError(
          "RATE_LIMITED",
          "Hugging Face Hub rate-limited this request.",
          429,
          "Wait a moment and try again."
        );
      }

      if (!metadataResponse.ok) {
        throw new AnalyzerError(
          "UPSTREAM_ERROR",
          `Hugging Face Hub returned HTTP ${metadataResponse.status}.`,
          502,
          "Try again shortly or check if the model page loads on huggingface.co."
        );
      }

      const rawJson: unknown = await metadataResponse.json();
      const parsedMetadata = hfModelApiResponseSchema.safeParse(rawJson);

      if (!parsedMetadata.success) {
        throw new AnalyzerError(
          "UPSTREAM_ERROR",
          "Received unexpected metadata structure from Hugging Face Hub.",
          502,
          "Try opening the model directly on huggingface.co."
        );
      }

      const metadata = parsedMetadata.data;
      const fileSet = new Set(
        (metadata.siblings ?? []).map((s) => s.rfilename)
      );
      const hasFileList = fileSet.size > 0;

      const shouldFetch = (filename: string): boolean =>
        !hasFileList || fileSet.has(filename);

      // Start tag-linked arXiv paper fetch immediately in parallel with config/README
      const tagArxivId = extractArxivIdFromTags(metadata);

      const [
        config,
        preprocessorConfig,
        tokenizerConfig,
        poolingConfig,
        readme,
        tagPaper,
      ] = await Promise.all([
        shouldFetch("config.json")
          ? fetchOptionalJson(
              `${HF_BASE_URL}/${repoId}/raw/main/config.json`,
              hfConfigJsonSchema
            )
          : Promise.resolve(null),
        shouldFetch("preprocessor_config.json")
          ? fetchOptionalJson(
              `${HF_BASE_URL}/${repoId}/raw/main/preprocessor_config.json`,
              hfPreprocessorConfigSchema
            )
          : Promise.resolve(null),
        shouldFetch("tokenizer_config.json")
          ? fetchOptionalJson(
              `${HF_BASE_URL}/${repoId}/raw/main/tokenizer_config.json`,
              hfTokenizerConfigSchema
            )
          : Promise.resolve(null),
        shouldFetch("1_Pooling/config.json")
          ? fetchOptionalJson(
              `${HF_BASE_URL}/${repoId}/raw/main/1_Pooling/config.json`,
              hfPoolingConfigSchema
            )
          : Promise.resolve(null),
        shouldFetch("README.md")
          ? fetchOptionalReadme(repoId)
          : Promise.resolve(null),
        tagArxivId
          ? fetchOptionalJson(
              `${HF_BASE_URL}/api/papers/${tagArxivId}`,
              hfPaperSchema,
              4_000
            )
          : Promise.resolve(null),
      ]);

      // Extract the model's own arXiv paper (preferring the README Citation/BibTeX block over top banner links)
      const arxivId = extractArxivId(metadata, readme);
      const paper = !arxivId
        ? null
        : arxivId === tagArxivId
          ? tagPaper
          : await fetchOptionalJson(
              `${HF_BASE_URL}/api/papers/${arxivId}`,
              hfPaperSchema,
              4_000
            );

      const hasNormalizeModule = Array.from(fileSet).some((f) =>
        /normalize/i.test(f)
      );

      return {
        metadata,
        config,
        preprocessorConfig,
        tokenizerConfig,
        poolingConfig,
        hasNormalizeModule,
        readme,
        paper,
      };
    }
  );
}

export interface HfModelListQuery {
  readonly sort: "trendingScore" | "downloads" | "likes" | "createdAt" | "lastModified";
  readonly limit: number;
  readonly pipelineTag?: string;
  readonly inference?: "warm";
  readonly search?: string;
}

const hfModelListSchema = z.array(hfModelApiResponseSchema);

export async function fetchHfModelList(
  query: HfModelListQuery
): Promise<readonly HfModelApiResponse[]> {
  const params = new URLSearchParams();
  params.set("sort", query.sort);
  params.set("direction", "-1");
  params.set("limit", String(query.limit));
  if (query.pipelineTag && query.pipelineTag !== "unknown") {
    params.set("pipeline_tag", query.pipelineTag);
  }
  if (query.inference) {
    params.set("inference", query.inference);
  }
  if (query.search) {
    params.set("search", query.search);
  }

  const listKey = params.toString();
  const url = `${HF_BASE_URL}/api/models?${listKey}&${LIST_EXPAND_QUERY}`;

  return hfListCache.getOrLoad(
    listKey,
    LIST_MEMORY_TTL_MS,
    async () => {
      try {
        const response = await fetchWithTimeout(
          url,
          9_000,
          LIST_CACHE_REVALIDATE_SECONDS
        );
        if (!response.ok) {
          return [];
        }
        const rawJson: unknown = await response.json();
        const parsed = hfModelListSchema.safeParse(rawJson);
        return parsed.success ? parsed.data : [];
      } catch {
        return [];
      }
    },
    (items) => items.length > 0
  );
}
