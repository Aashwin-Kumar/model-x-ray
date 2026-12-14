import { z } from "zod";
import {
  fetchGgufHeaderDetailed,
  fetchSafetensorsHeaderDetailed,
  mapWithBoundedConcurrency,
  type BinaryInspectionStatus,
  type ParsedGgufHeader,
  type ParsedTensorEntry,
} from "@/core/sizing-engine";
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
const hfGgufCounterpartCache = new SharedTtlCache<
  readonly VerifiedCommunityGgufRepo[]
>("hf-gguf-counterparts", 150);
const invalidHfTokenCache = new SharedTtlCache<boolean>("hf-invalid-tokens", 10);
const AVATAR_MEMORY_TTL_MS = 60 * 60 * 1000;
const INVALID_TOKEN_TTL_MS = 15 * 60 * 1000;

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

export interface VerifiedCommunityGgufRepo {
  readonly repoId: string;
  readonly isOfficialPublisher: boolean;
  readonly revision: string | null;
  readonly files: readonly {
    readonly filename: string;
    readonly bytes: number;
    readonly quantTag: string;
  }[];
  readonly ggufHeaders?: Readonly<Record<string, ParsedGgufHeader>>;
}

export interface HfBinaryInspection {
  readonly safetensorsTensors: readonly ParsedTensorEntry[];
  readonly ggufHeaders: Readonly<Record<string, ParsedGgufHeader>>;
  readonly inspectedBinaryFiles: number;
  readonly attemptedBinaryFiles?: number;
  readonly headerInspectionStatus?: BinaryInspectionStatus;
  readonly headerInspectionReason?: string | null;
  readonly verifiedCommunityGgufRepos?: readonly VerifiedCommunityGgufRepo[];
}

export interface HfRawBundle {
  readonly metadata: HfModelApiResponse;
  readonly config: HfConfigJson | null;
  readonly preprocessorConfig: HfPreprocessorConfig | null;
  readonly tokenizerConfig: HfTokenizerConfig | null;
  readonly poolingConfig: HfPoolingConfig | null;
  readonly hasNormalizeModule: boolean;
  readonly readme: string | null;
  readonly paper: HfPaperInfo | null;
  readonly binaryInspection?: HfBinaryInspection;
}

type NextFetchOptions = RequestInit & {
  next?: {
    revalidate?: number;
  };
};

function getHfAuthToken(): string | null {
  const raw = process.env.HF_TOKEN ?? process.env.HUGGINGFACE_API_KEY;
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  if (invalidHfTokenCache.get(trimmed) === true) return null;
  return trimmed;
}

function getRetryDelayMs(response: Response): number {
  const retryAfter = response.headers.get("retry-after");
  if (retryAfter) {
    const parsedSeconds = Number(retryAfter);
    if (Number.isFinite(parsedSeconds) && parsedSeconds > 0) {
      return Math.min(Math.round(parsedSeconds * 1000), 1_500);
    }
  }
  return 600;
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function executeSingleFetch(
  url: string,
  timeoutMs: number,
  revalidateSeconds: number,
  bearerToken: string | null
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const headers: Record<string, string> = {
      Accept: "application/json, text/plain;q=0.9, */*;q=0.8",
      "User-Agent": "Model-X-Ray/1.0",
    };
    if (bearerToken && url.startsWith(HF_BASE_URL)) {
      headers.Authorization = `Bearer ${bearerToken}`;
    }

    const options: NextFetchOptions = {
      method: "GET",
      headers,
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

async function fetchWithTimeout(
  url: string,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
  revalidateSeconds: number = MODEL_CACHE_REVALIDATE_SECONDS
): Promise<Response> {
  let activeToken = url.startsWith(HF_BASE_URL) ? getHfAuthToken() : null;
  let response = await executeSingleFetch(
    url,
    timeoutMs,
    revalidateSeconds,
    activeToken
  );

  // If a configured HF_TOKEN is expired/invalid, cool it down and retry once anonymously so public models never fail with 401.
  if (activeToken && response.status === 401) {
    invalidHfTokenCache.set(activeToken, true, INVALID_TOKEN_TTL_MS);
    activeToken = null;
    response = await executeSingleFetch(
      url,
      timeoutMs,
      revalidateSeconds,
      null
    );
  }

  // Retry once on transient Hugging Face 429 rate-limit or 5xx gateway responses when budget permits.
  if (
    timeoutMs >= 4_000 &&
    (response.status === 429 ||
      response.status === 502 ||
      response.status === 503 ||
      response.status === 504)
  ) {
    await sleep(getRetryDelayMs(response));
    response = await executeSingleFetch(
      url,
      timeoutMs,
      revalidateSeconds,
      activeToken
    );
  }

  return response;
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

const PREFERRED_GGUF_QUANT_ORDER = [
  "Q4_K_M",
  "Q8_0",
  "Q6_K",
  "Q5_K_M",
  "IQ4_XS",
  "Q4_K_S",
  "Q4_0",
] as const;

function shouldProbeGgufCounterparts(
  repoId: string,
  metadata: HfModelApiResponse
): boolean {
  if (!repoId.includes("/")) return false;
  const lower = repoId.toLowerCase();
  if (/(?:^|[-_./])(gguf|mlx|awq|gptq|exl2|fp8|bnb|nf4)(?:$|[-_./])/i.test(lower)) {
    return false;
  }
  const tag = (metadata.pipeline_tag ?? metadata.cardData?.pipeline_tag ?? "").toLowerCase();
  if (
    tag === "feature-extraction" ||
    tag === "sentence-similarity" ||
    tag === "automatic-speech-recognition" ||
    tag === "text-to-speech" ||
    tag === "text-to-image" ||
    tag === "image-to-image" ||
    tag === "text-to-video" ||
    tag === "text-classification" ||
    tag === "token-classification" ||
    tag === "fill-mask"
  ) {
    return false;
  }
  return true;
}

function extractAggregatedGgufQuants(
  siblings: readonly { readonly rfilename: string; readonly size?: number }[]
): Array<{ readonly filename: string; readonly bytes: number; readonly quantTag: string }> {
  const byQuant = new Map<
    string,
    { filename: string; bytes: number; quantTag: string }
  >();

  for (const s of siblings) {
    if (typeof s.size !== "number" || s.size <= 0) continue;
    const lower = s.rfilename.toLowerCase();
    if (!lower.endsWith(".gguf")) continue;
    if (/mmproj|imatrix|vocab|draft/i.test(lower)) continue;

    const match = s.rfilename.match(
      /(Q[2-8]_[A-Z0-9_]+|IQ[1-4]_[A-Z0-9_]+|F16|BF16)/i
    );
    if (!match?.[1]) continue;
    const quantTag = match[1].toUpperCase();

    // Strip split-shard suffixes (-00001-of-00003) when summing multi-part GGUF quants
    const existing = byQuant.get(quantTag);
    if (existing) {
      existing.bytes += s.size;
    } else {
      byQuant.set(quantTag, {
        filename: s.rfilename,
        bytes: s.size,
        quantTag,
      });
    }
  }

  const all = Array.from(byQuant.values());
  all.sort((a, b) => {
    const idxA = PREFERRED_GGUF_QUANT_ORDER.indexOf(
      a.quantTag as (typeof PREFERRED_GGUF_QUANT_ORDER)[number]
    );
    const idxB = PREFERRED_GGUF_QUANT_ORDER.indexOf(
      b.quantTag as (typeof PREFERRED_GGUF_QUANT_ORDER)[number]
    );
    const rankA = idxA === -1 ? 99 : idxA;
    const rankB = idxB === -1 ? 99 : idxB;
    if (rankA !== rankB) return rankA - rankB;
    return a.bytes - b.bytes;
  });

  return all.slice(0, 4);
}

/**
 * Resolves verified published GGUF counterpart repositories (official publisher first,
 * then trusted quantizers `unsloth` and `bartowski`) when inspecting a BF16/FP16 LLM repo.
 * Returns exact measured GGUF file sizes & commit SHA so Q4_K_M / Q8_0 are grounded, not theoretical.
 */
export async function resolveVerifiedGgufCounterparts(
  repoId: string,
  metadata: HfModelApiResponse,
  rangeHeaders?: Record<string, string>
): Promise<readonly VerifiedCommunityGgufRepo[]> {
  if (!shouldProbeGgufCounterparts(repoId, metadata)) {
    return [];
  }

  return hfGgufCounterpartCache.getOrLoad(
    repoId.toLowerCase(),
    BUNDLE_MEMORY_TTL_MS,
    async () => {
      const [org, modelName] = repoId.split("/");
      if (!org || !modelName) return [];

      const candidates: Array<{
        readonly repoId: string;
        readonly isOfficialPublisher: boolean;
      }> = [
        { repoId: `${org}/${modelName}-GGUF`, isOfficialPublisher: true },
        { repoId: `unsloth/${modelName}-GGUF`, isOfficialPublisher: false },
        { repoId: `bartowski/${org}_${modelName}-GGUF`, isOfficialPublisher: false },
        { repoId: `bartowski/${modelName}-GGUF`, isOfficialPublisher: false },
      ];

      const deduped: Array<{
        readonly repoId: string;
        readonly isOfficialPublisher: boolean;
      }> = [];
      const seen = new Set<string>([repoId.toLowerCase()]);
      for (const c of candidates) {
        const k = c.repoId.toLowerCase();
        if (!seen.has(k)) {
          seen.add(k);
          deduped.push(c);
        }
      }

      const probed = await mapWithBoundedConcurrency(
        deduped,
        4,
        async (cand): Promise<VerifiedCommunityGgufRepo | null> => {
          try {
            const encoded = cand.repoId
              .split("/")
              .map((seg) => encodeURIComponent(seg))
              .join("/");
            const res = await fetchWithTimeout(
              `${HF_BASE_URL}/api/models/${encoded}?blobs=true`,
              3_000,
              MODEL_CACHE_REVALIDATE_SECONDS
            );
            if (!res.ok) return null;
            const rawJson: unknown = await res.json();
            const parsed = hfModelApiResponseSchema.safeParse(rawJson);
            if (!parsed.success) return null;
            if (parsed.data.private || parsed.data.disabled) return null;

            const files = extractAggregatedGgufQuants(parsed.data.siblings ?? []);
            if (files.length === 0) return null;

            return {
              repoId: parsed.data.id,
              isOfficialPublisher: cand.isOfficialPublisher,
              revision: parsed.data.sha ?? null,
              files,
            };
          } catch {
            return null;
          }
        },
        { deadlineMs: 4_000 }
      );

      // Keep highest-priority verified counterpart (official > unsloth > bartowski)
      const winner = probed.find(
        (item): item is VerifiedCommunityGgufRepo => item !== null
      );
      if (!winner) return [];

      // Optionally Range-inspect the primary Q4_K_M header for exact mixed-quant tensor distribution
      const ggufHeaders: Record<string, ParsedGgufHeader> = {};
      const primaryQ4 =
        winner.files.find((f) => f.quantTag === "Q4_K_M") ?? winner.files[0];
      if (primaryQ4 && winner.revision) {
        const encodedPath = primaryQ4.filename
          .split("/")
          .map((seg) => encodeURIComponent(seg))
          .join("/");
        const ggufUrl = `${HF_BASE_URL}/${winner.repoId}/resolve/${winner.revision}/${encodedPath}`;
        const parsedRes = await fetchGgufHeaderDetailed(ggufUrl, {
          fileBytes: primaryQ4.bytes,
          headers: rangeHeaders ?? { "User-Agent": "Model-X-Ray/1.0" },
          timeoutMs: 3_500,
        });
        if (parsedRes.ok) {
          ggufHeaders[primaryQ4.filename] = parsedRes.header;
        }
      }

      return [
        {
          ...winner,
          ...(Object.keys(ggufHeaders).length > 0 ? { ggufHeaders } : {}),
        },
      ];
    },
    (res) => res.length > 0
  );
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

      // Binary header inspection via HTTP Range requests (only when real blob sizes & pinned commit SHA exist)
      let binaryInspection: HfBinaryInspection | undefined;
      const pinnedRev = metadata.sha;
      const sizedSiblings = (metadata.siblings ?? []).filter(
        (s) => typeof s.size === "number" && s.size > 0
      );

      if (pinnedRev && sizedSiblings.length > 0) {
        const authToken = getHfAuthToken();
        const rangeHeaders: Record<string, string> = {
          "User-Agent": "Model-X-Ray/1.0",
          ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
        };

        const safetensorsShards = sizedSiblings.filter((s) => {
          const lower = s.rfilename.toLowerCase();
          return lower.endsWith(".safetensors") && !lower.includes("consolidated");
        });
        const ggufFiles = sizedSiblings
          .filter((s) => s.rfilename.toLowerCase().endsWith(".gguf"))
          .sort((a, b) => (a.size ?? 0) - (b.size ?? 0))
          .slice(0, 4);

        const safetensorsTensors: ParsedTensorEntry[] = [];
        const ggufHeaders: Record<string, ParsedGgufHeader> = {};
        let inspectedBinaryFiles = 0;
        let attemptedBinaryFiles = 0;
        const inspectionFailures: string[] = [];

        // Inspect safetensors shards via bounded-concurrency Range requests (handles 30+ shard repos safely)
        if (safetensorsShards.length > 0) {
          attemptedBinaryFiles += safetensorsShards.length;
          const shardResults = await mapWithBoundedConcurrency(
            safetensorsShards,
            6,
            async (shard) => {
              const encodedPath = shard.rfilename
                .split("/")
                .map((seg) => encodeURIComponent(seg))
                .join("/");
              const shardUrl = `${HF_BASE_URL}/${repoId}/resolve/${pinnedRev}/${encodedPath}`;
              const res = await fetchSafetensorsHeaderDetailed(shardUrl, {
                headers: rangeHeaders,
                shardFilename: shard.rfilename,
                timeoutMs: 4_000,
              });
              return { filename: shard.rfilename, res };
            },
            {
              deadlineMs: 9_000,
              onTimeoutItem: (shard) => ({
                filename: shard.rfilename,
                res: {
                  ok: false as const,
                  reason: `Inspection time budget (9s) exceeded before reading ${shard.rfilename}`,
                },
              }),
            }
          );

          for (const item of shardResults) {
            if (!item) continue;
            if (item.res.ok) {
              inspectedBinaryFiles += 1;
              safetensorsTensors.push(...item.res.header.tensors);
            } else {
              inspectionFailures.push(`${item.filename}: ${item.res.reason}`);
            }
          }
        }

        // Inspect GGUF headers via bounded-concurrency Range requests (progressive 64 KiB -> 4 MiB)
        if (ggufFiles.length > 0) {
          attemptedBinaryFiles += ggufFiles.length;
          const ggufResults = await mapWithBoundedConcurrency(
            ggufFiles,
            4,
            async (gf) => {
              const encodedPath = gf.rfilename
                .split("/")
                .map((seg) => encodeURIComponent(seg))
                .join("/");
              const ggufUrl = `${HF_BASE_URL}/${repoId}/resolve/${pinnedRev}/${encodedPath}`;
              const res = await fetchGgufHeaderDetailed(ggufUrl, {
                fileBytes: gf.size ?? null,
                headers: rangeHeaders,
                timeoutMs: 4_500,
              });
              return { filename: gf.rfilename, res };
            },
            {
              deadlineMs: 8_000,
              onTimeoutItem: (gf) => ({
                filename: gf.rfilename,
                res: {
                  ok: false as const,
                  reason: `Inspection time budget exceeded before reading ${gf.rfilename}`,
                },
              }),
            }
          );

          for (const item of ggufResults) {
            if (!item) continue;
            if (item.res.ok) {
              inspectedBinaryFiles += 1;
              ggufHeaders[item.filename] = item.res.header;
            } else {
              inspectionFailures.push(`${item.filename}: ${item.res.reason}`);
            }
          }
        }

        // Resolve verified published GGUF counterpart repos (official, unsloth, bartowski)
        // when inspecting a non-GGUF LLM repo so Q4_K_M / Q8_0 get real measured sizes & working Run Cmd.
        const verifiedCommunityGgufRepos =
          ggufFiles.length === 0
            ? await resolveVerifiedGgufCounterparts(repoId, metadata, rangeHeaders)
            : [];

        const headerInspectionStatus: BinaryInspectionStatus =
          attemptedBinaryFiles === 0
            ? "not-attempted"
            : inspectionFailures.length === 0
              ? "verified"
              : inspectedBinaryFiles > 0
                ? "partial"
                : "failed";

        const headerInspectionReason =
          inspectionFailures.length > 0
            ? `${inspectionFailures.length}/${attemptedBinaryFiles} binary header Range parse${inspectionFailures.length === 1 ? "" : "s"} failed (${inspectionFailures[0]}). Downgraded from MEASURED to ESTIMATED_FALLBACK.`
            : null;

        if (attemptedBinaryFiles > 0 || verifiedCommunityGgufRepos.length > 0) {
          binaryInspection = {
            safetensorsTensors,
            ggufHeaders,
            inspectedBinaryFiles,
            attemptedBinaryFiles,
            headerInspectionStatus,
            headerInspectionReason,
            ...(verifiedCommunityGgufRepos.length > 0
              ? { verifiedCommunityGgufRepos }
              : {}),
          };
        }
      }

      return {
        metadata,
        config,
        preprocessorConfig,
        tokenizerConfig,
        poolingConfig,
        hasNormalizeModule,
        readme,
        paper,
        ...(binaryInspection ? { binaryInspection } : {}),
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

const MODEL_INFO_CACHE = new SharedTtlCache<HfModelApiResponse | null>(
  "hf-model-info",
  200
);

/**
 * Lightweight single-model metadata fetch for hydrating curated Advisor catalog entries
 * with live downloads, likes, safetensors totals, license, and gated status.
 */
export async function fetchHfModelInfo(
  repoId: string
): Promise<HfModelApiResponse | null> {
  const key = repoId.toLowerCase();
  return MODEL_INFO_CACHE.getOrLoad(
    key,
    15 * 60 * 1000,
    async () => {
      try {
        const encoded = repoId
          .split("/")
          .map((seg) => encodeURIComponent(seg))
          .join("/");
        const url = `${HF_BASE_URL}/api/models/${encoded}`;
        const response = await fetchWithTimeout(
          url,
          8_000,
          LIST_CACHE_REVALIDATE_SECONDS
        );
        if (!response.ok) return null;
        const rawJson: unknown = await response.json();
        const parsed = hfModelApiResponseSchema.safeParse(rawJson);
        return parsed.success ? parsed.data : null;
      } catch {
        return null;
      }
    },
    (val) => val !== null
  );
}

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
