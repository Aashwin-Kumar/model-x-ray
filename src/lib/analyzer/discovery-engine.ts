import { analyzeHardware } from "./hardware-engine";
import { extractHostedInference, fetchHfModelList } from "./hf-client";
import { analyzeLicense } from "./license-engine";
import { SharedTtlCache } from "./server-cache";
import {
  findPeerAlternatives,
  reportToPeerProfile,
} from "./smart-alternatives";
import { analyzeTaxonomy } from "./taxonomy-engine";
import type {
  CompatibilityLevel,
  DiscoveryFeed,
  DiscoveryModelItem,
  HardwareTierId,
  HfModelApiResponse,
  ModelXRayReport,
  RecommendedAlternative,
} from "./types";

function formatCompactLicenseName(
  rawLicense: string | null,
  displayName: string
): string | null {
  if (!rawLicense) return null;
  const normalized = rawLicense.toLowerCase().trim();
  if (normalized === "other" || normalized === "unknown") return null;

  const shortMap: Record<string, string> = {
    "apache-2.0": "Apache 2.0",
    mit: "MIT",
    "bsd-3-clause": "BSD-3-Clause",
    "bsd-2-clause": "BSD-2-Clause",
    "cc-by-4.0": "CC BY 4.0",
    "cc-by-nc-4.0": "CC BY-NC 4.0",
    "cc-by-nc-sa-4.0": "CC BY-NC-SA 4.0",
    "gpl-3.0": "GPL-3.0",
    "agpl-3.0": "AGPL-3.0",
    llama3: "Llama 3",
    "llama3.1": "Llama 3.1",
    "llama3.2": "Llama 3.2",
    "llama3.3": "Llama 3.3",
    llama2: "Llama 2",
    gemma: "Gemma",
    openrail: "OpenRAIL",
    "openrail++": "OpenRAIL++",
    "qwen-research": "Qwen Research",
    unlicense: "Unlicense",
  };

  if (shortMap[normalized]) {
    return shortMap[normalized]!;
  }

  return rawLicense.length <= 18 ? rawLicense.toUpperCase() : displayName;
}

function toDiscoveryItem(
  metadata: HfModelApiResponse,
  customReason?: string
): DiscoveryModelItem {
  const repoId = metadata.id;
  const [authorPart, modelPart] = repoId.includes("/")
    ? [repoId.split("/")[0]!, repoId.split("/")[1]!]
    : [metadata.author ?? "huggingface", repoId];

  const hardware = analyzeHardware(repoId, metadata, null);
  const license = analyzeLicense(metadata);
  const taxonomy = analyzeTaxonomy(
    repoId,
    metadata,
    null,
    hardware.parameterBillions
  );
  const hosted = extractHostedInference(metadata);

  const tierVerdicts = {} as Record<
    HardwareTierId,
    {
      readonly level: CompatibilityLevel;
      readonly label: string;
      readonly estimatedTokPerSec: number | null;
    }
  >;

  for (const tier of hardware.tiers) {
    tierVerdicts[tier.tierId] = {
      level: tier.level,
      label: tier.label,
      estimatedTokPerSec: tier.estimatedTokPerSec,
    };
  }

  const whyConsider =
    customReason ??
    `${hardware.parameterDisplay !== "Unknown"
      ? `${hardware.parameterDisplay} · `
      : ""
    }${taxonomy.taskLabel}`;

  return {
    repoId,
    modelName: modelPart,
    author: metadata.author ?? authorPart,
    taskLabel: taxonomy.taskLabel,
    pipelineTag: taxonomy.pipelineTag,
    parameterDisplay: hardware.parameterDisplay,
    parameterBillions: hardware.parameterBillions,
    downloads30d: metadata.downloads ?? 0,
    downloadsAllTime: metadata.downloadsAllTime ?? null,
    likes: metadata.likes ?? 0,
    trendingScore: metadata.trendingScore ?? null,
    createdAt: metadata.createdAt ?? null,
    lastModified: metadata.lastModified ?? null,
    hostedInference: hosted.available,
    hostedProviderCount: hosted.providers.length,
    hostedProviderName:
      hosted.providers.find((p) => p.status === "live")?.provider ??
      hosted.providers[0]?.provider ??
      null,
    licenseName: formatCompactLicenseName(license.rawLicense, license.displayName),
    licenseBadge: license.badgeText,
    licenseStatus: license.status,
    whyConsider,
    tierVerdicts,
  };
}

const discoveryFeedCache = new SharedTtlCache<DiscoveryFeed>("discovery-feed", 10);
const DISCOVERY_FEED_TTL_MS = 15 * 60 * 1000;

/**
 * Fetches live Trending Models directly from Hugging Face Hub and ranks them strictly
 * by actual `trendingScore` descending, cached in-memory across requests.
 */
export async function fetchDiscoveryFeed(): Promise<DiscoveryFeed> {
  return discoveryFeedCache.getOrLoad(
    "trending",
    DISCOVERY_FEED_TTL_MS,
    async () => {
      const trendingRaw = await fetchHfModelList({
        sort: "trendingScore",
        limit: 18,
      });

      const seen = new Set<string>();
      const trendingItems: DiscoveryModelItem[] = [];

      const sortedRaw = [...trendingRaw].sort(
        (a, b) => (b.trendingScore ?? 0) - (a.trendingScore ?? 0)
      );

      for (const model of sortedRaw) {
        if (seen.has(model.id)) continue;
        seen.add(model.id);
        trendingItems.push(toDiscoveryItem(model));
      }

      return {
        fetchedAt: new Date().toISOString(),
        collections: [
          {
            id: "trending",
            title: "Trending Models",
            subtitle: "Ranked by live Hugging Face trending score.",
            group: "rankings",
            items: trendingItems,
          },
        ],
      };
    },
    (feed) => (feed.collections[0]?.items.length ?? 0) > 0
  );
}

const LEGACY_OR_NOISE_REPO_REGEX =
  /^(openai-community\/)?gpt2(-|$)|distilgpt2|tiny-random|test-model|dummy|dialo-?gpt|facebook\/opt-125m|bigscience\/bloom-560m|eleutherai\/pythia-70m|trl-internal-testing/i;

const INSTRUCT_OR_CHAT_REGEX =
  /(instruct|chat|-it\b|_it\b|assistant|rlhf|dpo|sft|coder|r1\b|qwen3|llama-3.*instruct|mistral.*instruct|gemma.*it)/i;

const LEGACY_LLM_CUTOFF_MS = Date.parse("2023-01-01T00:00:00Z");

export function isLegacyOrNoiseCandidate(
  repoId: string,
  createdAt: string | null | undefined,
  isModernLlm: boolean
): boolean {
  if (LEGACY_OR_NOISE_REPO_REGEX.test(repoId)) {
    return true;
  }
  if (isModernLlm && createdAt) {
    const ts = Date.parse(createdAt);
    if (Number.isFinite(ts) && ts < LEGACY_LLM_CUTOFF_MS) {
      return true;
    }
  }
  return false;
}

export function looksLikeInstructCandidate(
  repoId: string,
  tags?: readonly string[]
): boolean {
  if (INSTRUCT_OR_CHAT_REGEX.test(repoId)) return true;
  if (
    tags?.some((t) => {
      const lower = t.toLowerCase();
      return lower === "conversational" || lower === "chat" || lower === "instruct";
    })
  ) {
    return true;
  }
  return false;
}

/**
 * Finds up to 3 peer models for "Worth Comparing" (`SAME TASK ALTERNATIVES`)
 * via the 3-Stage Peer-Matching Engine (Supabase-first `model_snapshots` query,
 * hard deployment-tier + memory-band gates, 100-point closeness scoring, and
 * intentional 3-slot Smart Trio selection).
 */
export async function findRecommendedAlternatives(
  current: Pick<
    ModelXRayReport,
    "repoId" | "downloads" | "hardware" | "taxonomy" | "license" | "hostedInference"
  > & {
    readonly author?: string;
    readonly modelName?: string;
    readonly likes?: number;
    readonly gated?: boolean;
    readonly tags?: readonly string[];
    readonly origin?: ModelXRayReport["origin"];
    readonly chatCapabilities?: ModelXRayReport["chatCapabilities"];
    readonly createdAt?: string | null;
    readonly hasChatTemplate?: boolean;
  }
): Promise<readonly RecommendedAlternative[]> {
  const pipeline =
    current.taxonomy.pipelineTag !== "unknown"
      ? current.taxonomy.pipelineTag
      : undefined;

  if (!pipeline) {
    return [];
  }

  const activeProfile = reportToPeerProfile(current);
  return findPeerAlternatives(activeProfile);
}
