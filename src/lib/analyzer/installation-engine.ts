import type {
  HardwareAnalysis,
  HostedInferenceInfo,
  InstallationSnippet,
  TaxonomyAnalysis,
} from "./types";

/**
 * Generates accurate, copyable installation & quickstart snippets tailored to the model's
 * task, library, quantization format, and hosted inference availability.
 */
export function buildInstallationSnippets(
  repoId: string,
  libraryName: string | null,
  taxonomy: TaxonomyAnalysis,
  hardware: HardwareAnalysis,
  hostedInference: HostedInferenceInfo
): readonly InstallationSnippet[] {
  const snippets: InstallationSnippet[] = [];
  const pipeline = taxonomy.pipelineTag.toLowerCase();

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

  // 4. Local GGUF / llama.cpp CLI if pre-quantized GGUF or compact LLM
  const isGguf = taxonomy.quantizationFormat?.startsWith("GGUF") ?? false;
  if (isGguf || (pipeline === "text-generation" && (hardware.parameterBillions ?? 99) <= 32)) {
    snippets.push({
      id: "llama-cpp",
      label: "Local CLI (llama.cpp)",
      language: "bash",
      note: isGguf
        ? "Streams and runs this GGUF repository directly on CPU or Apple Silicon."
        : "Runs GGUF-converted weights locally via llama.cpp / Ollama.",
      code: `llama-cli -hf ${repoId} -p "Explain quantum computing in simple terms."`,
    });
  }

  // 5. Standard Hugging Face Transformers Python snippet
  snippets.push({
    id: "transformers",
    label: "Python (Transformers)",
    language: "python",
    note: "Install with: pip install transformers torch accelerate",
    code:
      pipeline === "text-generation"
        ? `from transformers import pipeline

pipe = pipeline("text-generation", model="${repoId}", device_map="auto")
out = pipe("Write a haiku about clean code.", max_new_tokens=128)
print(out[0]["generated_text"])`
        : `from transformers import AutoModel, AutoTokenizer

tokenizer = AutoTokenizer.from_pretrained("${repoId}")
model = AutoModel.from_pretrained("${repoId}")`,
  });

  // 6. vLLM for larger production LLMs (>7B)
  if (pipeline === "text-generation" && (hardware.parameterBillions ?? 0) >= 7) {
    snippets.push({
      id: "vllm",
      label: "Production Server (vLLM)",
      language: "bash",
      note: "High-throughput OpenAI-compatible server for Linux GPUs.",
      code: `pip install vllm
vllm serve ${repoId} --port 8000`,
    });
  }

  return snippets;
}
