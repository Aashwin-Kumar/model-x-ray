import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as hfClient from "@/lib/analyzer/hf-client";
import {
  _resetModelSearchStateForTests,
  computeStringSimilarity,
  resolveMissingOrNotFoundModel,
  searchModelSuggestions,
} from "@/lib/analyzer/model-search";
import { normalizeModelInput } from "@/lib/analyzer/normalize";
import {
  CircularRateLimiter,
  damerauLevenshteinBounded,
  LruTtlCache,
  TopKMinHeap,
} from "@/lib/search-index";

beforeEach(() => {
  _resetModelSearchStateForTests();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("DSA Primitives & Zero-HF-Burn Model Search", () => {
  it("1. Bounded Damerau-Levenshtein handles transpositions and Ukkonen early cutoff", () => {
    // Exact match
    expect(damerauLevenshteinBounded("mistral", "mistral", 2)).toBe(0);
    // Adjacent transposition ("ma" <-> "am") costs 1 edit, not 2
    expect(damerauLevenshteinBounded("laam", "lama", 2)).toBe(1);
    expect(damerauLevenshteinBounded("mistrla", "mistral", 2)).toBe(1);
    // Single deletion ("llma" -> "llama")
    expect(damerauLevenshteinBounded("llma", "llama", 2)).toBe(1);
    // Early O(1) length-diff cutoff returns maxDist + 1
    expect(damerauLevenshteinBounded("phi", "deepseek-coder", 2)).toBe(3);
  });

  it("2. TopKMinHeap extracts exact top-K in O(C log K) with tie-breakers", () => {
    const heap = new TopKMinHeap<string>(3);
    heap.push(40, 100, "low");
    heap.push(95, 500, "top-1");
    heap.push(80, 200, "top-3");
    heap.push(80, 900, "top-2-tiebreak");
    heap.push(12, 50, "tiny");

    expect(heap.toSortedDesc()).toEqual(["top-1", "top-2-tiebreak", "top-3"]);
  });

  it("3. CircularRateLimiter (Float64Array ring buffer) & LruTtlCache enforce O(1) bounds", () => {
    const limiter = new CircularRateLimiter(3, 60_000);
    expect(limiter.tryAcquire(1_000)).toBe(true);
    expect(limiter.tryAcquire(2_000)).toBe(true);
    expect(limiter.tryAcquire(3_000)).toBe(true);
    // 4th within 60s window rejected
    expect(limiter.tryAcquire(4_000)).toBe(false);
    // After window advances past first timestamp (1_000 + 60_000 = 61_000), slot opens
    expect(limiter.tryAcquire(61_001)).toBe(true);

    const lru = new LruTtlCache<string, number>(2);
    lru.set("a", 1, 10_000, 0);
    lru.set("b", 2, 10_000, 0);
    // Promote "a" to MRU so "b" becomes LRU
    expect(lru.get("a", 100)).toBe(1);
    lru.set("c", 3, 10_000, 200);
    expect(lru.get("b", 300)).toBeUndefined();
    expect(lru.get("a", 300)).toBe(1);
    expect(lru.get("c", 300)).toBe(3);
  });

  it("4. strips copy-pasted CLI commands and Ollama quant tags cleanly", () => {
    expect(
      normalizeModelInput(
        "huggingface-cli download microsoft/phi-4 --local-dir ./models/phi-4"
      )
    ).toBe("microsoft/phi-4");

    expect(
      normalizeModelInput(
        "ollama run hf.co/bartowski/Llama-3.2-3B-Instruct-GGUF:Q4_K_M"
      )
    ).toBe("bartowski/Llama-3.2-3B-Instruct-GGUF");

    expect(
      normalizeModelInput(
        "vllm serve Qwen/Qwen2.5-7B-Instruct --max-model-len 8192"
      )
    ).toBe("Qwen/Qwen2.5-7B-Instruct");
  });

  it("5. ZERO HF API hits during live typeahead AND O(1) resolution of bitnet-b1.58-2B-4T", async () => {
    const hfSpy = vi.spyOn(hfClient, "fetchHfModelList");

    // Live typeahead (`allowHfNetwork` defaults to false) -> MUST make 0 HF API calls
    const typed = await searchModelSuggestions("bitnet", 5);
    expect(hfSpy).not.toHaveBeenCalled();
    expect(typed[0]?.repoId).toBe("microsoft/bitnet-b1.58-2B-4T");

    // Omitted `org/` on known model -> resolved in O(1) via DSA Hash Map with 0 HF API calls
    const resolved = await resolveMissingOrNotFoundModel("bitnet-b1.58-2B-4T", {
      allowHfNetwork: true,
    });
    expect(hfSpy).not.toHaveBeenCalled();
    expect(resolved.resolvedRepoId).toBe("microsoft/bitnet-b1.58-2B-4T");
  });

  it("6. NEVER silently guesses on typos; enforces negative caching & rate limit on unknown queries", async () => {
    const hfSpy = vi.spyOn(hfClient, "fetchHfModelList").mockResolvedValue([]);

    // Typo on BitNet -> resolvedRepoId MUST be null, suggestions include microsoft/bitnet-b1.58-2B-4T
    const typoRes = await resolveMissingOrNotFoundModel("bitnet-1.58-2b", {
      allowHfNetwork: false,
    });
    expect(typoRes.resolvedRepoId).toBeNull();
    expect(typoRes.suggestions.map((s) => s.repoId)).toContain(
      "microsoft/bitnet-b1.58-2B-4T"
    );

    // Stem typo ("mistrl-7b-instruct") matched via Trigrams + Bounded Damerau-Levenshtein with 0 HF calls
    expect(
      computeStringSimilarity("mistrl-7b", "Mistral-7B-Instruct")
    ).toBeGreaterThan(0.35);
    const mistralTypo = await searchModelSuggestions("mistrl-7b-instruct", 4);
    expect(mistralTypo.map((s) => s.repoId)).toContain(
      "mistralai/Mistral-7B-Instruct-v0.3"
    );
    expect(hfSpy).not.toHaveBeenCalled();

    // Scanner paths (`wp-admin`, `.env`) cost 0 HF calls even when allowHfNetwork: true
    await searchModelSuggestions("wp-admin", 4, { allowHfNetwork: true });
    expect(hfSpy).not.toHaveBeenCalled();

    // Uncached unknown query with allowHfNetwork: true makes 1 HF call, and 2nd repeat hits 6h LRU cache (still 1 call total!)
    await searchModelSuggestions("brandnewlab/unknown-99b-xyz", 4, {
      allowHfNetwork: true,
    });
    await searchModelSuggestions("brandnewlab/unknown-99b-xyz", 4, {
      allowHfNetwork: true,
    });
    expect(hfSpy).toHaveBeenCalledTimes(1);
  });
});
