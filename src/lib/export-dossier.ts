import type {
  AdvisorComputeMode,
  AdvisorRecommendation,
  AdvisorResponse,
} from "@/lib/advisor/advisor-engine";
import { formatGiB } from "@/lib/analyzer/units";
import type { CompareMarkdownColumn } from "@/lib/shortlist-store";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function fmtGb(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return val < 1
    ? `~${val.toFixed(2)} GB`
    : `~${val.toFixed(1).replace(/\.0$/, "")} GB`;
}

function fmtCompact(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val)) return "—";
  return new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(val);
}

function formatUtcDate(date: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
    timeZoneName: "short",
  }).format(date);
}

/**
 * Generates an accurate, air-gapped / zero-telemetry offline deployment runbook
 * that strictly respects the repository's actual weight format (never asks
 * huggingface-cli to download `*.gguf` from a Safetensors-only repo).
 */
export function buildSafeOfflineCommand(rec: AdvisorRecommendation): string {
  const revPin = rec.revision ? rec.revision.slice(0, 12) : "main";
  const revNote = rec.revision
    ? `pinned commit ${revPin}`
    : "branch main — pin a 40-char commit SHA before production deployment";
  const primaryBackend = rec.compatibleBackends[0] ?? "transformers";
  const { precisionLabel, repoNativeFormat, requiresQuantization, memoryGb } =
    rec.evaluatedFormat;
  const isNativeGguf = /gguf/i.test(repoNativeFormat);
  const localDir = `./models/${rec.modelName}`;

  const headerLines = [
    `# ==============================================================================`,
    `# MODELXRAY Offline Deployment Runbook — ${rec.repoId}`,
    `# Revision : ${revNote}`,
    `# Evaluated: ${precisionLabel} (~${memoryGb} GB est. memory) | Native repo: ${repoNativeFormat}`,
    `# Posture  : Zero outbound network calls after download (localhost-only bind)`,
    `# ==============================================================================`,
    ``,
  ];

  // Case 1: Native GGUF repo running on llama.cpp / Ollama
  if (
    isNativeGguf &&
    (primaryBackend === "llama.cpp" || primaryBackend === "ollama")
  ) {
    return [
      ...headerLines,
      `# 1. Pre-download verified GGUF weights once (${revNote})`,
      `huggingface-cli download ${rec.repoId} --revision ${revPin} --include "*.gguf" --local-dir ${localDir}`,
      ``,
      `# 2. Run strictly offline on localhost only (zero telemetry, no external bind)`,
      `HF_HUB_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1 llama-server \\`,
      `  -m ${localDir}/*.gguf \\`,
      `  --host 127.0.0.1 --port 8080`,
    ].join("\n");
  }

  // Case 2: Non-GGUF (Safetensors) repo evaluated for llama.cpp / Ollama (needs GGUF conversion or audited GGUF)
  if (
    !isNativeGguf &&
    (primaryBackend === "llama.cpp" || primaryBackend === "ollama")
  ) {
    return [
      ...headerLines,
      `# Note: ${rec.repoId} ships officially as ${repoNativeFormat} (not GGUF).`,
      `# To run on llama.cpp / Ollama at ${precisionLabel} (~${memoryGb} GB), download the official`,
      `# Safetensors weights once and convert/quantize locally inside your trusted perimeter.`,
      ``,
      `# 1. Pre-download official Safetensors weights once (${revNote})`,
      `huggingface-cli download ${rec.repoId} --revision ${revPin} --exclude "*.bin" --local-dir ${localDir}`,
      ``,
      `# 2. Convert & quantize locally with llama.cpp (100% offline, reproducible provenance)`,
      `python llama.cpp/convert_hf_to_gguf.py ${localDir} --outfile ${localDir}/${rec.modelName}-f16.gguf`,
      `llama-quantize ${localDir}/${rec.modelName}-f16.gguf ${localDir}/${rec.modelName}-Q4_K_M.gguf Q4_K_M`,
      ``,
      `# 3. Serve strictly offline on localhost only (zero telemetry)`,
      `HF_HUB_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1 llama-server \\`,
      `  -m ${localDir}/${rec.modelName}-Q4_K_M.gguf \\`,
      `  --host 127.0.0.1 --port 8080`,
    ].join("\n");
  }

  // Case 3: vLLM or SGLang GPU server (Docker air-gapped with --network none)
  if (primaryBackend === "vllm" || primaryBackend === "sglang") {
    const quantFlag = requiresQuantization
      ? " --quantization bitsandbytes"
      : "";
    return [
      ...headerLines,
      `# 1. Pre-download pinned Safetensors weights once (${revNote})`,
      `huggingface-cli download ${rec.repoId} --revision ${revPin} --local-dir ${localDir}`,
      ``,
      `# 2. Serve inside an air-gapped container (--network none, read-only weights mount)`,
      `docker run --rm --gpus all --network none \\`,
      `  -e HF_HUB_OFFLINE=1 -e TRANSFORMERS_OFFLINE=1 -e HF_HUB_DISABLE_TELEMETRY=1 -e DO_NOT_TRACK=1 \\`,
      `  -v $(pwd)/models/${rec.modelName}:/model:ro \\`,
      `  vllm/vllm-openai:latest \\`,
      `  --model /model --load-format safetensors${quantFlag}`,
    ].join("\n");
  }

  // Case 4: MLX (Apple Silicon)
  if (primaryBackend === "mlx") {
    return [
      ...headerLines,
      `# 1. Pre-download pinned weights once (${revNote})`,
      `huggingface-cli download ${rec.repoId} --revision ${revPin} --local-dir ${localDir}`,
      ``,
      `# 2. Run strictly offline on Apple Silicon with MLX (localhost only, zero telemetry)`,
      `HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1 \\`,
      `  python -m mlx_lm.server --model ${localDir} --host 127.0.0.1 --port 8080`,
    ].join("\n");
  }

  // Default: Transformers offline safetensors-only
  const trustFlag = rec.requiresCustomCode ? "True  # REVIEW custom modeling*.py first!" : "False";
  return [
    ...headerLines,
    `# 1. Pre-download pinned Safetensors weights once (${revNote})`,
    `huggingface-cli download ${rec.repoId} --revision ${revPin} --local-dir ${localDir}`,
    ``,
    `# 2. Enforce offline-only, safetensors-only loading (zero telemetry)`,
    `HF_HUB_OFFLINE=1 TRANSFORMERS_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1 python -c \\`,
    `  "from transformers import AutoModel; AutoModel.from_pretrained('${localDir}', local_files_only=True, use_safetensors=True, trust_remote_code=${trustFlag})"`,
  ].join("\n");
}

/**
 * Generates a comprehensive, team-ready Markdown Engineering & IT Approval Brief
 * suitable for GitHub PRs, Jira tickets, Confluence ADRs, Slack, or InfoSec review.
 */
export function buildItApprovalMarkdown(
  rec: AdvisorRecommendation,
  options?: {
    readonly appliedConstraints?: readonly string[];
    readonly rankLabel?: string;
    readonly xrayUrl?: string;
    readonly generatedAt?: Date;
  }
): string {
  const timestamp = formatUtcDate(options?.generatedAt);
  const originLine =
    rec.origin.code === "UNKNOWN"
      ? `${rec.author} — Unverified / Community Origin`
      : `${rec.author} — ${rec.origin.label} (${rec.origin.code}) · ${
          rec.origin.isOfficial ? "Official Publisher" : "Community Derivative"
        }`;

  const formatLine = `${rec.evaluatedFormat.precisionLabel}${
    rec.evaluatedFormat.requiresQuantization
      ? ` (quantized from ${rec.evaluatedFormat.repoNativeFormat})`
      : ` (native: ${rec.evaluatedFormat.repoNativeFormat})`
  }`;

  const networkLine =
    rec.deploymentMethod === "Hosted Inference API"
      ? `External Hosted API — prompts leave local perimeter (Jurisdiction: ${rec.origin.label}).`
      : "Zero outbound network calls when run locally (static weight tensors only; air-gap compatible).";

  const codeExecLine = rec.requiresCustomCode
    ? "Manual Review Required (`trust_remote_code=True` — inspect repository `.py` files before approval)"
    : "Safe (`trust_remote_code=False` — standard runtime architecture, no arbitrary Python execution)";

  const freeHeadroomGb =
    rec.usableMemoryGb !== null && rec.requiredMemoryGb !== null
      ? Math.max(
          0,
          Math.round((rec.usableMemoryGb - rec.requiredMemoryGb) * 10) / 10
        )
      : null;

  const lines: string[] = [
    `# MODELXRAY — AI Model Engineering & IT Approval Brief`,
    ``,
    `> **Model:** \`${rec.repoId}\`${options?.rankLabel ? ` (${options.rankLabel})` : ""}`,
    `> **Generated:** ${timestamp}${
      options?.appliedConstraints && options.appliedConstraints.length > 0
        ? `  \n> **Evaluation Constraints:** ${options.appliedConstraints.join(" · ")}`
        : ""
    }`,
    ``,
    `## 1. Executive Summary`,
    ``,
    rec.whySelected,
    ``,
    `| Dimension | Verified Assessment |`,
    `| --- | --- |`,
    `| **Model & Size** | \`${rec.repoId}\` (${rec.parameterDisplay}) |`,
    `| **Pinned Revision** | ${rec.revision ? `\`${rec.revision.slice(0, 12)}\`` : "`main` *(pin 40-char commit SHA before production)*"} |`,
    `| **Task Fit** | ${rec.taskLabel}${rec.taskSuitability && rec.taskSuitability.length > 0 ? ` — ${rec.taskSuitability.map((t) => `${t.task} (${t.fit === "ideal" ? "Ideal" : t.fit === "capable" ? "Capable" : t.fit === "limited" ? "Limited" : "Unverified"})`).join(", ")}` : ""} |`,
    `| **Deployment Mode** | ${rec.deploymentMethod} |`,
    `| **Hardware Compatibility** | ${rec.compatibility ? `${rec.compatibility.stage4Memory.classification} (Runtime: ${rec.compatibility.stage2Runtime.overallStatus})` : rec.plainEnglish.headroomLabel ?? "Evaluated"} |`,
    `| **Performance Evidence** | ${rec.compatibility ? `${rec.compatibility.stage5Performance.badgeLabel} — ${rec.compatibility.stage5Performance.displayText}` : rec.speedDisplayText ?? "Performance data unavailable for this hardware configuration."} |`,
    ...(rec.cpuPrefillWarning
      ? [`| **CPU Prefill (TTFT)** | **${rec.cpuPrefillWarning.badgeLabel}** — ${rec.cpuPrefillWarning.detail} (\`ESTIMATED_RANGE\`) |`]
      : []),
    `| **Working Context** | ${rec.plainEnglish.contextLabel ?? "Standard"}${rec.safeContextTokens !== null ? ` (~${Math.round(rec.safeContextTokens / 1000)}k tokens safe ceiling · \`CALCULATED\`)` : ""} |`,
    ``,
    `## 2. Provenance, Licensing & Security Posture`,
    ``,
    `| Control | Status & Detail |`,
    `| --- | --- |`,
    `| **Publisher & Origin** | ${originLine} |`,
    `| **License** | **${rec.licenseDisplayName}** (${rec.licenseBadge}) |`,
    `| **Weight Format** | ${formatLine} |`,
    `| **Code Execution Safety** | ${codeExecLine} |`,
    `| **Network Posture** | ${networkLine} |`,
    `| **Offline Capability** | ${rec.zeroInternetReady ? "Runs Offline — no internet needed after download" : "Requires review — custom code or external API"} |`,
    `| **Compatible Runtimes** | ${rec.compatibleBackends.length > 0 ? rec.compatibleBackends.join(", ") : "Hosted Inference API"} |`,
  ];

  if (rec.requiredMemoryGb !== null && rec.usableMemoryGb !== null) {
    const osReserveGb =
      rec.totalSystemMemoryGb !== null
        ? Math.max(
            0,
            Math.round((rec.totalSystemMemoryGb - rec.usableMemoryGb) * 10) / 10
          )
        : null;
    lines.push(
      ``,
      `## 3. Hardware Fit & Resource Budget`,
      ``,
      `| Resource | Allocation |`,
      `| --- | --- |`,
      `| **Model File Size (Disk)** | ${rec.diskSpaceGb !== null ? `~${rec.diskSpaceGb} GB` : "—"} (\`${rec.compatibility?.stage4Memory.modelFileSizeGb.status ?? "Estimated"}\`) |`,
      `| **Estimated Total Runtime RAM** | **${rec.evaluatedFormat.memoryGb} GB** at ${(rec.compatibility?.stage4Memory.contextTokensAssumed ?? 4096).toLocaleString("en-US")} ctx of **${rec.usableMemoryGb} GB usable**${rec.totalSystemMemoryGb ? ` (${rec.totalSystemMemoryGb} GB total; ${osReserveGb !== null ? `${osReserveGb} GB OS reserve` : "OS reserve included"})` : ""} · **${rec.compatibility?.stage4Memory.classification ?? "Evaluated"}** |`,
      `| **Weight Memory in RAM** | ${rec.evaluatedFormat.weightsGb} GB (\`${rec.compatibility?.stage4Memory.weightMemoryGb.status ?? "Estimated"}\`) |`,
      `| **KV Cache + Compute + Runtime Overhead** | ${rec.compatibility ? `${rec.compatibility.stage4Memory.kvCacheGb.value ?? "—"} GB KV + ${rec.compatibility.stage4Memory.computeBuffersGb.value ?? "—"} GB compute + ${rec.compatibility.stage4Memory.runtimeOverheadGb.value ?? "—"} GB runtime` : `${rec.kvAndOverheadGb ?? "—"} GB`} |`,
      `| **Free Headroom After Load** | ${freeHeadroomGb !== null ? `${freeHeadroomGb} GB free` : "—"} (${rec.plainEnglish.headroomLabel ?? "Within budget"}) |`
    );
  }

  lines.push(
    ``,
    `## 4. Engineering Trade-Offs (Gains vs. Honest Limitations)`,
    ``,
    `**What You Gain:**`,
    ...rec.tradeoffs.gains.map((g) => `- [+] ${g}`),
    ``,
    `**Trade-Offs & Limitations:**`,
    ...rec.tradeoffs.losses.map((l) => `- [-] ${l}`),
    ...rec.limitations
      .filter((lim) => !rec.tradeoffs.losses.includes(lim))
      .map((lim) => `- [!] ${lim}`)
  );

  lines.push(
    ``,
    `## 5. Audit Scope (Verified vs. Requires Team Review)`,
    ``,
    `- **Provenance & License:** ${rec.privacy.licenseAndProvenance}`,
    `- **Offline Availability:** ${rec.privacy.localOfflineAvailability}`,
    ...rec.privacy.runtimeSecurityNotes.map((n) => `- **Runtime Note:** ${n}`),
    `- **Unverified / Manual Review Required:** ${rec.privacy.unknownOrUnverified.join(" ")}`
  );

  if (rec.deploymentMethod !== "Hosted Inference API") {
    lines.push(
      ``,
      `## 6. Reproducible Offline Deployment Runbook`,
      ``,
      "```bash",
      buildSafeOfflineCommand(rec),
      "```"
    );
  }

  lines.push(
    ``,
    `## 7. Primary Verification Sources`,
    ``,
    `- **Hugging Face Model Card:** ${rec.hubUrl}`,
    `- **Repository File Tree (Inspect Weights & Config):** ${rec.filesUrl}`,
    ...(options?.xrayUrl
      ? [`- **MODELXRAY Full Technical Report:** ${options.xrayUrl}`]
      : []),
    ``,
    `## 8. Audit Math & Provenance`,
    ``,
    `- **HF Repo ID:** \`${rec.repoId}\``,
    `- **Pinned Commit SHA:** ${rec.revision ? `\`${rec.revision}\`` : "`unpinned (main)` — pin a 40-char SHA before production"}`,
    `- **Sizing Engine:** Deterministic \`core/sizing-engine\` (zero LLM-synthesized numbers)`,
    ...(rec.speedFormulaText
      ? [`- **Decode Speed Formula (\`ESTIMATED_RANGE\`):** ${rec.speedFormulaText}`]
      : []),
    ...(rec.cpuPrefillWarning
      ? [`- **CPU Prefill TTFT Formula (\`ESTIMATED_RANGE\`):** ${rec.cpuPrefillWarning.formulaText}`]
      : []),
    `- **Local Verification Command:** \`uvx hf-mem ${rec.repoId}\``,
    ``,
    `---`,
    `*Generated deterministically by MODELXRAY \`core/sizing-engine\` from Hugging Face metadata, binary headers, and physics-based hardware modeling.*`
  );

  return lines.join("\n");
}

const PRINT_STYLES = `
  :root {
    --ink: #0f172a;
    --ink-2: #334155;
    --ink-3: #64748b;
    --border: #e2e8f0;
    --border-strong: #cbd5e1;
    --surface: #f8fafc;
    --accent: #047857;
    --accent-bg: #ecfdf5;
    --accent-border: #a7f3d0;
    --warn: #b45309;
    --warn-bg: #fffbeb;
    --warn-border: #fde68a;
    --danger: #b91c1c;
    --danger-bg: #fef2f2;
    --danger-border: #fecaca;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: #f1f5f9;
    color: var(--ink);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, "Helvetica Neue", Arial, sans-serif;
    font-size: 13px;
    line-height: 1.55;
    -webkit-font-smoothing: antialiased;
    print-color-adjust: exact;
    -webkit-print-color-adjust: exact;
  }
  .toolbar {
    position: sticky;
    top: 0;
    z-index: 20;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    background: #0f172a;
    color: #f8fafc;
    padding: 12px 24px;
    border-bottom: 1px solid #1e293b;
  }
  .toolbar-title {
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: #cbd5e1;
  }
  .toolbar-actions { display: flex; gap: 8px; }
  .btn {
    appearance: none;
    border: 1px solid #334155;
    background: #1e293b;
    color: #f8fafc;
    padding: 7px 14px;
    border-radius: 6px;
    font-size: 12px;
    font-weight: 600;
    cursor: pointer;
  }
  .btn-primary {
    background: #10b981;
    border-color: #10b981;
    color: #022c22;
  }
  .btn:hover { opacity: 0.92; }
  .sheet {
    max-width: 1020px;
    margin: 24px auto 40px;
    background: #ffffff;
    border: 1px solid var(--border);
    border-radius: 10px;
    box-shadow: 0 10px 30px rgba(15, 23, 42, 0.07);
    padding: 36px 40px;
  }
  .masthead {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 20px;
    border-bottom: 2px solid var(--ink);
    padding-bottom: 18px;
    margin-bottom: 24px;
  }
  .brand {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: var(--accent);
    margin-bottom: 6px;
  }
  h1 {
    margin: 0;
    font-size: 22px;
    line-height: 1.2;
    letter-spacing: -0.02em;
    color: var(--ink);
  }
  .subtitle {
    margin: 6px 0 0;
    font-size: 13px;
    color: var(--ink-2);
    max-width: 680px;
  }
  .meta-right {
    text-align: right;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 11px;
    color: var(--ink-3);
    white-space: nowrap;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 10px;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    padding: 3px 8px;
    border-radius: 4px;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 10.5px;
    font-weight: 600;
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--ink-2);
  }
  .chip-ok {
    background: var(--accent-bg);
    border-color: var(--accent-border);
    color: var(--accent);
  }
  .chip-warn {
    background: var(--warn-bg);
    border-color: var(--warn-border);
    color: var(--warn);
  }
  .chip-danger {
    background: var(--danger-bg);
    border-color: var(--danger-border);
    color: var(--danger);
  }
  .section {
    margin-top: 24px;
    page-break-inside: avoid;
  }
  .section-label {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 10.5px;
    font-weight: 700;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: var(--accent);
    margin: 0 0 10px;
  }
  .kpi-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 10px;
  }
  .kpi-card {
    border: 1px solid var(--border);
    background: var(--surface);
    border-radius: 6px;
    padding: 12px 14px;
  }
  .kpi-title {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 9.5px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: var(--ink-3);
  }
  .kpi-value {
    margin-top: 4px;
    font-size: 14px;
    font-weight: 700;
    color: var(--ink);
  }
  .kpi-sub {
    margin-top: 2px;
    font-size: 11px;
    color: var(--ink-3);
  }
  .mem-bar {
    display: flex;
    height: 14px;
    width: 100%;
    overflow: hidden;
    border-radius: 4px;
    border: 1px solid var(--border-strong);
    background: #f1f5f9;
    margin: 8px 0;
  }
  .mem-seg-os { background: #94a3b8; }
  .mem-seg-weights { background: #059669; }
  .mem-seg-kv { background: #0ea5e9; }
  .mem-legend {
    display: flex;
    flex-wrap: wrap;
    gap: 14px;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 11px;
    color: var(--ink-2);
  }
  .dot {
    display: inline-block;
    width: 8px;
    height: 8px;
    border-radius: 2px;
    margin-right: 5px;
    vertical-align: middle;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    border: 1px solid var(--border);
    border-radius: 6px;
    overflow: hidden;
    font-size: 12px;
  }
  th, td {
    padding: 10px 12px;
    border-bottom: 1px solid var(--border);
    border-right: 1px solid var(--border);
    text-align: left;
    vertical-align: top;
  }
  th:last-child, td:last-child { border-right: none; }
  tr:last-child td { border-bottom: none; }
  thead th {
    background: var(--surface);
    font-weight: 700;
    color: var(--ink);
  }
  .metric-col {
    width: 175px;
    font-weight: 600;
    color: var(--ink-2);
    background: #fcfdff;
  }
  .mono {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-variant-numeric: tabular-nums;
  }
  .two-col {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 14px;
  }
  .box {
    border: 1px solid var(--border);
    border-radius: 6px;
    padding: 14px 16px;
    background: #ffffff;
  }
  .box ul {
    margin: 8px 0 0;
    padding-left: 18px;
  }
  .box li {
    margin-bottom: 5px;
    color: var(--ink-2);
  }
  pre {
    margin: 0;
    padding: 14px 16px;
    border-radius: 6px;
    background: #0f172a;
    color: #e2e8f0;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 11.5px;
    line-height: 1.55;
    overflow-x: auto;
    white-space: pre-wrap;
    word-break: break-word;
  }
  .links {
    display: flex;
    flex-wrap: wrap;
    gap: 14px;
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    font-size: 11px;
  }
  .links a {
    color: var(--accent);
    text-decoration: none;
  }
  .links a:hover { text-decoration: underline; }
  .footer {
    margin-top: 28px;
    padding-top: 12px;
    border-top: 1px solid var(--border);
    display: flex;
    justify-content: space-between;
    gap: 12px;
    font-size: 11px;
    color: var(--ink-3);
  }
  @media (max-width: 760px) {
    .sheet { margin: 0; border-radius: 0; padding: 20px; }
    .kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .two-col { grid-template-columns: 1fr; }
  }
  @media print {
    @page { size: auto; margin: 12mm; }
    html, body { background: #ffffff; }
    .toolbar { display: none !important; }
    .sheet {
      margin: 0;
      padding: 0;
      border: none;
      box-shadow: none;
      max-width: none;
    }
  }
`;

/**
 * Renders a publication-grade printable / Save-as-PDF HTML dossier for an
 * Advisor recommendation (IT Security, Legal, and Engineering sign-off).
 */
export function buildItApprovalHtml(
  rec: AdvisorRecommendation,
  options?: {
    readonly result?: AdvisorResponse;
    readonly computeMode?: AdvisorComputeMode;
    readonly rankLabel?: string;
    readonly xrayUrl?: string;
    readonly generatedAt?: Date;
  }
): string {
  const timestamp = formatUtcDate(options?.generatedAt);
  const constraints = options?.result?.appliedConstraints ?? [];
  const originText =
    rec.origin.code === "UNKNOWN"
      ? `${rec.author} · Unverified Origin`
      : `${rec.author} — ${rec.origin.label} (${rec.origin.code}) · ${
          rec.origin.isOfficial ? "Official Publisher" : "Community Derivative"
        }`;

  const totalMem = rec.totalSystemMemoryGb ?? rec.usableMemoryGb ?? 0;
  const osReserve =
    rec.totalSystemMemoryGb !== null && rec.usableMemoryGb !== null
      ? Math.max(
          0,
          Math.round((rec.totalSystemMemoryGb - rec.usableMemoryGb) * 10) / 10
        )
      : 0;
  const weightsGb = rec.evaluatedFormat.weightsGb;
  const kvGb =
    rec.kvAndOverheadGb ??
    Math.max(0.1, Math.round((rec.evaluatedFormat.memoryGb - weightsGb) * 10) / 10);
  const freeGb =
    rec.usableMemoryGb !== null && rec.requiredMemoryGb !== null
      ? Math.max(
          0,
          Math.round((rec.usableMemoryGb - rec.requiredMemoryGb) * 10) / 10
        )
      : 0;

  const pct = (n: number) =>
    totalMem > 0 ? `${Math.min(100, Math.max(0, (n / totalMem) * 100)).toFixed(1)}%` : "0%";

  const offlineCmd =
    rec.deploymentMethod !== "Hosted Inference API"
      ? buildSafeOfflineCommand(rec)
      : null;

  const title = `MODELXRAY IT & Engineering Brief — ${rec.repoId}`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>${PRINT_STYLES}</style>
</head>
<body>
  <div class="toolbar">
    <div class="toolbar-title">MODELXRAY · Printable Engineering &amp; IT Approval Dossier</div>
    <div class="toolbar-actions">
      <button class="btn btn-primary" onclick="window.print()">Print / Save as PDF</button>
      <button class="btn" onclick="window.close()">Close</button>
    </div>
  </div>

  <main class="sheet">
    <header class="masthead">
      <div>
        <div class="brand">MODELXRAY · AI Model Evaluation &amp; IT Approval Dossier</div>
        <h1>${escapeHtml(rec.repoId)}</h1>
        <p class="subtitle">${escapeHtml(rec.whySelected)}</p>
        <div class="chips">
          ${options?.rankLabel ? `<span class="chip chip-ok">${escapeHtml(options.rankLabel)}</span>` : ""}
          <span class="chip">${escapeHtml(rec.parameterDisplay)}</span>
          <span class="chip">${escapeHtml(rec.deploymentMethod)}</span>
          <span class="chip ${rec.zeroInternetReady ? "chip-ok" : "chip-warn"}">
            ${rec.zeroInternetReady ? "Runs Offline" : rec.requiresCustomCode ? "Custom Code Review Needed" : "External API"}
          </span>
          <span class="chip ${rec.licenseStatus === "allowed" ? "chip-ok" : "chip-warn"}">
            ${escapeHtml(rec.licenseDisplayName)} · ${escapeHtml(rec.licenseBadge)}
          </span>
        </div>
      </div>
      <div class="meta-right">
        <div>Generated: ${escapeHtml(timestamp)}</div>
        <div>Revision: ${escapeHtml(rec.revision ? rec.revision.slice(0, 12) : "main (pin SHA)")}</div>
        ${constraints.length > 0 ? `<div>Constraints: ${escapeHtml(constraints.slice(0, 3).join(" · "))}</div>` : ""}
      </div>
    </header>

    <section class="section">
      <h2 class="section-label">1. Executive Summary &amp; Operational Readiness</h2>
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-title">Performance Evidence</div>
          <div class="kpi-value">${escapeHtml(rec.compatibility?.stage5Performance.badgeLabel ?? (rec.plainEnglish.speedLabel ?? "Not available"))}</div>
          <div class="kpi-sub mono">${escapeHtml(rec.compatibility?.stage5Performance.displayText ?? rec.speedDisplayText ?? "Performance data unavailable for this hardware configuration.")}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-title">Evaluated Memory</div>
          <div class="kpi-value mono">${rec.evaluatedFormat.memoryGb} GB used</div>
          <div class="kpi-sub">${rec.usableMemoryGb !== null ? `of ${rec.usableMemoryGb} GB usable (${totalMem} GB total)` : escapeHtml(rec.evaluatedFormat.precisionLabel)}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-title">Working Context</div>
          <div class="kpi-value">${escapeHtml(rec.plainEnglish.contextLabel ?? "Standard")}</div>
          <div class="kpi-sub mono">${rec.safeContextTokens !== null ? `~${Math.round(rec.safeContextTokens / 1000)}k safe tokens` : "Model default"}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-title">Disk &amp; Headroom</div>
          <div class="kpi-value mono">${rec.diskSpaceGb !== null ? `~${rec.diskSpaceGb} GB disk` : "Serverless"}</div>
          <div class="kpi-sub">${rec.usableMemoryGb !== null ? `~${freeGb} GB free after load` : "Remote compute"}</div>
        </div>
      </div>
    </section>

    ${
      rec.requiredMemoryGb !== null && rec.usableMemoryGb !== null && totalMem > 0
        ? `<section class="section">
      <h2 class="section-label">2. Memory Allocation Budget (${rec.evaluatedFormat.memoryGb} GB used of ${rec.usableMemoryGb} GB usable · ${totalMem} GB total)</h2>
      <div class="mem-bar" role="img" aria-label="Memory breakdown">
        <div class="mem-seg-os" style="width:${pct(osReserve)}"></div>
        <div class="mem-seg-weights" style="width:${pct(weightsGb)}"></div>
        <div class="mem-seg-kv" style="width:${pct(kvGb)}"></div>
      </div>
      <div class="mem-legend">
        <span><span class="dot" style="background:#94a3b8"></span>OS Reserve (${osReserve} GB)</span>
        <span><span class="dot" style="background:#059669"></span>Model Weights (${weightsGb} GB)</span>
        <span><span class="dot" style="background:#0ea5e9"></span>KV Cache &amp; Runtime (${kvGb} GB)</span>
        <span><span class="dot" style="background:#e2e8f0;border:1px solid #cbd5e1"></span>Free Headroom (${freeGb} GB)</span>
      </div>
    </section>`
        : ""
    }

    <section class="section">
      <h2 class="section-label">3. Provenance, Licensing &amp; Security Controls</h2>
      <table>
        <tbody>
          <tr>
            <td class="metric-col">Publisher &amp; Origin</td>
            <td><strong>${escapeHtml(originText)}</strong></td>
          </tr>
          <tr>
            <td class="metric-col">License &amp; Commercial Use</td>
            <td><strong>${escapeHtml(rec.licenseDisplayName)}</strong> (${escapeHtml(rec.licenseBadge)}) — ${escapeHtml(rec.privacy.licenseAndProvenance)}</td>
          </tr>
          <tr>
            <td class="metric-col">Weight Format</td>
            <td class="mono">${escapeHtml(rec.evaluatedFormat.precisionLabel)} ${
              rec.evaluatedFormat.requiresQuantization
                ? `(quantized from ${escapeHtml(rec.evaluatedFormat.repoNativeFormat)})`
                : `(native: ${escapeHtml(rec.evaluatedFormat.repoNativeFormat)})`
            }</td>
          </tr>
          <tr>
            <td class="metric-col">Code Execution Safety</td>
            <td>${
              rec.requiresCustomCode
                ? '<span class="chip chip-warn">Manual Python Audit Required</span> Repository requires <code>trust_remote_code=True</code>.'
                : '<span class="chip chip-ok">Safe · No Custom Code</span> Standard runtime architecture (<code>trust_remote_code=False</code>).'
            }</td>
          </tr>
          <tr>
            <td class="metric-col">Network Posture</td>
            <td>${
              rec.deploymentMethod === "Hosted Inference API"
                ? `<span class="chip chip-warn">External API</span> Prompts leave local perimeter (Jurisdiction: ${escapeHtml(rec.origin.label)}).`
                : `<span class="chip chip-ok">Air-Gap / Localhost Only</span> Zero outbound network calls when run locally; weights are static math tensors.`
            }</td>
          </tr>
          <tr>
            <td class="metric-col">Verified Runtimes</td>
            <td class="mono">${escapeHtml(rec.compatibleBackends.length > 0 ? rec.compatibleBackends.join(", ") : "Hosted Inference API")}</td>
          </tr>
          <tr>
            <td class="metric-col">Unverified / Team Review</td>
            <td>${escapeHtml(rec.privacy.unknownOrUnverified.join(" "))}</td>
          </tr>
        </tbody>
      </table>
    </section>

    <section class="section">
      <h2 class="section-label">4. Engineering Trade-Offs (Gains vs. Honest Limitations)</h2>
      <div class="two-col">
        <div class="box">
          <div class="kpi-title" style="color:var(--accent)">What You Gain</div>
          <ul>
            ${rec.tradeoffs.gains.map((g) => `<li>${escapeHtml(g)}</li>`).join("")}
          </ul>
        </div>
        <div class="box">
          <div class="kpi-title" style="color:var(--warn)">What You Lose &amp; Limitations</div>
          <ul>
            ${rec.tradeoffs.losses.map((l) => `<li>${escapeHtml(l)}</li>`).join("")}
            ${rec.limitations
              .filter((lim) => !rec.tradeoffs.losses.includes(lim))
              .map((lim) => `<li>${escapeHtml(lim)}</li>`)
              .join("")}
          </ul>
        </div>
      </div>
    </section>

    ${
      offlineCmd
        ? `<section class="section">
      <h2 class="section-label">5. Reproducible Offline Deployment Runbook</h2>
      <pre>${escapeHtml(offlineCmd)}</pre>
    </section>`
        : ""
    }

    <section class="section">
      <h2 class="section-label">6. Audit Math &amp; Provenance</h2>
      <table>
        <tbody>
          <tr>
            <td class="metric-col">HF Repo &amp; Commit SHA</td>
            <td class="mono">${escapeHtml(rec.repoId)} @ ${escapeHtml(rec.revision ?? "main (pin SHA before deploy)")}</td>
          </tr>
          ${
            rec.speedFormulaText
              ? `<tr><td class="metric-col">Decode Speed [ESTIMATED_RANGE]</td><td class="mono">${escapeHtml(rec.speedFormulaText)}</td></tr>`
              : ""
          }
          ${
            rec.cpuPrefillWarning
              ? `<tr><td class="metric-col">CPU Prefill TTFT [ESTIMATED_RANGE]</td><td class="mono">${escapeHtml(rec.cpuPrefillWarning.formulaText)}</td></tr>`
              : ""
          }
          <tr>
            <td class="metric-col">Verify Locally</td>
            <td class="mono">uvx hf-mem ${escapeHtml(rec.repoId)}</td>
          </tr>
        </tbody>
      </table>
    </section>

    <section class="section">
      <h2 class="section-label">Verification Sources</h2>
      <div class="links">
        <a href="${escapeHtml(rec.hubUrl)}" target="_blank" rel="noopener noreferrer">Hugging Face Model Card ↗</a>
        <a href="${escapeHtml(rec.filesUrl)}" target="_blank" rel="noopener noreferrer">Repository Files &amp; Weights ↗</a>
        ${options?.xrayUrl ? `<a href="${escapeHtml(options.xrayUrl)}" target="_blank" rel="noopener noreferrer">MODELXRAY Live Report ↗</a>` : ""}
      </div>
    </section>

    <footer class="footer">
      <span>MODELXRAY · Deterministic Hardware &amp; Provenance Analysis</span>
      <span class="mono">${escapeHtml(rec.repoId)} · ${escapeHtml(timestamp)}</span>
    </footer>
  </main>
</body>
</html>`;
}

/**
 * Renders a publication-grade printable / Save-as-PDF HTML report for the
 * Side-by-Side Model Comparison matrix (`/compare`).
 */
export function buildCompareReportHtml(
  columns: readonly CompareMarkdownColumn[],
  options?: {
    readonly hardwareLabel?: string | null;
    readonly shareUrl?: string;
    readonly generatedAt?: Date;
  }
): string {
  const timestamp = formatUtcDate(options?.generatedAt);

  // Derive executive highlights
  const withInt4 = columns.filter(
    (c) => c.int4Gb !== null && Number.isFinite(c.int4Gb) && c.int4Gb > 0
  );
  const lightest =
    withInt4.length > 0
      ? [...withInt4].sort((a, b) => (a.int4Gb ?? 9999) - (b.int4Gb ?? 9999))[0]!
      : null;

  const withCtx = columns.filter(
    (c) =>
      c.maxContextTokens !== null &&
      Number.isFinite(c.maxContextTokens) &&
      c.maxContextTokens > 0
  );
  const longestCtx =
    withCtx.length > 0
      ? [...withCtx].sort(
          (a, b) => (b.maxContextTokens ?? 0) - (a.maxContextTokens ?? 0)
        )[0]!
      : null;

  const withTok = columns.filter(
    (c) =>
      c.compatibility?.outcome === "compatible" &&
      c.compatibility.bandwidthEstimate !== null
  );
  const fastestFit =
    withTok.length > 0
      ? [...withTok].sort(
          (a, b) =>
            (b.compatibility?.bandwidthEstimate?.estimatedTokPerSec ?? 0) -
            (a.compatibility?.bandwidthEstimate?.estimatedTokPerSec ?? 0)
        )[0]!
      : columns.find((c) => c.compatibility?.outcome === "compatible") ?? null;

  const gatedCount = columns.filter((c) => c.gated).length;
  const openCount = columns.length - gatedCount;

  const outcomeChipClass = (
    outcome: NonNullable<CompareMarkdownColumn["compatibility"]>["outcome"]
  ) => {
    switch (outcome) {
      case "compatible":
        return "chip-ok";
      case "limited":
        return "chip-warn";
      case "not-recommended":
        return "chip-danger";
      default:
        return "";
    }
  };

  const title = `MODELXRAY Side-by-Side Comparison (${columns.map((c) => c.modelName).join(" vs ")})`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>${PRINT_STYLES}</style>
</head>
<body>
  <div class="toolbar">
    <div class="toolbar-title">MODELXRAY · Printable Side-by-Side Comparison Report</div>
    <div class="toolbar-actions">
      <button class="btn btn-primary" onclick="window.print()">Print / Save as PDF</button>
      <button class="btn" onclick="window.close()">Close</button>
    </div>
  </div>

  <main class="sheet">
    <header class="masthead">
      <div>
        <div class="brand">MODELXRAY · Side-by-Side Technical Evaluation</div>
        <h1>Model Comparison Decision Brief</h1>
        <p class="subtitle">
          Verified architecture, memory footprint, hardware fit, publisher origin, and licensing matrix for ${columns.length} candidate models.
        </p>
        <div class="chips">
          <span class="chip">${columns.length} Models Evaluated</span>
          ${
            options?.hardwareLabel
              ? `<span class="chip chip-ok">Target: ${escapeHtml(options.hardwareLabel)}</span>`
              : `<span class="chip">Hardware-Agnostic Spec Comparison</span>`
          }
          <span class="chip ${gatedCount === 0 ? "chip-ok" : "chip-warn"}">
            ${gatedCount === 0 ? "All Open Download" : `${openCount} Open · ${gatedCount} Gated (HF_TOKEN)`}
          </span>
        </div>
      </div>
      <div class="meta-right">
        <div>Generated: ${escapeHtml(timestamp)}</div>
        <div>Source: Hugging Face Live Metadata</div>
      </div>
    </header>

    <section class="section">
      <h2 class="section-label">1. Executive Takeaways</h2>
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-title">Best Hardware Fit</div>
          <div class="kpi-value">${escapeHtml(fastestFit ? fastestFit.modelName : "Set hardware")}</div>
          <div class="kpi-sub mono">${
            fastestFit?.compatibility?.bandwidthEstimate
              ? `~${fastestFit.compatibility.bandwidthEstimate.estimatedTokPerSec} tok/s · Compatible`
              : fastestFit
                ? fastestFit.compatibility?.outcomeLabel ?? "Compatible"
                : "Select device on /compare"
          }</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-title">Lightest Memory (Q4)</div>
          <div class="kpi-value">${escapeHtml(lightest ? lightest.modelName : "—")}</div>
          <div class="kpi-sub mono">${lightest ? `${fmtGb(lightest.int4Gb)} Q4 · ${fmtGb(lightest.fp16Gb)} FP16` : "N/A"}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-title">Longest Context</div>
          <div class="kpi-value">${escapeHtml(longestCtx ? longestCtx.modelName : "—")}</div>
          <div class="kpi-sub mono">${longestCtx?.maxContextTokens ? `${longestCtx.maxContextTokens.toLocaleString("en-US")} tokens` : "Not declared"}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-title">Access &amp; Governance</div>
          <div class="kpi-value">${gatedCount === 0 ? "Zero Gated Repos" : `${gatedCount} Gated Model${gatedCount > 1 ? "s" : ""}`}</div>
          <div class="kpi-sub">${columns.map((c) => c.licenseName.split(" ")[0]).join(" · ")}</div>
        </div>
      </div>
    </section>

    <section class="section">
      <h2 class="section-label">2. Side-by-Side Specification Matrix</h2>
      <table>
        <thead>
          <tr>
            <th class="metric-col">Metric</th>
            ${columns
              .map(
                (c) => `<th>
              <div style="font-size:13px;font-weight:700;color:var(--ink)">${escapeHtml(c.modelName)}</div>
              <div class="mono" style="font-size:10.5px;font-weight:500;color:var(--ink-3);margin-top:2px">${escapeHtml(c.repoId)}</div>
            </th>`
              )
              .join("")}
          </tr>
        </thead>
        <tbody>
          ${
            columns.some((c) => c.compatibility !== null)
              ? `<tr>
            <td class="metric-col">Hardware Verdict</td>
            ${columns
              .map((c) => {
                const hw = c.compatibility;
                if (!hw) return `<td class="mono">—</td>`;
                const tok = hw.bandwidthEstimate
                  ? ` · ~${hw.bandwidthEstimate.estimatedTokPerSec} tok/s`
                  : "";
                const runtime =
                  hw.memory.totalInferenceBytes !== null
                    ? `${formatGiB(hw.memory.totalInferenceBytes)} runtime${
                        hw.headroomBytes !== null
                          ? hw.headroomBytes >= 0
                            ? ` (+${formatGiB(hw.headroomBytes)} free)`
                            : ` (-${formatGiB(Math.abs(hw.headroomBytes))} short)`
                          : ""
                      }`
                    : "";
                return `<td>
                  <div><span class="chip ${outcomeChipClass(hw.outcome)}">${escapeHtml(hw.outcomeLabel)}${escapeHtml(tok)}</span></div>
                  <div style="margin-top:5px;color:var(--ink-2)">${escapeHtml(hw.headline)}</div>
                  ${runtime ? `<div class="mono" style="margin-top:3px;font-size:11px;color:var(--ink-3)">${escapeHtml(runtime)}</div>` : ""}
                </td>`;
              })
              .join("")}
          </tr>`
              : ""
          }
          <tr>
            <td class="metric-col">Task &amp; Architecture</td>
            ${columns
              .map(
                (c) => `<td>
              <div><strong>${escapeHtml(c.taskLabel ?? "—")}</strong></div>
              <div class="mono" style="font-size:11px;color:var(--ink-3);margin-top:2px">${escapeHtml(
                [c.libraryName, c.architecture].filter(Boolean).join(" · ") || "Standard"
              )}</div>
            </td>`
              )
              .join("")}
          </tr>
          <tr>
            <td class="metric-col">Parameters &amp; Precision</td>
            ${columns
              .map(
                (c) => `<td class="mono">
              <div><strong>${escapeHtml(c.parameterDisplay)}</strong>${
                c.isMoE && c.activeParameterBillions
                  ? ` (${c.activeParameterBillions}B active)`
                  : ""
              }</div>
              <div style="font-size:11px;color:var(--ink-3);margin-top:2px">${escapeHtml(c.nativePrecision ?? "—")}</div>
            </td>`
              )
              .join("")}
          </tr>
          <tr>
            <td class="metric-col">Est. Memory (Q4 / FP16)</td>
            ${columns
              .map(
                (c) => `<td class="mono">
              <div><strong>${fmtGb(c.int4Gb)}</strong> <span style="color:var(--ink-3)">Q4</span>${
                lightest && c.repoId === lightest.repoId && withInt4.length > 1
                  ? ` <span class="chip chip-ok" style="padding:1px 5px;font-size:9.5px">Lightest</span>`
                  : ""
              }</div>
              <div style="font-size:11px;color:var(--ink-3);margin-top:2px">${fmtGb(c.fp16Gb)} BF16/FP16</div>
            </td>`
              )
              .join("")}
          </tr>
          ${
            columns.some((c) => c.diskSizeLabel)
              ? `<tr>
            <td class="metric-col">Disk Download</td>
            ${columns.map((c) => `<td class="mono"><strong>${escapeHtml(c.diskSizeLabel ?? "—")}</strong></td>`).join("")}
          </tr>`
              : ""
          }
          ${
            columns.some((c) => c.maxContextTokens !== null)
              ? `<tr>
            <td class="metric-col">Max Context Window</td>
            ${columns
              .map(
                (c) => `<td class="mono">${
                  c.maxContextTokens
                    ? `<strong>${c.maxContextTokens.toLocaleString("en-US")}</strong> tokens${
                        longestCtx && c.repoId === longestCtx.repoId && withCtx.length > 1
                          ? ` <span class="chip chip-ok" style="padding:1px 5px;font-size:9.5px">Longest</span>`
                          : ""
                      }`
                    : "—"
                }</td>`
              )
              .join("")}
          </tr>`
              : ""
          }
          <tr>
            <td class="metric-col">Publisher &amp; Region</td>
            ${columns
              .map(
                (c) =>
                  `<td><strong>${escapeHtml(c.originBadge ?? "Community · Unverified")}</strong></td>`
              )
              .join("")}
          </tr>
          <tr>
            <td class="metric-col">License &amp; Access</td>
            ${columns
              .map(
                (c) => `<td>
              <div><strong>${escapeHtml(c.licenseName)}</strong></div>
              <div style="margin-top:4px">${
                c.gated
                  ? `<span class="chip chip-warn">Gated · HF_TOKEN Required</span>`
                  : `<span class="chip chip-ok">Open Download</span>`
              }</div>
            </td>`
              )
              .join("")}
          </tr>
          ${
            columns.some((c) => c.capabilities.length > 0)
              ? `<tr>
            <td class="metric-col">Capabilities</td>
            ${columns
              .map(
                (c) => `<td>${
                  c.capabilities.length > 0
                    ? c.capabilities
                        .map((cap) => `<span class="chip" style="margin:0 4px 4px 0">${escapeHtml(cap)}</span>`)
                        .join("")
                    : "Standard"
                }</td>`
              )
              .join("")}
          </tr>`
              : ""
          }
          <tr>
            <td class="metric-col">Deployment &amp; Hosted API</td>
            ${columns
              .map(
                (c) => `<td>${escapeHtml(c.hostedApiLabel ?? "Local / self-hosted")}</td>`
              )
              .join("")}
          </tr>
          <tr>
            <td class="metric-col">Adoption &amp; Recency</td>
            ${columns
              .map(
                (c) => `<td class="mono">
              <div><strong>${fmtCompact(c.downloads30d)}</strong> dl/30d · ${fmtCompact(c.likes)} likes</div>
              ${c.updatedLabel ? `<div style="font-size:11px;color:var(--ink-3);margin-top:2px">Updated ${escapeHtml(c.updatedLabel)}</div>` : ""}
            </td>`
              )
              .join("")}
          </tr>
        </tbody>
      </table>
    </section>

    <section class="section">
      <h2 class="section-label">3. Primary Verification Links</h2>
      <div class="links">
        ${columns
          .map(
            (c) =>
              `<a href="https://huggingface.co/${encodeURIComponent(c.repoId).replaceAll("%2F", "/")}" target="_blank" rel="noopener noreferrer">${escapeHtml(c.repoId)} (HF Card) ↗</a>`
          )
          .join("")}
        ${
          options?.shareUrl
            ? `<a href="${escapeHtml(options.shareUrl)}" target="_blank" rel="noopener noreferrer">Interactive MODELXRAY Comparison ↗</a>`
            : ""
        }
      </div>
    </section>

    <footer class="footer">
      <span>MODELXRAY · Side-by-Side Technical Evaluation Report</span>
      <span class="mono">${escapeHtml(timestamp)}</span>
    </footer>
  </main>
</body>
</html>`;
}

/**
 * Opens a self-contained printable HTML dossier in a new browser tab so users
 * can inspect, print, or Save as PDF with zero external dependencies.
 */
export function openPrintableReportHtml(html: string): boolean {
  if (typeof window === "undefined") return false;
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const win = window.open(url, "_blank");
  if (!win) {
    URL.revokeObjectURL(url);
    return false;
  }
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return true;
}
