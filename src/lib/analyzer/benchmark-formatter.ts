import type { BenchmarkEntry } from "./types";

const KNOWN_ACRONYMS: Readonly<Record<string, string>> = {
  mmlu: "MMLU",
  "mmlu-pro": "MMLU-Pro",
  "mmlu_pro": "MMLU-Pro",
  gsm8k: "GSM8K",
  math: "MATH",
  gpqa: "GPQA",
  ifeval: "IFEval",
  bbh: "BBH",
  arc: "ARC",
  hellaswag: "HellaSwag",
  winogrande: "WinoGrande",
  truthfulqa: "TruthfulQA",
  humaneval: "HumanEval",
  mbpp: "MBPP",
  livecodebench: "LiveCodeBench",
  mteb: "MTEB",
  sts: "STS",
  nli: "NLI",
};

const METRIC_LABELS: Readonly<Record<string, { label: string; hint: string }>> = {
  accuracy: { label: "Accuracy", hint: "Share of correct predictions" },
  acc: { label: "Accuracy", hint: "Share of correct predictions" },
  f1: { label: "F1 Score", hint: "Balance of precision and recall" },
  macro_f1: { label: "Macro F1", hint: "Average F1 across all classes" },
  micro_f1: { label: "Micro F1", hint: "Overall F1 weighted by samples" },
  ap: { label: "Average Precision (AP)", hint: "Precision across recall thresholds" },
  map: { label: "Mean Avg. Precision (mAP)", hint: "Average precision across queries" },
  exact_match: { label: "Exact Match", hint: "Exact answer matches" },
  em: { label: "Exact Match", hint: "Exact answer matches" },
  "pass@1": { label: "Pass@1", hint: "Solved on first attempt" },
  "pass@10": { label: "Pass@10", hint: "Solved within 10 attempts" },
  bleu: { label: "BLEU", hint: "Translation n-gram overlap" },
  rouge: { label: "ROUGE", hint: "Summarization overlap" },
  wer: { label: "Word Error Rate (WER)", hint: "Lower is better" },
  spearman: { label: "Spearman Correlation", hint: "Rank similarity" },
  cosine_spearman: { label: "Cosine Spearman", hint: "Embedding rank correlation" },
};

export interface ReadableBenchmarkName {
  readonly displayName: string;
  readonly suite: string | null;
  readonly rawName: string;
}

/**
 * Converts a raw dataset or benchmark identifier into a human-readable title
 * without inventing or altering the underlying benchmark identity.
 */
export function formatReadableBenchmarkName(raw: string): ReadableBenchmarkName {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { displayName: "Unnamed Benchmark", suite: null, rawName: raw };
  }

  let suite: string | null = null;
  let body = trimmed;

  const mtebMatch = /^mteb[\s:/_-]+(.+)$/i.exec(trimmed);
  if (mtebMatch && mtebMatch[1]) {
    suite = "MTEB";
    body = mtebMatch[1].trim();
  }

  const lower = body.toLowerCase();
  if (KNOWN_ACRONYMS[lower]) {
    return { displayName: KNOWN_ACRONYMS[lower], suite, rawName: trimmed };
  }

  // Split PascalCase / camelCase boundaries and underscores/hyphens
  const spaced = body
    .replace(/[_-]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .replace(/\s+/g, " ")
    .trim();

  const words = spaced.split(" ").map((word) => {
    const wLower = word.toLowerCase();
    if (KNOWN_ACRONYMS[wLower]) return KNOWN_ACRONYMS[wLower];
    if (word.length <= 2 && /^[A-Z0-9]+$/.test(word)) return word;
    return word.charAt(0).toUpperCase() + word.slice(1);
  });

  return {
    displayName: words.join(" "),
    suite,
    rawName: trimmed,
  };
}

export function formatReadableMetric(rawMetric: string): {
  readonly label: string;
  readonly hint: string | null;
  readonly rawMetric: string;
} {
  const trimmed = rawMetric.trim();
  const key = trimmed.toLowerCase().replace(/\s+/g, "_");
  const mapped = METRIC_LABELS[key];
  if (mapped) {
    return {
      label: mapped.label,
      hint: mapped.hint,
      rawMetric: trimmed,
    };
  }
  return {
    label: trimmed
      .replace(/[_-]+/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase()),
    hint: null,
    rawMetric: trimmed,
  };
}

export interface GroupedBenchmarkCard {
  readonly rawBenchmark: string;
  readonly displayName: string;
  readonly suite: string | null;
  readonly entries: readonly BenchmarkEntry[];
}

export function groupBenchmarksByDataset(
  entries: readonly BenchmarkEntry[]
): readonly GroupedBenchmarkCard[] {
  const map = new Map<string, BenchmarkEntry[]>();
  for (const entry of entries) {
    const list = map.get(entry.benchmark) ?? [];
    list.push(entry);
    map.set(entry.benchmark, list);
  }

  return Array.from(map.entries()).map(([rawBenchmark, items]) => {
    const readable = formatReadableBenchmarkName(rawBenchmark);
    return {
      rawBenchmark,
      displayName: readable.displayName,
      suite: readable.suite,
      entries: items,
    };
  });
}
