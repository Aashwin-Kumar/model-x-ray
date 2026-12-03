export interface GuideSection {
  readonly heading: string;
  readonly paragraphs: readonly string[];
  readonly bullets?: readonly string[];
}

export interface GuideReference {
  readonly label: string;
  readonly url: string;
}

export interface GuideArticle {
  readonly slug: string;
  readonly title: string;
  readonly description: string;
  readonly category: string;
  readonly readingTimeMinutes: number;
  readonly publishedAt: string;
  readonly updatedAt: string;
  readonly targetKeyword: string;
  readonly summary: string;
  readonly sections: readonly GuideSection[];
  readonly relatedModels: readonly { readonly repoId: string; readonly label: string }[];
  readonly references: readonly GuideReference[];
}

export const EDITORIAL_GUIDES: readonly GuideArticle[] = [
  {
    slug: "how-to-evaluate-an-open-source-ai-model",
    title: "How to Evaluate an Open Source AI Model Before Deploying It",
    description:
      "A practical engineering checklist for evaluating open-source AI models: hardware memory budgets, license terms, architecture, and benchmark verification.",
    category: "Evaluation",
    readingTimeMinutes: 6,
    publishedAt: "2026-11-26",
    updatedAt: "2026-11-26",
    targetKeyword: "how to evaluate an open source LLM",
    summary:
      "Before downloading gigabytes of weights, verify four non-negotiables: memory fit on your target hardware, commercial license compatibility, task alignment, and reproducible benchmarks.",
    sections: [
      {
        heading: "1. Start with hardware and memory math, not leaderboard rank",
        paragraphs: [
          "The most capable model on a public leaderboard is useless if it cannot fit into your available GPU VRAM or unified memory with room left for context KV-cache.",
          "As a baseline, an FP16/BF16 model requires roughly 2 bytes per parameter for weights alone, plus activation and KV-cache overhead. A 7B parameter model in FP16 occupies ~14 GB before context memory, whereas a 4-bit quantized checkpoint drops weight memory to ~4–4.5 GB.",
        ],
        bullets: [
          "Check exact tensor file sizes in the repository rather than relying on model-name guesses.",
          "Account for your target context window (4K vs 32K+ tokens increases KV-cache memory).",
          "Verify whether GGUF, MLX, or AWQ/GPTQ checkpoints already exist for your runtime.",
        ],
      },
      {
        heading: "2. Audit license terms for commercial and redistribution rights",
        paragraphs: [
          "Open-weights does not automatically mean open-source. Permissive licenses like Apache 2.0 and MIT allow commercial use with minimal friction, whereas custom community licenses may impose monthly active user caps or acceptable-use restrictions.",
        ],
      },
      {
        heading: "3. Separate verified metrics from marketing claims",
        paragraphs: [
          "Check whether evaluation scores come from structured model-index metadata or reproducible harnesses like lm-evaluation-harness, and verify whether the model is a base pretrained checkpoint or an instruction-tuned variant.",
        ],
      },
    ],
    relatedModels: [
      { repoId: "mistralai/Mistral-7B-Instruct-v0.3", label: "Mistral 7B Instruct v0.3" },
      { repoId: "Qwen/Qwen3.5-0.8B", label: "Qwen 3.5 0.8B" },
    ],
    references: [
      { label: "Hugging Face Model Cards Documentation", url: "https://huggingface.co/docs/hub/model-cards" },
      { label: "EleutherAI lm-evaluation-harness", url: "https://github.com/EleutherAI/lm-evaluation-harness" },
    ],
  },
  {
    slug: "how-to-read-a-hugging-face-model-card",
    title: "How to Read a Hugging Face Model Card Like an ML Engineer",
    description:
      "Learn how to inspect Hugging Face repositories: config.json architecture fields, safetensors metadata, model-index benchmarks, and license tags.",
    category: "Hugging Face",
    readingTimeMinutes: 5,
    publishedAt: "2026-11-26",
    updatedAt: "2026-11-26",
    targetKeyword: "how to analyze a Hugging Face model",
    summary:
      "A Hugging Face repository contains far more signal than its README prose. Knowing where to look in config.json, safetensors headers, and YAML frontmatter prevents costly deployment surprises.",
    sections: [
      {
        heading: "YAML frontmatter and library tags",
        paragraphs: [
          "At the top of README.md, YAML frontmatter declares license identifiers, language coverage, pipeline_tag, and structured model-index evaluation results.",
          "The library_name tag (such as transformers, diffusers, sentence-transformers, or mlx) indicates which runtime ecosystem the publisher targets.",
        ],
      },
      {
        heading: "Inspecting config.json for true architecture specs",
        paragraphs: [
          "config.json reveals the ground truth about hidden_size, num_hidden_layers, num_key_value_heads (Grouped-Query Attention), sliding_window, and max_position_embeddings.",
          "For Mixture-of-Experts (MoE) models, config.json also records num_local_experts and num_experts_per_tok so you can distinguish total memory footprint from active compute per token.",
        ],
      },
    ],
    relatedModels: [
      { repoId: "meta-llama/Llama-3.1-8B-Instruct", label: "Llama 3.1 8B Instruct" },
      { repoId: "BAAI/bge-large-en-v1.5", label: "BGE Large EN v1.5" },
    ],
    references: [
      { label: "Hugging Face Hub API Docs", url: "https://huggingface.co/docs/hub/api" },
      { label: "Safetensors Format Specification", url: "https://huggingface.co/docs/safetensors/index" },
    ],
  },
  {
    slug: "understanding-llm-parameters",
    title: "Understanding LLM Parameters: Total vs. Active, Memory & Speed",
    description:
      "What 0.8B, 7B, and 70B parameters actually mean for VRAM usage, inference latency, and Mixture-of-Experts (MoE) vs. dense architectures.",
    category: "Architecture",
    readingTimeMinutes: 5,
    publishedAt: "2026-11-26",
    updatedAt: "2026-11-26",
    targetKeyword: "how to understand AI model parameters",
    summary:
      "Parameter count is the single most cited number on model releases, yet it behaves very differently depending on precision, dense vs. MoE routing, and memory bandwidth.",
    sections: [
      {
        heading: "Why parameter count drives memory bandwidth",
        paragraphs: [
          "During autoregressive token generation, each output token requires reading model weights from memory. On consumer GPUs and Apple Silicon, generation speed (tokens/sec) is typically memory-bandwidth bound rather than compute bound.",
          "Smaller models (0.5B–3B) run effortlessly on laptops and edge devices, while 7B–9B models represent the sweet spot for 8–16 GB systems when quantized.",
        ],
      },
      {
        heading: "Dense models vs. Mixture-of-Experts (MoE)",
        paragraphs: [
          "In a dense model, every parameter participates in every forward pass. In an MoE model, only a subset of expert parameters is active per token, giving faster inference per token while still requiring enough RAM/VRAM to hold all total weights.",
        ],
      },
    ],
    relatedModels: [
      { repoId: "Qwen/Qwen3.5-0.8B", label: "Qwen 3.5 0.8B" },
      { repoId: "deepseek-ai/DeepSeek-R1-Distill-Qwen-7B", label: "DeepSeek R1 Distill Qwen 7B" },
    ],
    references: [
      { label: "Transformer Inference Arithmetic (Hugging Face)", url: "https://huggingface.co/docs/transformers/perf_infer_gpu_one" },
    ],
  },
  {
    slug: "how-to-compare-two-ai-models",
    title: "How to Compare Two AI Models Objectively",
    description:
      "Compare open-source AI models across hardware fit, task specialization, context window, license terms, and latency instead of relying on hype.",
    category: "Comparison",
    readingTimeMinutes: 5,
    publishedAt: "2026-11-26",
    updatedAt: "2026-11-26",
    targetKeyword: "how to compare AI models",
    summary:
      "Comparing models effectively means normalizing for parameter size, precision, task family, and deployment constraints before looking at benchmark deltas.",
    sections: [
      {
        heading: "Match the task family and tuning stage first",
        paragraphs: [
          "Never compare a base pretrained model directly against an instruction-tuned chat model on assistant prompts, or compare a specialized code/embedding model against a general-purpose chat model outside its domain.",
        ],
      },
      {
        heading: "Compare on the same hardware budget",
        paragraphs: [
          "A quantized 14B model and an FP16 7B model may occupy similar VRAM (~8–14 GB) but exhibit very different reasoning quality and tokens-per-second throughput.",
        ],
      },
    ],
    relatedModels: [
      { repoId: "mistralai/Mistral-7B-Instruct-v0.3", label: "Mistral 7B Instruct v0.3" },
      { repoId: "google/gemma-2-9b-it", label: "Gemma 2 9B IT" },
    ],
    references: [
      { label: "Open LLM Leaderboard Methodology", url: "https://huggingface.co/docs/leaderboards/open_llm_leaderboard/about" },
    ],
  },
  {
    slug: "what-are-ai-model-benchmarks",
    title: "What Are AI Model Benchmarks (and When Not to Trust Them)",
    description:
      "Understand MMLU, HumanEval, GSM8K, MATH, and GPQA: what each benchmark measures, common pitfalls like data contamination, and how to read scores.",
    category: "Benchmarks",
    readingTimeMinutes: 6,
    publishedAt: "2026-11-26",
    updatedAt: "2026-11-26",
    targetKeyword: "AI model benchmarks",
    summary:
      "Benchmarks provide a structured baseline for reasoning, coding, and knowledge recall, but prompt formatting, few-shot settings, and dataset contamination can skew comparisons.",
    sections: [
      {
        heading: "Common benchmark families",
        paragraphs: [
          "Knowledge & general reasoning benchmarks (MMLU, MMLU-Pro, GPQA) test broad academic and domain recall. Math benchmarks (GSM8K, MATH) measure multi-step symbolic reasoning. Coding benchmarks (HumanEval, MBPP, LiveCodeBench) evaluate functional code synthesis against unit tests.",
        ],
      },
      {
        heading: "Why evaluation harness settings matter",
        paragraphs: [
          "A 0-shot vs 5-shot prompt or different chat template can shift scores by several percentage points. Always compare scores generated under identical evaluation protocols and test on your own domain prompts.",
        ],
      },
    ],
    relatedModels: [
      { repoId: "Qwen/Qwen2.5-Coder-7B-Instruct", label: "Qwen 2.5 Coder 7B Instruct" },
      { repoId: "meta-llama/Llama-3.1-8B-Instruct", label: "Llama 3.1 8B Instruct" },
    ],
    references: [
      { label: "Hugging Face Open LLM Leaderboard Docs", url: "https://huggingface.co/docs/leaderboards/open_llm_leaderboard/about" },
    ],
  },
  {
    slug: "best-open-source-ai-models-for-different-tasks",
    title: "Best Open Source AI Models by Task: Chat, Coding, Speech & Embeddings",
    description:
      "How to pick the right open-source model family for general chat, code generation, speech-to-text, and RAG embeddings.",
    category: "Model Selection",
    readingTimeMinutes: 6,
    publishedAt: "2026-11-26",
    updatedAt: "2026-11-26",
    targetKeyword: "best open source AI models",
    summary:
      "No single open-source model wins every workload. Matching the model architecture to your exact task (chat, code, embeddings, or audio) cuts compute costs dramatically.",
    sections: [
      {
        heading: "Compact & everyday instruction models",
        paragraphs: [
          "Sub-3B models like Qwen 3.5 0.8B are ideal for fast local summarization, classification, and edge devices, while 7B–9B models (Mistral 7B, Llama 3.1 8B, Gemma 2 9B) balance strong instruction following with single-GPU affordability.",
        ],
      },
      {
        heading: "Specialized coding, speech, and retrieval models",
        paragraphs: [
          "Code-tuned models outperform general chat models of the same size on repository completion. For speech transcription, dedicated encoder-decoder models like Whisper Large v3 remain the standard, while RAG pipelines benefit most from compact embedding models like BGE Large.",
        ],
      },
    ],
    relatedModels: [
      { repoId: "openai/whisper-large-v3", label: "Whisper Large v3" },
      { repoId: "BAAI/bge-large-en-v1.5", label: "BGE Large EN v1.5" },
      { repoId: "Qwen/Qwen2.5-Coder-7B-Instruct", label: "Qwen 2.5 Coder 7B Instruct" },
    ],
    references: [
      { label: "Hugging Face Tasks Directory", url: "https://huggingface.co/tasks" },
    ],
  },
  {
    slug: "how-to-choose-an-llm-for-your-project",
    title: "How to Choose an LLM for Your Project: Local vs. Hosted API",
    description:
      "A decision framework for selecting an LLM based on privacy, latency, hardware budget, context length, and licensing.",
    category: "Architecture",
    readingTimeMinutes: 5,
    publishedAt: "2026-11-26",
    updatedAt: "2026-11-26",
    targetKeyword: "how to choose an LLM for your project",
    summary:
      "Choosing an LLM starts with operational constraints: where data can travel, how fast tokens must stream, and what hardware you already own.",
    sections: [
      {
        heading: "When local inference wins",
        paragraphs: [
          "If you handle sensitive source code, internal documents, or offline workflows, running a quantized 7B–14B model locally via Ollama, llama.cpp, or MLX eliminates per-token API bills and external data egress.",
        ],
      },
      {
        heading: "When hosted inference makes more sense",
        paragraphs: [
          "If your workload has bursty traffic or requires 70B+ parameter reasoning without maintaining multi-GPU servers, serverless inference providers offer predictable pay-per-token scaling.",
        ],
      },
    ],
    relatedModels: [
      { repoId: "mistralai/Mistral-7B-Instruct-v0.3", label: "Mistral 7B Instruct v0.3" },
      { repoId: "meta-llama/Llama-3.1-8B-Instruct", label: "Llama 3.1 8B Instruct" },
    ],
    references: [
      { label: "Hugging Face Inference Providers", url: "https://huggingface.co/docs/inference-providers/index" },
    ],
  },
  {
    slug: "understanding-quantization-in-ai-models",
    title: "Understanding Quantization in AI Models: FP16, Q8, Q4, GGUF & AWQ",
    description:
      "Learn how quantization shrinks AI model memory by 2x–4x, the tradeoffs between Q4_K_M, Q8_0, and FP16, and which format to run on CPU, Mac, or NVIDIA GPUs.",
    category: "Optimization",
    readingTimeMinutes: 6,
    publishedAt: "2026-11-26",
    updatedAt: "2026-11-26",
    targetKeyword: "understanding quantization in AI models",
    summary:
      "Quantization lowers weight precision from 16-bit floats to 8-bit or 4-bit integers, making 7B–70B models runnable on consumer laptops and GPUs with minimal quality loss.",
    sections: [
      {
        heading: "How bit-width affects memory and quality",
        paragraphs: [
          "FP16/BF16 stores each weight in 16 bits (2 bytes). Q8_0 cuts this roughly in half (~1 byte/param) with virtually indistinguishable output quality. 4-bit formats like Q4_K_M or AWQ reduce weight size to ~0.55 bytes/param, enabling 7B–8B models to fit comfortably in 6–8 GB of memory.",
        ],
      },
      {
        heading: "Choosing the right format for your hardware",
        paragraphs: [
          "Use GGUF for llama.cpp and Ollama across CPUs and mixed GPU/RAM offload, MLX 4-bit/8-bit for Apple Silicon unified memory, and AWQ/GPTQ/FP8 for high-throughput NVIDIA GPU servers running vLLM or SGLang.",
        ],
      },
    ],
    relatedModels: [
      { repoId: "mistralai/Mistral-7B-Instruct-v0.3", label: "Mistral 7B Instruct v0.3" },
      { repoId: "google/gemma-2-9b-it", label: "Gemma 2 9B IT" },
    ],
    references: [
      { label: "Hugging Face Quantization Overview", url: "https://huggingface.co/docs/transformers/main_classes/quantization" },
    ],
  },
  {
    slug: "what-makes-an-ai-model-good-at-coding",
    title: "What Makes an AI Model Good at Coding?",
    description:
      "Explore why code-specialized LLMs excel: repository-level training data, Fill-in-the-Middle (FIM) objectives, long context windows, and tool-calling.",
    category: "Coding AI",
    readingTimeMinutes: 5,
    publishedAt: "2026-11-26",
    updatedAt: "2026-11-26",
    targetKeyword: "AI model for coding",
    summary:
      "Strong coding performance comes from high-signal code pretraining, Fill-in-the-Middle (FIM) support, clean tokenizer efficiency on indentation/symbols, and long context handling.",
    sections: [
      {
        heading: "Training mix and Fill-in-the-Middle (FIM)",
        paragraphs: [
          "Code models trained with Fill-in-the-Middle objectives can complete code inside an existing file while respecting both prefix and suffix context, which is essential for IDE autocomplete.",
        ],
      },
      {
        heading: "Context window and instruction following",
        paragraphs: [
          "Real-world debugging requires fitting multi-file diffs, stack traces, and tests into context without losing track of earlier constraints.",
        ],
      },
    ],
    relatedModels: [
      { repoId: "Qwen/Qwen2.5-Coder-7B-Instruct", label: "Qwen 2.5 Coder 7B Instruct" },
      { repoId: "deepseek-ai/DeepSeek-R1-Distill-Qwen-7B", label: "DeepSeek R1 Distill Qwen 7B" },
    ],
    references: [
      { label: "EvalPlus Coding Benchmarks", url: "https://evalplus.github.io/" },
    ],
  },
  {
    slug: "how-to-evaluate-newly-released-ai-models",
    title: "How to Evaluate Newly Released AI Models Without Falling for Hype",
    description:
      "A rapid triage workflow for new Hugging Face model drops: verify weights, check base model lineage, inspect license terms, and test on your own hardware.",
    category: "New Releases",
    readingTimeMinutes: 5,
    publishedAt: "2026-11-26",
    updatedAt: "2026-11-26",
    targetKeyword: "new AI models",
    summary:
      "Every week brings dozens of trending Hugging Face releases. A structured 5-minute check separates genuine breakthroughs from minor fine-tunes.",
    sections: [
      {
        heading: "Verify lineage and weight files first",
        paragraphs: [
          "Check whether the release is a genuinely new pretrained architecture or a fine-tune/quantization of an existing base model, and confirm that safetensors weights and tokenizer configs are complete.",
        ],
      },
      {
        heading: "Run a quick hardware and license sanity check",
        paragraphs: [
          "Before integrating a trending model, run it through MODELXRAY to confirm exact parameter count, memory footprint on your machine, and commercial license status.",
        ],
      },
    ],
    relatedModels: [
      { repoId: "Qwen/Qwen3.5-0.8B", label: "Qwen 3.5 0.8B" },
      { repoId: "deepseek-ai/DeepSeek-R1-Distill-Qwen-7B", label: "DeepSeek R1 Distill Qwen 7B" },
    ],
    references: [
      { label: "Hugging Face Trending Models", url: "https://huggingface.co/models?sort=trending" },
    ],
  },
];

export function getGuideBySlug(slug: string): GuideArticle | undefined {
  return EDITORIAL_GUIDES.find((g) => g.slug === slug);
}
