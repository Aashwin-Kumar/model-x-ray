import { AnalyzerError } from "./types";

const REPO_ID_REGEX = /^[a-zA-Z0-9._-]+(\/[a-zA-Z0-9._-]+)?$/;

const HF_HOSTS = new Set([
  "huggingface.co",
  "www.huggingface.co",
  "hf.co",
  "www.hf.co",
]);

const NON_MODEL_PREFIXES = new Set(["datasets", "spaces", "collections", "docs", "models"]);

/**
 * Strips surrounding quotes and common CLI command prefixes that developers
 * frequently copy-paste from READMEs or terminal history:
 * - `huggingface-cli download microsoft/phi-4 --local-dir ...`
 * - `hf download Qwen/Qwen2.5-7B-Instruct`
 * - `ollama run hf.co/bartowski/Llama-3.2-3B-Instruct-GGUF:Q4_K_M`
 * - `vllm serve meta-llama/Llama-3.1-8B-Instruct`
 */
function stripCliWrappers(raw: string): string {
  let cleaned = raw.trim().replace(/^['"`]+|['"`]+$/g, "").trim();

  const cliMatch = cleaned.match(
    /^(?:huggingface-cli\s+download|hf\s+download|vllm\s+serve|ollama\s+(?:run|pull)|lms\s+get)\s+([^\s]+)/i
  );
  if (cliMatch?.[1]) {
    cleaned = cliMatch[1].replace(/^['"`]+|['"`]+$/g, "");
    // Strip Ollama `:Q4_K_M` quantization tag suffix if present on hf.co/... or org/model:tag
    if (cleaned.includes(":")) {
      const protoMatch = cleaned.match(/^(https?:\/\/)(.+)$/i);
      if (protoMatch) {
        const rest = protoMatch[2]!;
        const colonIdx = rest.indexOf(":");
        cleaned =
          colonIdx !== -1
            ? `${protoMatch[1]}${rest.slice(0, colonIdx)}`
            : cleaned;
      } else {
        cleaned = cleaned.split(":")[0]!;
      }
    }
  }

  return cleaned.trim();
}

/**
 * Normalizes a raw Hugging Face model ID or Hub URL into a clean canonical repoId.
 *
 * Examples:
 * - "Qwen/Qwen3.5-0.8B" -> "Qwen/Qwen3.5-0.8B"
 * - "https://huggingface.co/meta-llama/Llama-3.1-8B-Instruct/tree/main" -> "meta-llama/Llama-3.1-8B-Instruct"
 * - "https://hf.co/openai/whisper-large-v3?tab=files#readme" -> "openai/whisper-large-v3"
 */
export function normalizeModelInput(rawInput: string): string {
  const trimmed = stripCliWrappers(rawInput);
  if (!trimmed) {
    throw new AnalyzerError(
      "INVALID_INPUT",
      "Please enter a Hugging Face model ID or URL.",
      400,
      "Try a model ID like Qwen/Qwen3.5-0.8B or paste a full https://huggingface.co/... URL."
    );
  }

  let candidate = trimmed;

  // Handle full URLs or domain-prefixed strings (e.g. huggingface.co/org/model)
  const looksLikeUrl =
    /^https?:\/\//i.test(candidate) ||
    /^(www\.)?(huggingface\.co|hf\.co)\//i.test(candidate);

  if (looksLikeUrl) {
    const withProtocol = /^https?:\/\//i.test(candidate)
      ? candidate
      : `https://${candidate}`;

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(withProtocol);
    } catch {
      throw new AnalyzerError(
        "INVALID_INPUT",
        "The provided URL could not be parsed.",
        400,
        "Paste a valid Hugging Face URL such as https://huggingface.co/mistralai/Mistral-7B-Instruct-v0.3."
      );
    }

    if (!HF_HOSTS.has(parsedUrl.hostname.toLowerCase())) {
      throw new AnalyzerError(
        "INVALID_INPUT",
        `Unsupported host "${parsedUrl.hostname}". Only Hugging Face Hub URLs are supported.`,
        400,
        "Use a huggingface.co or hf.co URL, or paste the model repo ID directly."
      );
    }

    const segments = parsedUrl.pathname
      .split("/")
      .map((segment) => segment.trim())
      .filter((segment) => segment.length > 0);

    if (segments.length === 0) {
      throw new AnalyzerError(
        "INVALID_INPUT",
        "The Hugging Face URL does not contain a model repository path.",
        400,
        "Include the owner and model name, e.g., https://huggingface.co/Qwen/Qwen3.5-0.8B."
      );
    }

    const firstSegment = segments[0]!.toLowerCase();
    if (
      firstSegment === "datasets" ||
      firstSegment === "spaces" ||
      firstSegment === "collections" ||
      firstSegment === "docs"
    ) {
      throw new AnalyzerError(
        "INVALID_INPUT",
        `This URL points to a Hugging Face "${firstSegment}" resource, not a model repository.`,
        400,
        "Model X-Ray analyzes model repositories (e.g., https://huggingface.co/owner/model-name)."
      );
    }

    // Handle optional /models/<owner>/<repo> prefix
    const offset = firstSegment === "models" ? 1 : 0;
    const repoSegments = segments.slice(offset);

    if (repoSegments.length === 0) {
      throw new AnalyzerError(
        "INVALID_INPUT",
        "No model identifier found in the URL.",
        400,
        "Provide a model path like owner/model-name."
      );
    }

    // Subpaths after owner/model (e.g., /tree/main, /blob/main/config.json, /discussions)
    const secondSegment = repoSegments[1];
    const isSubpathOnRootModel =
      secondSegment !== undefined &&
      new Set(["tree", "blob", "resolve", "raw", "discussions", "commits"]).has(
        secondSegment.toLowerCase()
      );

    if (repoSegments.length === 1 || isSubpathOnRootModel) {
      candidate = repoSegments[0]!;
    } else {
      candidate = `${repoSegments[0]!}/${repoSegments[1]!}`;
    }
  } else {
    // Strip query strings, fragments, and leading/trailing slashes from raw IDs
    candidate = candidate.split(/[?#]/)[0] ?? "";
    candidate = candidate.replace(/^\/+|\/+$/g, "");

    // Strip accidental subpath segments if user pasted "org/model/tree/main"
    const parts = candidate.split("/").filter((part) => part.length > 0);
    if (parts.length > 0 && NON_MODEL_PREFIXES.has(parts[0]!.toLowerCase())) {
      const prefix = parts[0]!.toLowerCase();
      if (prefix !== "models") {
        throw new AnalyzerError(
          "INVALID_INPUT",
          `Cannot analyze a Hugging Face "${prefix}" path. Provide a model repository ID.`,
          400,
          "Use format owner/model-name, such as BAAI/bge-large-en-v1.5."
        );
      }
      parts.shift();
    }

    if (parts.length >= 2) {
      candidate = `${parts[0]!}/${parts[1]!}`;
    } else if (parts.length === 1) {
      candidate = parts[0]!;
    }
  }

  if (
    !REPO_ID_REGEX.test(candidate) ||
    candidate === "." ||
    candidate === ".." ||
    candidate.includes("..")
  ) {
    throw new AnalyzerError(
      "INVALID_INPUT",
      `Invalid Hugging Face model ID: "${candidate || trimmed}".`,
      400,
      "Model IDs must match owner/model-name (letters, numbers, dots, underscores, and hyphens only)."
    );
  }

  return candidate;
}
