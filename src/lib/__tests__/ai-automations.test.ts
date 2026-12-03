import { describe, expect, it, vi } from "vitest";
import {
  formatHealthcheckMarkdown,
  runAiHealthcheck,
} from "../../../scripts/ai-healthcheck";
import {
  parsePrewarmCliArgs,
  runPrewarmSnapshots,
  selectPrewarmCandidates,
  shouldPersistUnderstanding,
  type PrewarmCandidateRow,
} from "../../../scripts/prewarm-snapshots";
import {
  GEMINI_MODELS,
  HF_ROUTER_MODELS,
  HF_MODEL_TIMEOUT_MS,
  GEMINI_MODEL_TIMEOUT_MS,
} from "../analyzer/ai-config";
import type { ModelUnderstanding } from "../analyzer/types";

function makeUnderstanding(
  generatedBy: ModelUnderstanding["generatedBy"],
  plainSummary = "A strong instruction-tuned model for everyday writing and coding tasks."
): ModelUnderstanding {
  return {
    generatedBy,
    plainSummary,
    taskFit: [],
    whyItsUseful: [],
    whatItDoes: { summary: plainSummary, points: [], sources: [] },
    howItWorks: { summary: "", points: [], sources: [] },
    whatYouCanBuild: { points: [], missingDocumentationNote: null },
    limitations: { points: [], missingDocumentationNote: null },
    unverifiedOrMissing: [],
    allSources: [],
  };
}

describe("AI Config SSOT & Automations", () => {
  it("uses active production slugs and bounded timeout budgets in ai-config.ts", () => {
    expect(HF_ROUTER_MODELS).toEqual([
      "google/gemma-4-31B-it:cheapest",
      "openai/gpt-oss-120b:cheapest",
    ]);
    expect(GEMINI_MODELS).toEqual([
      "gemini-3.5-flash-lite",
      "gemini-3.8-flash",
    ]);
    expect(HF_MODEL_TIMEOUT_MS).toBeLessThanOrEqual(6_000);
    expect(GEMINI_MODEL_TIMEOUT_MS).toBeLessThanOrEqual(6_000);
  });

  describe("AI Healthcheck Watchdog", () => {
    it("returns exitCode 0 and PASS Markdown report when all HF Router & Gemini checks return 200 OK with valid JSON", async () => {
      const mockFetch = vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url.includes("router.huggingface.co")) {
          return new Response(
            JSON.stringify({
              choices: [{ message: { content: '{"ok":true}' } }],
            }),
            { status: 200 }
          );
        }
        if (url.includes(":generateContent")) {
          return new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }],
            }),
            { status: 200 }
          );
        }
        // Gemini metadata GET
        return new Response(JSON.stringify({ name: "models/gemini-3.5-flash-lite" }), {
          status: 200,
        });
      }) as unknown as typeof fetch;

      const summary = await runAiHealthcheck({
        hfToken: "hf_test",
        geminiKey: "gem_test",
        fetchImpl: mockFetch,
      });

      expect(summary.allPassed).toBe(true);
      expect(summary.exitCode).toBe(0);
      // 2 HF smoke + 2 Gemini metadata + 2 Gemini smoke = 6 checks
      expect(summary.checks).toHaveLength(6);

      const md = formatHealthcheckMarkdown(summary);
      expect(md).toContain("PASS");
      expect(md).not.toContain("Action Required");
    });

    it("returns exitCode 1 and flags deprecated 404 Gemini slugs in Markdown report", async () => {
      const mockFetch = vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url.includes("router.huggingface.co")) {
          return new Response(
            JSON.stringify({
              choices: [{ message: { content: '{"ok":true}' } }],
            }),
            { status: 200 }
          );
        }
        if (url.includes("gemini-3.8-flash")) {
          return new Response("Not Found", { status: 404, statusText: "Not Found" });
        }
        if (url.includes(":generateContent")) {
          return new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }],
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ name: "models/gemini-3.5-flash-lite" }), {
          status: 200,
        });
      }) as unknown as typeof fetch;

      const summary = await runAiHealthcheck({
        hfToken: "hf_test",
        geminiKey: "gem_test",
        fetchImpl: mockFetch,
      });

      expect(summary.allPassed).toBe(false);
      expect(summary.exitCode).toBe(1);

      const md = formatHealthcheckMarkdown(summary);
      expect(md).toContain("FAIL");
      expect(md).toContain("slug deprecated or removed");
      expect(md).toContain("Action Required");
    });

    it("returns exitCode 1 and reports timeout aborts cleanly", async () => {
      const mockFetch = vi.fn(async () => {
        const err = new Error("The operation was aborted");
        err.name = "AbortError";
        throw err;
      }) as unknown as typeof fetch;

      const summary = await runAiHealthcheck({
        hfToken: "hf_test",
        geminiKey: "gem_test",
        hfTimeoutMs: 100,
        geminiTimeoutMs: 100,
        fetchImpl: mockFetch,
      });

      expect(summary.allPassed).toBe(false);
      expect(summary.exitCode).toBe(1);
      expect(summary.checks.every((c) => !c.ok && c.detail.includes("Timed out"))).toBe(true);
    });
  });

  describe("Supabase Summary Pre-Warmer", () => {
    it("parses CLI flags (--limit, --stale-days, --dry-run) with safe defaults", () => {
      expect(parsePrewarmCliArgs([])).toEqual({
        limit: 25,
        staleDays: 14,
        dryRun: false,
      });
      expect(
        parsePrewarmCliArgs(["--limit=10", "--stale-days=7", "--dry-run"])
      ).toEqual({
        limit: 10,
        staleDays: 7,
        dryRun: true,
      });
    });

    it("selects null payloads and stale rows with changed HF lastModified while skipping fresh or unchanged rows", async () => {
      const nowMs = Date.parse("2026-06-01T00:00:00.000Z");
      const rows: PrewarmCandidateRow[] = [
        // 1. Missing payload -> MUST select
        {
          model_id: "Qwen/Qwen3-14B",
          understanding_payload: null,
          understanding_updated_at: null,
          updated_at: "2026-05-30T00:00:00.000Z",
          hf_last_modified: "2026-05-01T00:00:00.000Z",
        },
        // 2. Stale (>14d) AND HF lastModified changed -> MUST select
        {
          model_id: "openai/gpt-oss-20b",
          understanding_payload: makeUnderstanding("hf-router-ai"),
          understanding_updated_at: "2026-05-01T00:00:00.000Z",
          updated_at: "2026-05-01T00:00:00.000Z",
          hf_last_modified: "2026-04-20T00:00:00.000Z",
        },
        // 3. Stale (>14d) BUT HF lastModified unchanged -> MUST skip
        {
          model_id: "microsoft/phi-4",
          understanding_payload: makeUnderstanding("hf-router-ai"),
          understanding_updated_at: "2026-05-01T00:00:00.000Z",
          updated_at: "2026-05-01T00:00:00.000Z",
          hf_last_modified: "2026-04-10T00:00:00.000Z",
        },
        // 4. Fresh (<14d) -> MUST skip without even calling HF
        {
          model_id: "mistralai/Mistral-7B-Instruct-v0.3",
          understanding_payload: makeUnderstanding("llm-grounded"),
          understanding_updated_at: "2026-05-28T00:00:00.000Z",
          updated_at: "2026-05-28T00:00:00.000Z",
          hf_last_modified: "2026-05-01T00:00:00.000Z",
        },
      ];

      const fetchLive = vi.fn(async (id: string) => {
        if (id === "openai/gpt-oss-20b") return "2026-05-25T00:00:00.000Z"; // changed!
        if (id === "microsoft/phi-4") return "2026-04-10T00:00:00.000Z"; // unchanged
        return null;
      });

      const selection = await selectPrewarmCandidates(rows, {
        limit: 25,
        staleDays: 14,
        nowMs,
        fetchLiveLastModified: fetchLive,
      });

      expect(selection.candidates.map((c) => [c.row.model_id, c.reason])).toEqual([
        ["Qwen/Qwen3-14B", "missing-payload"],
        ["openai/gpt-oss-20b", "stale-and-hf-modified"],
      ]);
      expect(selection.skippedCount).toBe(2);
      // Fresh model should not trigger HF lookup
      expect(fetchLive).not.toHaveBeenCalledWith("mistralai/Mistral-7B-Instruct-v0.3");
    });

    it("never overwrites a valid cached AI summary with a degraded AST fallback", async () => {
      const existingAi = makeUnderstanding("hf-router-ai");
      const degradedAst = makeUnderstanding("primary-source-synthesis");
      const freshAi = makeUnderstanding("llm-grounded");

      expect(shouldPersistUnderstanding(degradedAst, existingAi)).toBe(false);
      expect(shouldPersistUnderstanding(degradedAst, null)).toBe(false);
      expect(shouldPersistUnderstanding(freshAi, existingAi)).toBe(true);

      const persistSpy = vi.fn(async () => true);
      const summary = await runPrewarmSnapshots({
        limit: 5,
        staleDays: 14,
        dryRun: false,
        pacingMs: 0,
        rowsOverride: [
          {
            model_id: "openai/gpt-oss-20b",
            understanding_payload: existingAi,
            understanding_updated_at: "2025-01-01T00:00:00.000Z",
            updated_at: "2025-01-01T00:00:00.000Z",
            hf_last_modified: "2025-01-01T00:00:00.000Z",
          },
        ],
        fetchLiveLastModified: async () => "2026-05-01T00:00:00.000Z",
        generateSummary: async () => degradedAst,
        persistSummary: persistSpy,
      });

      expect(persistSpy).not.toHaveBeenCalled();
      expect(summary.processed).toBe(1);
      expect(summary.updated).toBe(0);
      expect(summary.skipped).toBe(1);
      expect(summary.failed).toBe(0);
    });
  });
});
