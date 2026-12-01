import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchHfModelBundle, fetchHfModelList } from "../hf-client";
import { clearAllServerCaches } from "../server-cache";

describe("hf-client token propagation & resilience", () => {
  const originalHfToken = process.env.HF_TOKEN;
  const originalHfApiKey = process.env.HUGGINGFACE_API_KEY;

  beforeEach(() => {
    clearAllServerCaches();
    delete process.env.HF_TOKEN;
    delete process.env.HUGGINGFACE_API_KEY;
  });

  afterEach(() => {
    clearAllServerCaches();
    vi.restoreAllMocks();
    if (originalHfToken !== undefined) {
      process.env.HF_TOKEN = originalHfToken;
    } else {
      delete process.env.HF_TOKEN;
    }
    if (originalHfApiKey !== undefined) {
      process.env.HUGGINGFACE_API_KEY = originalHfApiKey;
    } else {
      delete process.env.HUGGINGFACE_API_KEY;
    }
  });

  it("attaches trimmed Authorization Bearer header when HF_TOKEN is set", async () => {
    process.env.HF_TOKEN = "  hf_test_secret_token  \n";

    const seenHeaders: Array<Record<string, string>> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      seenHeaders.push((init?.headers ?? {}) as Record<string, string>);
      return new Response(
        JSON.stringify([
          {
            id: "Qwen/Qwen3.5-0.8B",
            author: "Qwen",
            downloads: 1200,
            likes: 45,
          },
        ]),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    const models = await fetchHfModelList({ sort: "trendingScore", limit: 5 });
    expect(models).toHaveLength(1);
    expect(seenHeaders[0]?.Authorization).toBe("Bearer hf_test_secret_token");
  });

  it("falls back to anonymous fetch when HF_TOKEN returns 401 so public models still load", async () => {
    process.env.HF_TOKEN = "hf_expired_token";

    const seenAuthHeaders: Array<string | undefined> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_input, init) => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      seenAuthHeaders.push(headers.Authorization);

      if (headers.Authorization) {
        return new Response("Unauthorized", { status: 401 });
      }

      return new Response(
        JSON.stringify({
          id: "Qwen/Qwen3.5-0.8B",
          author: "Qwen",
          siblings: [{ rfilename: "model.safetensors" }],
          tags: [],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    const bundle = await fetchHfModelBundle("Qwen/Qwen3.5-0.8B");
    expect(bundle.metadata.id).toBe("Qwen/Qwen3.5-0.8B");
    expect(seenAuthHeaders).toEqual(["Bearer hf_expired_token", undefined]);
  });

  it("retries once on HTTP 429 rate-limit and succeeds", async () => {
    process.env.HF_TOKEN = "hf_valid_token";

    let attempt = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      attempt += 1;
      if (attempt === 1) {
        return new Response("Too Many Requests", {
          status: 429,
          headers: { "Retry-After": "0.05" },
        });
      }
      return new Response(
        JSON.stringify({
          id: "mistralai/Mistral-7B-Instruct-v0.3",
          author: "mistralai",
          siblings: [{ rfilename: "model.safetensors" }],
          tags: [],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    });

    const bundle = await fetchHfModelBundle("mistralai/Mistral-7B-Instruct-v0.3");
    expect(bundle.metadata.id).toBe("mistralai/Mistral-7B-Instruct-v0.3");
    expect(attempt).toBe(2);
  });
});
