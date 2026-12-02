import { afterEach, describe, expect, it, vi } from "vitest";
import { scoreCompareCandidate } from "@/lib/analyzer/compare-suggestions";
import {
  addToShortlist,
  buildComparePath,
  clearShortlist,
  estimateQuickHardwareBudget,
  formatShortlistAsMarkdown,
  getShortlist,
  invalidateShortlistCache,
  isShortlisted,
  MAX_SHORTLIST_ITEMS,
  parseCompareModelsParam,
  toggleShortlist,
  type ShortlistEntry,
} from "@/lib/shortlist-store";

function mockBrowserWindow() {
  const store = new Map<string, string>();
  const mockWindow = {
    localStorage: {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    },
    dispatchEvent: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  vi.stubGlobal("window", mockWindow);
  vi.stubGlobal(
    "CustomEvent",
    class MockCustomEvent {
      type: string;
      constructor(type: string) {
        this.type = type;
      }
    }
  );
  invalidateShortlistCache();
  return store;
}

function makeEntry(repoId: string): ShortlistEntry {
  const [author = "org", modelName = repoId] = repoId.split("/");
  return {
    repoId,
    modelName,
    author,
    taskLabel: "Text Generation (LLM)",
    parameterDisplay: "7B",
    parameterBillions: 7,
    nativePrecision: "BF16 (16-bit)",
    fp16Gb: 14.5,
    int4Gb: 4.5,
    maxContextTokens: 32768,
    licenseName: "Apache 2.0",
    licenseStatus: "allowed",
    gated: false,
    originBadge: "FR · France",
    addedAt: Date.now(),
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  invalidateShortlistCache();
});

describe("shortlist-store", () => {
  it("enforces O(1) case-insensitive deduplication and MAX_SHORTLIST_ITEMS bound", () => {
    mockBrowserWindow();

    for (let i = 1; i <= MAX_SHORTLIST_ITEMS; i++) {
      const res = addToShortlist(makeEntry(`org/model-${i}`));
      expect(res.added).toBe(true);
    }

    // Duplicate (case-insensitive)
    expect(isShortlisted("ORG/MODEL-1")).toBe(true);
    const dup = addToShortlist(makeEntry("ORG/MODEL-1"));
    expect(dup.added).toBe(false);
    expect(dup.reason).toBe("exists");

    // 5th item rejected because bounded at 4
    const overflow = addToShortlist(makeEntry("org/model-5"));
    expect(overflow.added).toBe(false);
    expect(overflow.reason).toBe("full");
    expect(getShortlist()).toHaveLength(MAX_SHORTLIST_ITEMS);

    // Toggle removes existing item and frees slot
    const toggled = toggleShortlist(makeEntry("org/model-2"));
    expect(toggled.active).toBe(false);
    expect(isShortlisted("org/model-2")).toBe(false);
    expect(getShortlist()).toHaveLength(MAX_SHORTLIST_ITEMS - 1);

    clearShortlist();
    expect(getShortlist()).toHaveLength(0);
  });

  it("round-trips shareable /compare URLs with deduplication and hardware specs", () => {
    const path = buildComparePath(
      [
        "mistralai/Mistral-7B-Instruct-v0.3",
        "MISTRALAI/Mistral-7B-Instruct-v0.3",
        "Qwen/Qwen2.5-7B-Instruct",
      ],
      {
        platformId: "apple-silicon",
        devicePresetId: "apple-m-pro",
        installedMemoryGiB: 36,
        backend: "mlx",
        contextTokens: 16384,
        kvPrecision: "q8",
      }
    );

    expect(path.startsWith("/compare?")).toBe(true);
    const params = new URLSearchParams(path.split("?")[1]);
    expect(parseCompareModelsParam(params)).toEqual([
      "mistralai/Mistral-7B-Instruct-v0.3",
      "Qwen/Qwen2.5-7B-Instruct",
    ]);
    expect(params.get("arch")).toBe("apple-silicon");
    expect(params.get("ram")).toBe("36");
    expect(params.get("kv")).toBe("q8");
  });

  it("generates a clean GFM Markdown comparison table", () => {
    const md = formatShortlistAsMarkdown(
      [
        {
          repoId: "mistralai/Mistral-7B-Instruct-v0.3",
          modelName: "Mistral-7B-Instruct-v0.3",
          parameterDisplay: "7.2B",
          nativePrecision: "BF16",
          fp16Gb: 15.2,
          int4Gb: 4.9,
          maxContextTokens: 32768,
          licenseName: "Apache 2.0",
          gated: false,
          originBadge: "FR · France",
          capabilities: ["Tool Calling"],
          compatibility: null,
        },
        {
          repoId: "Qwen/Qwen2.5-7B-Instruct",
          modelName: "Qwen2.5-7B-Instruct",
          parameterDisplay: "7.6B",
          nativePrecision: "BF16",
          fp16Gb: 15.8,
          int4Gb: 5.1,
          maxContextTokens: 131072,
          licenseName: "Apache 2.0",
          gated: false,
          originBadge: "CN · China",
          capabilities: ["Tool Calling", "System Prompt"],
          compatibility: null,
        },
      ],
      "Apple M3 Pro (36 GiB)",
      "https://modelxray.com/compare?models=a,b"
    );

    expect(md).toContain("| Metric | **mistralai/Mistral-7B-Instruct-v0.3** | **Qwen/Qwen2.5-7B-Instruct** |");
    expect(md).toContain("| Publisher Region | FR · France | CN · China |");
    expect(md).toContain("**Interactive Comparison:** https://modelxray.com/compare?models=a,b");
  });

  it("computes O(1) quick hardware budgets accurately for desktop vs headless", () => {
    const desktop = estimateQuickHardwareBudget({
      platformId: "standard-pc",
      devicePresetId: "cpu-intel-core",
      installedMemoryGiB: 16,
      reserveMode: "desktop",
    });
    const headless = estimateQuickHardwareBudget({
      platformId: "standard-pc",
      devicePresetId: "cpu-intel-core",
      installedMemoryGiB: 16,
      reserveMode: "headless",
    });

    expect(desktop.usableGiB).toBe(11.5);
    expect(headless.usableGiB).toBeGreaterThan(desktop.usableGiB);
  });

  it("scores direct peers with hardware fit and cross-publisher diversity higher than mismatched or unverified candidates", () => {
    const baseAnchor = {
      anchorAuthor: "Qwen",
      anchorParamsB: 7.6,
      anchorIsInstruct: true,
      anchorSpecs: new Set(["coding"]),
      anchorLicenseStatus: "allowed" as const,
      usableMemoryGiB: 11.5,
    };

    const peer = scoreCompareCandidate({
      ...baseAnchor,
      candRepoId: "mistralai/Mistral-7B-Instruct-v0.3",
      candAuthor: "mistralai",
      candParamsB: 7.2,
      candIsInstruct: true,
      candSpecs: ["coding"],
      candRequiredGb: 4.9,
      candLicenseStatus: "allowed",
      candGated: false,
      candHosted: true,
      candDownloads: 500_000,
      candLikes: 4000,
    });

    const mismatched70B = scoreCompareCandidate({
      ...baseAnchor,
      candRepoId: "Qwen/Qwen2.5-72B",
      candAuthor: "Qwen",
      candParamsB: 72,
      candIsInstruct: false,
      candSpecs: [],
      candRequiredGb: 44,
      candLicenseStatus: "allowed",
      candGated: false,
      candHosted: false,
      candDownloads: 500_000,
      candLikes: 4000,
    });

    expect(peer.matchAngle).toBe("Direct peer");
    expect(peer.fitsUserHardware).toBe(true);
    expect(mismatched70B.fitsUserHardware).toBe(false);
    expect(peer.score).toBeGreaterThan(mismatched70B.score + 30);
  });
});
