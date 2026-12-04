import type { AdvisorTaskId } from "@/lib/advisor/advisor-engine";

export type CatalogHardwareTier =
  | "edge-<=3b"
  | "mid-4b-9b"
  | "pro-12b-14b"
  | "workstation-22b-32b"
  | "datacenter-70b+";

export interface CuratedAdvisorModel {
  readonly repoId: string;
  readonly task: AdvisorTaskId;
  readonly tier: CatalogHardwareTier;
  /** True when the model is explicitly trained/verified for dedicated code generation & debugging. */
  readonly dedicatedCoding?: boolean;
  /** Optional newer-generation successor in the same family and parameter bracket. */
  readonly supersededBy?: string;
}

/**
 * Curated, multi-tier Verified Model Pool per task from official, verified organizations.
 * Hydrated with live Hugging Face metadata (downloads, likes, exact shard bytes, license,
 * gated status) and cached process-wide via SharedTtlCache.
 */
export const VERIFIED_ADVISOR_CATALOG: Readonly<
  Record<AdvisorTaskId, readonly CuratedAdvisorModel[]>
> = {
  coding: [
    {
      repoId: "Qwen/Qwen2.5-Coder-1.5B-Instruct",
      task: "coding",
      tier: "edge-<=3b",
      dedicatedCoding: true,
    },
    {
      repoId: "Qwen/Qwen2.5-Coder-3B-Instruct",
      task: "coding",
      tier: "edge-<=3b",
      dedicatedCoding: true,
    },
    {
      repoId: "Qwen/Qwen2.5-Coder-7B-Instruct",
      task: "coding",
      tier: "mid-4b-9b",
      dedicatedCoding: true,
    },
    {
      repoId: "ibm-granite/granite-3.1-8b-instruct",
      task: "coding",
      tier: "mid-4b-9b",
      dedicatedCoding: true,
    },
    {
      repoId: "Qwen/Qwen2.5-Coder-14B-Instruct",
      task: "coding",
      tier: "pro-12b-14b",
      dedicatedCoding: true,
    },
    {
      repoId: "deepseek-ai/DeepSeek-Coder-V2-Lite-Instruct",
      task: "coding",
      tier: "pro-12b-14b",
      dedicatedCoding: true,
    },
    {
      repoId: "mistralai/Codestral-22B-v0.1",
      task: "coding",
      tier: "workstation-22b-32b",
      dedicatedCoding: true,
    },
    {
      repoId: "Qwen/Qwen2.5-Coder-32B-Instruct",
      task: "coding",
      tier: "workstation-22b-32b",
      dedicatedCoding: true,
    },
  ],

  chat: [
    {
      repoId: "microsoft/bitnet-b1.58-2B-4T",
      task: "chat",
      tier: "edge-<=3b",
    },
    {
      repoId: "HuggingFaceTB/SmolLM2-1.7B-Instruct",
      task: "chat",
      tier: "edge-<=3b",
    },
    {
      repoId: "meta-llama/Llama-3.2-1B-Instruct",
      task: "chat",
      tier: "edge-<=3b",
    },
    {
      repoId: "Qwen/Qwen3-1.7B",
      task: "chat",
      tier: "edge-<=3b",
    },
    {
      repoId: "google/gemma-3n-E2B-it",
      task: "chat",
      tier: "edge-<=3b",
    },
    {
      repoId: "Qwen/Qwen2.5-1.5B-Instruct",
      task: "chat",
      tier: "edge-<=3b",
    },
    {
      repoId: "Qwen/Qwen2.5-3B-Instruct",
      task: "chat",
      tier: "edge-<=3b",
    },
    {
      repoId: "meta-llama/Llama-3.2-3B-Instruct",
      task: "chat",
      tier: "edge-<=3b",
    },
    {
      repoId: "google/gemma-3n-E4B-it",
      task: "chat",
      tier: "mid-4b-9b",
    },
    {
      repoId: "Qwen/Qwen3-4B",
      task: "chat",
      tier: "mid-4b-9b",
    },
    {
      repoId: "Qwen/Qwen3-8B",
      task: "chat",
      tier: "mid-4b-9b",
    },
    {
      repoId: "Qwen/Qwen2.5-7B-Instruct",
      task: "chat",
      tier: "mid-4b-9b",
      supersededBy: "Qwen/Qwen3-8B",
    },
    {
      repoId: "mistralai/Mistral-7B-Instruct-v0.3",
      task: "chat",
      tier: "mid-4b-9b",
    },
    {
      repoId: "meta-llama/Llama-3.1-8B-Instruct",
      task: "chat",
      tier: "mid-4b-9b",
    },
    {
      repoId: "ibm-granite/granite-3.1-8b-instruct",
      task: "chat",
      tier: "mid-4b-9b",
    },
    {
      repoId: "google/gemma-2-9b-it",
      task: "chat",
      tier: "mid-4b-9b",
    },
    {
      repoId: "Qwen/Qwen3-14B",
      task: "chat",
      tier: "pro-12b-14b",
    },
    {
      repoId: "Qwen/Qwen2.5-14B-Instruct",
      task: "chat",
      tier: "pro-12b-14b",
      supersededBy: "Qwen/Qwen3-14B",
    },
    {
      repoId: "microsoft/phi-4",
      task: "chat",
      tier: "pro-12b-14b",
    },
    {
      repoId: "openai/gpt-oss-20b",
      task: "chat",
      tier: "pro-12b-14b",
    },
    {
      repoId: "mistralai/Mistral-Small-24B-Instruct-2501",
      task: "chat",
      tier: "workstation-22b-32b",
    },
    {
      repoId: "Qwen/Qwen3-32B",
      task: "chat",
      tier: "workstation-22b-32b",
    },
    {
      repoId: "Qwen/Qwen2.5-32B-Instruct",
      task: "chat",
      tier: "workstation-22b-32b",
      supersededBy: "Qwen/Qwen3-32B",
    },
    {
      repoId: "meta-llama/Llama-3.3-70B-Instruct",
      task: "chat",
      tier: "datacenter-70b+",
    },
    {
      repoId: "Qwen/Qwen2.5-72B-Instruct",
      task: "chat",
      tier: "datacenter-70b+",
    },
  ],

  embeddings: [
    {
      repoId: "BAAI/bge-small-en-v1.5",
      task: "embeddings",
      tier: "edge-<=3b",
    },
    {
      repoId: "BAAI/bge-base-en-v1.5",
      task: "embeddings",
      tier: "edge-<=3b",
    },
    {
      repoId: "BAAI/bge-large-en-v1.5",
      task: "embeddings",
      tier: "edge-<=3b",
    },
    {
      repoId: "intfloat/e5-base-v2",
      task: "embeddings",
      tier: "edge-<=3b",
    },
    {
      repoId: "intfloat/e5-large-v2",
      task: "embeddings",
      tier: "edge-<=3b",
    },
    {
      repoId: "nomic-ai/nomic-embed-text-v1.5",
      task: "embeddings",
      tier: "edge-<=3b",
    },
    {
      repoId: "ibm-granite/granite-embedding-125m-english",
      task: "embeddings",
      tier: "edge-<=3b",
    },
    {
      repoId: "ibm-granite/granite-embedding-278m-multilingual",
      task: "embeddings",
      tier: "edge-<=3b",
    },
  ],

  speech: [
    {
      repoId: "openai/whisper-medium",
      task: "speech",
      tier: "edge-<=3b",
    },
    {
      repoId: "distil-whisper/distil-large-v3",
      task: "speech",
      tier: "edge-<=3b",
    },
    {
      repoId: "openai/whisper-large-v3-turbo",
      task: "speech",
      tier: "edge-<=3b",
    },
    {
      repoId: "openai/whisper-large-v3",
      task: "speech",
      tier: "edge-<=3b",
    },
  ],

  image: [
    {
      repoId: "stabilityai/stable-diffusion-xl-base-1.0",
      task: "image",
      tier: "mid-4b-9b",
    },
    {
      repoId: "black-forest-labs/FLUX.1-schnell",
      task: "image",
      tier: "pro-12b-14b",
    },
    {
      repoId: "black-forest-labs/FLUX.1-dev",
      task: "image",
      tier: "pro-12b-14b",
    },
  ],
};

export const CURATED_CODING_REPO_IDS = new Set<string>(
  VERIFIED_ADVISOR_CATALOG.coding.map((m) => m.repoId.toLowerCase())
);

export const CATALOG_SUPERSEDED_BY: ReadonlyMap<string, string> = new Map(
  Object.values(VERIFIED_ADVISOR_CATALOG)
    .flat()
    .filter((m): m is CuratedAdvisorModel & { readonly supersededBy: string } =>
      Boolean(m.supersededBy)
    )
    .map((m) => [m.repoId.toLowerCase(), m.supersededBy.toLowerCase()])
);

export function getCuratedRepoIdsForTask(
  task: AdvisorTaskId,
  secondaryTasks?: readonly AdvisorTaskId[]
): readonly string[] {
  const ids = new Set<string>();
  for (const entry of VERIFIED_ADVISOR_CATALOG[task]) {
    ids.add(entry.repoId);
  }
  for (const sec of secondaryTasks ?? []) {
    for (const entry of VERIFIED_ADVISOR_CATALOG[sec]) {
      ids.add(entry.repoId);
    }
  }
  return Array.from(ids);
}
