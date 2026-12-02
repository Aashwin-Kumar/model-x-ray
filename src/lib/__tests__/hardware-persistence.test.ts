import { afterEach, describe, expect, it, vi } from "vitest";
import { extractSlugFromPastedText } from "@/components/SearchBar";
import {
  applyHardwareToUrlSearchParams,
  HARDWARE_PROFILE_STORAGE_KEY,
  loadHardwareProfile,
  parseHardwareFromSearchParams,
  resolveInitialHardwareInput,
  saveHardwareProfile,
  stripModelSpecificFields,
} from "@/lib/hardware-persistence";

function mockWindowStorage() {
  const store = new Map<string, string>();
  const mockLocalStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, value);
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
    clear: () => {
      store.clear();
    },
  };
  vi.stubGlobal("window", {
    localStorage: mockLocalStorage,
  });
  return store;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("extractSlugFromPastedText", () => {
  it("strips /tree/main from a pasted Hugging Face URL", () => {
    expect(
      extractSlugFromPastedText(
        "https://huggingface.co/ibm-granite/granite-embedding-748m-vision-r2/tree/main"
      )
    ).toBe("ibm-granite/granite-embedding-748m-vision-r2");
  });

  it("strips /blob/..., query params, fragments, and trailing slashes", () => {
    expect(
      extractSlugFromPastedText(
        "https://huggingface.co/mistralai/Mistral-7B-Instruct-v0.3/blob/main/config.json?download=true#L1"
      )
    ).toBe("mistralai/Mistral-7B-Instruct-v0.3");

    expect(
      extractSlugFromPastedText("https://hf.co/Qwen/Qwen3.5-0.8B/?tab=files")
    ).toBe("Qwen/Qwen3.5-0.8B");
  });

  it("returns null for plain slugs or non-Hugging Face text", () => {
    expect(extractSlugFromPastedText("mistralai/Mistral-7B-Instruct-v0.3")).toBeNull();
    expect(extractSlugFromPastedText("https://github.com/org/repo")).toBeNull();
  });
});

describe("hardware-persistence", () => {
  it("round-trips hardware specs through URL query params", () => {
    const params = new URLSearchParams();
    applyHardwareToUrlSearchParams(params, {
      platformId: "apple-silicon",
      devicePresetId: "apple-m-pro",
      installedMemoryGiB: 36,
      backend: "mlx",
      contextTokens: 16384,
      variantId: "q4-k-m",
      unlockWiredLimit: true,
    });

    expect(params.get("arch")).toBe("apple-silicon");
    expect(params.get("tier")).toBe("apple-m-pro");
    expect(params.get("ram")).toBe("36");
    expect(params.get("backend")).toBe("mlx");
    expect(params.get("ctx")).toBe("16384");
    expect(params.get("quant")).toBe("q4-k-m");
    expect(params.get("wired")).toBe("1");

    const parsed = parseHardwareFromSearchParams(params);
    expect(parsed).not.toBeNull();
    expect(parsed?.platformId).toBe("apple-silicon");
    expect(parsed?.devicePresetId).toBe("apple-m-pro");
    expect(parsed?.installedMemoryGiB).toBe(36);
    expect(parsed?.backend).toBe("mlx");
    expect(parsed?.contextTokens).toBe(16384);
    expect(parsed?.variantId).toBe("q4-k-m");
    expect(parsed?.unlockWiredLimit).toBe(true);
  });

  it("saves to localStorage without model-specific variantId", () => {
    const store = mockWindowStorage();
    saveHardwareProfile({
      platformId: "gaming-gpu",
      devicePresetId: "gpu-rtx-4070-12",
      installedMemoryGiB: 12,
      pcSystemRamGiB: 32,
      backend: "ollama",
      contextTokens: 8192,
      variantId: "model-specific-quant",
    });

    expect(store.has(HARDWARE_PROFILE_STORAGE_KEY)).toBe(true);
    const loaded = loadHardwareProfile();
    expect(loaded).not.toBeNull();
    expect(loaded?.platformId).toBe("gaming-gpu");
    expect(loaded?.devicePresetId).toBe("gpu-rtx-4070-12");
    expect(loaded?.installedMemoryGiB).toBe(12);
    expect(loaded?.pcSystemRamGiB).toBe(32);
    expect(loaded?.backend).toBe("ollama");
    expect(loaded?.contextTokens).toBe(8192);
    expect(loaded?.variantId).toBeUndefined();
  });

  it("enforces priority order: URL query params > localStorage > null", () => {
    mockWindowStorage();

    // 1. Neither URL nor localStorage -> null
    expect(resolveInitialHardwareInput(new URLSearchParams())).toBeNull();

    // 2. localStorage present, no URL params -> localStorage wins
    saveHardwareProfile({
      platformId: "apple-silicon",
      devicePresetId: "apple-m-base",
      installedMemoryGiB: 16,
      backend: "mlx",
      contextTokens: 4096,
    });
    const fromStorage = resolveInitialHardwareInput(new URLSearchParams());
    expect(fromStorage?.devicePresetId).toBe("apple-m-base");
    expect(fromStorage?.installedMemoryGiB).toBe(16);

    // 3. Both URL params and localStorage present -> URL params override localStorage
    const urlParams = new URLSearchParams(
      "model=mistralai/Mistral-7B-Instruct-v0.3&arch=gaming-gpu&tier=gpu-rtx-4090-24&ram=24&backend=vllm&ctx=32768"
    );
    const fromUrl = resolveInitialHardwareInput(urlParams);
    expect(fromUrl?.platformId).toBe("gaming-gpu");
    expect(fromUrl?.devicePresetId).toBe("gpu-rtx-4090-24");
    expect(fromUrl?.installedMemoryGiB).toBe(24);
    expect(fromUrl?.backend).toBe("vllm");
    expect(fromUrl?.contextTokens).toBe(32768);
  });

  it("strips model-specific variantId cleanly on model switch", () => {
    const stripped = stripModelSpecificFields({
      platformId: "standard-pc",
      devicePresetId: "cpu-intel-core",
      installedMemoryGiB: 32,
      backend: "llama.cpp",
      contextTokens: 8192,
      variantId: "q4_k_m",
    });
    expect(stripped?.variantId).toBeUndefined();
    expect(stripped?.installedMemoryGiB).toBe(32);
  });
});
