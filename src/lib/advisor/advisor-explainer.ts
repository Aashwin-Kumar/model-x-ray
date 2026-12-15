import { z } from "zod";
import {
  GEMINI_API_BASE_URL,
  GEMINI_MODELS,
  GEMINI_MODEL_TIMEOUT_MS,
  HF_FALLBACK_MODEL,
  HF_MODEL_TIMEOUT_MS,
  HF_PRIMARY_MODEL,
  HF_ROUTER_URL,
  HF_TOKEN_COOLDOWN_MS,
} from "@/lib/analyzer/ai-config";
import { SharedTtlCache } from "@/lib/analyzer/server-cache";

const EXPLAIN_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

const explanationCache = new SharedTtlCache<AdvisorExplainResult>(
  "advisor-explanations",
  400
);
const blockedHfTokens = new SharedTtlCache<boolean>(
  "advisor-explain-blocked-hf",
  20
);

export const advisorExplainCandidateSchema = z.object({
  rank: z.number().int().min(1).max(3),
  repoId: z.string().min(1).max(200),
  modelName: z.string().min(1).max(160),
  author: z.string().min(1).max(120),
  parameterDisplay: z.string().min(1).max(40),
  requiredMemoryGb: z.number().nullable(),
  usableMemoryGb: z.number().nullable(),
  totalMemoryGb: z.number().nullable().optional(),
  estTokPerSec: z.number().nullable().optional(),
  estTokPerSecRange: z.tuple([z.number(), z.number()]).nullable().optional(),
  speedDisplayText: z.string().max(80).nullable().optional(),
  cpuPrefillWarning: z.string().max(240).nullable().optional(),
  precisionLabel: z.string().min(1).max(80),
  licenseDisplayName: z.string().min(1).max(100),
  originLabel: z.string().min(1).max(80),
  compatibleBackends: z.array(z.string().max(40)).max(6),
  concurrencyWarning: z.string().max(260).nullable().optional(),
});

export const advisorExplainRequestSchema = z.object({
  task: z.enum(["chat", "coding", "speech", "embeddings", "image"]),
  deploymentMode: z.enum(["local-offline", "private-cloud", "hosted-api"]),
  computeMode: z.enum([
    "cpu-only",
    "apple-silicon",
    "dedicated-gpu",
    "cloud-gpu",
    "mobile-edge",
  ]),
  ramGb: z.number().min(2).max(4096),
  vramGb: z.number().min(2).max(4096).nullable().optional(),
  dataSensitivity: z.enum(["public", "internal", "confidential"]),
  priority: z.enum(["balanced", "speed", "quality", "low-cost"]),
  useCase: z.string().max(200).optional(),
  candidates: z.array(advisorExplainCandidateSchema).min(1).max(3),
});

export type AdvisorExplainRequest = z.infer<typeof advisorExplainRequestSchema>;

const llmOutputSchema = z.object({
  explanations: z
    .array(
      z.object({
        repoId: z.string().min(1),
        overview: z.string().min(18).max(340),
      })
    )
    .min(1)
    .max(3),
});

export interface AdvisorExplainResult {
  readonly explanations: Readonly<Record<string, string>>;
  readonly source: "hf-router" | "gemini" | "deterministic";
}

const JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["explanations"],
  properties: {
    explanations: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["repoId", "overview"],
        properties: {
          repoId: { type: "string" },
          overview: { type: "string" },
        },
      },
    },
  },
} as const;

const GEMINI_SCHEMA = {
  type: "OBJECT",
  required: ["explanations"],
  properties: {
    explanations: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        required: ["repoId", "overview"],
        properties: {
          repoId: { type: "STRING" },
          overview: { type: "STRING" },
        },
      },
    },
  },
} as const;

function describePriority(priority: AdvisorExplainRequest["priority"]): string {
  switch (priority) {
    case "quality":
      return "Maximum Quality (prioritize the strongest reasoning/output quality that fits safely in memory)";
    case "speed":
      return "Low Latency (prioritize the fastest tokens/sec and snappiest replies on this hardware)";
    case "low-cost":
      return "Low Cost (prioritize smallest memory footprint, cheapest hardware tier, and permissive license)";
    case "balanced":
      return "Balanced (prioritize the best everyday mix of quality, speed, and free memory headroom)";
  }
}

function buildExplainPrompts(req: AdvisorExplainRequest): {
  readonly systemPrompt: string;
  readonly userPrompt: string;
} {
  const priorityDesc = describePriority(req.priority);
  const deploymentLabel =
    req.deploymentMode === "local-offline"
      ? "Local / Offline (personal computer)"
      : req.deploymentMode === "private-cloud"
        ? "Private Cloud (self-hosted VPC API server)"
        : "Hosted Serverless API";

  const systemPrompt = `You are a concise, plain-English AI hardware advisor. Write a short 1-to-2 sentence overview for each of the recommended models explaining WHY it was selected for the user's exact priority and hardware.

STRICT RULES:
- Use warm, simple, everyday English. No corporate jargon or robotic boilerplate.
- Directly reflect the user's chosen priority: ${priorityDesc}.
- For Rank #1: explain clearly why it is the top pick for that priority using ONLY the verified numbers provided.
- For Rank #2 and #3: explain clearly how it differs from Rank #1 (e.g., faster speed, larger size for deeper reasoning, lighter RAM usage, or tighter memory margin).
- NEVER invent benchmarks, context limits, or specs not listed in the JSON input.
- NEVER invent tokens/sec numbers when speedRange is null or says "Performance data unavailable".
- NEVER collapse a speed range (like "est. 9-16 tok/s") into a single exact tok/s number. Quote the exact speedRange string verbatim when mentioning speed.
- For Private Cloud, NEVER mention "IDE", "browser", or "heavy apps". Talk in terms of API headroom or concurrency.
- Use standard US English only (e.g., "license", "optimize") and never use em dashes ("—").
- Keep each overview under 38 words.`;

  const compactFacts = {
    userSettings: {
      task: req.task,
      priority: req.priority,
      deployment: deploymentLabel,
      compute: req.computeMode,
      ramGb: req.ramGb,
      ...(req.vramGb ? { vramGb: req.vramGb } : {}),
      dataSensitivity: req.dataSensitivity,
      ...(req.useCase?.trim() ? { building: req.useCase.trim() } : {}),
    },
    candidates: req.candidates.map((c) => ({
      rank: c.rank,
      repoId: c.repoId,
      modelName: c.modelName,
      size: c.parameterDisplay,
      format: c.precisionLabel,
      ramUsedGb: c.requiredMemoryGb,
      usableRamGb: c.usableMemoryGb,
      ...(c.totalMemoryGb != null ? { totalRamGb: c.totalMemoryGb } : {}),
      speedRange:
        c.speedDisplayText ??
        (c.estTokPerSecRange
          ? `est. ${c.estTokPerSecRange[0]}-${c.estTokPerSecRange[1]} tok/s`
          : null),
      license: c.licenseDisplayName,
      origin: c.originLabel,
      backends: c.compatibleBackends.slice(0, 3),
      ...(c.cpuPrefillWarning ? { cpuPrefillWarning: c.cpuPrefillWarning } : {}),
      ...(c.concurrencyWarning ? { warning: c.concurrencyWarning } : {}),
    })),
  };

  return {
    systemPrompt,
    userPrompt: JSON.stringify(compactFacts),
  };
}

function parseExplanationsMap(
  rawJson: string,
  allowedRepoIds: ReadonlySet<string>
): Record<string, string> | null {
  try {
    const cleaned = rawJson
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/```$/i, "")
      .trim();
    const parsed = llmOutputSchema.safeParse(JSON.parse(cleaned));
    if (!parsed.success) return null;

    const result: Record<string, string> = {};
    for (const item of parsed.data.explanations) {
      if (allowedRepoIds.has(item.repoId)) {
        result[item.repoId] = item.overview.trim();
      }
    }
    return Object.keys(result).length > 0 ? result : null;
  } catch {
    return null;
  }
}

async function callHfRouter(
  hfToken: string,
  modelId: string,
  systemPrompt: string,
  userPrompt: string
): Promise<{ status: number; content: string | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), HF_MODEL_TIMEOUT_MS);
  try {
    const body: Record<string, unknown> = {
      model: modelId,
      temperature: 0.15,
      max_tokens: 360,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "advisor_model_explanations",
          strict: true,
          schema: JSON_SCHEMA,
        },
      },
    };
    if (modelId.startsWith("openai/gpt-oss")) {
      body.reasoning_effort = "low";
    }

    const res = await fetch(HF_ROUTER_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${hfToken}`,
      },
      signal: controller.signal,
      body: JSON.stringify(body),
    });

    if (!res.ok) return { status: res.status, content: null };
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    return {
      status: res.status,
      content: data.choices?.[0]?.message?.content ?? null,
    };
  } catch {
    return { status: 0, content: null };
  } finally {
    clearTimeout(timer);
  }
}

async function callGemini(
  geminiKey: string,
  systemPrompt: string,
  userPrompt: string
): Promise<string | null> {
  for (const model of GEMINI_MODELS) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), GEMINI_MODEL_TIMEOUT_MS);
    try {
      const res = await fetch(
        `${GEMINI_API_BASE_URL}/models/${model}:generateContent?key=${encodeURIComponent(geminiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            contents: [
              {
                role: "user",
                parts: [{ text: `${systemPrompt}\n\nINPUT:\n${userPrompt}` }],
              },
            ],
            generationConfig: {
              temperature: 0.15,
              maxOutputTokens: 360,
              responseMimeType: "application/json",
              responseSchema: GEMINI_SCHEMA,
            },
          }),
        }
      );
      if (res.ok) {
        const data = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? null;
        if (text) return text;
      }
      if (res.status === 400 || res.status === 401 || res.status === 403) {
        return null;
      }
    } catch {
      // Try fallback model
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}

export function buildAdvisorExplainCacheKey(req: AdvisorExplainRequest): string {
  return JSON.stringify([
    req.task,
    req.deploymentMode,
    req.computeMode,
    req.ramGb,
    req.vramGb ?? null,
    req.dataSensitivity,
    req.priority,
    (req.useCase ?? "").trim().toLowerCase(),
    req.candidates.map((c) => [
      c.rank,
      c.repoId.toLowerCase(),
      c.requiredMemoryGb,
      c.speedDisplayText ?? c.estTokPerSecRange ?? c.estTokPerSec ?? null,
      c.precisionLabel,
    ]),
  ]);
}

/**
 * Generates batched, grounded, plain-English overviews for up to 3 Advisor picks
 * in a single lightweight LLM call (~600 total tokens) with 24h in-memory caching,
 * strict timeouts, zero AI SDK bloat, and guaranteed graceful deterministic fallback.
 */
export async function generateAdvisorExplanations(
  req: AdvisorExplainRequest
): Promise<AdvisorExplainResult> {
  const hfToken =
    (process.env.HF_TOKEN ?? process.env.HUGGINGFACE_API_KEY)?.trim() ||
    undefined;
  const geminiKey = process.env.GEMINI_API_KEY?.trim() || undefined;

  if (!hfToken && !geminiKey) {
    return { explanations: {}, source: "deterministic" };
  }

  const cacheKey = buildAdvisorExplainCacheKey(req);
  const allowedIds = new Set(req.candidates.map((c) => c.repoId));

  return explanationCache.getOrLoad(
    cacheKey,
    EXPLAIN_CACHE_TTL_MS,
    async () => {
      const { systemPrompt, userPrompt } = buildExplainPrompts(req);

      const isHfBlocked = hfToken
        ? blockedHfTokens.get(hfToken) === true
        : false;

      if (hfToken && !isHfBlocked) {
        const primary = await callHfRouter(
          hfToken,
          HF_PRIMARY_MODEL,
          systemPrompt,
          userPrompt
        );
        if (primary.content) {
          const map = parseExplanationsMap(primary.content, allowedIds);
          if (map) return { explanations: map, source: "hf-router" };
        } else if (primary.status === 401 || primary.status === 402) {
          blockedHfTokens.set(hfToken, true, HF_TOKEN_COOLDOWN_MS);
        } else {
          const fallback = await callHfRouter(
            hfToken,
            HF_FALLBACK_MODEL,
            systemPrompt,
            userPrompt
          );
          if (fallback.content) {
            const map = parseExplanationsMap(fallback.content, allowedIds);
            if (map) return { explanations: map, source: "hf-router" };
          }
        }
      }

      if (geminiKey) {
        const geminiText = await callGemini(geminiKey, systemPrompt, userPrompt);
        if (geminiText) {
          const map = parseExplanationsMap(geminiText, allowedIds);
          if (map) return { explanations: map, source: "gemini" };
        }
      }

      return { explanations: {}, source: "deterministic" };
    },
    (res) => res.source !== "deterministic"
  );
}
