interface CacheEntry<T> {
  readonly expiresAt: number;
  readonly value: T;
}

interface CacheBucket<T> {
  readonly entries: Map<string, CacheEntry<T>>;
  readonly inFlight: Map<string, Promise<T>>;
}

const GLOBAL_CACHE_KEY = "__modelXRayServerCaches";

function getRootRegistry(): Map<string, CacheBucket<unknown>> {
  const host = globalThis as Record<string, unknown>;
  let registry = host[GLOBAL_CACHE_KEY] as Map<string, CacheBucket<unknown>> | undefined;
  if (!registry) {
    registry = new Map<string, CacheBucket<unknown>>();
    host[GLOBAL_CACHE_KEY] = registry;
  }
  return registry;
}

/**
 * Process-wide TTL + in-flight coalescing cache stored on `globalThis` so Next.js
 * route handlers (/api/analyze, /api/understanding, /api/discover, /api/alternatives)
 * and dev reloads share cached Hugging Face & AI responses without duplicate fetches.
 */
export class SharedTtlCache<T> {
  private readonly namespace: string;
  private readonly maxEntries: number;

  constructor(namespace: string, maxEntries: number = 150) {
    this.namespace = namespace;
    this.maxEntries = maxEntries;
  }

  private bucket(): CacheBucket<T> {
    const registry = getRootRegistry();
    let bucket = registry.get(this.namespace) as CacheBucket<T> | undefined;
    if (!bucket) {
      bucket = {
        entries: new Map<string, CacheEntry<T>>(),
        inFlight: new Map<string, Promise<T>>(),
      };
      registry.set(this.namespace, bucket as CacheBucket<unknown>);
    }
    return bucket;
  }

  get(key: string): T | undefined {
    const { entries } = this.bucket();
    const hit = entries.get(key);
    if (!hit) return undefined;
    if (hit.expiresAt <= Date.now()) {
      entries.delete(key);
      return undefined;
    }
    // Refresh insertion order for lightweight LRU behavior
    entries.delete(key);
    entries.set(key, hit);
    return hit.value;
  }

  set(key: string, value: T, ttlMs: number): void {
    const { entries } = this.bucket();
    if (entries.has(key)) {
      entries.delete(key);
    }
    while (entries.size >= this.maxEntries) {
      const oldestKey = entries.keys().next().value;
      if (oldestKey === undefined) break;
      entries.delete(oldestKey);
    }
    entries.set(key, {
      expiresAt: Date.now() + ttlMs,
      value,
    });
  }

  delete(key: string): void {
    const { entries } = this.bucket();
    entries.delete(key);
  }

  async getOrLoad(
    key: string,
    ttlMs: number,
    loader: () => Promise<T>,
    shouldCache: (value: T) => boolean = () => true
  ): Promise<T> {
    const cached = this.get(key);
    if (cached !== undefined) {
      return cached;
    }

    const { inFlight } = this.bucket();
    const pending = inFlight.get(key);
    if (pending) {
      return pending;
    }

    const promise = loader()
      .then((value) => {
        if (shouldCache(value)) {
          this.set(key, value, ttlMs);
        }
        return value;
      })
      .finally(() => {
        if (inFlight.get(key) === promise) {
          inFlight.delete(key);
        }
      });

    inFlight.set(key, promise);
    return promise;
  }
}

export function clearAllServerCaches(): void {
  getRootRegistry().clear();
}
