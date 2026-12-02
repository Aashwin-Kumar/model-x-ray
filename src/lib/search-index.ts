import { VERIFIED_ADVISOR_CATALOG } from "@/lib/advisor-catalog";
import type { ModelSearchSuggestion } from "@/lib/analyzer/types";
import { CURATED_INDEXABLE_MODELS } from "@/lib/seo/site-config";

/**
 * Legacy 2019–2020 Hugging Face root-level repositories that genuinely exist
 * without an `org/` prefix. Checked in O(1) via Set so any other single-segment
 * input skips a guaranteed-to-404 `/api/models/<name>` Hugging Face request.
 */
export const LEGACY_HF_ROOT_REPOS: ReadonlySet<string> = new Set([
  "gpt2",
  "gpt2-medium",
  "gpt2-large",
  "gpt2-xl",
  "distilgpt2",
  "bert-base-uncased",
  "bert-large-uncased",
  "bert-base-cased",
  "bert-base-multilingual-cased",
  "distilbert-base-uncased",
  "roberta-base",
  "roberta-large",
  "xlm-roberta-base",
  "xlm-roberta-large",
  "t5-small",
  "t5-base",
  "t5-large",
  "albert-base-v2",
]);

export function compactAlnum(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * Extracts padded character 3-grams (`$$word$`) for Inverted Trigram indexing.
 * Runs in O(|S|) time.
 */
export function extractTrigrams(raw: string): readonly string[] {
  const clean = compactAlnum(raw);
  if (clean.length === 0) return [];
  const padded = `$$${clean}$`;
  const seen = new Set<string>();
  const out: string[] = [];
  for (let i = 0; i <= padded.length - 3; i++) {
    const tri = padded.slice(i, i + 3);
    if (!seen.has(tri)) {
      seen.add(tri);
      out.push(tri);
    }
  }
  return out;
}

/**
 * Space-optimized Bounded Damerau–Levenshtein (Optimal String Alignment) distance
 * with Ukkonen early-exit row pruning.
 *
 * - Time: O(maxDist * min(m, n)) on average; O(1) early exit when |m - n| > maxDist
 * - Space: O(min(m, n)) using 3 rolling Uint16Array rows
 * - Handles insertions, deletions, substitutions, AND adjacent transpositions ("llma" <-> "llama").
 * - Returns `maxDist + 1` whenever true edit distance exceeds `maxDist`.
 */
export function damerauLevenshteinBounded(
  rawA: string,
  rawB: string,
  maxDist: number = 3
): number {
  let a = rawA.toLowerCase();
  let b = rawB.toLowerCase();
  if (a === b) return 0;

  // Ensure `b` is the shorter string so DP rows use O(min(m, n)) memory
  if (a.length < b.length) {
    const tmp = a;
    a = b;
    b = tmp;
  }

  const m = a.length;
  const n = b.length;
  if (m - n > maxDist) return maxDist + 1;
  if (n === 0) return m <= maxDist ? m : maxDist + 1;

  const inf = maxDist + 1;
  let prev2 = new Uint16Array(n + 1);
  let prev1 = new Uint16Array(n + 1);
  let curr = new Uint16Array(n + 1);

  for (let j = 0; j <= n; j++) {
    prev1[j] = j;
  }

  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    let rowMin = curr[0];
    const aChar = a.charCodeAt(i - 1);
    const aPrevChar = i > 1 ? a.charCodeAt(i - 2) : -1;

    // Banded window [max(1, i - maxDist) .. min(n, i + maxDist)]
    const jStart = Math.max(1, i - maxDist);
    const jEnd = Math.min(n, i + maxDist);

    if (jStart > 1) {
      curr[jStart - 1] = inf;
    }

    for (let j = jStart; j <= jEnd; j++) {
      const bChar = b.charCodeAt(j - 1);
      const cost = aChar === bChar ? 0 : 1;

      const del = prev1[j]! + 1;
      const ins = curr[j - 1]! + 1;
      const sub = prev1[j - 1]! + cost;
      let best = del < ins ? (del < sub ? del : sub) : ins < sub ? ins : sub;

      // Adjacent transposition ("ab" <-> "ba")
      if (
        i > 1 &&
        j > 1 &&
        aChar === b.charCodeAt(j - 2) &&
        aPrevChar === bChar
      ) {
        const trans = prev2[j - 2]! + 1;
        if (trans < best) best = trans;
      }

      curr[j] = best;
      if (best < rowMin) rowMin = best;
    }

    if (jEnd < n) {
      curr[jEnd + 1] = inf;
    }

    // Ukkonen cutoff: if every cell in this row > maxDist, distance cannot drop <= maxDist
    if (rowMin > maxDist) {
      return inf;
    }

    const tmp = prev2;
    prev2 = prev1;
    prev1 = curr;
    curr = tmp;
  }

  const finalDist = prev1[n]!;
  return finalDist <= maxDist ? finalDist : inf;
}

/**
 * Array-backed Binary Min-Heap of fixed capacity K for O(C log K) Top-K selection
 * without sorting the entire candidate set.
 */
export class TopKMinHeap<T> {
  private readonly heap: Array<{ score: number; tieBreaker: number; item: T }> =
    [];
  private readonly k: number;

  constructor(k: number) {
    this.k = Math.max(1, k);
  }

  private isLess(
    a: { score: number; tieBreaker: number },
    b: { score: number; tieBreaker: number }
  ): boolean {
    if (a.score !== b.score) return a.score < b.score;
    return a.tieBreaker < b.tieBreaker;
  }

  public push(score: number, tieBreaker: number, item: T): void {
    const entry = { score, tieBreaker, item };
    if (this.heap.length < this.k) {
      this.heap.push(entry);
      this.siftUp(this.heap.length - 1);
      return;
    }

    if (this.isLess(this.heap[0]!, entry)) {
      this.heap[0] = entry;
      this.siftDown(0);
    }
  }

  public toSortedDesc(): T[] {
    return [...this.heap]
      .sort((a, b) => b.score - a.score || b.tieBreaker - a.tieBreaker)
      .map((e) => e.item);
  }

  private siftUp(idx: number): void {
    let i = idx;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.isLess(this.heap[i]!, this.heap[parent]!)) {
        const tmp = this.heap[i]!;
        this.heap[i] = this.heap[parent]!;
        this.heap[parent] = tmp;
        i = parent;
      } else {
        break;
      }
    }
  }

  private siftDown(idx: number): void {
    let i = idx;
    const len = this.heap.length;
    while (true) {
      let smallest = i;
      const left = (i << 1) + 1;
      const right = left + 1;

      if (left < len && this.isLess(this.heap[left]!, this.heap[smallest]!)) {
        smallest = left;
      }
      if (right < len && this.isLess(this.heap[right]!, this.heap[smallest]!)) {
        smallest = right;
      }
      if (smallest !== i) {
        const tmp = this.heap[i]!;
        this.heap[i] = this.heap[smallest]!;
        this.heap[smallest] = tmp;
        i = smallest;
      } else {
        break;
      }
    }
  }
}

/**
 * O(1) Zero-Allocation Sliding-Window Rate Limiter backed by a fixed-size
 * Float64Array Circular Ring Buffer.
 */
export class CircularRateLimiter {
  private readonly timestamps: Float64Array;
  private readonly capacity: number;
  private readonly windowMs: number;
  private head = 0;
  private count = 0;

  constructor(maxRequests: number, windowMs: number) {
    this.capacity = Math.max(1, maxRequests);
    this.windowMs = Math.max(1, windowMs);
    this.timestamps = new Float64Array(this.capacity);
  }

  public tryAcquire(nowMs: number = Date.now()): boolean {
    const cutoff = nowMs - this.windowMs;
    // Evict expired timestamps from ring head in O(expired) amortized O(1)
    while (this.count > 0 && this.timestamps[this.head]! <= cutoff) {
      this.head = (this.head + 1) % this.capacity;
      this.count--;
    }

    if (this.count >= this.capacity) {
      return false;
    }

    const tail = (this.head + this.count) % this.capacity;
    this.timestamps[tail] = nowMs;
    this.count++;
    return true;
  }

  public reset(): void {
    this.head = 0;
    this.count = 0;
  }
}

/**
 * O(1) LRU + TTL Cache using JS Map insertion-order doubly-linked semantics.
 * Supports negative caching (empty arrays) so repeated typos or bot spam cost 0 hits.
 */
export class LruTtlCache<K, V> {
  private readonly map = new Map<K, { value: V; expiresAt: number }>();
  private readonly capacity: number;

  constructor(capacity: number) {
    this.capacity = Math.max(1, capacity);
  }

  public get(key: K, nowMs: number = Date.now()): V | undefined {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= nowMs) {
      this.map.delete(key);
      return undefined;
    }
    // Promote to MRU tail in O(1)
    this.map.delete(key);
    this.map.set(key, entry);
    return entry.value;
  }

  public set(key: K, value: V, ttlMs: number, nowMs: number = Date.now()): void {
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.capacity) {
      // Evict LRU head in O(1)
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) {
        this.map.delete(oldestKey);
      }
    }
    this.map.set(key, { value, expiresAt: nowMs + ttlMs });
  }

  public clear(): void {
    this.map.clear();
  }
}

interface TrieNode {
  readonly children: Map<number, TrieNode>;
  readonly docIds: number[];
}

function createTrieNode(): TrieNode {
  return { children: new Map(), docIds: [] };
}

const MAX_TRIE_NODE_DOCS = 32;

interface IndexedDoc {
  readonly docId: number;
  suggestion: ModelSearchSuggestion;
  readonly repoLower: string;
  readonly nameLower: string;
  readonly compactName: string;
  readonly tokens: readonly string[];
  readonly trigramCount: number;
}

/**
 * Isomorphic In-Memory DSA Search Index combining:
 *   1. O(1) Hash Map (`exactRepoMap` & `exactNameMap`) for instant exact / omitted-org lookup
 *   2. O(|P|) Prefix Trie (`trieRoot`) for sub-millisecond prefix autocomplete
 *   3. Inverted 3-Gram Index (`trigramPostings`) + Uint16Array accumulator for fuzzy recall
 *   4. Bounded Damerau–Levenshtein DP (`damerauLevenshteinBounded`) for typo verification
 *   5. Binary Min-Heap (`TopKMinHeap`) for O(C log K) top-K ranking
 */
export class ModelDsaIndex {
  private readonly docs: IndexedDoc[] = [];
  private readonly exactRepoMap = new Map<string, number>();
  private readonly exactNameMap = new Map<string, number[]>();
  private readonly compactNameMap = new Map<string, number[]>();
  private readonly trieRoot: TrieNode = createTrieNode();
  private readonly trigramPostings = new Map<string, number[]>();

  public get size(): number {
    return this.docs.length;
  }

  /**
   * Inserts or updates a model in the index in O(|S|) time.
   */
  public upsert(suggestion: ModelSearchSuggestion): void {
    const repoLower = suggestion.repoId.trim().toLowerCase();
    if (!repoLower) return;

    const existingId = this.exactRepoMap.get(repoLower);
    if (existingId !== undefined) {
      const prev = this.docs[existingId]!;
      // Upgrade metadata if incoming entry has richer download/parameter telemetry
      if (
        suggestion.downloads30d >= prev.suggestion.downloads30d ||
        (prev.suggestion.parameterDisplay === "Verified" &&
          suggestion.parameterDisplay !== "Verified" &&
          suggestion.parameterDisplay !== "Unknown")
      ) {
        prev.suggestion = suggestion;
      }
      return;
    }

    const docId = this.docs.length;
    const nameLower = suggestion.modelName.trim().toLowerCase();
    const compactName = compactAlnum(nameLower);
    const tokens = repoLower
      .split(/[-_./\s]+/)
      .filter((t) => t.length >= 2);
    const trigrams = extractTrigrams(repoLower);

    this.docs.push({
      docId,
      suggestion,
      repoLower,
      nameLower,
      compactName,
      tokens,
      trigramCount: trigrams.length,
    });

    this.exactRepoMap.set(repoLower, docId);

    const nameBucket = this.exactNameMap.get(nameLower);
    if (nameBucket) nameBucket.push(docId);
    else this.exactNameMap.set(nameLower, [docId]);

    if (compactName) {
      const compactBucket = this.compactNameMap.get(compactName);
      if (compactBucket) compactBucket.push(docId);
      else this.compactNameMap.set(compactName, [docId]);
    }

    // Index into Prefix Trie: full repo, modelName, compactName, and individual stem tokens
    const prefixesToIndex = new Set<string>([
      repoLower,
      nameLower,
      compactName,
      ...tokens,
    ]);
    for (const key of prefixesToIndex) {
      if (key.length >= 2) {
        this.insertTrie(key, docId);
      }
    }

    // Index into Inverted Trigram Posting Lists
    for (const tri of trigrams) {
      const list = this.trigramPostings.get(tri);
      if (list) {
        list.push(docId);
      } else {
        this.trigramPostings.set(tri, [docId]);
      }
    }
  }

  public upsertMany(items: readonly ModelSearchSuggestion[]): void {
    for (const item of items) {
      this.upsert(item);
    }
  }

  /**
   * O(1) hash lookup for an exact `modelName` (case-insensitive) when `org/` was omitted.
   */
  public findExactModelName(modelName: string): readonly ModelSearchSuggestion[] {
    const lower = modelName.trim().toLowerCase();
    const ids = this.exactNameMap.get(lower);
    if (!ids || ids.length === 0) return [];
    return ids.map((id) => this.docs[id]!.suggestion);
  }

  /**
   * Sub-millisecond DSA search combining O(|P|) Trie prefix lookup,
   * Inverted Trigram overlap accumulation, Bounded Damerau–Levenshtein DP,
   * and O(C log K) Min-Heap Top-K selection.
   */
  public search(
    rawQuery: string,
    limit: number = 6
  ): ReadonlyArray<{ suggestion: ModelSearchSuggestion; score: number }> {
    const qTrim = rawQuery.trim().toLowerCase();
    if (qTrim.length < 2 || this.docs.length === 0) return [];

    const qModelOnly = qTrim.includes("/") ? qTrim.split("/")[1]! : qTrim;
    const qCompact = compactAlnum(qModelOnly || qTrim);
    const qTokens = (qModelOnly || qTrim)
      .split(/[-_./\s]+/)
      .filter((t) => t.length >= 2);

    const nDocs = this.docs.length;
    const candidateMask = new Uint8Array(nDocs);
    const candidateIds: number[] = [];
    const markCandidate = (id: number) => {
      if (candidateMask[id] === 0) {
        candidateMask[id] = 1;
        candidateIds.push(id);
      }
    };

    // 1. O(1) Exact Hash Map hits
    const exactId = this.exactRepoMap.get(qTrim);
    if (exactId !== undefined) markCandidate(exactId);

    const exactNameIds = this.exactNameMap.get(qModelOnly);
    if (exactNameIds) {
      for (const id of exactNameIds) markCandidate(id);
    }

    const compactIds = this.compactNameMap.get(qCompact);
    if (compactIds) {
      for (const id of compactIds) markCandidate(id);
    }

    // 2. O(|P|) Prefix Trie traversal on full query, model part, compact form, and tokens
    for (const prefix of [qTrim, qModelOnly, qCompact, ...qTokens]) {
      if (prefix.length >= 2) {
        for (const id of this.lookupTrie(prefix)) {
          markCandidate(id);
        }
      }
    }

    // 3. Inverted Trigram Posting-List Overlap in a flat Uint16Array(N)
    const queryTrigrams = extractTrigrams(qTrim);
    const trigramHits = new Uint16Array(nDocs);
    for (const tri of queryTrigrams) {
      const posting = this.trigramPostings.get(tri);
      if (!posting) continue;
      for (let i = 0; i < posting.length; i++) {
        const docId = posting[i]!;
        trigramHits[docId] = trigramHits[docId]! + 1;
        markCandidate(docId);
      }
    }

    if (candidateIds.length === 0) return [];

    // 4. Score shortlisted candidates + Bounded Damerau–Levenshtein & Top-K Min-Heap
    const heap = new TopKMinHeap<{
      suggestion: ModelSearchSuggestion;
      score: number;
    }>(limit);

    for (let i = 0; i < candidateIds.length; i++) {
      const id = candidateIds[i]!;
      const doc = this.docs[id]!;
      let score = 0;

      if (doc.repoLower === qTrim) {
        score += 130;
      } else if (doc.nameLower === qModelOnly) {
        score += 105;
      } else if (qCompact.length >= 3 && doc.compactName === qCompact) {
        score += 90;
      } else if (
        doc.nameLower.startsWith(qModelOnly) ||
        doc.repoLower.startsWith(qTrim)
      ) {
        score += 62;
      } else if (
        qCompact.length >= 3 &&
        doc.compactName.startsWith(qCompact)
      ) {
        score += 54;
      } else if (
        doc.nameLower.includes(qModelOnly) ||
        doc.repoLower.includes(qTrim)
      ) {
        score += 42;
      }

      // Sørensen–Dice trigram similarity from pre-accumulated posting counts
      const sharedTri = trigramHits[id]!;
      const diceTri =
        queryTrigrams.length + doc.trigramCount > 0
          ? (2 * sharedTri) / (queryTrigrams.length + doc.trigramCount)
          : 0;
      score += diceTri * 45;

      // Bounded Damerau–Levenshtein on stem tokens (catches "mistrl" -> "mistral", "llma" -> "llama")
      if (qTokens.length > 0) {
        let matchedTokens = 0;
        for (const qTok of qTokens) {
          let bestTokMatch = 0;
          for (const dTok of doc.tokens) {
            if (dTok === qTok || dTok.startsWith(qTok)) {
              bestTokMatch = 1;
              break;
            }
            if (qTok.length >= 4 && Math.abs(dTok.length - qTok.length) <= 2) {
              const dist = damerauLevenshteinBounded(qTok, dTok, 2);
              if (dist === 1) bestTokMatch = Math.max(bestTokMatch, 0.85);
              else if (dist === 2) bestTokMatch = Math.max(bestTokMatch, 0.6);
            }
          }
          matchedTokens += bestTokMatch;
        }
        score += (matchedTokens / qTokens.length) * 28;
      }

      // Whole model-name bounded edit distance when lengths are close
      if (
        qCompact.length >= 4 &&
        Math.abs(doc.compactName.length - qCompact.length) <= 3
      ) {
        const nameDist = damerauLevenshteinBounded(
          qCompact,
          doc.compactName,
          3
        );
        if (nameDist <= 3) {
          score += (4 - nameDist) * 8;
        }
      }

      // Require genuine lexical overlap before adding trust/popularity tie-breakers
      // (prevents a single boundary trigram like "$$b" + high downloads from becoming a false match)
      const lexicalScore = score;
      if (lexicalScore < 18) {
        continue;
      }

      if (doc.suggestion.isVerifiedOrg) score += 14;
      score += Math.min(
        14,
        Math.log10(Math.max(1, doc.suggestion.downloads30d)) * 2.2
      );

      if (score >= 34) {
        heap.push(score, doc.suggestion.downloads30d, {
          suggestion: doc.suggestion,
          score,
        });
      }
    }

    return heap.toSortedDesc();
  }

  private insertTrie(word: string, docId: number): void {
    let node = this.trieRoot;
    // Bound prefix depth to 32 chars so pathological inputs remain O(1) bounded
    const maxLen = Math.min(word.length, 32);
    for (let i = 0; i < maxLen; i++) {
      const code = word.charCodeAt(i);
      let next = node.children.get(code);
      if (!next) {
        next = createTrieNode();
        node.children.set(code, next);
      }
      node = next;
      if (
        node.docIds.length < MAX_TRIE_NODE_DOCS &&
        node.docIds[node.docIds.length - 1] !== docId
      ) {
        node.docIds.push(docId);
      }
    }
  }

  private lookupTrie(prefix: string): readonly number[] {
    let node: TrieNode | undefined = this.trieRoot;
    const maxLen = Math.min(prefix.length, 32);
    for (let i = 0; i < maxLen; i++) {
      node = node.children.get(prefix.charCodeAt(i));
      if (!node) return [];
    }
    return node.docIds;
  }
}

const BOOTSTRAP_POPULAR_REPOS: ReadonlyArray<{
  readonly repoId: string;
  readonly taskLabel: string;
  readonly parameterDisplay: string;
  readonly downloads30d: number;
}> = [
  {
    repoId: "microsoft/bitnet-b1.58-2B-4T",
    taskLabel: "Text Generation (1.58-bit)",
    parameterDisplay: "2.4B",
    downloads30d: 185_000,
  },
  {
    repoId: "meta-llama/Llama-3.2-1B-Instruct",
    taskLabel: "Text Generation",
    parameterDisplay: "1.2B",
    downloads30d: 2_100_000,
  },
  {
    repoId: "HuggingFaceTB/SmolLM2-1.7B-Instruct",
    taskLabel: "Text Generation",
    parameterDisplay: "1.7B",
    downloads30d: 850_000,
  },
  {
    repoId: "deepseek-ai/DeepSeek-R1",
    taskLabel: "Reasoning LLM",
    parameterDisplay: "671B",
    downloads30d: 3_500_000,
  },
  {
    repoId: "deepseek-ai/DeepSeek-R1-Distill-Llama-8B",
    taskLabel: "Reasoning LLM",
    parameterDisplay: "8B",
    downloads30d: 1_900_000,
  },
  {
    repoId: "google/gemma-3-4b-it",
    taskLabel: "Multimodal LLM",
    parameterDisplay: "4B",
    downloads30d: 1_200_000,
  },
  {
    repoId: "google/gemma-3-12b-it",
    taskLabel: "Multimodal LLM",
    parameterDisplay: "12B",
    downloads30d: 1_100_000,
  },
  {
    repoId: "google/gemma-3-27b-it",
    taskLabel: "Multimodal LLM",
    parameterDisplay: "27B",
    downloads30d: 1_400_000,
  },
  {
    repoId: "Qwen/Qwen2.5-0.5B-Instruct",
    taskLabel: "Text Generation",
    parameterDisplay: "0.5B",
    downloads30d: 2_400_000,
  },
  {
    repoId: "Qwen/QwQ-32B",
    taskLabel: "Reasoning LLM",
    parameterDisplay: "32B",
    downloads30d: 1_600_000,
  },
  {
    repoId: "hexgrad/Kokoro-82M",
    taskLabel: "Text-to-Speech",
    parameterDisplay: "82M",
    downloads30d: 1_700_000,
  },
];

let sharedIndex: ModelDsaIndex | null = null;

/**
 * Returns the process/browser singleton DSA index pre-seeded with verified
 * catalog models. Runs in <1ms and makes 0 network calls.
 */
export function getSharedModelDsaIndex(): ModelDsaIndex {
  if (sharedIndex) return sharedIndex;

  const idx = new ModelDsaIndex();

  for (const item of BOOTSTRAP_POPULAR_REPOS) {
    const [author = "org", modelName = item.repoId] = item.repoId.split("/");
    idx.upsert({
      repoId: item.repoId,
      author,
      modelName,
      taskLabel: item.taskLabel,
      parameterDisplay: item.parameterDisplay,
      downloads30d: item.downloads30d,
      likes: 1000,
      isVerifiedOrg: true,
    });
  }

  for (const item of CURATED_INDEXABLE_MODELS) {
    const [author = "org", modelName = item.repoId] = item.repoId.split("/");
    idx.upsert({
      repoId: item.repoId,
      author,
      modelName,
      taskLabel: item.category,
      parameterDisplay: "Verified",
      downloads30d: 500_000,
      likes: 1000,
      isVerifiedOrg: true,
    });
  }

  for (const group of Object.values(VERIFIED_ADVISOR_CATALOG)) {
    for (const item of group) {
      const [author = "org", modelName = item.repoId] = item.repoId.split("/");
      idx.upsert({
        repoId: item.repoId,
        author,
        modelName,
        taskLabel: item.task,
        parameterDisplay: "Verified",
        downloads30d: 400_000,
        likes: 800,
        isVerifiedOrg: true,
      });
    }
  }

  sharedIndex = idx;
  return idx;
}
