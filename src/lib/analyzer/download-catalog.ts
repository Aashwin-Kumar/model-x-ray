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
    /(?:^|[-_.])(Q[2-8]_[A-Z0-9_]+|IQ[1-4]_[A-Z0-9_]+|TQ[12]_[0-9]+|F16|BF16|F32|FP8|INT4|INT8|4BIT|8BIT)(?:[-_.]|$)/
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
