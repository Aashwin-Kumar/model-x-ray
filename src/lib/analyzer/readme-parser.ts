import type { BenchmarkEntry, ReadmeAnalysis } from "./types";

const LIMITATION_HEADING_REGEX =
  /\b(limitations?|bias(?:es)?|risks?|out[- ]of[- ]scope|ethical|caveats?|known issues?|safety|misuse|warnings?)\b/i;

const HIGHLIGHT_HEADING_REGEX =
  /\b(features?|highlights?|key capabilities|capabilities|what'?s new|model summary|intended uses?|overview|introduction)\b/i;

const PROMPT_TEMPLATE_SIGNATURES: ReadonlyArray<readonly [RegExp, string]> = [
  [/<\|im_start\|>/i, "ChatML format (<|im_start|>system / user / assistant<|im_end|>)"],
  [/\[INST\]/i, "Mistral / Llama-2 [INST] ... [/INST] instruction template"],
  [/<\|begin_of_text\|>|<\|start_header_id\|>/i, "Llama 3 header template (<|begin_of_text|><|start_header_id|>...)"],
  [/<start_of_turn>/i, "Gemma turn format (<start_of_turn>user / model<end_of_turn>)"],
  [/apply_chat_template/i, "Use Hugging Face tokenizer.apply_chat_template() for exact formatting"],
  [/###\s*Instruction:/i, "Alpaca-style (### Instruction: / ### Response:) template"],
];

const HTML_ENTITY_MAP = new Map<string, string>([
  ["&nbsp;", " "],
  ["&amp;", "&"],
  ["&lt;", "<"],
  ["&gt;", ">"],
  ["&quot;", '"'],
  ["&#39;", "'"],
  ["&apos;", "'"],
  ["&mdash;", ": "],
  ["&ndash;", "–"],
  ["&middot;", "·"],
  ["&bull;", "•"],
]);

const NAV_LINK_KEYWORDS =
  /\b(hugging\s*face|modelscope|github|arxiv|paper|tech\s*report|technical\s*report|demo|discord|wechat|blog|homepage|website|license|weights|checkpoint|leaderboard|colab|kaggle)\b/gi;

const KNOWN_BENCHMARKS = new Set([
  "mmlu",
  "mmlu-pro",
  "gsm8k",
  "humaneval",
  "humaneval+",
  "mbpp",
  "math",
  "math-500",
  "gpqa",
  "gpqa diamond",
  "hellaswag",
  "arc-c",
  "arc-challenge",
  "winogrande",
  "truthfulqa",
  "ifeval",
  "livecodebench",
  "swe-bench",
  "aime",
  "bbh",
  "mteb",
  "wer",
  "librispeech",
]);

export function cleanMarkdownInline(text: string): string {
  return (
    text
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, " ")
      .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
      .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
      .replace(/<\/?[a-zA-Z][^>]*>/g, " ")
      .replace(/&[a-zA-Z#0-9]+;/g, (entity) => {
        const mapped = HTML_ENTITY_MAP.get(entity.toLowerCase());
        return mapped !== undefined ? mapped : " ";
      })
      .replace(/`([^`]+)`/g, "$1")
      .replace(/(\*\*|__|\*|_)(.*?)\1/g, "$2")
      .replace(/^\s*>\s?/gm, "")
      .replace(/\s+/g, " ")
      .trim()
  );
}

function isNavigationOrLinkBar(rawText: string, cleanedText: string): boolean {
  if (/[|｜•·]/.test(cleanedText)) {
    const segments = cleanedText
      .split(/[|｜•·]/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    if (segments.length >= 2) {
      const avgWordsPerSegment =
        segments.reduce((sum, seg) => sum + seg.split(/\s+/).length, 0) /
        segments.length;
      if (avgWordsPerSegment <= 4.5) {
        return true;
      }
    }
  }

  const withoutNavWords = cleanedText
    .replace(NAV_LINK_KEYWORDS, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (withoutNavWords.length < 20) {
    return true;
  }

  const linkCount =
    (rawText.match(/<a\s+[^>]*href=/gi)?.length ?? 0) +
    (rawText.match(/\[[^\]]+\]\(https?:\/\/[^)]+\)/gi)?.length ?? 0);
  const wordCount = cleanedText.split(/\s+/).filter(Boolean).length;
  if (linkCount >= 2 && wordCount < linkCount * 4) {
    return true;
  }

  return false;
}

function isBoilerplateLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (/^[-*_=\s|:]+$/.test(trimmed)) return true;
  if (trimmed.startsWith("|") && trimmed.endsWith("|")) return true;
  if (/^https?:\/\/\S+$/i.test(trimmed)) return true;
  return false;
}

function extractBenchmarksFromMarkdown(markdown: string): readonly BenchmarkEntry[] {
  const results: BenchmarkEntry[] = [];
  const seen = new Set<string>();
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i]!.trim();
    if (!trimmed.startsWith("|") || !trimmed.endsWith("|")) continue;
    if (/^[\s|:-]+$/.test(trimmed)) continue;

    const cells = trimmed
      .slice(1, -1)
      .split("|")
      .map((cell) => cleanMarkdownInline(cell));

    if (cells.length < 2) continue;
    const firstCell = cells[0]!;
    const normalizedName = firstCell.toLowerCase().replace(/\s*\([^)]*\)/g, "").trim();

    if (!KNOWN_BENCHMARKS.has(normalizedName)) continue;

    const scoreCell = cells
      .slice(1)
      .find((cell) => /^\d{1,3}(?:\.\d{1,2})?\s*%?$/.test(cell));
    if (!scoreCell) continue;

    if (seen.has(normalizedName)) continue;
    seen.add(normalizedName);

    results.push({
      benchmark: firstCell,
      metric: "Score",
      score: scoreCell,
      source: "Model Card README",
    });

    if (results.length >= 8) break;
  }

  return results;
}

/**
 * Single-pass O(n) finite-state parser for Hugging Face Model Card Markdown.
 * Extracts:
 * - Plain-English overview paragraph (skipping nav/link bars & badges)
 * - Model-specific highlight bullets from Features / Highlights / Capabilities sections
 * - Stated limitations / bias / out-of-scope warnings
 * - Prompt template hints & Markdown benchmark tables
 */
export function parseReadme(markdown: string | null): ReadmeAnalysis {
  if (!markdown || markdown.trim().length === 0) {
    return {
      overview: null,
      highlights: [],
      limitations: [],
      promptTemplateHints: [],
      benchmarks: [],
      hasModelCard: false,
    };
  }

  const promptHints = new Set<string>();
  for (const [regex, hint] of PROMPT_TEMPLATE_SIGNATURES) {
    if (regex.test(markdown)) {
      promptHints.add(hint);
    }
  }

  const lines = markdown.replace(/\r\n/g, "\n").split("\n");

  let inFrontmatter = false;
  let frontmatterDone = false;
  let inCodeFence = false;
  let inHtmlComment = false;

  let currentHeading = "";
  let inLimitationsSection = false;
  let limitationsHeadingLevel = 0;
  let inHighlightsSection = false;
  let highlightsHeadingLevel = 0;

  let overview: string | null = null;
  let paragraphBuffer: string[] = [];

  const highlights: string[] = [];
  const seenHighlights = new Set<string>();

  const limitations: string[] = [];
  const seenLimitations = new Set<string>();

  const flushParagraph = (): void => {
    if (paragraphBuffer.length === 0) return;
    const rawJoined = paragraphBuffer.join(" ");
    const cleaned = cleanMarkdownInline(rawJoined);
    paragraphBuffer = [];

    if (cleaned.length < 35) return;

    if (inLimitationsSection) {
      if (limitations.length < 6 && !seenLimitations.has(cleaned)) {
        seenLimitations.add(cleaned);
        limitations.push(cleaned);
      }
    } else if (overview === null) {
      if (/^(table of contents|contents|quick links|news|updates)\b/i.test(cleaned)) {
        return;
      }
      if (isNavigationOrLinkBar(rawJoined, cleaned)) {
        return;
      }
      const wordCount = cleaned.split(/\s+/).filter(Boolean).length;
      if (wordCount < 7) {
        return;
      }
      overview = cleaned.length > 520 ? `${cleaned.slice(0, 517).trimEnd()}...` : cleaned;
    }
  };

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i]!;
    const trimmed = rawLine.trim();

    if (i === 0 && trimmed === "---") {
      inFrontmatter = true;
      continue;
    }
    if (inFrontmatter) {
      if (trimmed === "---" || trimmed === "...") {
        inFrontmatter = false;
        frontmatterDone = true;
      }
      continue;
    }
    if (!frontmatterDone && i > 0) {
      frontmatterDone = true;
    }

    if (inHtmlComment) {
      if (trimmed.includes("-->")) {
        inHtmlComment = false;
      }
      continue;
    }
    if (trimmed.startsWith("<!--") && !trimmed.includes("-->")) {
      inHtmlComment = true;
      continue;
    }

    if (/^(```|~~~)/.test(trimmed)) {
      flushParagraph();
      inCodeFence = !inCodeFence;
      continue;
    }
    if (inCodeFence) {
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (headingMatch && headingMatch[1] && headingMatch[2]) {
      flushParagraph();
      const level = headingMatch[1].length;
      const headingText = cleanMarkdownInline(headingMatch[2]);
      currentHeading = headingText;

      if (LIMITATION_HEADING_REGEX.test(headingText)) {
        inLimitationsSection = true;
        limitationsHeadingLevel = level;
        inHighlightsSection = false;
      } else if (inLimitationsSection && level <= limitationsHeadingLevel) {
        inLimitationsSection = false;
        limitationsHeadingLevel = 0;
      }

      if (!inLimitationsSection && HIGHLIGHT_HEADING_REGEX.test(headingText)) {
        inHighlightsSection = true;
        highlightsHeadingLevel = level;
      } else if (inHighlightsSection && level <= highlightsHeadingLevel) {
        inHighlightsSection = false;
        highlightsHeadingLevel = 0;
      }
      continue;
    }

    if (trimmed.length === 0) {
      flushParagraph();
      continue;
    }

    if (isBoilerplateLine(trimmed)) {
      flushParagraph();
      continue;
    }

    const cleanedLine = cleanMarkdownInline(trimmed);
    if (cleanedLine.length === 0) {
      continue;
    }

    const bulletMatch =
      trimmed.match(/^[-*+]\s+(.+)$/) ?? trimmed.match(/^\d+\.\s+(.+)$/);

    if (bulletMatch && bulletMatch[1]) {
      const bulletRaw = bulletMatch[1];
      const bulletText = cleanMarkdownInline(bulletRaw);

      if (inLimitationsSection) {
        flushParagraph();
        if (
          bulletText.length >= 20 &&
          limitations.length < 6 &&
          !seenLimitations.has(bulletText)
        ) {
          seenLimitations.add(bulletText);
          limitations.push(
            bulletText.length > 320
              ? `${bulletText.slice(0, 317).trimEnd()}...`
              : bulletText
          );
        }
        continue;
      }

      if (
        inHighlightsSection &&
        bulletText.length >= 22 &&
        bulletText.length <= 240 &&
        highlights.length < 5 &&
        !isNavigationOrLinkBar(bulletRaw, bulletText) &&
        !/^(released|updated|news|\[\d{4})/i.test(bulletText) &&
        !seenHighlights.has(bulletText)
      ) {
        flushParagraph();
        seenHighlights.add(bulletText);
        highlights.push(bulletText);
        continue;
      }

      if (overview === null && currentHeading === "") {
        continue;
      }
    }

    paragraphBuffer.push(trimmed);
  }

  flushParagraph();

  return {
    overview,
    highlights,
    limitations,
    promptTemplateHints: Array.from(promptHints),
    benchmarks: extractBenchmarksFromMarkdown(markdown),
    hasModelCard: true,
  };
}
