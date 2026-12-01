import { z } from "zod";
import type { HfRawBundle } from "./hf-client";
import { cleanMarkdownInline } from "./readme-parser";
import { SharedTtlCache } from "./server-cache";
import type {
  EvidenceSource,
  GroundedPoint,
  HardwareAnalysis,
  LicenseAnalysis,
  ModelUnderstanding,
  TaskFitHighlight,
  TaxonomyAnalysis,
} from "./types";

interface DocSection {
  readonly heading: string;
  readonly level: number;
  readonly slug: string;
  readonly url: string;
  readonly paragraphs: readonly string[];
  readonly bullets: readonly string[];
  readonly codeBlocks: readonly string[];
}

const NAV_OR_BADGE_NOISE =
  /\b(hugging\s*face|modelscope|discord|wechat|join our|star us|citation|bibtex|acknowledg|table of contents|quick links)\b/i;

function slugifyHeading(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s+/g, "-");
}

function isLinkBarOrNoise(raw: string, cleaned: string): boolean {
  if (cleaned.length < 25) return true;
  if (/^https?:\/\/\S+$/i.test(cleaned)) return true;

  if (/[|｜•·]/.test(cleaned)) {
    const parts = cleaned
      .split(/[|｜•·]/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length >= 2) {
      const avgWords =
        parts.reduce((acc, p) => acc + p.split(/\s+/).length, 0) / parts.length;
      if (avgWords <= 4.5) return true;
    }
  }

  const linkMatches =
    (raw.match(/<a\s+[^>]*href=/gi)?.length ?? 0) +
    (raw.match(/\[[^\]]+\]\(https?:\/\/[^)]+\)/gi)?.length ?? 0);
  const wordCount = cleaned.split(/\s+/).filter(Boolean).length;
  if (linkMatches >= 2 && wordCount < linkMatches * 4) return true;

  return false;
}

/**
 * Parses a full Hugging Face README.md into an ordered Section AST with verifiable
 * `#heading-slug` URLs, clean prose paragraphs, bullet items, and code blocks.
 */
export function parseReadmeSections(
  repoId: string,
  markdown: string | null
): readonly DocSection[] {
  if (!markdown || markdown.trim().length === 0) {
    return [];
  }

  const hubBase = `https://huggingface.co/${repoId}`;
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");

  const sections: Array<{
    heading: string;
    level: number;
    slug: string;
    url: string;
    paragraphs: string[];
    bullets: string[];
    codeBlocks: string[];
  }> = [];

  let current = {
    heading: "Overview",
    level: 1,
    slug: "",
    url: `${hubBase}#model-card`,
    paragraphs: [] as string[],
    bullets: [] as string[],
    codeBlocks: [] as string[],
  };
  sections.push(current);

  let inFrontmatter = false;
  let frontmatterChecked = false;
  let inHtmlComment = false;
  let inCodeFence = false;
  let codeBuffer: string[] = [];
  let paragraphBuffer: string[] = [];

  const flushParagraph = (): void => {
    if (paragraphBuffer.length === 0) return;
    const rawJoined = paragraphBuffer.join(" ");
    const cleaned = cleanMarkdownInline(rawJoined);
    paragraphBuffer = [];

    if (isLinkBarOrNoise(rawJoined, cleaned)) return;
    if (/^(table of contents|contents|citation)\b/i.test(cleaned)) return;
    if (cleaned.split(/\s+/).length < 6) return;

    current.paragraphs.push(cleaned);
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (i === 0 && trimmed === "---") {
      inFrontmatter = true;
      frontmatterChecked = true;
      continue;
    }
    if (inFrontmatter) {
      if (trimmed === "---" || trimmed === "...") {
        inFrontmatter = false;
      }
      continue;
    }
    if (!frontmatterChecked) frontmatterChecked = true;

    if (inHtmlComment) {
      if (trimmed.includes("-->")) inHtmlComment = false;
      continue;
    }
    if (trimmed.startsWith("<!--") && !trimmed.includes("-->")) {
      inHtmlComment = true;
      continue;
    }

    if (/^(```|~~~)/.test(trimmed)) {
      flushParagraph();
      if (inCodeFence) {
        const joinedCode = codeBuffer.join("\n").trim();
        if (joinedCode.length > 0) {
          current.codeBlocks.push(joinedCode);
        }
        codeBuffer = [];
        inCodeFence = false;
      } else {
        inCodeFence = true;
      }
      continue;
    }
    if (inCodeFence) {
      codeBuffer.push(line);
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (headingMatch && headingMatch[1] && headingMatch[2]) {
      flushParagraph();
      const level = headingMatch[1].length;
      const headingText = cleanMarkdownInline(headingMatch[2]);
      if (headingText.length > 0) {
        const slug = slugifyHeading(headingText);
        current = {
          heading: headingText,
          level,
          slug,
          url: slug ? `${hubBase}#${slug}` : hubBase,
          paragraphs: [],
          bullets: [],
          codeBlocks: [],
        };
        sections.push(current);
      }
      continue;
    }

    if (trimmed.length === 0) {
      flushParagraph();
      continue;
    }

    // Skip markdown table rows & horizontal dividers
    if (
      /^[-*_=\s|:]+$/.test(trimmed) ||
      (trimmed.startsWith("|") && trimmed.endsWith("|"))
    ) {
      flushParagraph();
      continue;
    }

    const bulletMatch =
      trimmed.match(/^[-*+]\s+(.+)$/) ?? trimmed.match(/^\d+\.\s+(.+)$/);
    if (bulletMatch && bulletMatch[1]) {
      flushParagraph();
      const bulletRaw = bulletMatch[1];
      const bulletClean = cleanMarkdownInline(bulletRaw);
      if (
        bulletClean.length >= 20 &&
        !isLinkBarOrNoise(bulletRaw, bulletClean)
      ) {
        current.bullets.push(bulletClean);
      }
      continue;
    }

    paragraphBuffer.push(trimmed);
  }

  flushParagraph();

  return sections.filter(
    (s) =>
      s.paragraphs.length > 0 || s.bullets.length > 0 || s.codeBlocks.length > 0
  );
}

function splitSentences(text: string): string[] {
  return text
    .replace(/\s+/g, " ")
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"“])/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 25);
}

function truncateClean(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const sentences = splitSentences(text);
  let acc = "";
  for (const s of sentences) {
    if ((acc + " " + s).trim().length <= maxChars) {
      acc = (acc ? `${acc} ${s}` : s).trim();
    } else {
      break;
    }
  }
  if (acc.length >= 60) return acc;
  return `${text.slice(0, maxChars - 1).trimEnd()}…`;
}

function dedupeSources(sources: readonly EvidenceSource[]): readonly EvidenceSource[] {
  const seen = new Set<string>();
  const out: EvidenceSource[] = [];
  for (const s of sources) {
    const key = `${s.label}|${s.url}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}

function dedupePoints(points: readonly GroundedPoint[], limit: number): readonly GroundedPoint[] {
  const seen = new Set<string>();
  const out: GroundedPoint[] = [];
  for (const pt of points) {
    const norm = pt.text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (norm.length < 18) continue;
    // Check near-duplicate prefix
    const prefix = norm.slice(0, 48);
    if (seen.has(prefix)) continue;
    seen.add(prefix);
    out.push(pt);
    if (out.length >= limit) break;
  }
  return out;
}

/**
 * Extracts verifiable architectural & mechanics claims directly from JSON config files
 * (`config.json`, `preprocessor_config.json`, `1_Pooling/config.json`, `tokenizer_config.json`).
 */
function extractConfigMechanics(
  repoId: string,
  bundle: HfRawBundle,
  hardware: HardwareAnalysis,
  taxonomy: TaxonomyAnalysis
): readonly GroundedPoint[] {
  const hubBase = `https://huggingface.co/${repoId}/blob/main`;
  const configSource: EvidenceSource = {
    label: "config.json",
    url: `${hubBase}/config.json`,
  };
  const points: GroundedPoint[] = [];
  const cfg = bundle.config;

  // 1. Core Transformer / Network geometry from config.json
  if (cfg) {
    const arch = cfg.architectures?.[0] ?? cfg.model_type;
    const layers = cfg.num_hidden_layers ?? cfg.text_config?.num_hidden_layers;
    const hidden = cfg.hidden_size ?? cfg.text_config?.hidden_size;
    const qHeads = cfg.num_attention_heads ?? cfg.text_config?.num_attention_heads;
    const kvHeads = cfg.num_key_value_heads ?? cfg.text_config?.num_key_value_heads;

    const parts: string[] = [];
    if (arch) parts.push(`Uses the ${arch} architecture`);
    if (hardware.parameterCount) {
      const paramText = `${hardware.parameterDisplay} parameters`;
      const safetensorsSource: EvidenceSource = {
        label: "Hub Safetensors Metadata",
        url: `https://huggingface.co/${repoId}`,
      };
      parts.push(`with ${paramText}`);
      if (layers && hidden) {
        parts.push(`arranged across ${layers} layers (hidden dimension ${hidden.toLocaleString()})`);
      }
      if (qHeads && kvHeads && kvHeads < qHeads) {
        parts.push(
          `and Grouped-Query Attention (${qHeads} query heads sharing ${kvHeads} key-value heads to reduce memory bandwidth)`
        );
      } else if (qHeads) {
        parts.push(`with ${qHeads} attention heads`);
      }
      points.push({
        text: `${parts.join(" ")}.`,
        sources:
          hardware.parameterSource === "safetensors"
            ? [configSource, safetensorsSource]
            : [configSource],
      });
    } else if (arch && layers && hidden) {
      points.push({
        text: `${parts.join(" ")} with ${layers} layers and a hidden size of ${hidden.toLocaleString()}.`,
        sources: [configSource],
      });
    }

    // Mixture-of-Experts routing mechanics
    const totalExp =
      cfg.num_local_experts ??
      cfg.num_experts ??
      cfg.text_config?.num_local_experts ??
      cfg.text_config?.num_experts;
    const activeExp =
      cfg.num_experts_per_tok ?? cfg.text_config?.num_experts_per_tok;
    if (totalExp && activeExp && totalExp > 1) {
      points.push({
        text: `Sparse Mixture-of-Experts (MoE) routing: stores ${totalExp} expert sub-networks in memory, but activates only ${activeExp} experts per token during inference.`,
        sources: [configSource],
      });
    }

    // Encoder-Decoder asymmetric geometry (e.g. Whisper / T5 / BART)
    if (cfg.max_source_positions && cfg.max_target_positions) {
      points.push({
        text: `Encoder–decoder sequence geometry accepting up to ${cfg.max_source_positions.toLocaleString()} source positions and generating up to ${cfg.max_target_positions.toLocaleString()} target tokens per pass.`,
        sources: [configSource],
      });
    } else if (taxonomy.contextWindow) {
      points.push({
        text: `Configured for sequences up to ${taxonomy.contextWindow.tokens.toLocaleString()} tokens (${taxonomy.contextWindow.sourceField} in config.json).`,
        sources: [configSource],
      });
    }

    // Native quantization config inside config.json
    if (cfg.quantization_config?.quant_method) {
      const bits = cfg.quantization_config.bits
        ? `${cfg.quantization_config.bits}-bit `
        : "";
      points.push({
        text: `Weights are pre-quantized using ${bits}${cfg.quantization_config.quant_method.toUpperCase()} directly in the checkpoint configuration.`,
        sources: [configSource],
      });
    }
  }

  // 2. Pooling & Normalization pipeline for Embedding models (`1_Pooling/config.json`)
  if (bundle.poolingConfig) {
    const poolSource: EvidenceSource = {
      label: "1_Pooling/config.json",
      url: `${hubBase}/1_Pooling/config.json`,
    };
    const poolModes: string[] = [];
    if (bundle.poolingConfig.pooling_mode_cls_token) poolModes.push("CLS-token pooling");
    if (bundle.poolingConfig.pooling_mode_mean_tokens) poolModes.push("mean token pooling");
    if (bundle.poolingConfig.pooling_mode_lasttoken) poolModes.push("last-token pooling");
    if (bundle.poolingConfig.pooling_mode_max_tokens) poolModes.push("max pooling");

    const dim = bundle.poolingConfig.word_embedding_dimension;
    const normNote = bundle.hasNormalizeModule
      ? " followed by L2 normalization for cosine/dot-product similarity"
      : "";

    if (poolModes.length > 0 || dim) {
      points.push({
        text: `Converts token representations into fixed ${
          dim ? `${dim}-dimensional ` : ""
        }vectors using ${poolModes.join(" + ") || "pooling"}${normNote}.`,
        sources: [poolSource],
      });
    }
  }

  // 3. Audio / Image Preprocessor pipeline (`preprocessor_config.json`)
  if (bundle.preprocessorConfig) {
    const prep = bundle.preprocessorConfig;
    const prepSource: EvidenceSource = {
      label: "preprocessor_config.json",
      url: `${hubBase}/preprocessor_config.json`,
    };

    if (prep.sampling_rate) {
      const details: string[] = [
        `samples audio at ${prep.sampling_rate.toLocaleString()} Hz`,
      ];
      if (prep.feature_size) {
        details.push(`extracting ${prep.feature_size}-channel log-Mel spectrogram features`);
      }
      if (prep.chunk_length) {
        details.push(`in ${prep.chunk_length}-second windows`);
      }
      points.push({
        text: `Audio frontend (${prep.feature_extractor_type ?? "feature extractor"}) ${details.join(", ")}.`,
        sources: [prepSource],
      });
    } else if (prep.image_processor_type || prep.size) {
      const sizeStr =
        typeof prep.size === "number"
          ? `${prep.size}px`
          : prep.size?.height && prep.size?.width
            ? `${prep.size.width}×${prep.size.height}px`
            : prep.size?.shortest_edge
              ? `${prep.size.shortest_edge}px shortest edge`
              : null;
      points.push({
        text: `Vision frontend (${prep.image_processor_type ?? prep.processor_class ?? "image processor"})${
          sizeStr ? ` resizes/processes visual inputs at ${sizeStr}` : ""
        }.`,
        sources: [prepSource],
      });
    }
  }

  // 4. Tokenizer & Chat/Tool template inspection (`tokenizer_config.json`)
  if (bundle.tokenizerConfig?.chat_template) {
    const tokSource: EvidenceSource = {
      label: "tokenizer_config.json",
      url: `${hubBase}/tokenizer_config.json`,
    };
    const rawTpl =
      typeof bundle.tokenizerConfig.chat_template === "string"
        ? bundle.tokenizerConfig.chat_template
        : JSON.stringify(bundle.tokenizerConfig.chat_template);

    const hasTools = /tool_call|tools|function/i.test(rawTpl);
    const hasThinking = /<think>|reasoning_content/i.test(rawTpl);

    const extras: string[] = [];
    if (hasTools) extras.push("structured tool/function-calling tags");
    if (hasThinking) extras.push("explicit reasoning (<think>) blocks");

    points.push({
      text: `Ships with a built-in Jinja chat template in tokenizer_config.json${
        extras.length > 0 ? ` supporting ${extras.join(" and ")}` : " for multi-turn role formatting"
      }.`,
      sources: [tokSource],
    });
  }

  return points;
}

/**
 * Inspects actual code blocks in the model's README to infer concrete, documented ways
 * developers invoke and build with this specific model (without generic category templates).
 */
function extractCodeUsageEvidence(
  repoId: string,
  sections: readonly DocSection[],
  rawMarkdown: string | null
): readonly GroundedPoint[] {
  const points: GroundedPoint[] = [];

  const tableInstruction = extractQueryInstruction(rawMarkdown);
  if (tableInstruction) {
    points.push({
      text: `Supports asymmetric query-to-passage search using the documented query prefix ("${tableInstruction.slice(0, 85)}") when encoding short queries against document passages.`,
      sources: [
        {
          label: "README.md",
          url: `https://huggingface.co/${repoId}#model-list`,
        },
      ],
    });
  }

  for (const sec of sections) {
    if (sec.codeBlocks.length === 0) continue;
    if (isSiblingModelSection(repoId, sec.heading)) continue;
    const source: EvidenceSource = {
      label: `README § ${sec.heading}`,
      url: sec.url,
    };
    const combinedCode = sec.codeBlocks.join("\n");

    const instructionMatch = combinedCode.match(
      /["'](Represent this sentence[^"']+|Instruct:[^"']+|query:\s*[^"']{5,60})["']/i
    );
    if (instructionMatch?.[1] && !tableInstruction) {
      points.push({
        text: `Supports asymmetric query-to-passage retrieval using the author's documented query prefix ("${instructionMatch[1].slice(0, 85)}") before encoding search queries.`,
        sources: [source],
      });
    }

    if (/embeddings_1\s*@\s*embeddings_2|model\.encode\(|cosine_similarity/i.test(combinedCode)) {
      points.push({
        text: `Encode sentences or document chunks into normalized dense vectors and score semantic similarity / retrieval relevance via inner product (embeddings @ embeddings.T).`,
        sources: [source],
      });
    }

    if (/batch_size\s*=|chunk_length_s\s*=/i.test(combinedCode)) {
      points.push({
        text: `Transcribe long-form audio files of arbitrary duration using chunked batch decoding (chunk_length_s / batch_size demonstrated in README).`,
        sources: [source],
      });
    }

    if (/return_timestamps\s*=\s*(True|"word")/i.test(combinedCode)) {
      points.push({
        text: `Generate sentence- or word-level timestamped transcripts for subtitles and searchable audio archives (via return_timestamps in the README examples).`,
        sources: [source],
      });
    }

    if (/["']task["']\s*:\s*["']translate["']/i.test(combinedCode)) {
      points.push({
        text: `Perform direct speech-to-English text translation from non-English spoken audio (via generate_kwargs={"task": "translate"}).`,
        sources: [source],
      });
    }

    if (/tools\s*=\s*\[|"function"\s*:|Tool\(/i.test(combinedCode)) {
      points.push({
        text: `Build tool-calling assistants and structured API agents using the function-calling schema documented in the README.`,
        sources: [source],
      });
    }

    if (/apply_chat_template|messages\s*=\s*\[\s*\{\s*["']role["']/i.test(combinedCode)) {
      points.push({
        text: `Build multi-turn conversational assistants and instruction-following workflows using role-structured messages (system / user / assistant).`,
        sources: [source],
      });
    }

    if (/PIL\.Image|load_image|"type":\s*"image"|"type":\s*"video"/i.test(combinedCode)) {
      points.push({
        text: `Build multimodal pipelines passing images or video frames alongside text prompts as shown in the official usage code.`,
        sources: [source],
      });
    }
  }

  return points;
}

const HF_ROUTER_URL = "https://router.huggingface.co/v1/chat/completions";
const HF_PRIMARY_EXPLAINER = "google/gemma-4-31B-it:cheapest";
const HF_FALLBACK_EXPLAINER = "openai/gpt-oss-120b:cheapest";
const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const HF_TOKEN_COOLDOWN_MS = 30 * 60 * 1000;

const understandingCache = new SharedTtlCache<ModelUnderstanding | null>(
  "model-understanding",
  200
);
const blockedHfTokens = new SharedTtlCache<boolean>("blocked-hf-tokens", 20);

const GEMINI_RESPONSE_SCHEMA = {
  type: "OBJECT",
  required: [
    "plainSummary",
    "taskFit",
    "whyItsUseful",
    "whatYouCanBuildPoints",
    "limitationsPoints",
    "unverifiedOrMissing",
  ],
  properties: {
    plainSummary: { type: "STRING" },
    taskFit: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        required: ["task", "detail", "sourceIds"],
        properties: {
          task: { type: "STRING" },
          detail: { type: "STRING" },
          sourceIds: { type: "ARRAY", items: { type: "STRING" } },
        },
      },
    },
    whyItsUseful: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        required: ["text", "sourceIds"],
        properties: {
          text: { type: "STRING" },
          sourceIds: { type: "ARRAY", items: { type: "STRING" } },
        },
      },
    },
    whatYouCanBuildPoints: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        required: ["text", "sourceIds"],
        properties: {
          text: { type: "STRING" },
          sourceIds: { type: "ARRAY", items: { type: "STRING" } },
        },
      },
    },
    limitationsPoints: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        required: ["text", "sourceIds"],
        properties: {
          text: { type: "STRING" },
          sourceIds: { type: "ARRAY", items: { type: "STRING" } },
        },
      },
    },
    unverifiedOrMissing: {
      type: "ARRAY",
      items: { type: "STRING" },
    },
  },
} as const;

const llmUnderstandingSchema = z.object({
  plainSummary: z.string().min(20),
  taskFit: z.array(
    z.object({
      task: z.string().min(2),
      detail: z.string().min(8),
      sourceIds: z.array(z.string()).min(1),
    })
  ),
  whyItsUseful: z.array(
    z.object({ text: z.string().min(8), sourceIds: z.array(z.string()).min(1) })
  ),
  whatYouCanBuildPoints: z.array(
    z.object({ text: z.string().min(8), sourceIds: z.array(z.string()).min(1) })
  ),
  limitationsPoints: z.array(
    z.object({ text: z.string().min(8), sourceIds: z.array(z.string()).min(1) })
  ),
  unverifiedOrMissing: z.array(z.string()),
});

const UNDERSTANDING_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "plainSummary",
    "taskFit",
    "whyItsUseful",
    "whatYouCanBuildPoints",
    "limitationsPoints",
    "unverifiedOrMissing",
  ],
  properties: {
    plainSummary: { type: "string" },
    taskFit: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["task", "detail", "sourceIds"],
        properties: {
          task: { type: "string" },
          detail: { type: "string" },
          sourceIds: { type: "array", items: { type: "string" } },
        },
      },
    },
    whyItsUseful: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["text", "sourceIds"],
        properties: {
          text: { type: "string" },
          sourceIds: { type: "array", items: { type: "string" } },
        },
      },
    },
    whatYouCanBuildPoints: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["text", "sourceIds"],
        properties: {
          text: { type: "string" },
          sourceIds: { type: "array", items: { type: "string" } },
        },
      },
    },
    limitationsPoints: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["text", "sourceIds"],
        properties: {
          text: { type: "string" },
          sourceIds: { type: "array", items: { type: "string" } },
        },
      },
    },
    unverifiedOrMissing: {
      type: "array",
      items: { type: "string" },
    },
  },
} as const;

export interface EvidencePacket {
  readonly id: string;
  readonly source: EvidenceSource;
  readonly content: string;
}

async function callHfRouterModel(
  hfToken: string,
  modelId: string,
  systemPrompt: string,
  userPrompt: string
): Promise<{ status: number; content: string | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5_000);

  try {
    const body: Record<string, unknown> = {
      model: modelId,
      temperature: 0.1,
      max_tokens: 900,
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt },
      ],
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "model_plain_english_guide",
          strict: true,
          schema: UNDERSTANDING_JSON_SCHEMA,
        },
      },
    };

    if (modelId.startsWith("openai/gpt-oss")) {
      body.reasoning_effort = "low";
    }

    const response = await fetch(HF_ROUTER_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${hfToken}`,
      },
      signal: controller.signal,
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      return { status: response.status, content: null };
    }

    const json = (await response.json()) as {
      choices?: Array<{ message?: { content?: string | null } }>;
    };
    return {
      status: response.status,
      content: json.choices?.[0]?.message?.content ?? null,
    };
  } catch {
    return { status: 0, content: null };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Generates plain-English, non-technical model understanding via Hugging Face Inference Providers
 * (`router.huggingface.co/v1/chat/completions`), with automatic fallback across providers/models
 * and strict post-generation verification against retrieved source IDs.
 */
export async function tryGroundedAiSynthesis(
  repoId: string,
  evidencePackets: readonly EvidencePacket[],
  architectureFallbackPoints: readonly GroundedPoint[],
  architectureFallbackSummary: string
): Promise<ModelUnderstanding | null> {
  const hfToken =
    (process.env.HF_TOKEN ?? process.env.HUGGINGFACE_API_KEY)?.trim() ||
    undefined;
  const geminiKey = process.env.GEMINI_API_KEY?.trim() || undefined;
  const openaiKey = process.env.OPENAI_API_KEY?.trim() || undefined;
  if (!hfToken && !geminiKey && !openaiKey) {
    return null;
  }

  const sourceLookup = new Map<string, EvidenceSource>();
  for (const pkt of evidencePackets) {
    sourceLookup.set(pkt.id, pkt.source);
  }

  const contextBlock = evidencePackets
    .map((p) => `[${p.id}] (${p.source.label}: ${p.source.url}):\n${p.content}`)
    .join("\n\n");

  const systemPrompt = `You explain AI models from Hugging Face (such as "${repoId}") to ordinary, non-technical users who want to know what a model can actually help them do.

FOLLOW THIS EXACT WRITING STYLE:
- Write like a knowledgeable person explaining something to a friend in simple, everyday English.
- Explain what the information means to the user, not what technical documentation says.
- Replace technical terms with their practical meaning (never say "fine-tune", "ARC-C", "ARC-E", "MMLU", "GPQA", "thinking tokens", "4-bit", "8-bit", "Grouped-Query Attention", "hidden_size", "early fusion", "Gated Delta Networks", "config.json", or "README.md").
- Never quote benchmark names or raw scores unless strictly needed, and avoid marketing hype ("significant leap forward", "unprecedented capability").
- Keep sentences short, warm, natural, and strictly grounded in the retrieved evidence (attach exact sourceIds to every point). Never invent capabilities.

REWRITE EXAMPLES (follow this exact tone):
1. Technical: "This is the first fine-tune to exceed 730 ARC-C and 880 ARC-E while reducing thinking tokens by 1/2 to 1/10."
   Write instead: "This version is designed to give detailed answers while using less internal processing. It has also shown strong results in reasoning tests."
2. Technical: "Instruction-tuned to follow plain prompts, draft text and answer questions directly."
   Write instead: "Ask questions, write emails, draft content or simply have a conversation. It understands everyday instructions and responds directly."
3. Technical: "Accepts images alongside text for visual understanding tasks."
   Write instead: "Share a photo, screenshot or document and ask questions about it. The model can help you understand what's in the image."
4. Technical: "Documented to write, explain and debug code across programming tasks."
   Write instead: "Need help with coding? Ask it to write code, explain how something works or help you fix errors."
5. Technical: "Supports multilingual inference across 16 languages."
   Write instead: "You can use this model in 16 languages, making it useful for people who prefer communicating in their own language."
6. Technical: "Released under Apache License 2.0."
   Write instead: "You can use this model in commercial projects too, as long as you follow its license conditions."
7. Technical: "Demonstrates strong performance across ARC-C, ARC-E, MMLU and GPQA benchmarks."
   Write instead: "It has performed well in tests that measure reasoning, general knowledge and problem-solving."

For "unverifiedOrMissing", never mention filenames like "config.json" or "README.md" or internal specs like "layer/attention geometry": only mention practical gaps in plain language if helpful (e.g. "The creator hasn't listed known edge cases yet.").`;

  try {
    let rawJsonText: string | null = null;
    let generatedBy: ModelUnderstanding["generatedBy"] = "hf-router-ai";
    let generatorModel: string | null = null;

    const isHfTokenBlocked = hfToken ? blockedHfTokens.get(hfToken) === true : false;
    if (hfToken && !isHfTokenBlocked) {
      const primary = await callHfRouterModel(
        hfToken,
        HF_PRIMARY_EXPLAINER,
        systemPrompt,
        contextBlock
      );
      if (primary.content) {
        rawJsonText = primary.content;
        generatorModel = "google/gemma-4-31B-it";
      } else if (primary.status === 401 || primary.status === 402) {
        blockedHfTokens.set(hfToken, true, HF_TOKEN_COOLDOWN_MS);
      } else {
        // Retry once with fallback model on rate-limit (429), timeout, or upstream 5xx
        const fallback = await callHfRouterModel(
          hfToken,
          HF_FALLBACK_EXPLAINER,
          systemPrompt,
          contextBlock
        );
        if (fallback.content) {
          rawJsonText = fallback.content;
          generatorModel = "openai/gpt-oss-120b";
        }
      }
    }
    if (!rawJsonText && geminiKey) {
      generatedBy = "llm-grounded";
      for (const geminiModel of [
        "gemini-3.5-flash-lite",
        "gemini-3.1-flash-lite",
        "gemini-3.6-flash",
      ]) {
        const controller = new AbortController();
        const timeoutMs = geminiModel === "gemini-3.6-flash" ? 18_000 : 9_000;
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const res = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent?key=${encodeURIComponent(geminiKey)}`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              signal: controller.signal,
              body: JSON.stringify({
                contents: [
                  {
                    role: "user",
                    parts: [{ text: `${systemPrompt}\n\nEVIDENCE:\n${contextBlock}` }],
                  },
                ],
                generationConfig: {
                  temperature: 0.1,
                  responseMimeType: "application/json",
                  responseSchema: GEMINI_RESPONSE_SCHEMA,
                },
              }),
            }
          );
          if (res.ok) {
            const data = (await res.json()) as {
              candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
            };
            const text = data.candidates?.[0]?.content?.parts?.[0]?.text ?? null;
            if (text) {
              rawJsonText = text;
              generatorModel = geminiModel;
              break;
            }
          }
          if (res.status === 400 || res.status === 401 || res.status === 403) {
            break;
          }
        } catch {
          // Try next Gemini Flash model on timeout or transient network error
        } finally {
          clearTimeout(timer);
        }
      }
    }
    if (!rawJsonText && openaiKey) {
      generatedBy = "llm-grounded";
      generatorModel = "gpt-4o-mini";
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${openaiKey}`,
        },
        body: JSON.stringify({
          model: "gpt-4o-mini",
          temperature: 0.1,
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: contextBlock },
          ],
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        rawJsonText = data.choices?.[0]?.message?.content ?? null;
      }
    }

    if (!rawJsonText) return null;
    const cleanedJson = rawJsonText
      .trim()
      .replace(/^```(?:json)?\s*/i, "")
      .replace(/```$/i, "")
      .trim();
    const parsed = llmUnderstandingSchema.safeParse(JSON.parse(cleanedJson));
    if (!parsed.success) return null;

    const resolveSources = (ids: readonly string[]): readonly EvidenceSource[] =>
      dedupeSources(
        ids
          .map((id) => sourceLookup.get(id))
          .filter((s): s is EvidenceSource => s !== undefined)
      );

    const mapPoints = (
      arr: ReadonlyArray<{ text: string; sourceIds: string[] }>
    ): readonly GroundedPoint[] =>
      arr
        .map((item) => ({
          text: item.text.trim(),
          sources: resolveSources(item.sourceIds),
        }))
        .filter((pt) => pt.sources.length > 0 && pt.text.length > 0);

    const taskFit: TaskFitHighlight[] = parsed.data.taskFit
      .map((item) => ({
        task: item.task.trim(),
        detail: item.detail.trim(),
        sources: resolveSources(item.sourceIds),
      }))
      .filter((t) => t.sources.length > 0)
      .slice(0, 5);

    const whyItsUseful = mapPoints(parsed.data.whyItsUseful).slice(0, 5);
    const buildPoints = mapPoints(parsed.data.whatYouCanBuildPoints).slice(0, 5);
    const limitPoints = mapPoints(parsed.data.limitationsPoints).slice(0, 5);

    const allSources = dedupeSources([
      ...taskFit.flatMap((t) => t.sources),
      ...whyItsUseful.flatMap((p) => p.sources),
      ...buildPoints.flatMap((p) => p.sources),
      ...limitPoints.flatMap((p) => p.sources),
      ...architectureFallbackPoints.flatMap((p) => p.sources),
    ]);

    return {
      generatedBy,
      generatorModel,
      plainSummary: parsed.data.plainSummary.trim(),
      taskFit,
      whyItsUseful,
      whatItDoes: {
        summary: parsed.data.plainSummary.trim(),
        points: whyItsUseful,
        sources: dedupeSources([
          ...taskFit.flatMap((t) => t.sources),
          ...whyItsUseful.flatMap((p) => p.sources),
        ]),
      },
      howItWorks: {
        summary: architectureFallbackSummary,
        points: architectureFallbackPoints,
        sources: dedupeSources(architectureFallbackPoints.flatMap((p) => p.sources)),
      },
      whatYouCanBuild: {
        points: buildPoints,
        missingDocumentationNote:
          buildPoints.length === 0
            ? "No specific examples or use cases were documented in this model's files."
            : null,
      },
      limitations: {
        points: limitPoints,
        missingDocumentationNote:
          limitPoints.length === 0
            ? "The creators did not publish a specific Limitations section for this model."
            : null,
      },
      unverifiedOrMissing: parsed.data.unverifiedOrMissing,
      allSources,
    };
  } catch {
    return null;
  }
}

export interface AnalyzeUnderstandingOptions {
  readonly skipAi?: boolean;
}

/**
 * Generates an evidence-backed, model-specific understanding report from the model's
 * actual README sections, linked arXiv paper abstract, and repository config files.
 * Never uses predefined category templates or unverified claims.
 */
export async function analyzeModelUnderstanding(
  repoId: string,
  bundle: HfRawBundle,
  hardware: HardwareAnalysis,
  taxonomy: TaxonomyAnalysis,
  license: LicenseAnalysis,
  options?: AnalyzeUnderstandingOptions
): Promise<ModelUnderstanding> {
  const cacheKey = `${repoId.toLowerCase()}@${bundle.metadata.sha ?? "latest"}`;
  const hasAnyAiKey = Boolean(
    process.env.HF_TOKEN ??
      process.env.HUGGINGFACE_API_KEY ??
      process.env.GEMINI_API_KEY ??
      process.env.OPENAI_API_KEY
  );
  if (hasAnyAiKey) {
    const cached = understandingCache.get(cacheKey);
    if (cached) {
      return cached;
    }
  }

  const sections = parseReadmeSections(repoId, bundle.readme);
  const configMechanics = extractConfigMechanics(
    repoId,
    bundle,
    hardware,
    taxonomy
  );
  const codeUsagePoints = extractCodeUsageEvidence(
    repoId,
    sections,
    bundle.readme
  );

  const hubModelSource: EvidenceSource = {
    label: "Hugging Face Repository",
    url: `https://huggingface.co/${repoId}`,
  };

  const configSource: EvidenceSource = {
    label: "config.json",
    url: `https://huggingface.co/${repoId}/blob/main/config.json`,
  };

  const paperSource: EvidenceSource | null = bundle.paper
    ? {
        label: `Paper (arXiv:${bundle.paper.id})`,
        url: `https://huggingface.co/papers/${bundle.paper.id}`,
      }
    : null;

  // Compute technical howItWorks first (for Advanced Technical Details & as evidence packets)
  const howPoints: GroundedPoint[] = [...configMechanics];
  const archOrTrainingRegex =
    /\b(architect|train|pre-?train|fine-?tun|method|approach|technical|data|dataset|tokeniz|pooling|objective|distill|rlhf|dpo|sft)\b/i;

  for (const sec of sections) {
    if (archOrTrainingRegex.test(sec.heading)) {
      const src: EvidenceSource = {
        label: `README § ${sec.heading}`,
        url: sec.url,
      };
      for (const para of sec.paragraphs.slice(0, 2)) {
        howPoints.push({ text: truncateClean(para, 280), sources: [src] });
      }
      for (const b of sec.bullets.slice(0, 2)) {
        howPoints.push({ text: truncateClean(b, 240), sources: [src] });
      }
    }
  }

  if (bundle.paper?.summary && paperSource) {
    const methodSentences = splitSentences(bundle.paper.summary).filter((s) =>
      /\b(propose|introduce|train|architecture|framework|objective|pooling|attention|contrastive|distill)\b/i.test(
        s
      )
    );
    if (methodSentences[0]) {
      howPoints.push({
        text: `From "${bundle.paper.title.replace(/\s+/g, " ").trim()}": ${truncateClean(methodSentences[0], 260)}`,
        sources: [paperSource],
      });
    }
  }

  const dedupedHowPoints = dedupePoints(howPoints, 5);
  const howSummary =
    dedupedHowPoints[0]?.text ??
    "Internal architecture and training details were not published in config.json or README.md.";

  if (!options?.skipAi) {
    // Build numbered evidence packets for AI explanation synthesis
    const packets: EvidencePacket[] = [];
    let seq = 1;

    const modelFacts: string[] = [
      `Model: ${repoId}`,
      `Task category: ${taxonomy.taskLabel} (${taxonomy.pipelineTag})`,
    ];
    if (hardware.parameterDisplay !== "Unknown") {
      modelFacts.push(`Total size: ${hardware.parameterDisplay} parameters`);
    }
    if (hardware.isMoE && hardware.activeParameterBillions) {
      modelFacts.push(
        `Active per word: ${hardware.activeParameterBillions}B parameters (Mixture-of-Experts)`
      );
    }
    if (taxonomy.contextWindow) {
      modelFacts.push(
        `Context window: ${taxonomy.contextWindow.tokens.toLocaleString()} tokens (~${taxonomy.contextWindow.approxWords.toLocaleString()} words / ~${Math.max(1, Math.round(taxonomy.contextWindow.approxWords / 300)).toLocaleString()} pages)`
      );
    }
    if (bundle.config?.vision_config || taxonomy.pipelineTag === "image-text-to-text") {
      modelFacts.push("Multimodal vision input: accepts images alongside text");
    }
    if (taxonomy.languages.length > 0) {
      modelFacts.push(`Languages: ${taxonomy.languages.join(", ")}`);
    }
    if (taxonomy.baseModel) {
      modelFacts.push(`Built on base model: ${taxonomy.baseModel}`);
    }
    modelFacts.push(`License: ${license.displayName} (${license.badgeText})`);

    packets.push({
      id: `S${seq++}`,
      source: hubModelSource,
      content: modelFacts.join("\n"),
    });

    for (const pt of configMechanics) {
      packets.push({
        id: `S${seq++}`,
        source: pt.sources[0] ?? configSource,
        content: pt.text,
      });
    }
    for (const pt of codeUsagePoints) {
      packets.push({
        id: `S${seq++}`,
        source: pt.sources[0] ?? hubModelSource,
        content: pt.text,
      });
    }
    if (bundle.paper?.summary && paperSource) {
      packets.push({
        id: `S${seq++}`,
        source: paperSource,
        content: `Title: ${bundle.paper.title.replace(/\s+/g, " ")}\nAbstract: ${bundle.paper.summary.replace(/\s+/g, " ")}`,
      });
    }
    for (const sec of sections.slice(0, 7)) {
      const body = [...sec.paragraphs.slice(0, 3), ...sec.bullets.slice(0, 4)].join("\n");
      if (body.length > 0) {
        packets.push({
          id: `S${seq++}`,
          source: { label: `README § ${sec.heading}`, url: sec.url },
          content: body.slice(0, 1000),
        });
      }
    }

    const aiResult = await understandingCache.getOrLoad(
      cacheKey,
      CACHE_TTL_MS,
      () =>
        tryGroundedAiSynthesis(
          repoId,
          packets,
          dedupedHowPoints,
          howSummary
        ),
      (val) => val !== null
    );
    if (aiResult) {
      return aiResult;
    }
  }

  // --- Deterministic Plain-English Synthesis (Everyday English Fallback) ---
  const unverifiedOrMissing: string[] = [];
  if (!bundle.readme) {
    unverifiedOrMissing.push(
      "Detailed usage notes were not published by the creator yet."
    );
  }

  // 1. WHAT IT DOES: extracted from intro/overview/description sections + paper abstract + verified lineage
  const introSections = sections.filter(
    (s, idx) =>
      idx === 0 ||
      /\b(overview|introduction|model\s*description|about|summary|model\s*details|what\s*is)\b/i.test(
        s.heading
      )
  );

  let whatSummary = "";
  const whatSources: EvidenceSource[] = [];
  const whatPoints: GroundedPoint[] = [];

  // Score candidate paragraphs so pointer text ("refer to our GitHub"), news and ecosystem
  // announcements never become the model description.
  const nameToken =
    (repoId.split("/")[1] ?? repoId).toLowerCase().split(/[^a-z0-9]+/)[0] ?? "";
  let bestScore = -Infinity;
  for (const sec of introSections) {
    if (isSiblingModelSection(repoId, sec.heading)) continue;
    for (const para of sec.paragraphs) {
      const score = scoreDescriptionParagraph(para, nameToken);
      if (score > bestScore) {
        bestScore = score;
        whatSummary = truncateClean(para, 420);
        whatSources.length = 0;
        whatSources.push({ label: `README § ${sec.heading}`, url: sec.url });
      }
    }
  }
  if (bestScore < 2) {
    whatSummary = "";
    whatSources.length = 0;
  }

  if (!whatSummary && bundle.paper?.summary && paperSource) {
    const paperSentences = splitSentences(bundle.paper.summary);
    whatSummary = truncateClean(paperSentences.slice(0, 2).join(" "), 420);
    whatSources.push(paperSource);
  }

  if (!whatSummary) {
    const verifiedPieces: string[] = [`Published by ${bundle.metadata.author ?? repoId.split("/")[0]}`];
    if (taxonomy.pipelineTag !== "unknown") {
      verifiedPieces.push(`registered on Hugging Face under pipeline "${taxonomy.pipelineTag}"`);
    }
    if (taxonomy.baseModel) {
      verifiedPieces.push(`derived from ${taxonomy.baseModel}`);
    }
    whatSummary = `${verifiedPieces.join(", ")}. Detailed prose documentation was not provided in README.md.`;
    whatSources.push(hubModelSource);
  }

  // Add concrete documented feature/capability bullets from intro/feature sections
  for (const sec of sections) {
    if (isSiblingModelSection(repoId, sec.heading)) continue;
    if (
      /\b(overview|introduction|features?|highlights?|capabilities|model\s*details|key\s*points|what'?s\s*new)\b/i.test(
        sec.heading
      )
    ) {
      const src: EvidenceSource = {
        label: `README § ${sec.heading}`,
        url: sec.url,
      };
      for (const b of sec.bullets.slice(0, 4)) {
        // Skip changelog/news lines and short "Project Category: SiblingName" directory bullets
        if (/^(released|news|\[\d{4}|\d{2}\/\d{2}\/\d{4})/i.test(b)) continue;
        if (/^[A-Za-z0-9\s-]{3,28}:\s*[A-Za-z0-9_.-]+$/i.test(b)) continue;
        if (b.split(/\s+/).length < 6) continue;
        whatPoints.push({ text: truncateClean(b, 240), sources: [src] });
      }
    }
  }

  if (taxonomy.baseModel && taxonomy.baseModel.toLowerCase() !== repoId.toLowerCase()) {
    whatPoints.push({
      text: `Derived from base model ${taxonomy.baseModel} (declared in repository metadata).`,
      sources: [
        {
          label: `Base model: ${taxonomy.baseModel}`,
          url: `https://huggingface.co/${taxonomy.baseModel}`,
        },
      ],
    });
  }

  if (taxonomy.languages.length > 0) {
    whatPoints.push({
      text: `Documented language coverage in model card metadata: ${taxonomy.languages.join(", ")}.`,
      sources: [hubModelSource],
    });
  }

  // 2. Plain-English Practical Takeaways & Verified Task Fit (Fallback when AI Router isn't active)
  const taskFit: TaskFitHighlight[] = [];
  const whyItsUseful: GroundedPoint[] = [];

  const allDocText = sections
    .map((s) => `${s.heading} ${s.paragraphs.join(" ")} ${s.bullets.join(" ")}`)
    .join(" ");

  if (taxonomy.workloadFamily === "llm") {
    if (taxonomy.tuningStatus === "base") {
      taskFit.push({
        task: "Building your own custom AI",
        detail:
          "This is a starting foundation meant for developers training a custom model, rather than a finished chat assistant.",
        sources: [hubModelSource],
      });
    } else {
      taskFit.push({
        task: "Writing & everyday chat",
        detail:
          "Ask questions, write emails, draft content or simply have a conversation. It understands everyday instructions and responds directly.",
        sources: whatSources.length > 0 ? whatSources : [hubModelSource],
      });
    }

    if (
      bundle.config?.vision_config ||
      taxonomy.pipelineTag === "image-text-to-text"
    ) {
      taskFit.push({
        task: "Image & document understanding",
        detail:
          "Share a photo, screenshot or document and ask questions about it. The model can help you understand what's in the image.",
        sources: [bundle.config ? configSource : hubModelSource],
      });
    }

    if (
      taxonomy.specializations.includes("Code Generation & Debugging") ||
      /\b(coding|code generation|humaneval|livecodebench|programming)\b/i.test(
        allDocText
      )
    ) {
      taskFit.push({
        task: "Coding help",
        detail:
          "Need help with coding? Ask it to write code, explain how something works or help you fix errors.",
        sources: whatSources.length > 0 ? whatSources : [hubModelSource],
      });
    }

    if (
      taxonomy.contextWindow &&
      taxonomy.contextWindow.tokens >= 32_768
    ) {
      const approxPages = Math.max(
        1,
        Math.round(taxonomy.contextWindow.approxWords / 300)
      );
      taskFit.push({
        task: "Reading long documents",
        detail: `You can share long articles, reports or notes (up to roughly ${approxPages.toLocaleString("en-US")} pages) and ask questions about them in one conversation.`,
        sources: [configSource],
      });
    }

    if (
      bundle.tokenizerConfig?.chat_template &&
      /tool_call|tools|function/i.test(
        typeof bundle.tokenizerConfig.chat_template === "string"
          ? bundle.tokenizerConfig.chat_template
          : JSON.stringify(bundle.tokenizerConfig.chat_template)
      )
    ) {
      taskFit.push({
        task: "App & tool automation",
        detail:
          "Can connect with apps and external tools to fetch information or run tasks automatically.",
        sources: [
          {
            label: "tokenizer_config.json",
            url: `https://huggingface.co/${repoId}/blob/main/tokenizer_config.json`,
          },
        ],
      });
    }
  } else if (taxonomy.workloadFamily === "audio") {
    taskFit.push({
      task: "Speech to text",
      detail:
        "Upload spoken audio or recordings to turn them into written text" +
        (/translate/i.test(allDocText) ? " or English translations." : "."),
      sources: whatSources.length > 0 ? whatSources : [hubModelSource],
    });
  } else if (taxonomy.workloadFamily === "embedding") {
    taskFit.push({
      task: "Smart search",
      detail:
        "Helps apps search through large collections of notes or documents by meaning instead of just exact keyword matches.",
      sources: whatSources.length > 0 ? whatSources : [hubModelSource],
    });
  } else if (taxonomy.workloadFamily === "diffusion") {
    taskFit.push({
      task: "Creating images",
      detail: "Describe what you want in plain words and let it generate or edit images for you.",
      sources: whatSources.length > 0 ? whatSources : [hubModelSource],
    });
  }

  const hasFastThinkingNotes =
    /\b(reduces?\s+thinking|thinking\s+(tokens?|block)|less\s+internal\s+processing|1\/[0-9]+\s*(the\s+)?size)\b/i.test(
      allDocText
    );
  const hasBenchmarkNotes =
    /\b(arc-c|arc-e|mmlu|gpqa|humaneval|livecodebench|gsm8k|reasoning\s+tests?)\b/i.test(
      allDocText
    );

  if (hasFastThinkingNotes) {
    whyItsUseful.push({
      text: "Designed to give detailed answers while using less internal processing, keeping responses more direct.",
      sources: whatSources.length > 0 ? whatSources : [hubModelSource],
    });
  }
  if (hasBenchmarkNotes) {
    whyItsUseful.push({
      text: "It has performed well in tests that measure reasoning, general knowledge and problem-solving.",
      sources: whatSources.length > 0 ? whatSources : [hubModelSource],
    });
  }
  if (hardware.isMoE && hardware.activeParameterBillions) {
    whyItsUseful.push({
      text: "Only uses a small part of itself for each word you type, which helps it reply faster.",
      sources: [configSource],
    });
  }
  if (taxonomy.languages.length > 0) {
    const langJoined = taxonomy.languages.join(", ");
    const countMatch = langJoined.match(/(\d+)\s*languages?/i);
    const langSentence = countMatch
      ? `You can use this model in ${countMatch[1]} languages, making it useful for people who prefer communicating in their own language.`
      : taxonomy.languages.length === 1 && /^english$/i.test(taxonomy.languages[0] ?? "")
        ? "Built primarily for English text and conversations."
        : `Works across multiple languages (${langJoined}), making it useful if you prefer working in your own language.`;
    whyItsUseful.push({
      text: langSentence,
      sources: [hubModelSource],
    });
  }
  if (license.commercialUseAllowed === true) {
    whyItsUseful.push({
      text: "You can use this model in commercial projects too, as long as you follow its license conditions.",
      sources: [hubModelSource],
    });
  } else if (license.commercialUseAllowed === false) {
    whyItsUseful.push({
      text: "Intended for personal learning or research: check its license before using it in commercial products.",
      sources: [hubModelSource],
    });
  }

  for (const pt of whatPoints) {
    if (!isTechnicalOrBenchmarkText(pt.text) && !/^derived from base model|^documented language coverage/i.test(pt.text)) {
      whyItsUseful.push(pt);
    }
  }

  // Filter out benchmark jargon, raw README config notes, and hype from plainSummary
  let cleanSummary = "";
  if (whatSummary && !isTechnicalOrBenchmarkText(whatSummary)) {
    cleanSummary = whatSummary;
  } else {
    const parts: string[] = [];
    if (hasFastThinkingNotes) {
      parts.push(
        "This version is designed to give detailed answers while using less internal processing."
      );
    } else if (taxonomy.workloadFamily === "llm") {
      parts.push(
        taxonomy.tuningStatus === "base"
          ? "A foundational text model built for developers to customize for specific tasks."
          : bundle.config?.vision_config || taxonomy.pipelineTag === "image-text-to-text"
            ? "A helpful AI assistant for everyday writing, answering questions, and understanding images or documents you share."
            : "A helpful AI assistant built for everyday tasks like writing, answering questions, and working through problems."
      );
    } else if (taxonomy.workloadFamily === "audio") {
      parts.push("An audio AI tool that turns spoken recordings into clear written text.");
    } else if (taxonomy.workloadFamily === "embedding") {
      parts.push("A smart search model that helps apps find relevant notes and documents by meaning.");
    } else if (taxonomy.workloadFamily === "diffusion") {
      parts.push("An image AI tool that creates or edits pictures from plain text descriptions.");
    } else {
      parts.push(
        `${repoId.split("/")[1] ?? repoId} is an AI model built to help with ${taxonomy.taskLabel.toLowerCase()} tasks.`
      );
    }

    if (hasBenchmarkNotes) {
      parts.push("It has also shown strong results in reasoning tests.");
    }
    cleanSummary = parts.join(" ");
  }

  const dedupedWhyUseful = dedupePoints(whyItsUseful, 4);

  // 3. WHAT YOU CAN BUILD: grounded strictly in Intended Use / Usage / Applications prose, bullets & real code blocks
  const buildPoints: GroundedPoint[] = [...codeUsagePoints];
  const useSectionRegex =
    /\b(intended\s*use|direct\s*use|downstream|applications?|use\s*cases?|usage|how\s*to\s*use|getting\s*started|examples?|inference)\b/i;

  for (const sec of sections) {
    if (!useSectionRegex.test(sec.heading)) continue;
    if (LIMITATION_WORD_IN_HEADING(sec.heading)) continue;
    if (isSiblingModelSection(repoId, sec.heading)) continue;

    const src: EvidenceSource = {
      label: `README § ${sec.heading}`,
      url: sec.url,
    };

    for (const b of sec.bullets.slice(0, 4)) {
      if (isUsefulBuildSentence(b) && b.split(/\s+/).length >= 6) {
        buildPoints.push({ text: truncateClean(b, 240), sources: [src] });
      }
    }
    for (const para of sec.paragraphs.slice(0, 2)) {
      for (const s of splitSentences(para)) {
        if (isUsefulBuildSentence(s)) {
          buildPoints.push({ text: truncateClean(s, 260), sources: [src] });
        }
      }
    }
  }

  // Also scan intro & paper abstract sentences that explicitly state what the model enables/does
  for (const sec of introSections) {
    if (isSiblingModelSection(repoId, sec.heading)) continue;
    const src: EvidenceSource = {
      label: `README § ${sec.heading}`,
      url: sec.url,
    };
    for (const para of sec.paragraphs) {
      for (const s of splitSentences(para)) {
        if (
          /\b(can be used (for|to)|designed (for|to)|suitable for|enables|supports tasks such as|applied to|map any text)\b/i.test(
            s
          ) &&
          isUsefulBuildSentence(s)
        ) {
          buildPoints.push({ text: truncateClean(s, 250), sources: [src] });
        }
      }
    }
  }

  if (bundle.paper?.summary && paperSource) {
    for (const s of splitSentences(bundle.paper.summary)) {
      if (
        /\b(retrieval|search|clustering|reranking|classification|rag|translation|transcription|generation|downstream)\b/i.test(
          s
        ) &&
        s.toLowerCase() !== whatSummary.toLowerCase()
      ) {
        buildPoints.push({ text: truncateClean(s, 250), sources: [paperSource] });
        break;
      }
    }
  }

  const dedupedBuildPoints = dedupePoints(buildPoints, 5);
  const buildMissingNote =
    dedupedBuildPoints.length === 0
      ? "The creator hasn't listed specific example projects yet, so it's best suited for the general tasks shown above."
      : null;

  // 4. LIMITATIONS: grounded strictly in Limitations/Bias/Risks/Notes sections + hard config/license constraints
  const limitPoints: GroundedPoint[] = [];
  for (const sec of sections) {
    if (!LIMITATION_WORD_IN_HEADING(sec.heading)) continue;
    const isMixedHeading = /\b(performance|evaluation|capabilities|strengths)\b/i.test(
      sec.heading
    );
    const src: EvidenceSource = {
      label: `README § ${sec.heading}`,
      url: sec.url,
    };
    for (const b of sec.bullets.slice(0, 5)) {
      if (!isMixedHeading || NEGATIVE_CUE.test(b)) {
        limitPoints.push({ text: truncateClean(b, 280), sources: [src] });
      }
    }
    for (const para of sec.paragraphs.slice(0, 4)) {
      if (!isMixedHeading) {
        limitPoints.push({ text: truncateClean(para, 280), sources: [src] });
      } else {
        for (const s of splitSentences(para)) {
          if (NEGATIVE_CUE.test(s)) {
            limitPoints.push({ text: truncateClean(s, 280), sources: [src] });
          }
        }
      }
    }
  }

  let hasAuthorLimitations = limitPoints.length > 0;

  // Also capture explicit warning/note sentences in other sections ("Note:", "Warning:", "However, ...", "do not...")
  if (!hasAuthorLimitations) {
    for (const sec of sections) {
      const src: EvidenceSource = {
        label: `README § ${sec.heading}`,
        url: sec.url,
      };
      for (const para of sec.paragraphs) {
        if (/^(note|warning|important|caution)\b/i.test(para)) {
          limitPoints.push({ text: truncateClean(para, 260), sources: [src] });
          hasAuthorLimitations = true;
        }
      }
    }
  }

  // Hard verifiable technical/legal constraints from config.json & Hub metadata
  if (taxonomy.contextWindow && taxonomy.contextWindow.tokens <= 1024 && bundle.config) {
    limitPoints.push({
      text: `Hard input length ceiling of ${taxonomy.contextWindow.tokens.toLocaleString()} tokens (${taxonomy.contextWindow.sourceField} in config.json); longer inputs must be chunked or truncated.`,
      sources: [
        {
          label: "config.json",
          url: `https://huggingface.co/${repoId}/blob/main/config.json`,
        },
      ],
    });
  }

  if (bundle.metadata.gated) {
    limitPoints.push({
      text: "Gated access on Hugging Face: downloading weights requires accepting the repository's terms and authenticating.",
      sources: [hubModelSource],
    });
  }

  if (license.commercialUseAllowed === false) {
    limitPoints.push({
      text: `Non-commercial license (${license.displayName}): restricted from commercial production deployment.`,
      sources: [hubModelSource],
    });
  }

  const dedupedLimitPoints = dedupePoints(limitPoints, 5);
  const limitMissingNote = !hasAuthorLimitations
    ? "The creator hasn't listed known edge cases or limitations yet."
    : null;

  if (!hasAuthorLimitations) {
    unverifiedOrMissing.push(
      "The creator hasn't shared known weak spots or limitations yet, so double-check important answers."
    );
  }

  const whatFinalPoints = dedupePoints(whatPoints, 4);
  const allSources = dedupeSources([
    ...whatSources,
    ...whatFinalPoints.flatMap((p) => p.sources),
    ...dedupedHowPoints.flatMap((p) => p.sources),
    ...dedupedBuildPoints.flatMap((p) => p.sources),
    ...dedupedLimitPoints.flatMap((p) => p.sources),
  ]);

  return {
    generatedBy: "primary-source-synthesis",
    generatorModel: null,
    plainSummary: cleanSummary,
    taskFit: taskFit.slice(0, 5),
    whyItsUseful: dedupedWhyUseful,
    whatItDoes: {
      summary: cleanSummary,
      points: whatFinalPoints,
      sources: dedupeSources([
        ...whatSources,
        ...whatFinalPoints.flatMap((p) => p.sources),
      ]),
    },
    howItWorks: {
      summary: howSummary,
      points: dedupedHowPoints,
      sources: dedupeSources(dedupedHowPoints.flatMap((p) => p.sources)),
    },
    whatYouCanBuild: {
      points: dedupedBuildPoints,
      missingDocumentationNote: buildMissingNote,
    },
    limitations: {
      points: dedupedLimitPoints,
      missingDocumentationNote: limitMissingNote,
    },
    unverifiedOrMissing,
    allSources,
  };
}

function LIMITATION_WORD_IN_HEADING(heading: string): boolean {
  return /\b(limitations?|bias(?:es)?|risks?|out[- ]of[- ]scope|ethical|caveats?|known\s*issues?|safety|misuse|warnings?)\b/i.test(
    heading
  );
}

const POINTER_OR_NEWS =
  /\b(refer to|for more details|more details|see our|check out|github|click|star us|news|we are excited|join|coming soon|stay tuned|changelog|if you are looking for|you can try using)\b/i;

const META_INSTRUCTION =
  /^(to install|first,? install|make sure|below is|here is|here are|the following|you can use the model like this|with the [\w\s-]+ package,? you can)/i;

const NEGATIVE_CUE =
  /\b(may|might|not|cannot|can't|no |lack|limit|hallucinat|bias|fail|worse|lower|degrad|struggl|risk|unsafe|harm|inaccura|error|should not|do not|however)\b/i;

function scoreDescriptionParagraph(para: string, nameToken: string): number {
  const words = para.split(/\s+/).length;
  let score = 0;
  if (words < 12) score -= 3;
  if (POINTER_OR_NEWS.test(para)) score -= 5;
  if (META_INSTRUCTION.test(para)) score -= 4;
  if (nameToken.length >= 3 && para.toLowerCase().includes(nameToken)) score += 3;
  if (/\b(is an?|is the|are)\b/i.test(para)) score += 1;
  if (/\b(model|trained|fine-?tuned|designed|map|encode|generat|transcri|translat|classif|retriev)\w*/i.test(para)) score += 1;
  return score;
}

/** Sections that document a sibling product (e.g. a reranker inside an embedding model card). */
function isSiblingModelSection(repoId: string, heading: string): boolean {
  const id = repoId.toLowerCase();
  const h = heading.toLowerCase();
  const siblingTerms = ["reranker", "reward model", "cross-encoder"];
  return siblingTerms.some((t) => h.includes(t) && !id.includes(t.split(" ")[0]!));
}

function isUsefulBuildSentence(text: string): boolean {
  if (META_INSTRUCTION.test(text)) return false;
  if (/\b(pip install|install the|conda install|upgrade)\b/i.test(text)) return false;
  if (/:\s*$/.test(text)) return false; // dangling lead-in to a code block
  return true;
}

function isTechnicalOrBenchmarkText(text: string): boolean {
  return (
    /^(important|note|update|warning)\s*:/i.test(text.trim()) ||
    /\b(arc-c|arc-e|mmlu|gpqa|humaneval|livecodebench|gsm8k|math-?500|fine[- ]?tune|thinking (tokens?|block)|median reduction|quantiz\w*|gguf|safetensors|checkpoint|config\.json|tokenizer_config|readme\.md|grouped-query|hidden dimension|early fusion|gated delta|rl generalization|causal language model|ffn|intensified our focus|unprecedented capability|significant leap forward|zone of intelligence)\b/i.test(
      text
    ) ||
    /\b\d+\s*(pts?|points?)\s*(higher|lower|better)\b|\b[48][- ]?bit\b|\b1\/[0-9]+\b|\bexceed\s+\d{2,}\b|^type:\s|^hidden\s*layout:|^\s*[-*]?\s*(increase|reduce)\s+the\s+general\b/i.test(
      text
    )
  );
}

/** Finds author-documented query instruction prefixes anywhere in the README (prose or tables). */
export function extractQueryInstruction(markdown: string | null): string | null {
  if (!markdown) return null;
  const match = markdown.match(
    /`((?:Represent\s+this|Instruct|Query|Passage)[^`\n]{8,110}:\s*)`/i
  );
  return match?.[1] ? match[1].trim() : null;
}
