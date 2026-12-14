import type { ModelXRayReport } from "./types";

/**
 * Formats a ModelXRayReport into clean GitHub-Flavored Markdown for clipboard export.
 */
export function formatReportAsMarkdown(
  report: ModelXRayReport,
  shareUrl?: string
): string {
  const lines: string[] = [];

  lines.push(`# Model X-Ray: ${report.repoId}`);
  lines.push("");
  lines.push(`- **Hub URL:** ${report.hubUrl}`);
  if (report.hardware.verifiedMetadata?.revision) {
    lines.push(`- **Pinned Commit SHA:** \`${report.hardware.verifiedMetadata.revision}\``);
  }
  lines.push(`- **Task:** ${report.taxonomy.taskLabel} (\`${report.taxonomy.pipelineTag}\`)`);
  lines.push(`- **Parameters:** ${report.hardware.parameterDisplay} (source: ${report.hardware.parameterSource})`);
  if (report.hardware.verifiedMetadata?.layerDispatch?.rawLayerTypesSummary) {
    lines.push(
      `- **Layer Architecture:** ${report.hardware.verifiedMetadata.layerDispatch.rawLayerTypesSummary}`
    );
  }
  if (report.taxonomy.contextWindow) {
    lines.push(
      `- **Context Window:** ${report.taxonomy.contextWindow.tokens.toLocaleString()} tokens (~${report.taxonomy.contextWindow.approxWords.toLocaleString()} words)`
    );
  }
  lines.push(`- **License:** ${report.license.displayName}: ${report.license.badgeText}`);
  lines.push(`- **Downloads / Likes:** ${report.downloads.toLocaleString()} / ${report.likes.toLocaleString()}`);
  lines.push("");

  lines.push("## What You Can Use This Model For");
  lines.push(report.understanding.plainSummary);
  for (const item of report.understanding.taskFit) {
    const refs = item.sources.map((s) => `[${s.label}](${s.url})`).join(", ");
    lines.push(`- **${item.task}:** ${item.detail}${refs ? ` (${refs})` : ""}`);
  }
  lines.push("");

  if (report.understanding.whyItsUseful.length > 0) {
    lines.push("## Why It Stands Out");
    for (const pt of report.understanding.whyItsUseful) {
      const refs = pt.sources.map((s) => `[${s.label}](${s.url})`).join(", ");
      lines.push(`- ${pt.text}${refs ? ` (${refs})` : ""}`);
    }
    lines.push("");
  }

  if (report.understanding.whatYouCanBuild.points.length > 0) {
    lines.push("## What You Can Build With It");
    for (const pt of report.understanding.whatYouCanBuild.points) {
      const refs = pt.sources.map((s) => `[${s.label}](${s.url})`).join(", ");
      lines.push(`- ${pt.text}${refs ? ` (${refs})` : ""}`);
    }
    lines.push("");
  }

  lines.push("## Memory & Hardware Compatibility");
  if (report.hardware.memory) {
    lines.push(
      `- **FP16 (Full Precision):** ~${report.hardware.memory.fp16Gb} GB`
    );
    lines.push(
      `- **INT8 (8-Bit):** ~${report.hardware.memory.int8Gb} GB`
    );
    lines.push(
      `- **INT4 / Q4 (4-Bit + ${report.hardware.memory.kvCache4kGb} GB 4K KV cache):** ~${report.hardware.memory.int4Gb} GB`
    );
    lines.push("");
  }

  lines.push("| Hardware Tier | Verdict | Recommended Precision |");
  lines.push("| --- | --- | --- |");
  for (const tier of report.hardware.tiers) {
    lines.push(`| ${tier.name} (${tier.specSummary}) | **${tier.label}** | ${tier.recommendedPrecision} |`);
  }
  lines.push("");

  lines.push("## Commercial License Verdict");
  lines.push(`**${report.license.badgeText}:** ${report.license.summary}`);
  lines.push("");

  const allWatchOuts = [
    ...report.taxonomy.caveats,
    ...report.readme.limitations,
  ];
  if (allWatchOuts.length > 0) {
    lines.push("## Known Issues & Watch-Outs");
    for (const issue of allWatchOuts) {
      lines.push(`- ${issue}`);
    }
    lines.push("");
  }

  lines.push("## Audit Provenance & Verification");
  lines.push(`- **Verify Locally:** \`uvx hf-mem ${report.repoId}\``);
  if (report.hardware.verifiedMetadata?.sources.length) {
    lines.push(`- **Sources:** ${report.hardware.verifiedMetadata.sources.join(", ")}`);
  }
  lines.push("");
  lines.push(`_Generated deterministically by Model X-Ray \`core/sizing-engine\` on ${report.analyzedAt}_`);
  if (shareUrl) {
    lines.push("");
    lines.push(`**Interactive Verdict:** ${shareUrl}`);
  }
  return lines.join("\n");
}
