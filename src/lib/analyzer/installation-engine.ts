import type { KvCachePrecision } from "./compatibility-engine";
import type {
  HardwareAnalysis,
  HostedInferenceInfo,
  InstallationSnippet,
  QuantizationVariant,
  TaxonomyAnalysis,
} from "./types";

export interface BuildInstallationOptions {
  /** True only if the HF repository file list (`siblings`) actually contains `.gguf` files. */
  readonly hasGgufFiles?: boolean;
  /** True if `tokenizer_config.json` defines a `chat_template`. */
  readonly hasChatTemplate?: boolean;
}

const INSTRUCT_NAME_REGEX =
  /(instruct|chat|-it\b|_it\b|assistant|rlhf|dpo|sft|coder)/i;

function isInstructOrChatModel(
  repoId: string,
  taxonomy: TaxonomyAnalysis,
  hasChatTemplate?: boolean
): boolean {
  return (
    taxonomy.tuningStatus === "instruct" ||
    Boolean(hasChatTemplate) ||
    INSTRUCT_NAME_REGEX.test(repoId)
  );
}

/**
 * Generates accurate, copyable installation & quickstart snippets tailored to the model's
 * task, library, verified `.gguf` availability, instruct chat mode, and hosted inference.
 */
export function buildInstallationSnippets(
  repoId: string,
  libraryName: string | null,
  taxonomy: TaxonomyAnalysis,
  hardware: HardwareAnalysis,
  hostedInference: HostedInferenceInfo,
  options?: BuildInstallationOptions
): readonly InstallationSnippet[] {
  const snippets: InstallationSnippet[] = [];
  const pipeline = taxonomy.pipelineTag.toLowerCase();
  const isInstruct = isInstructOrChatModel(
    repoId,
    taxonomy,
    options?.hasChatTemplate
  );
  const cnvFlag = isInstruct ? " -cnv" : "";

  // 1. Hosted Inference API (if live on Hugging Face)
  if (hostedInference.available) {
    snippets.push({
      id: "hosted-api",
      label: "Hosted API (No GPU)",
      language: "python",
      note: "Run remotely via Hugging Face Inference Providers without downloading weights.",
      code: `from huggingface_hub import InferenceClient

client = InferenceClient(token="YOUR_HF_TOKEN")
result = client.chat.completions.create(
    model="${repoId}",
    messages=[{"role": "user", "content": "Hello!"}],
)
print(result.choices[0].message.content)`,
    });
  }

  // 2. Sentence Transformers for embeddings
  if (
    libraryName === "sentence-transformers" ||
    pipeline === "feature-extraction" ||
    pipeline === "sentence-similarity"
  ) {
    snippets.push({
      id: "sentence-transformers",
      label: "Python (Sentence Transformers)",
      language: "python",
      note: "Install with: pip install sentence-transformers",
      code: `from sentence_transformers import SentenceTransformer

model = SentenceTransformer("${repoId}")
embeddings = model.encode(["Example text to embed"])
print(embeddings.shape)`,
    });
    return snippets;
  }

  // 3. Speech-to-Text (Whisper / ASR)
  if (pipeline === "automatic-speech-recognition") {
    snippets.push({
      id: "transformers-asr",
      label: "Python (Transformers)",
      language: "python",
      note: "Install with: pip install transformers torch accelerate",
      code: `from transformers import pipeline

asr = pipeline("automatic-speech-recognition", model="${repoId}", device_map="auto")
result = asr("audio.mp3")
print(result["text"])`,
    });
    return snippets;
  }

  const isNative1Bit =
    /bitnet|b1\.58|1\.58-?bit|ternary/i.test(
      `${repoId} ${taxonomy.architecture ?? ""} ${taxonomy.modelType ?? ""} ${hardware.nativePrecision ?? ""} ${taxonomy.quantizationFormat ?? ""}`
    );

  const isGgufRepo =
    options?.hasGgufFiles ??
    (taxonomy.quantizationFormat?.startsWith("GGUF") ?? false);

  const modelShortName = repoId.includes("/") ? repoId.split("/")[1]! : repoId;

  const bitnetCppSnippet: InstallationSnippet | null = isNative1Bit
    ? {
        id: "bitnet-cpp",
        label: "Local CLI (bitnet.cpp)",
        language: "bash",
        note: "Native 1.58-bit ternary (i2_s) CPU lookup-table runtime. Standard llama.cpp, LM Studio, and Ollama Desktop cannot load i2_s weights. On Windows, run inside WSL2 Ubuntu (recommended) or compile natively with Visual Studio Build Tools + Clang/LLVM + CMake + Python.",
        code: `# Custom bitnet.cpp runtime required (not supported in LM Studio / Ollama / standard llama.cpp)
# Windows: run inside WSL2 (Ubuntu) or VS Build Tools + Clang/LLVM + CMake shell
git clone --recursive https://github.com/microsoft/BitNet.git
cd BitNet
pip install -r requirements.txt
python setup_env.py --hf-repo ${repoId} -q i2_s
python run_inference.py -m models/${modelShortName}/ggml-model-i2_s.gguf -p "Hello!" -c 4096`,
        requiresGgufConversion: false,
      }
    : null;

  const llamaCppSnippet: InstallationSnippet | null = isNative1Bit
    ? null
    : isGgufRepo
      ? {
          id: "llama-cpp",
          label: "Local CLI (llama.cpp)",
          language: "bash",
          note: "Streams and runs verified .gguf weights directly from this repository on CPU, Apple Silicon, or GPU.",
          code: `llama-cli -hf ${repoId}${cnvFlag} -c 4096`,
          requiresGgufConversion: false,
        }
      : pipeline === "text-generation" && (hardware.parameterBillions ?? 99) <= 32
        ? {
            id: "llama-cpp",
            label: "Local CLI (llama.cpp)",
            language: "bash",
            note: "This official repository hosts safetensors weights only (no .gguf files). Use a community GGUF quant (e.g., bartowski or unsloth) or convert locally:",
            code: `# Official repo has no .gguf files — use a community GGUF quant (e.g. bartowski / unsloth):
llama-cli -hf bartowski/${modelShortName}-GGUF:Q4_K_M${cnvFlag} -c 4096`,
            requiresGgufConversion: true,
          }
        : null;

  const transformersSnippet: InstallationSnippet = {
    id: "transformers",
    label: "Python (Transformers)",
    language: "python",
    note: isNative1Bit
      ? "PyTorch fallback for official safetensors checkpoints (dequantizes ternary weights unless using BitNet kernels)."
      : "Install with: pip install transformers torch accelerate",
    code:
      pipeline === "text-generation"
        ? `from transformers import pipeline

pipe = pipeline("text-generation", model="${repoId}", device_map="auto")
out = pipe("Write a haiku about clean code.", max_new_tokens=128)
print(out[0]["generated_text"])`
        : `from transformers import AutoModel, AutoTokenizer

tokenizer = AutoTokenizer.from_pretrained("${repoId}")
model = AutoModel.from_pretrained("${repoId}")`,
  };

  const vllmSnippet: InstallationSnippet | null =
    !isNative1Bit &&
    pipeline === "text-generation" &&
    (hardware.parameterBillions ?? 0) >= 7
      ? {
          id: "vllm",
          label: "Production Server (vLLM)",
          language: "bash",
          note: "High-throughput OpenAI-compatible server for Linux GPUs.",
          code: `pip install vllm
vllm serve ${repoId} --port 8000 --max-model-len 4096`,
        }
      : null;

  // Native 1.58-bit models ALWAYS prioritize bitnet.cpp first;
  // When verified .gguf files exist, prioritize Local CLI first;
  // when safetensors-only, default to Python (Transformers) / vLLM so the active tab works out-of-the-box!
  if (bitnetCppSnippet) {
    snippets.push(bitnetCppSnippet);
    if (!isGgufRepo) {
      snippets.push(transformersSnippet);
    }
  } else if (isGgufRepo) {
    if (llamaCppSnippet) snippets.push(llamaCppSnippet);
    snippets.push(transformersSnippet);
    if (vllmSnippet) snippets.push(vllmSnippet);
  } else {
    snippets.push(transformersSnippet);
    if (vllmSnippet) snippets.push(vllmSnippet);
    if (llamaCppSnippet) snippets.push(llamaCppSnippet);
  }

  return snippets;
}

function inferGgufQuantTag(variant: QuantizationVariant | null): string | null {
  if (!variant) return null;
  const text = `${variant.label} ${variant.precisionFormat}`.toUpperCase();
  const explicit = text.match(/\b(Q[2-8]_[A-Z0-9_]+|IQ[1-4]_[A-Z0-9_]+|Q8_0|Q4_K_M|Q5_K_M|Q6_K)\b/);
  if (explicit) return explicit[1]!;
  if (/\b4-?BIT\b|\bINT4\b|\bQ4\b/.test(text)) return "Q4_K_M";
  if (/\b8-?BIT\b|\bINT8\b|\bQ8\b/.test(text)) return "Q8_0";
  if (/\bFP16\b|\bBF16\b|\b16-?BIT\b/.test(text)) return "F16";
  return null;
}

/**
 * Dynamically syncs a Quickstart snippet with the user's active Step 03 wizard state
 * (target context length, selected quantization, KV-cache precision, and gated HF_TOKEN guard).
 */
export function customizeSnippetForWizard(
  snippet: InstallationSnippet,
  options: {
    readonly contextTokens: number | null;
    readonly selectedVariant: QuantizationVariant | null;
    readonly kvPrecision?: KvCachePrecision;
    readonly gated?: boolean;
  }
): string {
  let code = snippet.code;
  const ctx = options.contextTokens;
  const kv = options.kvPrecision ?? "fp16";

  if (snippet.id === "bitnet-cpp") {
    if (ctx && ctx > 0) {
      if (/\s-c\s+\d+/.test(code)) {
        code = code.replace(/\s-c\s+\d+/, ` -c ${ctx}`);
      } else {
        code = `${code} -c ${ctx}`;
      }
    }
  } else if (snippet.id === "llama-cpp") {
    if (ctx && ctx > 0) {
      if (/\s-c\s+\d+/.test(code)) {
        code = code.replace(/\s-c\s+\d+/, ` -c ${ctx}`);
      } else {
        code = `${code} -c ${ctx}`;
      }
    }

    const quantTag = inferGgufQuantTag(options.selectedVariant);
    if (quantTag) {
      if (snippet.requiresGgufConversion) {
        code = code.replace(/:[A-Za-z0-9_]+(\s|$)/, `:${quantTag}$1`);
      } else if (/-hf\s+[^\s:]+(\s|$)/.test(code)) {
        code = code.replace(/(-hf\s+[^\s:]+)(\s|$)/, `$1:${quantTag}$2`);
      }
    }

    if (kv === "q8") {
      code = `${code} -ctk q8_0 -ctv q8_0`;
    } else if (kv === "q4") {
      code = `${code} -ctk q4_0 -ctv q4_0`;
    }
  } else if (snippet.id === "ollama") {
    if (kv === "q8") {
      code = `OLLAMA_KV_CACHE_TYPE=q8_0 ${code}`;
    } else if (kv === "q4") {
      code = `OLLAMA_KV_CACHE_TYPE=q4_0 ${code}`;
    }
  } else if (snippet.id === "vllm") {
    if (ctx && ctx > 0) {
      if (/--max-model-len\s+\d+/.test(code)) {
        code = code.replace(/--max-model-len\s+\d+/, `--max-model-len ${ctx}`);
      } else {
        code = `${code} --max-model-len ${ctx}`;
      }
    }
    if (kv === "q8") {
      code = `${code} --kv-cache-dtype fp8  # Requires FP8-capable GPU (Ada/Hopper+)`;
    }
  }

  // Prepend gated HF_TOKEN auth reminder so developers don't hit 401 Unauthorized
  if (options.gated && snippet.id !== "hosted-api") {
    if (snippet.language === "bash") {
      code = `export HF_TOKEN="hf_your_token_here"\n${code}`;
    } else if (snippet.language === "python") {
      code = `# Gated repo: run \`huggingface-cli login\` or export HF_TOKEN first\n${code}`;
    }
  }

  return code;
}

/**
 * Estimates the raw weight download size in bytes for the active Quickstart tab/quant.
 */
export function estimateSnippetDownloadBytes(
  snippet: InstallationSnippet,
  options: {
    readonly selectedVariant: QuantizationVariant | null;
    readonly hardware: HardwareAnalysis;
  }
): number | null {
  if (snippet.id === "hosted-api") return 0;

  if (snippet.id === "llama-cpp" || snippet.id === "bitnet-cpp") {
    const selectedBytes =
      options.selectedVariant?.checkpointBytes ??
      options.selectedVariant?.weightMemoryBytes ??
      null;
    if (selectedBytes && selectedBytes > 0) return selectedBytes;
    if (options.hardware.memory?.int4Gb) {
      const gb = Math.max(
        0.2,
        options.hardware.memory.int4Gb -
          options.hardware.memory.kvCache4kGb -
          options.hardware.memory.runtimeOverheadGb
      );
      return Math.round(gb * 1_000_000_000);
    }
  }

  const primaryBytes = options.hardware.verifiedMetadata?.primaryWeightBytes ?? null;
  if (primaryBytes && primaryBytes > 0) return primaryBytes;

  const selectedBytes =
    options.selectedVariant?.checkpointBytes ??
    options.selectedVariant?.weightMemoryBytes ??
    null;
  if (selectedBytes && selectedBytes > 0) return selectedBytes;

  if (options.hardware.memory?.fp16Gb) {
    const rawWeights = Math.max(
      0.1,
      options.hardware.memory.fp16Gb -
        options.hardware.memory.kvCache4kGb -
        options.hardware.memory.runtimeOverheadGb
    );
    return Math.round(rawWeights * 1_000_000_000);
  }

  return null;
}

/**
 * Estimates the weight download size label shown next to the Copy button in Quickstart.
 */
export function estimateSnippetDownloadLabel(
  snippet: InstallationSnippet,
  options: {
    readonly selectedVariant: QuantizationVariant | null;
    readonly hardware: HardwareAnalysis;
  }
): string | null {
  if (snippet.id === "hosted-api") {
    return "0 MB · Remote API";
  }

  const bytes = estimateSnippetDownloadBytes(snippet, options);
  if (bytes === null || bytes <= 0) return null;

  const gb = bytes / 1_000_000_000;
  const formatted =
    gb < 1 ? `${Math.round(gb * 1000)} MB` : `~${gb.toFixed(1).replace(/\.0$/, "")} GB`;
  return `${formatted} download`;
}
