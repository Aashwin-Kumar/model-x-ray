import type { CompatibilityReport } from "./compatibility-engine";
import type { HfModelApiResponse, LicenseAnalysis, LicenseStatus } from "./types";
import { formatGiB } from "./units";

export type WeightFileFormat =
  | "GGUF"
  | "Safetensors"
  | "MLX"
  | "ONNX"
  | "LiteRT / TFLite"
  | "ExecuTorch"
  | "PyTorch Bin"
  | "Other";

export interface VerifiedDownloadFile {
  readonly filename: string;
  readonly sizeBytes: number | null;
  readonly sizeLabel: string;
  readonly format: WeightFileFormat;
  readonly quantTag: string | null;
  readonly downloadUrl: string;
  readonly sourceLabel: string;
  readonly isSingleFileRunnableCandidate: boolean;
}

export type DownloadPermissionStatus =
  | "public"
  | "gated-approval-required"
  | "not-downloadable";

export interface ModelDownloadSummary {
  readonly downloadPermission: DownloadPermissionStatus;
  readonly licenseDisplayName: string;
  readonly licenseStatus: LicenseStatus;
  readonly commercialUseAllowed: boolean | null;
  readonly redistributionNote: string;
  readonly files: readonly VerifiedDownloadFile[];
  readonly totalWeightBytes: number | null;
  readonly runnabilityCaveat: string;
}

const WEIGHT_EXTENSIONS = [
  ".gguf",
  ".safetensors",
  ".onnx",
  ".tflite",
  ".pte",
  ".bin",
  ".npz",
] as const;

function classifyWeightFormat(filename: string): WeightFileFormat {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".gguf")) return "GGUF";
  if (lower.endsWith(".safetensors")) {
    if (lower.includes("mlx")) return "MLX";
    return "Safetensors";
  }
  if (lower.endsWith(".onnx")) return "ONNX";
  if (lower.endsWith(".tflite")) return "LiteRT / TFLite";
  if (lower.endsWith(".pte")) return "ExecuTorch";
  if (lower.endsWith(".bin")) return "PyTorch Bin";
  return "Other";
}

function extractQuantTag(filename: string): string | null {
  const upper = filename.toUpperCase();
  const ggufMatch = upper.match(
    /(?:^|[-_.])(Q[2-8]_[A-Z0-9_]+|IQ[1-4]_[A-Z0-9_]+|TQ[12]_[0-9]+|I2_S|TL1|TL2|F16|BF16|F32|FP8|INT4|INT8|4BIT|8BIT)(?:[-_.]|$)/
  );
  return ggufMatch ? ggufMatch[1]! : null;
}

function isMultiPartShard(filename: string): boolean {
  return /-\d{4,5}-of-\d{4,5}/i.test(filename);
}

function buildDownloadUrl(repoId: string, filename: string): string {
  const encodedFile = filename
    .split("/")
    .map((part) => encodeURIComponent(part))
    .join("/");
  return `https://huggingface.co/${repoId}/resolve/main/${encodedFile}?download=true`;
}

function buildRedistributionNote(
  gated: boolean,
  license: LicenseAnalysis
): string {
  const permPart = gated
    ? "Download requires repository access approval and authentication."
    : "Files are publicly downloadable from the upstream repository.";

  if (license.status === "allowed") {
    return `${permPart} Licensed under ${license.displayName}, which permits commercial use and redistribution when license notices are preserved.`;
  }
  if (license.status === "conditional") {
    return `${permPart} ${license.displayName} imposes conditional or custom terms—review the repository LICENSE file before redistributing weights.`;
  }
  if (license.status === "restricted") {
    return `${permPart} ${license.displayName} restricts commercial or redistribution rights—check terms before deploying beyond personal/research use.`;
  }
  return `${permPart} No standard SPDX license was declared—verify redistribution and usage rights in the repository before using or sharing weights.`;
}

/**
 * Builds a strictly verified, permission- and license-aware weight download catalog
 * from Hugging Face `siblings` metadata without fabricating sizes or runnability promises.
 */
export function buildModelDownloadSummary(
  repoId: string,
  siblings: HfModelApiResponse["siblings"] | undefined,
  gated: boolean,
  license: LicenseAnalysis
): ModelDownloadSummary {
  const weightFiles = (siblings ?? []).filter((entry) => {
    const lower = entry.rfilename.toLowerCase();
    if (lower.includes("optimizer") || lower.includes("training_args")) {
      return false;
    }
    return WEIGHT_EXTENSIONS.some((ext) => lower.endsWith(ext));
  });

  const sorted = [...weightFiles].sort((a, b) => {
    const aGguf = a.rfilename.toLowerCase().endsWith(".gguf") ? 1 : 0;
    const bGguf = b.rfilename.toLowerCase().endsWith(".gguf") ? 1 : 0;
    if (aGguf !== bGguf) return bGguf - aGguf;

    const aQ4 = /q4_k_m/i.test(a.rfilename) ? 1 : 0;
    const bQ4 = /q4_k_m/i.test(b.rfilename) ? 1 : 0;
    if (aQ4 !== bQ4) return bQ4 - aQ4;

    return a.rfilename.localeCompare(b.rfilename);
  });

  const mapped: VerifiedDownloadFile[] = sorted.slice(0, 12).map((s) => {
    const sizeBytes =
      typeof s.size === "number" && Number.isFinite(s.size) && s.size > 0
        ? s.size
        : null;
    const format = classifyWeightFormat(s.rfilename);
    return {
      filename: s.rfilename,
      sizeBytes,
      sizeLabel: sizeBytes !== null ? formatGiB(sizeBytes) : "Size unlisted",
      format,
      quantTag: extractQuantTag(s.rfilename),
      downloadUrl: buildDownloadUrl(repoId, s.rfilename),
      sourceLabel: "Upstream Repository",
      isSingleFileRunnableCandidate:
        format === "GGUF" && !isMultiPartShard(s.rfilename),
    };
  });

  const sizedFiles = weightFiles.filter(
    (f) => typeof f.size === "number" && Number.isFinite(f.size) && f.size > 0
  );
  const totalWeightBytes =
    sizedFiles.length > 0
      ? sizedFiles.reduce((acc, f) => acc + (f.size ?? 0), 0)
      : null;

  const downloadPermission: DownloadPermissionStatus = gated
    ? "gated-approval-required"
    : mapped.length > 0
      ? "public"
      : "not-downloadable";

  return {
    downloadPermission,
    licenseDisplayName: license.displayName,
    licenseStatus: license.status,
    commercialUseAllowed: license.commercialUseAllowed,
    redistributionNote: buildRedistributionNote(gated, license),
    files: mapped,
    totalWeightBytes,
    runnabilityCaveat:
      "Downloading a model file does not automatically guarantee it will run—execution also depends on your OS, runtime support, model architecture, free disk space, and available memory.",
  };
}

export interface LaymanFileGuideEntry {
  readonly file: VerifiedDownloadFile;
  readonly plainBadge: string;
  readonly isRecommended: boolean;
  readonly fitsDeviceBudget: boolean | null;
}

export interface DownloadSetLaymanGuide {
  readonly kind: "split-parts" | "pick-one-gguf" | "single-checkpoint";
  readonly headline: string;
  readonly explanation: string;
  readonly collapseFilesByDefault: boolean;
  readonly totalPackageLabel: string | null;
  readonly splitPartCount: number | null;
  readonly entries: readonly LaymanFileGuideEntry[];
}

const QUANT_LAYMAN_RULES: ReadonlyArray<{
  readonly test: RegExp;
  readonly badge: string;
  readonly recommended?: boolean;
}> = [
  { test: /^(?:I2_S|TL1|TL2|TQ[12]_[0-9]+)$/i, badge: "1.58-bit ternary · bitnet.cpp only" },
  { test: /^(?:I?Q4_K_M|IQ4_XS|IQ4_NL|Q4_K_S)$/i, badge: "Best balance · Pick this", recommended: true },
  { test: /^(?:I?Q2_|I?Q3_)/i, badge: "Smallest · Lighter accuracy" },
  { test: /^(?:Q5_|Q6_)/i, badge: "Sharper answers · Larger file" },
  { test: /^Q8_0$/i, badge: "Near-original quality · Large file" },
  { test: /^(?:F16|BF16|F32|FP8)$/i, badge: "Full precision · Developers" },
  { test: /^INT4|4BIT$/i, badge: "4-bit compact · Pick this", recommended: true },
  { test: /^INT8|8BIT$/i, badge: "8-bit quality · Larger file" },
];

function classifyFileForLayman(
  file: VerifiedDownloadFile,
  budgetBytes: number | null
): LaymanFileGuideEntry {
  const fitsDeviceBudget =
    budgetBytes !== null && file.sizeBytes !== null
      ? file.sizeBytes * 1.15 <= budgetBytes
      : null;

  const shardMatch = /-(\d{1,5})-of-(\d{1,5})/i.exec(file.filename);
  if (shardMatch) {
    const partNum = Number.parseInt(shardMatch[1]!, 10);
    const totalParts = Number.parseInt(shardMatch[2]!, 10);
    return {
      file,
      plainBadge: `Part ${partNum} of ${totalParts} (needed together)`,
      isRecommended: false,
      fitsDeviceBudget: null,
    };
  }

  if (file.quantTag) {
    const rule = QUANT_LAYMAN_RULES.find((r) => r.test.test(file.quantTag!));
    if (rule) {
      return {
        file,
        plainBadge: rule.badge,
        isRecommended: Boolean(rule.recommended) && fitsDeviceBudget !== false,
        fitsDeviceBudget,
      };
    }
  }

  if (file.format === "LiteRT / TFLite") {
    return {
      file,
      plainBadge: "Mobile package · Google AI Edge",
      isRecommended: fitsDeviceBudget !== false,
      fitsDeviceBudget,
    };
  }

  if (file.format === "MLX") {
    return {
      file,
      plainBadge: "Apple Mac format (MLX)",
      isRecommended: false,
      fitsDeviceBudget,
    };
  }

  if (file.format === "Safetensors" || file.format === "PyTorch Bin") {
    return {
      file,
      plainBadge: "Original weights · For apps / Python",
      isRecommended: false,
      fitsDeviceBudget,
    };
  }

  return {
    file,
    plainBadge: file.format,
    isRecommended: file.isSingleFileRunnableCandidate && fitsDeviceBudget !== false,
    fitsDeviceBudget,
  };
}

/**
 * Translates raw repository weight files into calm, layman-friendly guidance:
 * - Explains split `.safetensors` shards (`00001-of-00005`) so novices don't click one part blindly.
 * - Explains multi-file `.gguf` repos so users know to pick just ONE version (`Q4_K_M` recommended).
 */
export function summarizeDownloadOptionsForUser(
  summary: ModelDownloadSummary,
  compatibility?: CompatibilityReport | null
): DownloadSetLaymanGuide {
  const budgetBytes = compatibility?.memoryBudgetBytes ?? null;
  const totalPackageLabel =
    summary.totalWeightBytes !== null ? formatGiB(summary.totalWeightBytes) : null;
  const entries = summary.files.map((f) => classifyFileForLayman(f, budgetBytes));

  const shardEntries = summary.files.filter((f) => isMultiPartShard(f.filename));
  const ggufSingles = summary.files.filter((f) => f.isSingleFileRunnableCandidate);

  if (shardEntries.length > 0 && ggufSingles.length === 0) {
    const match = /-(\d{1,5})-of-(\d{1,5})/i.exec(shardEntries[0]!.filename);
    const totalParts = match ? Number.parseInt(match[2]!, 10) : shardEntries.length;
    return {
      kind: "split-parts",
      headline: `Complete model split into ${totalParts} parts${totalPackageLabel ? ` (${totalPackageLabel} total)` : ""}`,
      explanation:
        "Large models are split into pieces so downloads don't fail. You don't need to click these manually—apps like Ollama or LM Studio download and combine all parts automatically. Only download every part yourself if using Python/vLLM manually.",
      collapseFilesByDefault: true,
      totalPackageLabel,
      splitPartCount: totalParts,
      entries,
    };
  }

  if (ggufSingles.length > 1) {
    return {
      kind: "pick-one-gguf",
      headline: `${summary.files.length} size options available — pick only ONE file`,
      explanation:
        "Every file below is the same AI model at a different compression level. Smaller files save RAM and download faster; larger files keep slightly more detail. Q4_K_M is usually the sweet spot.",
      collapseFilesByDefault: false,
      totalPackageLabel,
      splitPartCount: null,
      entries,
    };
  }

  const hasBitNetTernaryGguf = summary.files.some((f) =>
    /^(?:I2_S|TL1|TL2|TQ[12]_[0-9]+)$/i.test(f.quantTag ?? "") ||
    /(?:bitnet|i2_s)/i.test(f.filename)
  );

  return {
    kind: "single-checkpoint",
    headline:
      summary.files.length === 1
        ? `Single model file${totalPackageLabel ? ` (${totalPackageLabel})` : ""}`
        : `${summary.files.length} repository files`,
    explanation: hasBitNetTernaryGguf
      ? "Uses custom 1.58-bit ternary packing (i2_s) built for Microsoft's bitnet.cpp CPU runtime. LM Studio and Ollama Desktop cannot load this GGUF format."
      : summary.files[0]?.format === "Safetensors"
        ? "This is the full original checkpoint for developers/Python. For simpler 1-step setup, use the app or terminal command in the section below."
        : "Pick the file matching your device and open it in your chosen app below.",
    collapseFilesByDefault: false,
    totalPackageLabel,
    splitPartCount: null,
    entries,
  };
}
