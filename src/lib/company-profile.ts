import { getModelPagePath } from "@/lib/seo/site-config";
import { analyzeLicenseFromId } from "./analyzer/license-engine";
import { SharedTtlCache } from "./analyzer/server-cache";
import {
  getRegionForJurisdiction,
  JURISDICTION_LABELS,
  normalizeCountryCodeToJurisdiction,
  resolveOrgOrigin,
  type JurisdictionCode,
  type OriginEntityType,
  type WorldRegion,
} from "./origin-engine";

const HF_BASE_URL = "https://huggingface.co";
const OPENROUTER_MODELS_URL = "https://openrouter.ai/api/v1/models";
const OPENALEX_INSTITUTIONS_URL = "https://api.openalex.org/institutions";
const USER_AGENT = "ModelXRay/1.0 (https://modelxray.com)";

const SEARCH_CACHE = new SharedTtlCache<readonly CompanyOrgSearchHit[]>(
  "hf-org-search",
  150
);
const OVERVIEW_CACHE = new SharedTtlCache<HfOrgOverviewRaw | null>(
  "hf-org-overview",
  300
);
const PROFILE_CACHE = new SharedTtlCache<CompanyProfile | null>(
  "hf-company-profile",
  100
);
const EXTERNAL_CACHE = new SharedTtlCache<CompanyExternalReference | null>(
  "company-external-ref",
  150
);
const OPENROUTER_CACHE = new SharedTtlCache<ReadonlyMap<string, OpenRouterProviderSummary>>(
  "openrouter-providers",
  10
);
const OPENALEX_CACHE = new SharedTtlCache<readonly OpenAlexInstitutionHit[]>(
  "openalex-institutions",
  100
);

const SEARCH_TTL_MS = 15 * 60 * 1000;
const PROFILE_TTL_MS = 30 * 60 * 1000;
const EXTERNAL_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Strips stray backslashes, escaped quote artifacts, and collapses noisy whitespace
 * so raw upstream API strings render cleanly in the UI.
 */
export function cleanDisplayText(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const cleaned = raw
    .replaceAll("\\n", " ")
    .replaceAll("\\r", " ")
    .replaceAll("\\t", " ")
    .replaceAll('\\"', '"')
    .replaceAll("\\'", "'")
    .replace(/\\+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned.length > 0 ? cleaned : null;
}

export const FEATURED_COMPANY_HANDLES: readonly string[] = [
  // North America
  "facebook",
  "meta-llama",
  "google",
  "google-deepmind",
  "openai",
  "anthropic",
  "nvidia",
  "microsoft",
  "apple",
  "amazon",
  "ibm-granite",
  "xai-org",
  "databricks",
  "allenai",
  "snowflake",
  "salesforce",
  "adobe",
  "intel",
  "amd",
  "qualcomm",
  "cerebras",
  "togethercomputer",
  "nousresearch",
  "nomic-ai",
  "contextualai",
  "liquidai",
  "perplexity-ai",
  "huggingface",
  "eleutherai",
  "lmsys",
  "stanfordnlp",
  "ServiceNow-AI",
  "unsloth",
  "cohere",
  "CohereLabs",
  "mila-iqia",
  // Europe
  "mistralai",
  "kyutai",
  "lightonai",
  "Hcompany",
  "PleIAs",
  "stabilityai",
  "black-forest-labs",
  "jinaai",
  "Aleph-Alpha",
  "laion",
  "deepset",
  "swiss-ai",
  "eth-zurich",
  "epfl-llm",
  "AI-Sweden",
  "KBLab",
  "Helsinki-NLP",
  "BSC-LT",
  "speakleash",
  "sapienzanlp",
  // East Asia
  "Qwen",
  "deepseek-ai",
  "zai-org",
  "THUDM",
  "BAAI",
  "internlm",
  "OpenBMB",
  "01-ai",
  "baichuan-inc",
  "moonshotai",
  "MiniMaxAI",
  "stepfun-ai",
  "tencent",
  "ByteDance",
  "ByteDance-Seed",
  "Alibaba-NLP",
  "PaddlePaddle",
  "inclusionAI",
  "XiaomiMiMo",
  "SakanaAI",
  "rinna",
  "llm-jp",
  "sbintuitions",
  "upstage",
  "naver-clova-ix",
  "LGAI-EXAONE",
  "MediaTek-Research",
  "hkust-nlp",
  // South & SE Asia
  "sarvamai",
  "ai4bharat",
  "krutrim-ai-labs",
  "aisingapore",
  // Middle East
  "tiiuae",
  "inceptionai",
  "mbzuai",
  "ai21labs",
  "briaai",
  "lightricks",
  // Global Consortia
  "bigscience",
  "bigcode",
  "sentence-transformers",
];

export interface CompanyOriginMeta {
  readonly code: JurisdictionCode | string;
  readonly countryName: string;
  readonly hqCity: string | null;
  readonly region: WorldRegion;
  readonly source: "registry" | "wikidata" | "openalex";
}

export interface CompanyHostedApiModel {
  readonly id: string;
  readonly name: string;
  readonly contextLength: number | null;
}

export interface CompanyOrgSearchHit {
  readonly name: string;
  readonly fullname: string;
  readonly avatarUrl: string | null;
  readonly isVerified: boolean;
  readonly plan: string | null;
  readonly numModels: number;
  readonly numDatasets: number;
  readonly numSpaces: number;
  readonly numPapers: number;
  readonly numFollowers: number;
  readonly hfUrl: string;
  readonly profilePath: string;
  readonly origin: CompanyOriginMeta | null;
  readonly entityType: OriginEntityType;
  readonly officialWebsiteUrl: string | null;
  readonly dataSource: "huggingface" | "openrouter" | "openalex" | "hybrid";
  readonly apiModelsCount: number;
  readonly hasLimitedData: boolean;
}

export type ModelAccessStatus =
  | "open-source"
  | "open-weights"
  | "restricted-access"
  | "open-access";

export interface CompanyPortfolioModel {
  readonly repoId: string;
  readonly modelName: string;
  readonly pipelineTag: string | null;
  readonly taskLabel: string;
  readonly downloads30d: number;
  readonly likes: number;
  readonly createdAt: string | null;
  readonly lastModified: string | null;
  readonly gated: boolean;
  readonly licenseId: string | null;
  readonly licenseDisplay: string | null;
  readonly accessStatus: ModelAccessStatus;
  readonly libraryName: string | null;
  readonly hubUrl: string;
  readonly inspectPath: string;
}

export interface CompanyPortfolioDataset {
  readonly id: string;
  readonly name: string;
  readonly description: string | null;
  readonly downloads: number;
  readonly likes: number;
  readonly lastModified: string | null;
  readonly gated: boolean;
  readonly hubUrl: string;
}

export interface CompanyPortfolioSpace {
  readonly id: string;
  readonly name: string;
  readonly sdk: string | null;
  readonly likes: number;
  readonly createdAt: string | null;
  readonly lastModified: string | null;
  readonly hubUrl: string;
}

export interface CompanyCollection {
  readonly slug: string;
  readonly title: string;
  readonly description: string | null;
  readonly gating: boolean;
  readonly lastUpdated: string | null;
  readonly itemCount: number;
  readonly url: string;
}

export interface CompanyPaper {
  readonly id: string;
  readonly title: string;
  readonly thumbnailUrl: string | null;
  readonly hfPaperUrl: string;
  readonly arxivUrl: string;
}

export interface CompanyBlogPost {
  readonly title: string;
  readonly slug: string;
  readonly url: string;
  readonly publishedAt: string | null;
  readonly upvotes: number;
}

export interface CompanyActivityItem {
  readonly type: string;
  readonly time: string;
  readonly title: string;
  readonly repoId: string | null;
  readonly repoType: string | null;
  readonly url: string | null;
  readonly isPullRequest: boolean;
  readonly numComments: number;
}

export interface CompanyExternalReference {
  readonly sourceName: "Wikipedia & Wikidata" | "OpenAlex";
  readonly title: string;
  readonly shortDescription: string | null;
  readonly summary: string;
  readonly wikipediaUrl: string;
  readonly officialWebsiteUrl: string | null;
  readonly countryCode: string | null;
  readonly countryName: string | null;
  readonly hqCity: string | null;
  readonly retrievedAt: string;
}

export interface CompanyProfile {
  readonly org: {
    readonly name: string;
    readonly fullname: string;
    readonly details: string | null;
    readonly avatarUrl: string | null;
    readonly isVerified: boolean;
    readonly plan: string | null;
    readonly numUsers: number;
    readonly numModels: number;
    readonly numDatasets: number;
    readonly numSpaces: number;
    readonly numPapers: number;
    readonly numFollowers: number;
    readonly hfUrl: string;
    readonly verifiedEmailDomains: readonly string[];
    readonly origin: CompanyOriginMeta | null;
    readonly entityType: OriginEntityType;
    readonly officialWebsiteUrl: string | null;
  };
  readonly topModels: readonly CompanyPortfolioModel[];
  readonly recentModels: readonly CompanyPortfolioModel[];
  readonly hostedApiModels: readonly CompanyHostedApiModel[];
  readonly topDatasets: readonly CompanyPortfolioDataset[];
  readonly topSpaces: readonly CompanyPortfolioSpace[];
  readonly collections: readonly CompanyCollection[];
  readonly papers: readonly CompanyPaper[];
  readonly blogPosts: readonly CompanyBlogPost[];
  readonly recentActivities: readonly CompanyActivityItem[];
  readonly relatedOrgs: readonly CompanyOrgSearchHit[];
  readonly sisterOpenOrg: CompanyOrgSearchHit | null;
  readonly sisterOpenModels: readonly CompanyPortfolioModel[];
  readonly externalReference: CompanyExternalReference | null;
  readonly limitedDataNotice: string | null;
  readonly apiLimitations: readonly string[];
  readonly fetchedAt: string;
}

interface HfOrgOverviewRaw {
  readonly name: string;
  readonly fullname?: string;
  readonly details?: string;
  readonly avatarUrl?: string;
  readonly isVerified?: boolean;
  readonly plan?: string;
  readonly numUsers?: number;
  readonly numModels?: number;
  readonly numDatasets?: number;
  readonly numSpaces?: number;
  readonly numPapers?: number;
  readonly numFollowers?: number;
}

function getHfHeaders(): HeadersInit {
  const token = (
    process.env.HF_TOKEN ?? process.env.HUGGINGFACE_API_KEY
  )?.trim();
  const headers: Record<string, string> = {
    Accept: "application/json",
    "User-Agent": USER_AGENT,
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

async function fetchJsonWithTimeout<T>(
  url: string,
  timeoutMs: number = 5_000,
  headers: HeadersInit = getHfHeaders()
): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers,
      signal: controller.signal,
      next: { revalidate: 1800 },
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function formatPipelineLabel(pipelineTag: string | null | undefined): string {
  if (!pipelineTag) return "Model";
  const labels: Record<string, string> = {
    "text-generation": "Text Generation",
    "image-text-to-text": "Multimodal Vision-Language",
    "automatic-speech-recognition": "Speech Recognition",
    "feature-extraction": "Embeddings",
    "text-to-image": "Image Generation",
    "text-to-speech": "Text-to-Speech",
    "image-classification": "Image Classification",
    "object-detection": "Object Detection",
    "image-segmentation": "Image Segmentation",
    "zero-shot-classification": "Zero-Shot Classification",
    "sentence-similarity": "Sentence Similarity",
    "fill-mask": "Fill-Mask Encoder",
    "text-to-video": "Video Generation",
    "video-text-to-text": "Video-Language",
    translation: "Translation",
    summarization: "Summarization",
  };
  return (
    labels[pipelineTag] ??
    pipelineTag
      .split("-")
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(" ")
  );
}

export function normalizeOrgAvatar(avatarUrl: string | null | undefined): string | null {
  if (!avatarUrl || typeof avatarUrl !== "string") return null;
  if (avatarUrl.startsWith("http")) return avatarUrl;
  if (avatarUrl.startsWith("/")) return `${HF_BASE_URL}${avatarUrl}`;
  return null;
}

async function fetchHfOrgOverview(
  orgHandle: string
): Promise<HfOrgOverviewRaw | null> {
  const clean = orgHandle.trim();
  if (!clean || !/^[a-zA-Z0-9._-]+$/.test(clean)) return null;

  return OVERVIEW_CACHE.getOrLoad(
    clean.toLowerCase(),
    PROFILE_TTL_MS,
    async () => {
      return fetchJsonWithTimeout<HfOrgOverviewRaw>(
        `${HF_BASE_URL}/api/organizations/${encodeURIComponent(clean)}/overview`,
        4_500
      );
    },
    (res) => res !== null
  );
}

interface OpenRouterProviderSummary {
  readonly providerSlug: string;
  readonly displayName: string;
  readonly models: readonly CompanyHostedApiModel[];
}

interface OpenAlexInstitutionHit {
  readonly displayName: string;
  readonly countryCode: string | null;
  readonly countryName: string | null;
  readonly hqCity: string | null;
  readonly type: string | null;
  readonly homepageUrl: string | null;
  readonly worksCount: number;
  readonly openAlexId: string;
}

const OPENROUTER_TO_HF_HANDLE: Readonly<Record<string, string>> = {
  "meta-llama": "meta-llama",
  meta: "facebook",
  google: "google",
  openai: "openai",
  anthropic: "anthropic",
  "x-ai": "xai-org",
  mistralai: "mistralai",
  qwen: "Qwen",
  deepseek: "deepseek-ai",
  cohere: "cohere",
  perplexity: "perplexity-ai",
  amazon: "amazon",
  microsoft: "microsoft",
  nvidia: "nvidia",
  allenai: "allenai",
  minimax: "MiniMaxAI",
  moonshotai: "moonshotai",
  stepfun: "stepfun-ai",
  upstage: "upstage",
  inclusionai: "inclusionAI",
  xiaomi: "XiaomiMiMo",
  baidu: "baidu",
  tencent: "tencent",
  "z-ai": "zai-org",
  ai21: "ai21labs",
  liquid: "liquidai",
  "01-ai": "01-ai",
  reka: "reka-ai",
  inflection: "inflectionai",
};

const EXTERNAL_ONLY_PROVIDER_SEEDS: ReadonlyArray<{
  readonly openRouterSlug: string;
  readonly hfHandle: string;
  readonly fullname: string;
}> = [
  { openRouterSlug: "reka", hfHandle: "reka-ai", fullname: "Reka AI" },
  { openRouterSlug: "inflection", hfHandle: "inflectionai", fullname: "Inflection AI" },
  { openRouterSlug: "ai21", hfHandle: "ai21labs", fullname: "AI21 Labs" },
  { openRouterSlug: "cohere", hfHandle: "cohere", fullname: "Cohere" },
];

async function fetchOpenRouterProviders(): Promise<
  ReadonlyMap<string, OpenRouterProviderSummary>
> {
  return OPENROUTER_CACHE.getOrLoad(
    "__openrouter_models__",
    PROFILE_TTL_MS,
    async () => {
      const payload = await fetchJsonWithTimeout<{
        data?: Array<{
          id?: string;
          name?: string;
          context_length?: number;
        }>;
      }>(OPENROUTER_MODELS_URL, 4_500, {
        Accept: "application/json",
        "User-Agent": USER_AGENT,
      });

      const byHandle = new Map<
        string,
        {
          providerSlug: string;
          displayName: string;
          models: CompanyHostedApiModel[];
        }
      >();

      for (const item of payload?.data ?? []) {
        if (!item?.id || !item.id.includes("/")) continue;
        const rawAuthor = item.id.split("/")[0]?.trim().toLowerCase() ?? "";
        if (!rawAuthor || rawAuthor.startsWith("~")) continue;
        const mappedHandle = (OPENROUTER_TO_HF_HANDLE[rawAuthor] ?? rawAuthor).toLowerCase();
        const existing = byHandle.get(mappedHandle) ?? {
          providerSlug: rawAuthor,
          displayName:
            cleanDisplayText(item.name?.split(":")[0]) ?? rawAuthor,
          models: [],
        };
        existing.models.push({
          id: item.id,
          name: cleanDisplayText(item.name) ?? item.id,
          contextLength:
            typeof item.context_length === "number" ? item.context_length : null,
        });
        byHandle.set(mappedHandle, existing);
      }

      return byHandle;
    },
    (res) => res.size > 0
  );
}

async function searchOpenAlexInstitutions(
  query: string
): Promise<readonly OpenAlexInstitutionHit[]> {
  const clean = query.trim();
  if (clean.length < 2) return [];
  return OPENALEX_CACHE.getOrLoad(
    clean.toLowerCase(),
    EXTERNAL_TTL_MS,
    async () => {
      const data = await fetchJsonWithTimeout<{
        results?: Array<{
          id?: string;
          display_name?: string;
          country_code?: string;
          type?: string;
          homepage_url?: string;
          works_count?: number;
          geo?: {
            city?: string;
            country?: string;
            country_code?: string;
          };
        }>;
      }>(
        `${OPENALEX_INSTITUTIONS_URL}?search=${encodeURIComponent(clean)}&per-page=4`,
        3_000,
        { Accept: "application/json", "User-Agent": USER_AGENT }
      );

      return (data?.results ?? [])
        .filter((r): r is NonNullable<typeof r> & { display_name: string } =>
          Boolean(r?.display_name)
        )
        .map((r) => ({
          displayName: cleanDisplayText(r.display_name) ?? r.display_name,
          countryCode: r.country_code ?? r.geo?.country_code ?? null,
          countryName: cleanDisplayText(r.geo?.country) ?? null,
          hqCity: cleanDisplayText(r.geo?.city) ?? null,
          type: r.type ?? null,
          homepageUrl:
            typeof r.homepage_url === "string" && r.homepage_url.startsWith("http")
              ? r.homepage_url
              : null,
          worksCount: typeof r.works_count === "number" ? r.works_count : 0,
          openAlexId: r.id ?? "",
        }));
    },
    (res) => res.length > 0
  );
}

function buildOrgOriginMeta(handle: string): CompanyOriginMeta | null {
  const resolved = resolveOrgOrigin(handle);
  if (!resolved) return null;
  return {
    code: resolved.code,
    countryName: resolved.countryName,
    hqCity: resolved.hqCity,
    region: resolved.region,
    source: "registry",
  };
}

function toSearchHit(
  raw: HfOrgOverviewRaw,
  apiModelsCount: number = 0
): CompanyOrgSearchHit {
  const resolvedOrigin = resolveOrgOrigin(raw.name);
  const numModels = raw.numModels ?? 0;
  const numDatasets = raw.numDatasets ?? 0;
  const numSpaces = raw.numSpaces ?? 0;
  const dataSource: CompanyOrgSearchHit["dataSource"] =
    apiModelsCount > 0 && numModels > 0
      ? "hybrid"
      : apiModelsCount > 0 && numModels === 0
        ? "openrouter"
        : "huggingface";

  return {
    name: raw.name,
    fullname: cleanDisplayText(raw.fullname) || raw.name,
    avatarUrl: normalizeOrgAvatar(raw.avatarUrl),
    isVerified: Boolean(raw.isVerified),
    plan: cleanDisplayText(raw.plan),
    numModels,
    numDatasets,
    numSpaces,
    numPapers: raw.numPapers ?? 0,
    numFollowers: raw.numFollowers ?? 0,
    hfUrl: `${HF_BASE_URL}/${raw.name}`,
    profilePath: `/companies/${encodeURIComponent(raw.name)}`,
    origin: buildOrgOriginMeta(raw.name),
    entityType: resolvedOrigin?.entityType ?? "company",
    officialWebsiteUrl: resolvedOrigin?.officialWebsite ?? null,
    dataSource,
    apiModelsCount,
    hasLimitedData: numModels === 0 && numDatasets === 0 && numSpaces === 0,
  };
}

/**
 * Dynamically searches Hugging Face organizations for any company name or handle,
 * enriching top hits with real `/api/organizations/<org>/overview` counts, OpenRouter
 * hosted API model counts, and verified country/headquarters metadata.
 */
export async function searchHuggingFaceCompanies(
  rawQuery: string
): Promise<readonly CompanyOrgSearchHit[]> {
  const query = rawQuery.trim();
  if (query.length < 2) return [];

  return SEARCH_CACHE.getOrLoad(
    query.toLowerCase(),
    SEARCH_TTL_MS,
    async () => {
      const [quick, openRouterMap] = await Promise.all([
        fetchJsonWithTimeout<{
          orgs?: Array<{
            name?: string;
            fullname?: string;
            avatarUrl?: string;
          }>;
        }>(
          `${HF_BASE_URL}/api/quicksearch?q=${encodeURIComponent(query)}&type=org`,
          4_000
        ),
        fetchOpenRouterProviders(),
      ]);

      const rawOrgs = (quick?.orgs ?? [])
        .filter((o): o is { name: string; fullname?: string; avatarUrl?: string } =>
          typeof o.name === "string" && o.name.length > 0
        )
        .slice(0, 14);

      if (rawOrgs.length === 0) {
        // Fallback 1: try direct handle overview in case quicksearch omits an alias
        const direct = await fetchHfOrgOverview(query);
        if (direct) {
          const apiCount = openRouterMap.get(direct.name.toLowerCase())?.models.length ?? 0;
          return [toSearchHit(direct, apiCount)];
        }

        // Fallback 2: check OpenAlex Institutions for global companies/research labs
        const oaHits = await searchOpenAlexInstitutions(query);
        if (oaHits.length > 0) {
          return oaHits.slice(0, 4).map((oa) => {
            const jCode = normalizeCountryCodeToJurisdiction(oa.countryCode ?? oa.countryName);
            const countryName =
              (jCode ? JURISDICTION_LABELS[jCode] : null) ??
              oa.countryName ??
              "Unknown";
            const oaSlug =
              oa.displayName
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, "-")
                .replace(/^-|-$/g, "") || "organization";
            return {
              name: oaSlug,
              fullname: oa.displayName,
              avatarUrl: null,
              isVerified: false,
              plan: oa.type,
              numModels: 0,
              numDatasets: 0,
              numSpaces: 0,
              numPapers: oa.worksCount,
              numFollowers: 0,
              hfUrl: oa.homepageUrl ?? oa.openAlexId,
              profilePath: `/companies/${encodeURIComponent(oaSlug)}`,
              origin: jCode || oa.countryName
                ? {
                    code: jCode ?? oa.countryCode ?? "GLOBAL",
                    countryName,
                    hqCity: oa.hqCity,
                    region: getRegionForJurisdiction(jCode),
                    source: "openalex",
                  }
                : null,
              entityType: oa.type === "education" ? "university" : "company",
              officialWebsiteUrl: oa.homepageUrl,
              dataSource: "openalex" as const,
              apiModelsCount: 0,
              hasLimitedData: true,
            };
          });
        }
        return [];
      }

      const enriched = await Promise.all(
        rawOrgs.map(async (item) => {
          const overview = await fetchHfOrgOverview(item.name);
          const apiCount =
            openRouterMap.get(item.name.toLowerCase())?.models.length ?? 0;
          if (overview) return toSearchHit(overview, apiCount);
          return toSearchHit(
            {
              name: item.name,
              fullname: item.fullname,
              avatarUrl: item.avatarUrl,
            },
            apiCount
          );
        })
      );

      const queryLower = query.toLowerCase();
      return enriched.sort((a, b) => {
        if (a.isVerified !== b.isVerified) return a.isVerified ? -1 : 1;
        const aWork = a.numModels + a.numDatasets + a.numSpaces + a.apiModelsCount;
        const bWork = b.numModels + b.numDatasets + b.numSpaces + b.apiModelsCount;
        const aNonEmpty = aWork > 0 ? 1 : 0;
        const bNonEmpty = bWork > 0 ? 1 : 0;
        if (aNonEmpty !== bNonEmpty) return bNonEmpty - aNonEmpty;

        const aExact = a.name.toLowerCase() === queryLower && a.isVerified ? 1 : 0;
        const bExact = b.name.toLowerCase() === queryLower && b.isVerified ? 1 : 0;
        if (aExact !== bExact) return bExact - aExact;

        // Prioritize flagship broad-portfolio AI labs (e.g., AI at Meta @facebook with 2k+
        // open-source models) above single-product gated namespaces (e.g., @meta-llama)
        const aFlagship = a.numModels >= 250 ? 1 : 0;
        const bFlagship = b.numModels >= 250 ? 1 : 0;
        if (aFlagship !== bFlagship) return bFlagship - aFlagship;

        return b.numFollowers - a.numFollowers || b.numModels - a.numModels || bWork - aWork;
      });
    }
  );
}

async function discoverLiveHfOrgHandles(): Promise<readonly string[]> {
  const [topModels, trendingModels, topDatasets] = await Promise.all([
    fetchJsonWithTimeout<Array<{ id?: string }>>(
      `${HF_BASE_URL}/api/models?sort=downloads&direction=-1&limit=100`,
      4_500
    ),
    fetchJsonWithTimeout<Array<{ id?: string }>>(
      `${HF_BASE_URL}/api/models?sort=trendingScore&direction=-1&limit=100`,
      4_500
    ),
    fetchJsonWithTimeout<Array<{ id?: string }>>(
      `${HF_BASE_URL}/api/datasets?sort=downloads&direction=-1&limit=50`,
      4_500
    ),
  ]);

  const counts = new Map<string, number>();
  for (const entry of [
    ...(topModels ?? []),
    ...(trendingModels ?? []),
    ...(topDatasets ?? []),
  ]) {
    if (!entry?.id || !entry.id.includes("/")) continue;
    const author = entry.id.split("/")[0]?.trim();
    if (!author || !/^[a-zA-Z0-9._-]+$/.test(author)) continue;
    counts.set(author, (counts.get(author) ?? 0) + 1);
  }

  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([author]) => author)
    .slice(0, 45);
}

/**
 * Loads comprehensive global AI organizations from Hugging Face (curated global seeds +
 * live top/trending Hub discovery) and OpenRouter hosted-API providers, hydrated in fast
 * concurrent batches with verified origin/country metadata and zero fabricated counts.
 */
export async function getFeaturedCompanySummaries(): Promise<
  readonly CompanyOrgSearchHit[]
> {
  return SEARCH_CACHE.getOrLoad(
    "__featured_companies_v2__",
    PROFILE_TTL_MS,
    async () => {
      const [liveHandles, openRouterMap] = await Promise.all([
        discoverLiveHfOrgHandles(),
        fetchOpenRouterProviders(),
      ]);

      const seenLower = new Set<string>();
      const candidateHandles: string[] = [];

      const pushHandle = (handle: string) => {
        const clean = handle.trim();
        const lower = clean.toLowerCase();
        if (!clean || seenLower.has(lower)) return;
        seenLower.add(lower);
        candidateHandles.push(clean);
      };

      for (const h of FEATURED_COMPANY_HANDLES) pushHandle(h);
      for (const h of liveHandles) pushHandle(h);

      // Hydrate in concurrent batches of 20 so SSR remains snappy
      const hydrated: CompanyOrgSearchHit[] = [];
      const batchSize = 20;
      const cappedCandidates = candidateHandles.slice(0, 120);

      for (let i = 0; i < cappedCandidates.length; i += batchSize) {
        const slice = cappedCandidates.slice(i, i + batchSize);
        const settled = await Promise.all(
          slice.map((handle) => fetchHfOrgOverview(handle))
        );
        for (const raw of settled) {
          if (!raw) continue;
          const apiCount =
            openRouterMap.get(raw.name.toLowerCase())?.models.length ?? 0;
          // Exclude bare empty unverified shells unless they have API models or are in curated registry
          const isCurated = Boolean(resolveOrgOrigin(raw.name));
          const hasWork =
            (raw.numModels ?? 0) +
              (raw.numDatasets ?? 0) +
              (raw.numSpaces ?? 0) +
              apiCount >
            0;
          if (!raw.isVerified && !isCurated && !hasWork) continue;
          hydrated.push(toSearchHit(raw, apiCount));
        }
      }

      // Include notable API-only / sparse providers from OpenRouter not present on HF
      const presentLower = new Set(hydrated.map((h) => h.name.toLowerCase()));
      for (const seed of EXTERNAL_ONLY_PROVIDER_SEEDS) {
        if (presentLower.has(seed.hfHandle.toLowerCase())) continue;
        const orSummary = openRouterMap.get(seed.hfHandle.toLowerCase());
        if (!orSummary || orSummary.models.length === 0) continue;
        const resolved = resolveOrgOrigin(seed.hfHandle);
        hydrated.push({
          name: seed.hfHandle,
          fullname: seed.fullname,
          avatarUrl: null,
          isVerified: Boolean(resolved),
          plan: "api-provider",
          numModels: 0,
          numDatasets: 0,
          numSpaces: 0,
          numPapers: 0,
          numFollowers: 0,
          hfUrl: resolved?.officialWebsite ?? `${HF_BASE_URL}/${seed.hfHandle}`,
          profilePath: `/companies/${encodeURIComponent(seed.hfHandle)}`,
          origin: buildOrgOriginMeta(seed.hfHandle),
          entityType: resolved?.entityType ?? "company",
          officialWebsiteUrl: resolved?.officialWebsite ?? null,
          dataSource: "openrouter",
          apiModelsCount: orSummary.models.length,
          hasLimitedData: true,
        });
      }

      return hydrated.sort((a, b) => {
        const aHasOpen = a.numModels > 0 ? 1 : 0;
        const bHasOpen = b.numModels > 0 ? 1 : 0;
        if (aHasOpen !== bHasOpen) return bHasOpen - aHasOpen;
        if (a.isVerified !== b.isVerified) return a.isVerified ? -1 : 1;
        return (
          b.numFollowers - a.numFollowers ||
          b.numModels + b.apiModelsCount - (a.numModels + a.apiModelsCount)
        );
      });
    }
  );
}

interface HfWebEnrichment {
  readonly papers: readonly CompanyPaper[];
  readonly blogPosts: readonly CompanyBlogPost[];
  readonly recentActivities: readonly CompanyActivityItem[];
  readonly verifiedEmailDomains: readonly string[];
}

/**
 * Parses public Hugging Face organization page `data-props` for papers, blog posts,
 * verified corporate email domains, and recent organization activity (gracefully degrades
 * to empty arrays if unavailable or layout changes).
 */
export async function fetchHfOrgWebEnrichment(
  orgHandle: string
): Promise<HfWebEnrichment> {
  const empty: HfWebEnrichment = {
    papers: [],
    blogPosts: [],
    recentActivities: [],
    verifiedEmailDomains: [],
  };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3_500);
  try {
    const res = await fetch(
      `${HF_BASE_URL}/${encodeURIComponent(orgHandle)}`,
      {
        headers: {
          Accept: "text/html",
          "User-Agent": USER_AGENT,
        },
        signal: controller.signal,
        next: { revalidate: 1800 },
      }
    );
    if (!res.ok) return empty;
    const html = await res.text();
    const matches = html.match(/data-props="([^"]+)"/g);
    if (!matches) return empty;

    for (const rawProp of matches) {
      const decoded = rawProp
        .slice('data-props="'.length, -1)
        .replaceAll("&quot;", '"')
        .replaceAll("&amp;", "&")
        .replaceAll("&#x27;", "'")
        .replaceAll("&lt;", "<")
        .replaceAll("&gt;", ">");
      if (!decoded.includes('"lastOrgActivities"') && !decoded.includes('"paperPreviews"')) {
        continue;
      }

      const parsed = JSON.parse(decoded) as {
        paperPreviews?: Array<{
          id?: string;
          title?: string;
          thumbnailUrl?: string;
        }>;
        blogPosts?: Array<{
          title?: string;
          slug?: string;
          url?: string;
          publishedAt?: string;
          upvotes?: number;
        }>;
        lastOrgActivities?: Array<{
          type?: string;
          time?: string;
          repoId?: string;
          repoType?: string;
          discussionData?: {
            num?: number;
            title?: string;
            isPullRequest?: boolean;
            numComments?: number;
          };
        }>;
        orgEmailDomains?: string[];
      };

      const papers: CompanyPaper[] = (parsed.paperPreviews ?? [])
        .filter((p) => typeof p.id === "string" && typeof p.title === "string")
        .slice(0, 8)
        .map((p) => ({
          id: p.id!,
          title: p.title!,
          thumbnailUrl: p.thumbnailUrl ?? null,
          hfPaperUrl: `${HF_BASE_URL}/papers/${p.id!}`,
          arxivUrl: `https://arxiv.org/abs/${p.id!}`,
        }));

      const blogPosts: CompanyBlogPost[] = (parsed.blogPosts ?? [])
        .filter((b) => typeof b.title === "string" && typeof b.url === "string")
        .slice(0, 6)
        .map((b) => ({
          title: b.title!,
          slug: b.slug ?? "",
          url: b.url!.startsWith("http") ? b.url! : `${HF_BASE_URL}${b.url!}`,
          publishedAt: b.publishedAt ?? null,
          upvotes: typeof b.upvotes === "number" ? b.upvotes : 0,
        }));

      const recentActivities: CompanyActivityItem[] = (
        parsed.lastOrgActivities ?? []
      )
        .slice(0, 8)
        .map((act) => {
          const title =
            act.discussionData?.title?.trim() ||
            (act.repoId ? `Updated ${act.repoId}` : "Organization activity");
          const repoType = act.repoType ?? null;
          const prefix =
            repoType === "dataset"
              ? "/datasets/"
              : repoType === "space"
                ? "/spaces/"
                : "/";
          const numSuffix =
            typeof act.discussionData?.num === "number"
              ? `/discussions/${act.discussionData.num}`
              : "";
          const url = act.repoId
            ? `${HF_BASE_URL}${prefix}${act.repoId}${numSuffix}`
            : null;
          return {
            type: act.type ?? "activity",
            time: act.time ?? "",
            title,
            repoId: act.repoId ?? null,
            repoType,
            url,
            isPullRequest: Boolean(act.discussionData?.isPullRequest),
            numComments: act.discussionData?.numComments ?? 0,
          };
        });

      const verifiedEmailDomains = (parsed.orgEmailDomains ?? []).filter(
        (d): d is string => typeof d === "string" && d.includes(".")
      );

      return { papers, blogPosts, recentActivities, verifiedEmailDomains };
    }

    return empty;
  } catch {
    return empty;
  } finally {
    clearTimeout(timer);
  }
}

const RELEVANT_TECH_DESC =
  /\b(ai|artificial intelligence|machine learning|research|university|institute|software|technology|semiconductor|cloud|compute|foundation model|corporation|company|laboratory|lab|developer)\b/i;

const WIKIPEDIA_TITLE_OVERRIDES: Readonly<Record<string, string>> = {
  thudm: "Tsinghua University",
  "thu-keg": "Tsinghua University",
  facebook: "Meta AI",
  "meta-llama": "Meta AI",
  baai: "Beijing Academy of Artificial Intelligence",
  allenai: "Allen Institute for AI",
  eleutherai: "EleutherAI",
  tiiuae: "Technology Innovation Institute",
  mbzuai: "Mohamed bin Zayed University of Artificial Intelligence",
  "eth-zurich": "ETH Zurich",
  "epfl-llm": "EPFL",
  stanfordnlp: "Stanford University",
  "princeton-nlp": "Princeton University",
  "berkeley-nest": "University of California, Berkeley",
  "mit-han-lab": "Massachusetts Institute of Technology",
  "hkust-nlp": "Hong Kong University of Science and Technology",
  "hku-nlp": "University of Hong Kong",
  "cuhk-nlp": "Chinese University of Hong Kong",
  "nus-nlp": "National University of Singapore",
  "kaist-ai": "KAIST",
  snunlp: "Seoul National University",
  "matsuo-lab": "University of Tokyo",
  "helsinki-nlp": "University of Helsinki",
  turkunlp: "University of Turku",
  sapienzanlp: "Sapienza University of Rome",
  gronlp: "University of Groningen",
  ukplab: "Technical University of Darmstadt",
  inria: "French Institute for Research in Computer Science and Automation",
  dfki: "German Research Center for Artificial Intelligence",
  "bsc-lt": "Barcelona Supercomputing Center",
  "ista-daslab": "Institute of Science and Technology Austria",
  "mila-iqia": "Mila (research institute)",
  "mcgill-nlp": "McGill University",
  ai4bharat: "IIT Madras",
  ibm: "IBM",
  "ibm-granite": "IBM",
  openai: "OpenAI",
  anthropic: "Anthropic",
  "xai-org": "xAI (company)",
  mistralai: "Mistral AI",
  "deepseek-ai": "DeepSeek",
  "01-ai": "01.AI",
  ai21labs: "AI21 Labs",
  huggingface: "Hugging Face",
  huggingfacetb: "Hugging Face",
  google: "Google",
  "google-deepmind": "Google DeepMind",
  deepmind: "Google DeepMind",
  microsoft: "Microsoft",
  nvidia: "Nvidia",
  apple: "Apple Inc.",
  amazon: "Amazon (company)",
  stabilityai: "Stability AI",
  cohere: "Cohere",
  sakanaai: "Sakana AI",
  upstage: "Upstage (company)",
  sarvamai: "Sarvam AI",
};

function isMismatchedOrganizationArticle(
  entityType: OriginEntityType,
  description: string | undefined,
  extract: string,
  hasExplicitOverride: boolean
): boolean {
  if (hasExplicitOverride) return false;
  const lead = `${description ?? ""} ${extract.slice(0, 240)}`;
  const looksLikeModelArticle =
    /\bis a (?:family|series|suite|collection) of\b/i.test(lead) ||
    /\b(?:large language model|open[- ]weight.*models? developed by)\b/i.test(lead);

  if (looksLikeModelArticle) return true;

  if (
    entityType === "university" &&
    /\b(software company|startup|corporation)\b/i.test(lead) &&
    !/\b(university|college|academic|institute|school)\b/i.test(lead)
  ) {
    return true;
  }

  return false;
}

async function resolveWikidataEntityLabelAndIso(
  entityIds: readonly string[]
): Promise<ReadonlyMap<string, { label: string | null; iso2: string | null }>> {
  const unique = [...new Set(entityIds.filter((id) => /^Q\d+$/.test(id)))];
  const map = new Map<string, { label: string | null; iso2: string | null }>();
  if (unique.length === 0) return map;

  const res = await fetchJsonWithTimeout<{
    entities?: Record<
      string,
      {
        labels?: { en?: { value?: string } };
        claims?: {
          P297?: Array<{ mainsnak?: { datavalue?: { value?: string } } }>;
        };
      }
    >;
  }>(
    `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(unique.join("|"))}&props=labels|claims&languages=en&format=json`,
    2_500,
    { "User-Agent": USER_AGENT }
  );

  for (const id of unique) {
    const ent = res?.entities?.[id];
    if (!ent) continue;
    map.set(id, {
      label: cleanDisplayText(ent.labels?.en?.value) ?? null,
      iso2: ent.claims?.P297?.[0]?.mainsnak?.datavalue?.value ?? null,
    });
  }
  return map;
}

/**
 * Fetches clearly-attributed external company overview, official website (P856), and
 * verified country/HQ location (P17 / P159) from Wikipedia REST + Wikidata, with an
 * OpenAlex Institutions fallback so companies without HF bios still show verified origin.
 */
async function fetchExternalCompanyReference(
  fullname: string,
  orgHandle: string,
  domainHint: string | null
): Promise<CompanyExternalReference | null> {
  const key = `${fullname.toLowerCase()}::${orgHandle.toLowerCase()}`;
  return EXTERNAL_CACHE.getOrLoad(key, EXTERNAL_TTL_MS, async () => {
    const cleanName = cleanDisplayText(fullname) || orgHandle;
    const registryOrigin = resolveOrgOrigin(orgHandle);
    const entityType = registryOrigin?.entityType ?? "company";
    const explicitOverride = WIKIPEDIA_TITLE_OVERRIDES[orgHandle.toLowerCase()];
    const queries = explicitOverride
      ? [explicitOverride]
      : /^(ai at meta|meta|meta llama)$/i.test(cleanName)
        ? ["Meta AI"]
        : [cleanName, `${cleanName} AI`];

    for (const q of queries) {
      const title = explicitOverride
        ? explicitOverride
        : (
            await fetchJsonWithTimeout<{
              query?: { search?: Array<{ title?: string }> };
            }>(
              `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=1&format=json`,
              2_500,
              { "User-Agent": USER_AGENT }
            )
          )?.query?.search?.[0]?.title;
      if (!title) continue;

      const sum = await fetchJsonWithTimeout<{
        title?: string;
        description?: string;
        extract?: string;
        wikibase_item?: string;
        content_urls?: { desktop?: { page?: string } };
      }>(
        `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replaceAll(" ", "_"))}`,
        2_500,
        { "User-Agent": USER_AGENT }
      );
      if (!sum?.extract || !sum.content_urls?.desktop?.page) continue;

      const combinedText = `${sum.description ?? ""} ${sum.extract}`;
      if (!RELEVANT_TECH_DESC.test(combinedText)) continue;
      if (
        isMismatchedOrganizationArticle(
          entityType,
          sum.description,
          sum.extract,
          Boolean(explicitOverride)
        )
      ) {
        continue;
      }

      let officialWebsiteUrl: string | null = domainHint
        ? `https://${domainHint}`
        : registryOrigin?.officialWebsite ?? null;
      let countryCode: string | null = registryOrigin?.code ?? null;
      let countryName: string | null = registryOrigin?.countryName ?? null;
      let hqCity: string | null = registryOrigin?.hqCity ?? null;

      if (sum.wikibase_item) {
        const wd = await fetchJsonWithTimeout<{
          entities?: Record<
            string,
            {
              claims?: {
                P856?: Array<{
                  mainsnak?: { datavalue?: { value?: string } };
                }>;
                P17?: Array<{
                  mainsnak?: { datavalue?: { value?: { id?: string } } };
                }>;
                P159?: Array<{
                  mainsnak?: { datavalue?: { value?: { id?: string } } };
                }>;
              };
            }
          >;
        }>(
          `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(sum.wikibase_item)}&props=claims&format=json`,
          2_500,
          { "User-Agent": USER_AGENT }
        );
        const claims = wd?.entities?.[sum.wikibase_item]?.claims;
        const site = claims?.P856?.[0]?.mainsnak?.datavalue?.value;
        if (typeof site === "string" && site.startsWith("http")) {
          officialWebsiteUrl = site;
        }

        const countryQid = claims?.P17?.[0]?.mainsnak?.datavalue?.value?.id;
        const hqQid = claims?.P159?.[0]?.mainsnak?.datavalue?.value?.id;
        const qidsToResolve = [countryQid, hqQid].filter(
          (id): id is string => typeof id === "string" && /^Q\d+$/.test(id)
        );
        if (qidsToResolve.length > 0 && (!countryCode || !hqCity)) {
          const resolvedWd = await resolveWikidataEntityLabelAndIso(qidsToResolve);
          if (countryQid && !countryCode) {
            const cInfo = resolvedWd.get(countryQid);
            const jCode = normalizeCountryCodeToJurisdiction(
              cInfo?.iso2 ?? cInfo?.label
            );
            countryCode = jCode ?? cInfo?.iso2 ?? null;
            countryName =
              (jCode ? JURISDICTION_LABELS[jCode] : null) ?? cInfo?.label ?? null;
          }
          if (hqQid && !hqCity) {
            hqCity = resolvedWd.get(hqQid)?.label ?? null;
          }
        }
      }

      return {
        sourceName: "Wikipedia & Wikidata",
        title: cleanDisplayText(sum.title) ?? title,
        shortDescription: cleanDisplayText(sum.description),
        summary: cleanDisplayText(sum.extract) ?? sum.extract,
        wikipediaUrl: sum.content_urls.desktop.page,
        officialWebsiteUrl,
        countryCode,
        countryName,
        hqCity,
        retrievedAt: new Date().toISOString(),
      };
    }

    // Fallback to OpenAlex Institutions when Wikipedia has no matching summary
    const oaHits = await searchOpenAlexInstitutions(cleanName);
    const bestOa = oaHits[0];
    if (bestOa) {
      const jCode = normalizeCountryCodeToJurisdiction(
        bestOa.countryCode ?? bestOa.countryName
      );
      return {
        sourceName: "OpenAlex",
        title: bestOa.displayName,
        shortDescription: bestOa.type ? `Research organization (${bestOa.type})` : null,
        summary: "",
        wikipediaUrl: "",
        officialWebsiteUrl:
          bestOa.homepageUrl ??
          (domainHint ? `https://${domainHint}` : registryOrigin?.officialWebsite ?? null),
        countryCode: jCode ?? bestOa.countryCode ?? registryOrigin?.code ?? null,
        countryName:
          (jCode ? JURISDICTION_LABELS[jCode] : null) ??
          bestOa.countryName ??
          registryOrigin?.countryName ??
          null,
        hqCity: bestOa.hqCity ?? registryOrigin?.hqCity ?? null,
        retrievedAt: new Date().toISOString(),
      };
    }

    return domainHint || registryOrigin?.officialWebsite
      ? {
          sourceName: "Wikipedia & Wikidata",
          title: cleanName,
          shortDescription: null,
          summary: "",
          wikipediaUrl: "",
          officialWebsiteUrl: domainHint
            ? `https://${domainHint}`
            : registryOrigin?.officialWebsite ?? null,
          countryCode: registryOrigin?.code ?? null,
          countryName: registryOrigin?.countryName ?? null,
          hqCity: registryOrigin?.hqCity ?? null,
          retrievedAt: new Date().toISOString(),
        }
      : null;
  });
}

interface HfModelListEntry {
  readonly id?: string;
  readonly pipeline_tag?: string;
  readonly downloads?: number;
  readonly likes?: number;
  readonly createdAt?: string;
  readonly lastModified?: string;
  readonly gated?: boolean | string;
  readonly library_name?: string;
  readonly tags?: readonly string[];
}

interface HfDatasetListEntry {
  readonly id?: string;
  readonly description?: string;
  readonly downloads?: number;
  readonly likes?: number;
  readonly lastModified?: string;
  readonly gated?: boolean | string;
}

interface HfSpaceListEntry {
  readonly id?: string;
  readonly sdk?: string;
  readonly likes?: number;
  readonly createdAt?: string;
  readonly lastModified?: string;
}

interface HfCollectionListEntry {
  readonly slug?: string;
  readonly title?: string;
  readonly description?: string;
  readonly gating?: boolean;
  readonly lastUpdated?: string;
  readonly items?: unknown[];
}

function extractModelLicenseId(tags: readonly string[] | undefined): string | null {
  if (!Array.isArray(tags)) return null;
  for (const tag of tags) {
    if (typeof tag === "string" && tag.startsWith("license:")) {
      const raw = tag.slice("license:".length).trim();
      if (raw.length > 0) return raw;
    }
  }
  return null;
}

function classifyModelAccessStatus(
  gated: boolean,
  licenseId: string | null
): { status: ModelAccessStatus; licenseDisplay: string | null } {
  const analysis = analyzeLicenseFromId(licenseId);
  const licenseDisplay = licenseId ? analysis.displayName : null;

  if (gated) {
    return { status: "restricted-access", licenseDisplay };
  }
  if (analysis.status === "allowed") {
    return { status: "open-source", licenseDisplay };
  }
  if (analysis.status === "restricted" || analysis.status === "conditional") {
    return { status: "open-weights", licenseDisplay };
  }
  return { status: "open-access", licenseDisplay };
}

function mapModels(
  rows: readonly HfModelListEntry[] | null
): readonly CompanyPortfolioModel[] {
  if (!rows) return [];
  return rows
    .filter((m): m is HfModelListEntry & { id: string } => typeof m.id === "string")
    .map((m) => {
      const gated = Boolean(m.gated);
      const licenseId = extractModelLicenseId(m.tags);
      const { status, licenseDisplay } = classifyModelAccessStatus(gated, licenseId);
      return {
        repoId: m.id,
        modelName: m.id.includes("/") ? m.id.split("/")[1]! : m.id,
        pipelineTag: m.pipeline_tag ?? null,
        taskLabel: formatPipelineLabel(m.pipeline_tag),
        downloads30d: typeof m.downloads === "number" ? m.downloads : 0,
        likes: typeof m.likes === "number" ? m.likes : 0,
        createdAt: m.createdAt ?? null,
        lastModified: m.lastModified ?? null,
        gated,
        licenseId,
        licenseDisplay,
        accessStatus: status,
        libraryName: m.library_name ?? null,
        hubUrl: `${HF_BASE_URL}/${m.id}`,
        inspectPath: getModelPagePath(m.id),
      };
    });
}

/**
 * Fetches a complete, strictly provenance-tracked Hugging Face Company Profile.
 * Never fabricates missing statistics, bios, or projects.
 */
export async function fetchCompanyProfile(
  rawOrg: string
): Promise<CompanyProfile | null> {
  const cleanOrg = decodeURIComponent(rawOrg).trim();
  if (!cleanOrg || !/^[a-zA-Z0-9._-]+$/.test(cleanOrg)) {
    return null;
  }

  return PROFILE_CACHE.getOrLoad(
    cleanOrg.toLowerCase(),
    PROFILE_TTL_MS,
    async () => {
      const overview = await fetchHfOrgOverview(cleanOrg);
      if (!overview) {
        const openRouterMap = await fetchOpenRouterProviders();
        const lowerOrg = cleanOrg.toLowerCase();
        const seed = EXTERNAL_ONLY_PROVIDER_SEEDS.find(
          (s) =>
            s.hfHandle.toLowerCase() === lowerOrg ||
            s.openRouterSlug.toLowerCase() === lowerOrg
        );
        const orSummary = openRouterMap.get(lowerOrg);
        const oaQuery = seed?.fullname ?? cleanOrg.replaceAll("-", " ");
        const oaHits = await searchOpenAlexInstitutions(oaQuery);
        const matchedOa = oaHits.find((oa) => {
          const oaSlug = oa.displayName
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-|-$/g, "");
          return oaSlug === lowerOrg || Boolean(seed);
        });

        if (!orSummary && !matchedOa && !seed) {
          return null;
        }

        const fallbackName =
          seed?.fullname ?? matchedOa?.displayName ?? orSummary?.displayName ?? cleanOrg;
        const registryOrigin = resolveOrgOrigin(cleanOrg);
        const externalReference = await fetchExternalCompanyReference(
          fallbackName,
          cleanOrg,
          null
        );
        const jCode =
          registryOrigin?.code ??
          normalizeCountryCodeToJurisdiction(
            matchedOa?.countryCode ?? externalReference?.countryCode
          );
        const originMeta: CompanyOriginMeta | null =
          registryOrigin
            ? {
                code: registryOrigin.code,
                countryName: registryOrigin.countryName,
                hqCity:
                  externalReference?.hqCity ??
                  matchedOa?.hqCity ??
                  registryOrigin.hqCity,
                region: registryOrigin.region,
                source: "registry",
              }
            : jCode || matchedOa?.countryName || externalReference?.countryName
              ? {
                  code: jCode ?? matchedOa?.countryCode ?? "GLOBAL",
                  countryName:
                    (jCode ? JURISDICTION_LABELS[jCode] : null) ??
                    matchedOa?.countryName ??
                    externalReference?.countryName ??
                    "Unknown",
                  hqCity: matchedOa?.hqCity ?? externalReference?.hqCity ?? null,
                  region: getRegionForJurisdiction(jCode),
                  source: matchedOa ? "openalex" : "wikidata",
                }
              : null;

        const officialWebsiteUrl =
          externalReference?.officialWebsiteUrl ??
          matchedOa?.homepageUrl ??
          registryOrigin?.officialWebsite ??
          null;

        const hostedApiModels = orSummary?.models ?? [];

        return {
          org: {
            name: cleanOrg,
            fullname: fallbackName,
            details: null,
            avatarUrl: null,
            isVerified: Boolean(registryOrigin),
            plan: hostedApiModels.length > 0 ? "api-provider" : matchedOa?.type ?? null,
            numUsers: 0,
            numModels: 0,
            numDatasets: 0,
            numSpaces: 0,
            numPapers: matchedOa?.worksCount ?? 0,
            numFollowers: 0,
            hfUrl: officialWebsiteUrl ?? `${HF_BASE_URL}/${cleanOrg}`,
            verifiedEmailDomains: [],
            origin: originMeta,
            entityType:
              registryOrigin?.entityType ??
              (matchedOa?.type === "education" ? "university" : "company"),
            officialWebsiteUrl,
          },
          topModels: [],
          recentModels: [],
          hostedApiModels,
          topDatasets: [],
          topSpaces: [],
          collections: [],
          papers: [],
          blogPosts: [],
          recentActivities: [],
          relatedOrgs: [],
          sisterOpenOrg: null,
          sisterOpenModels: [],
          externalReference,
          limitedDataNotice:
            hostedApiModels.length > 0
              ? "0 open-weight models released. This organization keeps its models closed-weight or API-hosted—ModelXRay is built for open, inspectable AI you can run and verify yourself."
              : "0 open-weight models released. Limited public model data is available here—ModelXRay prioritizes open, inspectable AI you can run locally.",
          apiLimitations: [
            "No public open-weight model repository was returned for this handle.",
            ...(hostedApiModels.length > 0
              ? ["Hosted API model availability is retrieved live from public inference listings."]
              : []),
            ...(matchedOa
              ? ["Institution location, website, and publication count are sourced from public academic directories."]
              : []),
          ],
          fetchedAt: new Date().toISOString(),
        };
      }

      const handle = overview.name;
      const fullname = overview.fullname?.trim() || handle;
      const relatedSearchTerm =
        /facebook|meta/i.test(handle) || /\bmeta\b/i.test(fullname)
          ? "meta"
          : fullname.split(/\s+/)[0] || handle;

      const [
        topModelsRaw,
        recentModelsRaw,
        datasetsRaw,
        spacesRaw,
        collectionsRaw,
        webEnrichment,
        relatedHits,
        openRouterMap,
      ] = await Promise.all([
        fetchJsonWithTimeout<readonly HfModelListEntry[]>(
          `${HF_BASE_URL}/api/models?author=${encodeURIComponent(handle)}&sort=downloads&direction=-1&limit=24&full=true`,
          6_000
        ),
        fetchJsonWithTimeout<readonly HfModelListEntry[]>(
          `${HF_BASE_URL}/api/models?author=${encodeURIComponent(handle)}&sort=lastModified&direction=-1&limit=18&full=true`,
          6_000
        ),
        fetchJsonWithTimeout<readonly HfDatasetListEntry[]>(
          `${HF_BASE_URL}/api/datasets?author=${encodeURIComponent(handle)}&sort=downloads&direction=-1&limit=8`,
          5_000
        ),
        fetchJsonWithTimeout<readonly HfSpaceListEntry[]>(
          `${HF_BASE_URL}/api/spaces?author=${encodeURIComponent(handle)}&sort=likes&direction=-1&limit=8`,
          5_000
        ),
        fetchJsonWithTimeout<readonly HfCollectionListEntry[]>(
          `${HF_BASE_URL}/api/collections?owner=${encodeURIComponent(handle)}&limit=8`,
          5_000
        ),
        fetchHfOrgWebEnrichment(handle),
        searchHuggingFaceCompanies(relatedSearchTerm),
        fetchOpenRouterProviders(),
      ]);

      const domainHint = webEnrichment.verifiedEmailDomains[0] ?? null;
      const externalReference = await fetchExternalCompanyReference(
        fullname,
        handle,
        domainHint
      );

      const topDatasets: CompanyPortfolioDataset[] = (datasetsRaw ?? [])
        .filter((d): d is HfDatasetListEntry & { id: string } => typeof d.id === "string")
        .map((d) => ({
          id: d.id,
          name: d.id.includes("/") ? d.id.split("/")[1]! : d.id,
          description: cleanDisplayText(d.description),
          downloads: typeof d.downloads === "number" ? d.downloads : 0,
          likes: typeof d.likes === "number" ? d.likes : 0,
          lastModified: d.lastModified ?? null,
          gated: Boolean(d.gated),
          hubUrl: `${HF_BASE_URL}/datasets/${d.id}`,
        }));

      const topSpaces: CompanyPortfolioSpace[] = (spacesRaw ?? [])
        .filter((s): s is HfSpaceListEntry & { id: string } => typeof s.id === "string")
        .map((s) => ({
          id: s.id,
          name: s.id.includes("/") ? s.id.split("/")[1]! : s.id,
          sdk: s.sdk ?? null,
          likes: typeof s.likes === "number" ? s.likes : 0,
          createdAt: s.createdAt ?? null,
          lastModified: s.lastModified ?? null,
          hubUrl: `${HF_BASE_URL}/spaces/${s.id}`,
        }));

      const collections: CompanyCollection[] = (collectionsRaw ?? [])
        .filter(
          (c): c is HfCollectionListEntry & { slug: string; title: string } =>
            typeof c.slug === "string" && typeof c.title === "string"
        )
        .map((c) => ({
          slug: c.slug,
          title: cleanDisplayText(c.title) ?? c.title,
          description: cleanDisplayText(c.description),
          gating: Boolean(c.gating),
          lastUpdated: c.lastUpdated ?? null,
          itemCount: Array.isArray(c.items) ? c.items.length : 0,
          url: `${HF_BASE_URL}/collections/${c.slug}`,
        }));

      const relatedOrgs = relatedHits
        .filter(
          (hit) =>
            hit.name.toLowerCase() !== handle.toLowerCase() &&
            (hit.isVerified || hit.numModels + hit.numDatasets > 0)
        )
        .slice(0, 4);

      const mappedTopModels = mapModels(topModelsRaw);
      const mappedRecentModels = mapModels(recentModelsRaw);
      const hostedApiModels =
        openRouterMap.get(handle.toLowerCase())?.models ?? [];

      // If all fetched top models in this namespace require license approval (e.g. @meta-llama),
      // surface ungated open-source models from a verified sister organization (e.g. @facebook).
      let sisterOpenOrg: CompanyOrgSearchHit | null = null;
      let sisterOpenModels: readonly CompanyPortfolioModel[] = [];
      if (mappedTopModels.length > 0 && mappedTopModels.every((m) => m.gated)) {
        const candidateSister = relatedOrgs.find(
          (r) => r.isVerified && r.numModels > 0
        );
        if (candidateSister) {
          const sisterRaw = await fetchJsonWithTimeout<readonly HfModelListEntry[]>(
            `${HF_BASE_URL}/api/models?author=${encodeURIComponent(candidateSister.name)}&sort=downloads&direction=-1&limit=12&full=true`,
            5_000
          );
          const ungatedSister = mapModels(sisterRaw).filter((m) => !m.gated);
          if (ungatedSister.length > 0) {
            sisterOpenOrg = candidateSister;
            sisterOpenModels = ungatedSister.slice(0, 6);
          }
        }
      }

      const registryOrigin = resolveOrgOrigin(handle);
      const originMeta: CompanyOriginMeta | null = registryOrigin
        ? {
            code: registryOrigin.code,
            countryName: registryOrigin.countryName,
            hqCity: externalReference?.hqCity ?? registryOrigin.hqCity,
            region: registryOrigin.region,
            source: "registry",
          }
        : externalReference?.countryCode || externalReference?.countryName
          ? {
              code: externalReference.countryCode ?? "GLOBAL",
              countryName:
                externalReference.countryName ??
                externalReference.countryCode ??
                "Unknown",
              hqCity: externalReference.hqCity ?? null,
              region: getRegionForJurisdiction(externalReference.countryCode),
              source:
                externalReference.sourceName === "OpenAlex"
                  ? "openalex"
                  : "wikidata",
            }
          : null;

      const officialWebsiteUrl =
        externalReference?.officialWebsiteUrl ??
        registryOrigin?.officialWebsite ??
        (domainHint ? `https://${domainHint}` : null);

      const numModels = overview.numModels ?? 0;
      const numDatasets = overview.numDatasets ?? 0;
      const numSpaces = overview.numSpaces ?? 0;
      let limitedDataNotice: string | null = null;
      if (numModels === 0 && hostedApiModels.length === 0) {
        limitedDataNotice =
          "0 open-weight models released. Limited public model data is available here—ModelXRay prioritizes open, inspectable AI you can run locally.";
      } else if (numModels === 0 && hostedApiModels.length > 0) {
        limitedDataNotice =
          "0 open-weight models released. This organization keeps its models closed-weight or API-hosted—ModelXRay is built for open, inspectable AI you can run and verify yourself.";
      }

      const apiLimitations: string[] = [];
      if (!overview.details) {
        apiLimitations.push(
          "No public organization bio was published in the upstream overview metadata."
        );
      }
      if (externalReference?.summary) {
        apiLimitations.push(
          "Company background and official website link are retrieved from public reference encyclopedias and shown separately from repository telemetry."
        );
      }
      if (hostedApiModels.length > 0) {
        apiLimitations.push(
          "Hosted API model availability is retrieved live from public cloud inference listings."
        );
      }
      apiLimitations.push(
        "Blog posts, papers, and recent discussions are loaded optionally when exposed by the public organization feed."
      );

      return {
        org: {
          name: handle,
          fullname: cleanDisplayText(fullname) || handle,
          details: cleanDisplayText(overview.details),
          avatarUrl: normalizeOrgAvatar(overview.avatarUrl),
          isVerified: Boolean(overview.isVerified),
          plan: cleanDisplayText(overview.plan),
          numUsers: overview.numUsers ?? 0,
          numModels,
          numDatasets,
          numSpaces,
          numPapers: overview.numPapers ?? 0,
          numFollowers: overview.numFollowers ?? 0,
          hfUrl: `${HF_BASE_URL}/${handle}`,
          verifiedEmailDomains: webEnrichment.verifiedEmailDomains,
          origin: originMeta,
          entityType: registryOrigin?.entityType ?? "company",
          officialWebsiteUrl,
        },
        topModels: mappedTopModels,
        recentModels: mappedRecentModels,
        hostedApiModels,
        topDatasets,
        topSpaces,
        collections,
        papers: webEnrichment.papers,
        blogPosts: webEnrichment.blogPosts,
        recentActivities: webEnrichment.recentActivities,
        relatedOrgs,
        sisterOpenOrg,
        sisterOpenModels,
        externalReference,
        limitedDataNotice,
        apiLimitations,
        fetchedAt: new Date().toISOString(),
      };
    },
    (profile) => profile !== null
  );
}
