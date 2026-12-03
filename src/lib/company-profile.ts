import { getModelPagePath } from "@/lib/seo/site-config";
import { SharedTtlCache } from "./analyzer/server-cache";

const HF_BASE_URL = "https://huggingface.co";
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

const SEARCH_TTL_MS = 15 * 60 * 1000;
const PROFILE_TTL_MS = 30 * 60 * 1000;
const EXTERNAL_TTL_MS = 24 * 60 * 60 * 1000;

export const FEATURED_COMPANY_HANDLES: readonly string[] = [
  "facebook",
  "meta-llama",
  "google",
  "openai",
  "nvidia",
  "microsoft",
  "mistralai",
  "anthropic",
  "deepseek-ai",
  "Qwen",
  "ibm-granite",
  "allenai",
  "black-forest-labs",
  "huggingface",
];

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
}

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
  readonly sourceName: "Wikipedia & Wikidata";
  readonly title: string;
  readonly shortDescription: string | null;
  readonly summary: string;
  readonly wikipediaUrl: string;
  readonly officialWebsiteUrl: string | null;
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
  };
  readonly topModels: readonly CompanyPortfolioModel[];
  readonly recentModels: readonly CompanyPortfolioModel[];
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

function toSearchHit(raw: HfOrgOverviewRaw): CompanyOrgSearchHit {
  return {
    name: raw.name,
    fullname: raw.fullname?.trim() || raw.name,
    avatarUrl: normalizeOrgAvatar(raw.avatarUrl),
    isVerified: Boolean(raw.isVerified),
    plan: raw.plan ?? null,
    numModels: raw.numModels ?? 0,
    numDatasets: raw.numDatasets ?? 0,
    numSpaces: raw.numSpaces ?? 0,
    numPapers: raw.numPapers ?? 0,
    numFollowers: raw.numFollowers ?? 0,
    hfUrl: `${HF_BASE_URL}/${raw.name}`,
    profilePath: `/companies/${encodeURIComponent(raw.name)}`,
  };
}

/**
 * Dynamically searches Hugging Face organizations for any company name or handle,
 * enriching top hits with real `/api/organizations/<org>/overview` counts and sorting
 * verified, active organizations first (e.g. "meta" surfaces `meta-llama` & `facebook`).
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
      const quick = await fetchJsonWithTimeout<{
        orgs?: Array<{
          name?: string;
          fullname?: string;
          avatarUrl?: string;
        }>;
      }>(
        `${HF_BASE_URL}/api/quicksearch?q=${encodeURIComponent(query)}&type=org`,
        4_000
      );

      const rawOrgs = (quick?.orgs ?? [])
        .filter((o): o is { name: string; fullname?: string; avatarUrl?: string } =>
          typeof o.name === "string" && o.name.length > 0
        )
        .slice(0, 8);

      if (rawOrgs.length === 0) {
        // Fallback: try direct handle overview in case quicksearch omits an alias
        const direct = await fetchHfOrgOverview(query);
        return direct ? [toSearchHit(direct)] : [];
      }

      const enriched = await Promise.all(
        rawOrgs.map(async (item) => {
          const overview = await fetchHfOrgOverview(item.name);
          if (overview) return toSearchHit(overview);
          return toSearchHit({
            name: item.name,
            fullname: item.fullname,
            avatarUrl: item.avatarUrl,
          });
        })
      );

      const queryLower = query.toLowerCase();
      return enriched.sort((a, b) => {
        if (a.isVerified !== b.isVerified) return a.isVerified ? -1 : 1;
        const aWork = a.numModels + a.numDatasets + a.numSpaces;
        const bWork = b.numModels + b.numDatasets + b.numSpaces;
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

/**
 * Loads live Hugging Face overview statistics for featured AI companies & labs
 * (zero fabricated counts).
 */
export async function getFeaturedCompanySummaries(): Promise<
  readonly CompanyOrgSearchHit[]
> {
  return SEARCH_CACHE.getOrLoad(
    "__featured_companies__",
    PROFILE_TTL_MS,
    async () => {
      const settled = await Promise.all(
        FEATURED_COMPANY_HANDLES.map((handle) => fetchHfOrgOverview(handle))
      );
      return settled
        .filter((item): item is HfOrgOverviewRaw => item !== null)
        .map(toSearchHit);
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
  /\b(ai|artificial intelligence|machine learning|research|software|technology|semiconductor|cloud|compute|foundation model|corporation|company|laboratory|lab|developer)\b/i;

/**
 * Fetches clearly-attributed external company overview & official website (P856) from
 * Wikipedia REST + Wikidata so companies whose HF profile omits bio/website still present
 * accurate, clearly attributed external context without fabricating anything.
 */
async function fetchExternalCompanyReference(
  fullname: string,
  orgHandle: string,
  domainHint: string | null
): Promise<CompanyExternalReference | null> {
  const key = `${fullname.toLowerCase()}::${orgHandle.toLowerCase()}`;
  return EXTERNAL_CACHE.getOrLoad(key, EXTERNAL_TTL_MS, async () => {
    const cleanName = fullname.trim() || orgHandle;
    const queries =
      /^(ai at meta|meta|meta llama)$/i.test(cleanName)
        ? ["Meta AI"]
        : [cleanName, `${cleanName} AI`];

    for (const q of queries) {
      const searchData = await fetchJsonWithTimeout<{
        query?: { search?: Array<{ title?: string }> };
      }>(
        `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(q)}&srlimit=1&format=json`,
        2_500,
        { "User-Agent": USER_AGENT }
      );
      const title = searchData?.query?.search?.[0]?.title;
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

      let officialWebsiteUrl: string | null = domainHint
        ? `https://${domainHint}`
        : null;

      if (sum.wikibase_item) {
        const wd = await fetchJsonWithTimeout<{
          entities?: Record<
            string,
            {
              claims?: {
                P856?: Array<{
                  mainsnak?: { datavalue?: { value?: string } };
                }>;
              };
            }
          >;
        }>(
          `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${encodeURIComponent(sum.wikibase_item)}&props=claims&format=json`,
          2_500,
          { "User-Agent": USER_AGENT }
        );
        const site =
          wd?.entities?.[sum.wikibase_item]?.claims?.P856?.[0]?.mainsnak
            ?.datavalue?.value;
        if (typeof site === "string" && site.startsWith("http")) {
          officialWebsiteUrl = site;
        }
      }

      return {
        sourceName: "Wikipedia & Wikidata",
        title: sum.title ?? title,
        shortDescription: sum.description ?? null,
        summary: sum.extract,
        wikipediaUrl: sum.content_urls.desktop.page,
        officialWebsiteUrl,
        retrievedAt: new Date().toISOString(),
      };
    }

    return domainHint
      ? {
          sourceName: "Wikipedia & Wikidata",
          title: cleanName,
          shortDescription: null,
          summary: "",
          wikipediaUrl: "",
          officialWebsiteUrl: `https://${domainHint}`,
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

function mapModels(
  rows: readonly HfModelListEntry[] | null
): readonly CompanyPortfolioModel[] {
  if (!rows) return [];
  return rows
    .filter((m): m is HfModelListEntry & { id: string } => typeof m.id === "string")
    .map((m) => ({
      repoId: m.id,
      modelName: m.id.includes("/") ? m.id.split("/")[1]! : m.id,
      pipelineTag: m.pipeline_tag ?? null,
      taskLabel: formatPipelineLabel(m.pipeline_tag),
      downloads30d: typeof m.downloads === "number" ? m.downloads : 0,
      likes: typeof m.likes === "number" ? m.likes : 0,
      createdAt: m.createdAt ?? null,
      lastModified: m.lastModified ?? null,
      gated: Boolean(m.gated),
      libraryName: m.library_name ?? null,
      hubUrl: `${HF_BASE_URL}/${m.id}`,
      inspectPath: getModelPagePath(m.id),
    }));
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
      if (!overview) return null;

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
          description: d.description?.trim() || null,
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
          title: c.title,
          description: c.description?.trim() || null,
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

      const apiLimitations: string[] = [];
      if (!overview.details) {
        apiLimitations.push(
          "No public organization bio was published in the upstream overview metadata."
        );
      }
      if (externalReference?.summary) {
        apiLimitations.push(
          "Company background and official website link are fetched from Wikipedia & Wikidata and shown separately from repository telemetry."
        );
      }
      apiLimitations.push(
        "Blog posts, papers, and recent discussions are loaded optionally when exposed by the public organization feed."
      );

      return {
        org: {
          name: handle,
          fullname,
          details: overview.details?.trim() || null,
          avatarUrl: normalizeOrgAvatar(overview.avatarUrl),
          isVerified: Boolean(overview.isVerified),
          plan: overview.plan ?? null,
          numUsers: overview.numUsers ?? 0,
          numModels: overview.numModels ?? 0,
          numDatasets: overview.numDatasets ?? 0,
          numSpaces: overview.numSpaces ?? 0,
          numPapers: overview.numPapers ?? 0,
          numFollowers: overview.numFollowers ?? 0,
          hfUrl: `${HF_BASE_URL}/${handle}`,
          verifiedEmailDomains: webEnrichment.verifiedEmailDomains,
        },
        topModels: mappedTopModels,
        recentModels: mappedRecentModels,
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
        apiLimitations,
        fetchedAt: new Date().toISOString(),
      };
    },
    (profile) => profile !== null
  );
}
