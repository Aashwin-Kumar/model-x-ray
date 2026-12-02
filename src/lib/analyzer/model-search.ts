import { resolveModelOrigin } from "@/lib/origin-engine";
import {
  CircularRateLimiter,
  compactAlnum,
  extractTrigrams,
  getSharedModelDsaIndex,
  LruTtlCache,
} from "@/lib/search-index";
import { getSupabaseAdmin } from "@/lib/supabase-server";
import { analyzeHardware } from "./hardware-engine";
import { fetchHfModelList } from "./hf-client";
import { analyzeTaxonomy } from "./taxonomy-engine";
import type { HfModelApiResponse, ModelSearchSuggestion } from "./types";

/**
 * 6-hour O(1) LRU + TTL cache for 404/typo fallback queries (including negative `[]` results
 * so repeated typos or bot gibberish cost 0 Supabase and 0 Hugging Face hits).
 */
const FALLBACK_SEARCH_LRU = new LruTtlCache<
  string,
  readonly ModelSearchSuggestion[]
>(500);
const FALLBACK_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const LOCAL_CACHE_TTL_MS = 15 * 60 * 1000;

/**
 * Hard server-wide circuit breaker: at most 15 uncached Hugging Face search fallback
 * calls per 60-second sliding window (O(1) Float64Array circular ring buffer).
 */
const HF_FALLBACK_RATE_LIMITER = new CircularRateLimiter(15, 60_000);

const SUPABASE_SEARCH_TIMEOUT_MS = 1_500;

const STEM_TYPO_REWRITES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bll+a?m+a\b/gi, "llama"],
  [/\bmistr[ae]?l+\b/gi, "mistral"],
  [/\bqw[ee]?n\b/gi, "qwen"],
  [/\bgem+a\b/gi, "gemma"],
  [/\bdee?psee?k\b/gi, "deepseek"],
  [/\bwhisp[ea]?r\b/gi, "whisper"],
  [/\bbit[-_]?net\b/gi, "bitnet"],
  [/\bsmol[-_]?lm\b/gi, "smollm"],
];

/**
 * Sørensen–Dice 3-gram similarity in [0, 1] using padded trigrams.
 */
export function computeStringSimilarity(a: string, b: string): number {
  const s1 = compactAlnum(a);
  const s2 = compactAlnum(b);
  if (!s1 || !s2) return 0;
  if (s1 === s2) return 1;

  const t1 = extractTrigrams(s1);
  const t2 = extractTrigrams(s2);
  if (t1.length === 0 || t2.length === 0) return 0;

  const set1 = new Set(t1);
  let shared = 0;
  for (const tri of t2) {
    if (set1.has(tri)) shared++;
  }
  return (2 * shared) / (t1.length + t2.length);
}

/**
 * Picks the single highest-signal search term for a 1-shot DB / HF lookup
 * (never fires multiple parallel HF searches).
 */
function deriveBestSearchTerm(rawQuery: string): string {
  const cleaned = rawQuery.trim().replace(/^\/+|\/+$/g, "");
  let target = cleaned.includes("/") ? cleaned.split("/")[1]! : cleaned;
  for (const [pattern, replacement] of STEM_TYPO_REWRITES) {
    target = target.replace(pattern, replacement);
  }
  return target.trim() || cleaned;
}

/**
 * Rejects obvious non-model scanner/gibberish strings (e.g., `wp-admin`, `.env`,
 * pure punctuation, or 30+ random consonant mash) so they never touch HF search.
 */
function looksLikePlausibleModelQuery(rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (q.length < 2 || q.length > 120) return false;
  if (
    /(?:^|\/)(wp-admin|wp-login|phpmyadmin|\.env|\.git|favicon\.ico|robots\.txt|sitemap\.xml)(?:$|\/)/i.test(
      q
    )
  ) {
    return false;
  }
  const alnum = compactAlnum(q);
  if (alnum.length < 2) return false;
  return /[a-z]/.test(alnum);
}

interface SnapshotSearchRow {
  readonly model_id: string;
  readonly publisher_org: string;
  readonly task: string;
  readonly params_b: number | null;
  readonly downloads_30d: number;
  readonly likes: number;
  readonly is_verified_org: boolean;
}

async function querySupabaseSuggestions(
  term: string
): Promise<readonly ModelSearchSuggestion[]> {
  const supabase = getSupabaseAdmin();
  if (!supabase) return [];

  const safeLike = term.replace(/[%_]/g, "").trim();
  if (safeLike.length < 2) return [];

  try {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error("Supabase search timeout")),
        SUPABASE_SEARCH_TIMEOUT_MS
      );
    });

    const query = supabase
      .from("model_snapshots")
      .select(
        "model_id, publisher_org, task, params_b, downloads_30d, likes, is_verified_org"
      )
      .ilike("model_id", `%${safeLike}%`)
      .order("downloads_30d", { ascending: false })
      .limit(12);

    const res = await Promise.race([Promise.resolve(query), timeout]).finally(
      () => {
        if (timer !== undefined) clearTimeout(timer);
      }
    );

    if (res.error || !Array.isArray(res.data)) return [];

    return (res.data as SnapshotSearchRow[]).map((row) => {
      const [orgPart = row.publisher_org, namePart = row.model_id] =
        row.model_id.split("/");
      return {
        repoId: row.model_id,
        author: orgPart,
        modelName: namePart,
        taskLabel: row.task !== "unknown" ? row.task : "AI Model",
        parameterDisplay:
          row.params_b !== null && Number.isFinite(row.params_b)
            ? `${row.params_b}B`
            : "Unknown",
        downloads30d: row.downloads_30d ?? 0,
        likes: row.likes ?? 0,
        isVerifiedOrg: Boolean(row.is_verified_org),
      };
    });
  } catch {
    return [];
  }
}

function hfMetaToSuggestion(meta: HfModelApiResponse): ModelSearchSuggestion {
  const [orgPart = meta.author ?? "huggingface", namePart = meta.id] =
    meta.id.split("/");
  const hw = analyzeHardware(meta.id, meta, null);
  const tax = analyzeTaxonomy(meta.id, meta, null, hw.parameterBillions);
  const origin = resolveModelOrigin(meta.id, meta.cardData?.base_model ?? null);

  return {
    repoId: meta.id,
    author: meta.author ?? orgPart,
    modelName: namePart,
    taskLabel: tax.taskLabel,
    parameterDisplay: hw.parameterDisplay,
    downloads30d: meta.downloads ?? 0,
    likes: meta.likes ?? 0,
    isVerifiedOrg: origin.confidence === "verified_org",
  };
}

export interface SearchSuggestionsOptions {
  /**
   * Defaults to `false` (strictly 0 Hugging Face API hits — uses DSA index + Supabase only).
   * Set `true` ONLY on interactive `404` submit recovery.
   */
  readonly allowHfNetwork?: boolean;
}

/**
 * Strict Zero-Waste Waterfall Search:
 *   Tier 1 (0ms, 0 network): In-memory DSA Index (Trie + Inverted Trigrams + Bounded Damerau–Levenshtein)
 *   Tier 2 (0 HF calls)    : Supabase `model_snapshots` indexed query (if Tier 1 has < 3 strong matches)
 *   Tier 3 (Max 1 HF call) : Single rate-limited `fetchHfModelList` ONLY when `allowHfNetwork === true`,
 *                            Tier 1+2 yielded < 3 matches, and CircularRateLimiter grants a token.
 */
export async function searchModelSuggestions(
  rawQuery: string,
  limit: number = 6,
  options?: SearchSuggestionsOptions
): Promise<readonly ModelSearchSuggestion[]> {
  const trimmed = rawQuery.trim();
  if (!looksLikePlausibleModelQuery(trimmed)) return [];

  const allowHf = Boolean(options?.allowHfNetwork);
  const cacheKey = `${trimmed.toLowerCase()}::${limit}::${allowHf ? "hf" : "local"}`;

  // O(1) LRU cache check (includes cached empty `[]` results for 6 hours!)
  const cached = FALLBACK_SEARCH_LRU.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const dsaIndex = getSharedModelDsaIndex();
  const bestTerm = deriveBestSearchTerm(trimmed);

  // Tier 1: Sub-millisecond in-memory DSA search
  let ranked = dsaIndex.search(trimmed, limit);
  const hasStrongLocalMatches =
    ranked.length >= 3 && (ranked[0]?.score ?? 0) >= 75;

  // Tier 2: Query Supabase `model_snapshots` if local DSA index doesn't already have >= 3 strong hits
  if (!hasStrongLocalMatches) {
    const sbHits = await querySupabaseSuggestions(bestTerm);
    if (sbHits.length > 0) {
      dsaIndex.upsertMany(sbHits);
      ranked = dsaIndex.search(trimmed, limit);
    }
  }

  // Tier 3: At most 1 rate-limited Hugging Face search call (ONLY on interactive 404 recovery)
  const hasConfidentMatchAfterDb =
    (ranked.length >= 3 && (ranked[0]?.score ?? 0) >= 65) ||
    (ranked[0]?.score ?? 0) >= 95;

  if (
    allowHf &&
    !hasConfidentMatchAfterDb &&
    HF_FALLBACK_RATE_LIMITER.tryAcquire()
  ) {
    const hfHits = await fetchHfModelList({
      sort: "downloads",
      search: bestTerm,
      limit: 10,
    }).catch(() => [] as readonly HfModelApiResponse[]);

    if (hfHits.length > 0) {
      const converted: ModelSearchSuggestion[] = [];
      for (const meta of hfHits) {
        if (!meta.private && !meta.disabled) {
          converted.push(hfMetaToSuggestion(meta));
        }
      }
      dsaIndex.upsertMany(converted);
      ranked = dsaIndex.search(trimmed, limit);
    }
  }

  const finalSuggestions = ranked.slice(0, limit).map((r) => r.suggestion);
  FALLBACK_SEARCH_LRU.set(
    cacheKey,
    finalSuggestions,
    allowHf ? FALLBACK_CACHE_TTL_MS : LOCAL_CACHE_TTL_MS
  );
  return finalSuggestions;
}

export interface MissingModelResolution {
  readonly resolvedRepoId: string | null;
  readonly suggestions: readonly ModelSearchSuggestion[];
}

function pickUnambiguousExactMatch(
  lowerTarget: string,
  candidates: readonly ModelSearchSuggestion[]
): string | null {
  const exactNameMatches = candidates.filter(
    (s) => s.modelName.toLowerCase() === lowerTarget
  );
  if (exactNameMatches.length === 0) return null;

  if (exactNameMatches.length === 1) {
    const only = exactNameMatches[0]!;
    return only.isVerifiedOrg || only.downloads30d >= 1_000
      ? only.repoId
      : null;
  }

  const verifiedMatches = exactNameMatches.filter((s) => s.isVerifiedOrg);
  if (verifiedMatches.length === 1) {
    return verifiedMatches[0]!.repoId;
  }

  const sortedByDl = [...exactNameMatches].sort(
    (a, b) => b.downloads30d - a.downloads30d
  );
  if (
    sortedByDl[0]!.downloads30d >= 5_000 &&
    sortedByDl[0]!.downloads30d >= sortedByDl[1]!.downloads30d * 5
  ) {
    return sortedByDl[0]!.repoId;
  }

  return null;
}

/**
 * Resolves a missing-`org/` or `404` model input via the O(1) DSA Hash Map first,
 * then the Supabase -> Rate-Limited HF Waterfall.
 */
export async function resolveMissingOrNotFoundModel(
  rawRepoOrName: string,
  options?: SearchSuggestionsOptions
): Promise<MissingModelResolution> {
  const trimmed = rawRepoOrName.trim();
  const isOmittedOrg = !trimmed.includes("/");
  const lowerTarget = trimmed.toLowerCase();

  // Fast Path O(1) Hash Map check: resolves known omitted-org models (like `bitnet-b1.58-2B-4T`
  // or `phi-4`) in <0.05ms with ZERO Supabase and ZERO Hugging Face calls!
  if (isOmittedOrg) {
    const dsaIndex = getSharedModelDsaIndex();
    const instantExact = dsaIndex.findExactModelName(lowerTarget);
    const instantResolved = pickUnambiguousExactMatch(lowerTarget, instantExact);
    if (instantResolved) {
      return {
        resolvedRepoId: instantResolved,
        suggestions: instantExact.slice(0, 4),
      };
    }
  }

  const suggestions = await searchModelSuggestions(trimmed, 5, options);

  if (isOmittedOrg && suggestions.length > 0) {
    const resolved = pickUnambiguousExactMatch(lowerTarget, suggestions);
    if (resolved) {
      return {
        resolvedRepoId: resolved,
        suggestions: suggestions.slice(0, 4),
      };
    }
  }

  return {
    resolvedRepoId: null,
    suggestions: suggestions.slice(0, 4),
  };
}

/** Test-only helper to reset the LRU cache and circular rate limiter between unit tests. */
export function _resetModelSearchStateForTests(): void {
  FALLBACK_SEARCH_LRU.clear();
  HF_FALLBACK_RATE_LIMITER.reset();
}
