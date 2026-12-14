import { classifyWorkloadFamily } from "./hardware-engine";
import type {
  ContextWindowInfo,
  HfConfigJson,
  HfModelApiResponse,
  TaxonomyAnalysis,
  TuningStatus,
} from "./types";

interface PipelineSpec {
  readonly label: string;
  readonly category: string;
  readonly isGenerativeText: boolean;
  readonly defaultUseCases: readonly string[];
}

const PIPELINE_MAP = new Map<string, PipelineSpec>([
  [
    "text-generation",
    {
      label: "Text Generation (LLM)",
      category: "Language Model",
      isGenerativeText: true,
      defaultUseCases: ["Text generation & drafting", "Question answering & synthesis"],
    },
  ],
  [
    "image-text-to-text",
    {
      label: "Vision-Language (Multimodal)",
      category: "Multimodal LLM",
      isGenerativeText: true,
      defaultUseCases: [
        "Document, chart & screenshot understanding (OCR/VQA)",
        "Multimodal chat over images and text",
      ],
    },
  ],
  [
    "text2text-generation",
    {
      label: "Text-to-Text Generation",
      category: "Seq2Seq Model",
      isGenerativeText: true,
      defaultUseCases: ["Structured text rewriting", "Translation & summarization"],
    },
  ],
  [
    "automatic-speech-recognition",
    {
      label: "Speech-to-Text (ASR)",
      category: "Audio Model",
      isGenerativeText: false,
      defaultUseCases: [
        "Meeting, podcast & call transcription",
        "Automated subtitle / caption generation",
      ],
    },
  ],
  [
    "feature-extraction",
    {
      label: "Text Embeddings",
      category: "Embedding Model",
      isGenerativeText: false,
      defaultUseCases: [
        "Vector database indexing & semantic search",
        "Dense document retrieval for RAG pipelines",
      ],
    },
  ],
  [
    "sentence-similarity",
    {
      label: "Sentence Embeddings & Similarity",
      category: "Embedding Model",
      isGenerativeText: false,
      defaultUseCases: [
        "RAG passage retrieval & semantic ranking",
        "Clustering, deduplication & FAQ matching",
      ],
    },
  ],
  [
    "text-classification",
    {
      label: "Text Classification",
      category: "Encoder Classifier",
      isGenerativeText: false,
      defaultUseCases: [
        "High-throughput intent, sentiment & topic routing",
        "Moderation or reranking pipelines",
      ],
    },
  ],
  [
    "token-classification",
    {
      label: "Token Classification (NER)",
      category: "Encoder Classifier",
      isGenerativeText: false,
      defaultUseCases: [
        "Named Entity Recognition (names, orgs, dates)",
        "PII detection & redaction",
      ],
    },
  ],
  [
    "text-to-image",
    {
      label: "Text-to-Image Generation",
      category: "Diffusion Model",
      isGenerativeText: false,
      defaultUseCases: [
        "Visual illustration & design concepting",
        "Synthetic image generation from text prompts",
      ],
    },
  ],
  [
    "text-to-speech",
    {
      label: "Text-to-Speech (TTS)",
      category: "Audio Synthesis",
      isGenerativeText: false,
      defaultUseCases: [
        "Natural voice narration & accessibility audio",
        "Real-time voice assistant output",
      ],
    },
  ],
  [
    "fill-mask",
    {
      label: "Masked Language Encoder",
      category: "Encoder Backbone",
      isGenerativeText: false,
      defaultUseCases: [
        "Fine-tuning backbone for custom classifiers or NER",
        "Domain-specific representation learning",
      ],
    },
  ],
  [
    "summarization",
    {
      label: "Document Summarization",
      category: "Seq2Seq Model",
      isGenerativeText: false,
      defaultUseCases: ["Article, report & transcript condensation"],
    },
  ],
  [
    "translation",
    {
      label: "Machine Translation",
      category: "Seq2Seq Model",
      isGenerativeText: false,
      defaultUseCases: ["Cross-lingual text localization"],
    },
  ],
]);

const ISO_LANG_NAMES: Record<string, string> = {
  en: "English",
  zh: "Chinese",
  es: "Spanish",
  fr: "French",
  de: "German",
  ja: "Japanese",
  ko: "Korean",
  ru: "Russian",
  ar: "Arabic",
  pt: "Portuguese",
  it: "Italian",
  hi: "Hindi",
  vi: "Vietnamese",
  multilingual: "Multilingual",
};

const INSTRUCT_TAGS = new Set([
  "conversational",
  "chat",
  "instruct",
  "instruction-tuned",
  "sft",
  "rlhf",
  "dpo",
]);

const INSTRUCT_NAME_TOKENS = new Set([
  "instruct",
  "chat",
  "it",
  "assistant",
  "sft",
  "rlhf",
  "dpo",
  "hermes",
  "orca",
]);

const QUANTIZATION_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/(?:^|[-_.\s])gguf(?:$|[-_.\s])/i, "GGUF (CPU / Apple Silicon / llama.cpp)"],
  [/(?:^|[-_.\s])awq(?:$|[-_.\s])/i, "AWQ (4-bit GPU Quantized)"],
  [/(?:^|[-_.\s])gptq(?:$|[-_.\s])/i, "GPTQ (4-bit GPU Quantized)"],
  [/(?:^|[-_.\s])exl2(?:$|[-_.\s])/i, "EXL2 (ExLlamaV2 Quantized)"],
  [/(?:^|[-_.\s])fp8(?:$|[-_.\s])/i, "FP8 (8-bit Floating Point)"],
  [/(?:^|[-_.\s])bnb[-_]?4bit(?:$|[-_.\s])/i, "bitsandbytes 4-bit"],
  [/(?:^|[-_.\s])mlx(?:$|[-_.\s])/i, "MLX (Apple Silicon Optimized)"],
];

function tokenizeName(repoId: string): Set<string> {
  const modelPart = repoId.includes("/") ? repoId.split("/")[1] ?? repoId : repoId;
  const tokens = modelPart
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 0);
  return new Set(tokens);
}

export function extractContextWindow(
  config: HfConfigJson | null
): ContextWindowInfo | null {
  if (!config) {
    return null;
  }

  // Prefer nested text_config / language_config (VLMs like Qwen3.5, Qwen4, Gemma 3) before top-level keys
  const candidates: ReadonlyArray<readonly [string, number | undefined]> = [
    ["text_config.max_position_embeddings", config.text_config?.max_position_embeddings],
    ["language_config.max_position_embeddings", config.language_config?.max_position_embeddings],
    ["text_config.seq_length", config.text_config?.seq_length],
    ["language_config.seq_length", config.language_config?.seq_length],
    ["text_config.model_max_length", config.text_config?.model_max_length],
    ["language_config.model_max_length", config.language_config?.model_max_length],
    ["max_position_embeddings", config.max_position_embeddings],
    ["seq_length", config.seq_length],
    ["max_seq_len", config.max_seq_len],
    ["n_positions", config.n_positions],
    ["model_max_length", config.model_max_length],
    ["max_source_positions", config.max_source_positions],
  ];

  for (const [sourceField, value] of candidates) {
    if (
      typeof value === "number" &&
      Number.isFinite(value) &&
      value > 0 &&
      value <= 100_000_000
    ) {
      return {
        tokens: Math.round(value),
        approxWords: Math.round(value * 0.75),
        sourceField,
      };
    }
  }

  return null;
}

function extractBaseModel(metadata: HfModelApiResponse): string | null {
  const raw = metadata.cardData?.base_model;
  if (typeof raw === "string" && raw.trim().length > 0) {
    return raw.trim();
  }
  if (Array.isArray(raw) && raw.length > 0 && raw[0]) {
    return raw[0].trim();
  }
  for (const tag of metadata.tags ?? []) {
    if (tag.startsWith("base_model:") && !tag.startsWith("base_model:quantized:") && !tag.startsWith("base_model:finetune:") && !tag.startsWith("base_model:adapter:")) {
      return tag.slice("base_model:".length).trim();
    }
  }
  return null;
}

function extractLanguages(metadata: HfModelApiResponse): readonly string[] {
  const codes = new Set<string>();
  const rawLang = metadata.cardData?.language;
  if (typeof rawLang === "string") {
    codes.add(rawLang.toLowerCase().trim());
  } else if (Array.isArray(rawLang)) {
    for (const l of rawLang) {
      if (l) codes.add(l.toLowerCase().trim());
    }
  }

  for (const tag of metadata.tags ?? []) {
    const lower = tag.toLowerCase().trim();
    if (ISO_LANG_NAMES[lower]) {
      codes.add(lower);
    }
  }

  if (codes.size > 6) {
    return [`Multilingual (${codes.size} languages)`];
  }

  const names: string[] = [];
  for (const code of codes) {
    names.push(ISO_LANG_NAMES[code] ?? code.toUpperCase());
  }
  return names;
}

function detectQuantization(
  repoId: string,
  tagSet: ReadonlySet<string>
): string | null {
  for (const [pattern, label] of QUANTIZATION_PATTERNS) {
    if (pattern.test(repoId)) {
      return label;
    }
  }
  if (tagSet.has("gguf")) return "GGUF (CPU / Apple Silicon / llama.cpp)";
  if (tagSet.has("awq")) return "AWQ (4-bit GPU Quantized)";
  if (tagSet.has("gptq")) return "GPTQ (4-bit GPU Quantized)";
  if (tagSet.has("mlx")) return "MLX (Apple Silicon Optimized)";
  return null;
}

function detectSpecializations(
  nameTokens: ReadonlySet<string>,
  tagSet: ReadonlySet<string>
): readonly string[] {
  const found = new Set<string>();

  if (nameTokens.has("coder") || nameTokens.has("code") || tagSet.has("code")) {
    found.add("Code Generation & Debugging");
  }
  if (nameTokens.has("math") || tagSet.has("math")) {
    found.add("Mathematical Reasoning");
  }
  if (
    nameTokens.has("vl") ||
    nameTokens.has("vision") ||
    tagSet.has("image-text-to-text") ||
    tagSet.has("vision")
  ) {
    found.add("Vision / Multimodal");
  }
  if (
    nameTokens.has("r1") ||
    nameTokens.has("thinking") ||
    nameTokens.has("reasoning") ||
    tagSet.has("reasoning")
  ) {
    found.add("Step-by-Step Reasoning");
  }
  if (nameTokens.has("med") || nameTokens.has("biomed") || tagSet.has("medical")) {
    found.add("Biomedical / Clinical");
  }
  if (nameTokens.has("moe") || tagSet.has("moe")) {
    found.add("Mixture-of-Experts (MoE)");
  }

  return Array.from(found);
}

function inferPipelineFromArchitecture(
  architecture: string | null,
  modelType: string | null,
  config: HfConfigJson | null
): string | null {
  const arch = (architecture ?? "").toLowerCase();
  const type = (modelType ?? "").toLowerCase();

  if (arch.includes("forcausallm") || arch.includes("lmheadmodel")) {
    return "text-generation";
  }
  if (arch.includes("forconditionalgeneration")) {
    if (type.includes("whisper") || arch.includes("whisper")) {
      return "automatic-speech-recognition";
    }
    if (
      config?.text_config ||
      config?.language_config ||
      arch.includes("vl") ||
      arch.includes("vision")
    ) {
      return "image-text-to-text";
    }
    return "text2text-generation";
  }
  if (arch.includes("forsequenceclassification")) {
    return "text-classification";
  }
  if (arch.includes("fortokenclassification")) {
    return "token-classification";
  }
  if (arch.includes("formaskedlm")) {
    return "fill-mask";
  }
  if (
    arch === "bertmodel" ||
    arch === "xlmrobertamodel" ||
    arch === "mpnetmodel" ||
    arch === "nomicbertmodel"
  ) {
    return "feature-extraction";
  }
  if (
    type.includes("llama") ||
    type.includes("qwen") ||
    type.includes("mistral") ||
    type.includes("deepseek") ||
    type.includes("gemma") ||
    type.includes("bailing")
  ) {
    return "text-generation";
  }

  return null;
}

export function analyzeTaxonomy(
  repoId: string,
  metadata: HfModelApiResponse,
  config: HfConfigJson | null,
  parameterBillions: number | null,
  readmeHighlights: readonly string[] = []
): TaxonomyAnalysis {
  const architecture =
    config?.architectures?.[0] ?? metadata.config?.architectures?.[0] ?? null;
  const modelType =
    config?.model_type ?? metadata.config?.model_type ?? null;

  const explicitPipeline =
    metadata.pipeline_tag ?? metadata.cardData?.pipeline_tag ?? null;
  const rawPipelineTag =
    explicitPipeline ??
    inferPipelineFromArchitecture(architecture, modelType, config) ??
    "unknown";
  const normalizedPipeline = rawPipelineTag.toLowerCase().trim();
  const pipelineSpec = PIPELINE_MAP.get(normalizedPipeline);
  const workloadFamily = classifyWorkloadFamily(
    { ...metadata, pipeline_tag: rawPipelineTag },
    config
  );

  const tagSet = new Set(
    (metadata.tags ?? []).map((t) => t.toLowerCase().trim())
  );
  const nameTokens = tokenizeName(repoId);

  const contextWindow = extractContextWindow(config);
  const quantizationFormat = detectQuantization(repoId, tagSet);
  const specializations = detectSpecializations(nameTokens, tagSet);
  const baseModel = extractBaseModel(metadata);
  const languages = extractLanguages(metadata);

  const isGenerative = pipelineSpec?.isGenerativeText ?? false;
  let tuningStatus: TuningStatus = "not-applicable";
  let baseModelWarning: string | null = null;

  if (isGenerative) {
    const hasInstructTag = Array.from(INSTRUCT_TAGS).some((t) => tagSet.has(t));
    const hasInstructToken = Array.from(INSTRUCT_NAME_TOKENS).some((t) =>
      nameTokens.has(t)
    );
    const hasBaseMarker = nameTokens.has("base") || nameTokens.has("pt");

    if ((hasInstructTag || hasInstructToken) && !hasBaseMarker) {
      tuningStatus = "instruct";
    } else {
      tuningStatus = "base";
      baseModelWarning =
        "Base Model Alert: Pretrained foundation checkpoint (not chat/instruction-tuned); predicts text continuations rather than answering questions directly.";
    }
  }

  const useCases = new Set<string>();
  const caveats = new Set<string>();

  // 1. Prefer genuine model-specific highlights extracted from README when present!
  for (const h of readmeHighlights.slice(0, 3)) {
    useCases.add(h);
  }

  // 2. Add concrete model-specific factual traits (languages, context window, vector dim, lineage)
  if (workloadFamily === "embedding") {
    if (typeof config?.hidden_size === "number") {
      useCases.add(
        `Produces ${config.hidden_size}-dimensional dense vectors for semantic search & RAG`
      );
    }
    if (contextWindow) {
      useCases.add(
        `Encodes chunks up to ${contextWindow.tokens.toLocaleString()} tokens (~${contextWindow.approxWords.toLocaleString()} words) per pass`
      );
      if (contextWindow.tokens <= 512) {
        caveats.add(
          `Short Input Window (${contextWindow.tokens} tokens): Longer documents are truncated; split text into ≤${Math.round(contextWindow.tokens * 0.8)}-token chunks before embedding.`
        );
      }
    }
    caveats.add(
      "Encoder-only model: Generates vector embeddings for similarity/retrieval: it cannot chat or generate text."
    );
  } else if (workloadFamily === "audio") {
    for (const item of pipelineSpec?.defaultUseCases ?? []) {
      useCases.add(item);
    }
    if (languages.length > 0) {
      useCases.add(`Supports ${languages.join(", ")} audio processing`);
    }
  } else if (isGenerative) {
    if (useCases.size < 3) {
      if (specializations.includes("Code Generation & Debugging")) {
        useCases.add("Code generation, repository refactoring, and debugging");
      }
      if (specializations.includes("Vision / Multimodal")) {
        useCases.add("Visual Q&A across images, UI screenshots, and scanned documents");
      }
      if (specializations.includes("Step-by-Step Reasoning")) {
        useCases.add("Multi-step math, logic, and structured problem solving");
      }
      if (parameterBillions !== null && parameterBillions < 3) {
        useCases.add("Fast structured JSON extraction, classification, and edge/on-device inference");
      } else if (parameterBillions !== null && parameterBillions <= 14) {
        useCases.add("Local RAG question answering, summarization, and private chat");
      } else if (parameterBillions !== null && parameterBillions > 14) {
        useCases.add("High-accuracy synthesis, complex instruction following, and agentic tool use");
      }
    }

    if (contextWindow && contextWindow.tokens >= 32_768) {
      useCases.add(
        `Long-context processing up to ${contextWindow.tokens.toLocaleString()} tokens (~${contextWindow.approxWords.toLocaleString()} words)`
      );
      caveats.add(
        `Long-Context Memory Scaling: Filling all ${contextWindow.tokens.toLocaleString()} tokens substantially increases KV-cache RAM/VRAM above baseline weight size.`
      );
    }

    if (parameterBillions !== null && parameterBillions < 3) {
      caveats.add(
        "Small Parameter Budget (<3B): Great for focused extraction or routing, but prone to hallucinations on open-ended knowledge or deep multi-step reasoning."
      );
    } else if (parameterBillions !== null && parameterBillions > 32) {
      caveats.add(
        "Large Footprint (>32B): Requires workstation/cloud VRAM or high-memory Apple Silicon unless served via a hosted API."
      );
    }

    if (baseModelWarning) {
      caveats.add(baseModelWarning);
    }
  }

  if (useCases.size === 0) {
    for (const item of pipelineSpec?.defaultUseCases ?? [
      `Specialized ${formatUnknownPipeline(rawPipelineTag).toLowerCase()} inference`,
    ]) {
      useCases.add(item);
    }
  }

  if (quantizationFormat) {
    caveats.add(
      `Pre-Quantized Checkpoint (${quantizationFormat}): Ensure your runtime natively supports this weight format.`
    );
  }

  if (metadata.gated) {
    caveats.add(
      "Gated Repository: Requires accepting the publisher's terms on Hugging Face and passing an access token to download weights."
    );
  }

  return {
    pipelineTag: rawPipelineTag,
    workloadFamily,
    taskLabel: pipelineSpec?.label ?? formatUnknownPipeline(rawPipelineTag),
    taskCategory: pipelineSpec?.category ?? "Specialized AI Model",
    architecture,
    modelType,
    baseModel,
    languages,
    tuningStatus,
    baseModelWarning,
    quantizationFormat,
    specializations,
    contextWindow,
    idealUseCases: Array.from(useCases).slice(0, 5),
    caveats: Array.from(caveats),
  };
}

function formatUnknownPipeline(tag: string): string {
  if (!tag || tag === "unknown") {
    return "Unspecified Task";
  }
  return tag
    .split("-")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}
