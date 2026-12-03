import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  GEMINI_API_BASE_URL,
  GEMINI_MODELS,
  GEMINI_MODEL_TIMEOUT_MS,
  HF_MODEL_TIMEOUT_MS,
  HF_ROUTER_MODELS,
  HF_ROUTER_URL,
} from "../src/lib/analyzer/ai-config";

export interface HealthcheckCheckResult {
  readonly provider: "hf-router" | "gemini";
  readonly kind: "metadata" | "smoke-json";
  readonly model: string;
  readonly ok: boolean;
  readonly status: number | null;
  readonly latencyMs: number;
  readonly budgetMs: number;
  readonly detail: string;
}

export interface HealthcheckSummary {
  readonly timestamp: string;
  readonly allPassed: boolean;
  readonly exitCode: 0 | 1;
  readonly checks: readonly HealthcheckCheckResult[];
}

export interface HealthcheckOptions {
  readonly hfToken?: string;
  readonly geminiKey?: string;
  readonly hfTimeoutMs?: number;
  readonly geminiTimeoutMs?: number;
  readonly fetchImpl?: typeof fetch;
}

const SMOKE_PROMPT = 'Return {"ok":true}';

function parseOkJson(raw: string): boolean {
  try {
    const cleaned = raw
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/```$/i, "")
      .trim();
    const parsed = JSON.parse(cleaned) as { ok?: unknown };
    return parsed?.ok === true;
  } catch {
    return false;
  }
}

async function checkHfRouterModel(
  model: string,
  hfToken: string,
  timeoutMs: number,
  fetchImpl: typeof fetch
): Promise<HealthcheckCheckResult> {
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const body: Record<string, unknown> = {
      model,
      temperature: 0,
      max_tokens: 16,
      messages: [
        { role: "system", content: "Respond with strict valid JSON only." },
        { role: "user", content: SMOKE_PROMPT },
      ],
      response_format: { type: "json_object" },
    };
    if (model.startsWith("openai/gpt-oss")) {
      body.reasoning_effort = "low";
    }

    const res = await fetchImpl(HF_ROUTER_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${hfToken}`,
      },
      signal: controller.signal,
      body: JSON.stringify(body),
    });

    const latencyMs = Date.now() - start;
    if (!res.ok) {
      return {
        provider: "hf-router",
        kind: "smoke-json",
        model,
        ok: false,
        status: res.status,
        latencyMs,
        budgetMs: timeoutMs,
        detail: `HTTP ${res.status} (${res.statusText || "request failed"})`,
      };
    }

    const json = (await res.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    const content = json.choices?.[0]?.message?.content ?? "";
    const validJson = parseOkJson(content);
    const withinBudget = latencyMs <= timeoutMs;

    return {
      provider: "hf-router",
      kind: "smoke-json",
      model,
      ok: validJson && withinBudget,
      status: res.status,
      latencyMs,
      budgetMs: timeoutMs,
      detail: !validJson
        ? `Invalid JSON payload: ${content.slice(0, 80)}`
        : !withinBudget
          ? `Exceeded latency budget (${latencyMs}ms > ${timeoutMs}ms)`
          : "OK",
    };
  } catch (err: unknown) {
    const latencyMs = Date.now() - start;
    const isAbort = err instanceof Error && err.name === "AbortError";
    return {
      provider: "hf-router",
      kind: "smoke-json",
      model,
      ok: false,
      status: null,
      latencyMs,
      budgetMs: timeoutMs,
      detail: isAbort
        ? `Timed out after ${timeoutMs}ms`
        : err instanceof Error
          ? err.message
          : "Unknown network error",
    };
  } finally {
    clearTimeout(timer);
  }
}

async function checkGeminiMetadata(
  model: string,
  geminiKey: string,
  timeoutMs: number,
  fetchImpl: typeof fetch
): Promise<HealthcheckCheckResult> {
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchImpl(
      `${GEMINI_API_BASE_URL}/models/${model}?key=${encodeURIComponent(geminiKey)}`,
      {
        method: "GET",
        signal: controller.signal,
      }
    );
    const latencyMs = Date.now() - start;
    if (!res.ok) {
      const deprecatedNote =
        res.status === 404 || res.status === 410
          ? " — slug deprecated or removed"
          : "";
      return {
        provider: "gemini",
        kind: "metadata",
        model,
        ok: false,
        status: res.status,
        latencyMs,
        budgetMs: timeoutMs,
        detail: `HTTP ${res.status}${deprecatedNote}`,
      };
    }

    const withinBudget = latencyMs <= timeoutMs;
    return {
      provider: "gemini",
      kind: "metadata",
      model,
      ok: withinBudget,
      status: res.status,
      latencyMs,
      budgetMs: timeoutMs,
      detail: withinBudget
        ? "Active slug verified"
        : `Exceeded latency budget (${latencyMs}ms > ${timeoutMs}ms)`,
    };
  } catch (err: unknown) {
    const latencyMs = Date.now() - start;
    const isAbort = err instanceof Error && err.name === "AbortError";
    return {
      provider: "gemini",
      kind: "metadata",
      model,
      ok: false,
      status: null,
      latencyMs,
      budgetMs: timeoutMs,
      detail: isAbort
        ? `Timed out after ${timeoutMs}ms`
        : err instanceof Error
          ? err.message
          : "Unknown network error",
    };
  } finally {
    clearTimeout(timer);
  }
}

async function checkGeminiSmoke(
  model: string,
  geminiKey: string,
  timeoutMs: number,
  fetchImpl: typeof fetch
): Promise<HealthcheckCheckResult> {
  const start = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchImpl(
      `${GEMINI_API_BASE_URL}/models/${model}:generateContent?key=${encodeURIComponent(geminiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: SMOKE_PROMPT }] }],
          generationConfig: {
            temperature: 0,
            maxOutputTokens: 16,
            responseMimeType: "application/json",
          },
        }),
      }
    );

    const latencyMs = Date.now() - start;
    if (!res.ok) {
      return {
        provider: "gemini",
        kind: "smoke-json",
        model,
        ok: false,
        status: res.status,
        latencyMs,
        budgetMs: timeoutMs,
        detail: `HTTP ${res.status} (${res.statusText || "request failed"})`,
      };
    }

    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? "";
    const validJson = parseOkJson(text);
    const withinBudget = latencyMs <= timeoutMs;

    return {
      provider: "gemini",
      kind: "smoke-json",
      model,
      ok: validJson && withinBudget,
      status: res.status,
      latencyMs,
      budgetMs: timeoutMs,
      detail: !validJson
        ? `Invalid JSON payload: ${text.slice(0, 80)}`
        : !withinBudget
          ? `Exceeded latency budget (${latencyMs}ms > ${timeoutMs}ms)`
          : "OK",
    };
  } catch (err: unknown) {
    const latencyMs = Date.now() - start;
    const isAbort = err instanceof Error && err.name === "AbortError";
    return {
      provider: "gemini",
      kind: "smoke-json",
      model,
      ok: false,
      status: null,
      latencyMs,
      budgetMs: timeoutMs,
      detail: isAbort
        ? `Timed out after ${timeoutMs}ms`
        : err instanceof Error
          ? err.message
          : "Unknown network error",
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function runAiHealthcheck(
  options: HealthcheckOptions = {}
): Promise<HealthcheckSummary> {
  const hfToken =
    options.hfToken ??
    (process.env.HF_TOKEN ?? process.env.HUGGINGFACE_API_KEY)?.trim() ??
    "";
  const geminiKey =
    options.geminiKey ?? process.env.GEMINI_API_KEY?.trim() ?? "";
  const hfTimeoutMs = options.hfTimeoutMs ?? HF_MODEL_TIMEOUT_MS;
  const geminiTimeoutMs = options.geminiTimeoutMs ?? GEMINI_MODEL_TIMEOUT_MS;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  const checks: HealthcheckCheckResult[] = [];

  if (!hfToken) {
    for (const model of HF_ROUTER_MODELS) {
      checks.push({
        provider: "hf-router",
        kind: "smoke-json",
        model,
        ok: false,
        status: null,
        latencyMs: 0,
        budgetMs: hfTimeoutMs,
        detail: "Missing HF_TOKEN secret",
      });
    }
  } else {
    for (const model of HF_ROUTER_MODELS) {
      checks.push(
        await checkHfRouterModel(model, hfToken, hfTimeoutMs, fetchImpl)
      );
    }
  }

  if (!geminiKey) {
    for (const model of GEMINI_MODELS) {
      checks.push({
        provider: "gemini",
        kind: "metadata",
        model,
        ok: false,
        status: null,
        latencyMs: 0,
        budgetMs: geminiTimeoutMs,
        detail: "Missing GEMINI_API_KEY secret",
      });
    }
  } else {
    for (const model of GEMINI_MODELS) {
      checks.push(
        await checkGeminiMetadata(model, geminiKey, geminiTimeoutMs, fetchImpl)
      );
      checks.push(
        await checkGeminiSmoke(model, geminiKey, geminiTimeoutMs, fetchImpl)
      );
    }
  }

  const allPassed = checks.length > 0 && checks.every((c) => c.ok);
  return {
    timestamp: new Date().toISOString(),
    allPassed,
    exitCode: allPassed ? 0 : 1,
    checks,
  };
}

export function formatHealthcheckMarkdown(summary: HealthcheckSummary): string {
  const failed = summary.checks.filter((c) => !c.ok);
  const statusIcon = summary.allPassed ? "PASS" : "FAIL";
  const lines: string[] = [
    `## AI Model-Slug & Fallback Healthcheck — ${statusIcon}`,
    "",
    `- **Checked at:** \`${summary.timestamp}\``,
    `- **Passed:** ${summary.checks.length - failed.length} / ${summary.checks.length}`,
    "",
    "| Provider | Check | Model Slug | Status | HTTP | Latency | Budget | Detail |",
    "|---|---|---|---|---|---|---|---|",
  ];

  for (const c of summary.checks) {
    lines.push(
      `| \`${c.provider}\` | ${c.kind} | \`${c.model}\` | ${c.ok ? "PASS" : "FAIL"} | ${c.status ?? "—"} | ${c.latencyMs}ms | ${c.budgetMs}ms | ${c.detail} |`
    );
  }

  if (failed.length > 0) {
    lines.push(
      "",
      "### Action Required",
      "Update deprecated/failing model slugs or timeout budgets in `src/lib/analyzer/ai-config.ts`."
    );
  }

  return lines.join("\n") + "\n";
}

async function main(): Promise<void> {
  const summary = await runAiHealthcheck();
  const markdown = formatHealthcheckMarkdown(summary);
  const reportPath = path.resolve(process.cwd(), "healthcheck-report.md");
  await writeFile(reportPath, markdown, "utf8");
  process.stdout.write(markdown);
  process.exit(summary.exitCode);
}

const isDirectExecution =
  typeof process !== "undefined" &&
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  main().catch((err: unknown) => {
    console.error("[ai-healthcheck] Fatal error:", err);
    process.exit(1);
  });
}
