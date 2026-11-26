import { afterEach, describe, expect, it, vi } from "vitest";
import { clearAllServerCaches, SharedTtlCache } from "../server-cache";

describe("SharedTtlCache", () => {
  afterEach(() => {
    clearAllServerCaches();
    vi.useRealTimers();
  });

  it("coalesces concurrent in-flight requests and caches resolved values across globalThis", async () => {
    const cacheA = new SharedTtlCache<string>("test-bucket", 10);
    const cacheB = new SharedTtlCache<string>("test-bucket", 10);

    let calls = 0;
    const loader = async () => {
      calls += 1;
      await new Promise((r) => setTimeout(r, 15));
      return "hf-data-ok";
    };

    const [r1, r2] = await Promise.all([
      cacheA.getOrLoad("qwen/qwen3.5-4b", 60_000, loader),
      cacheB.getOrLoad("qwen/qwen3.5-4b", 60_000, loader),
    ]);

    expect(r1).toBe("hf-data-ok");
    expect(r2).toBe("hf-data-ok");
    expect(calls).toBe(1);

    const r3 = await cacheB.getOrLoad("qwen/qwen3.5-4b", 60_000, loader);
    expect(r3).toBe("hf-data-ok");
    expect(calls).toBe(1);
  });

  it("skips caching when shouldCache returns false and expires entries after TTL", async () => {
    vi.useFakeTimers();
    const cache = new SharedTtlCache<number>("ttl-bucket", 2);

    let calls = 0;
    await cache.getOrLoad(
      "skip-me",
      5_000,
      async () => {
        calls += 1;
        return 0;
      },
      (v) => v > 0
    );
    await cache.getOrLoad(
      "skip-me",
      5_000,
      async () => {
        calls += 1;
        return 0;
      },
      (v) => v > 0
    );
    expect(calls).toBe(2);

    cache.set("k1", 10, 1_000);
    expect(cache.get("k1")).toBe(10);

    vi.advanceTimersByTime(1_001);
    expect(cache.get("k1")).toBeUndefined();
  });
});
