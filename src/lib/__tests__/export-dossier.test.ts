import { describe, expect, it } from "vitest";
import type { AdvisorRecommendation } from "@/lib/advisor/advisor-engine";
import {
  buildCompareReportHtml,
  buildItApprovalHtml,
  buildItApprovalMarkdown,
  buildSafeOfflineCommand,
} from "@/lib/export-dossier";

function makePhi4Rec(overrides: Partial<AdvisorRecommendation> = {}): AdvisorRecommendation {
  return {
    repoId: "microsoft/phi-4",
    modelName: "phi-4",
    author: "microsoft",
    revision: "a1b2c3d4e5f6789012345678901234567890abcd",
    hubUrl: "https://huggingface.co/microsoft/phi-4",
    filesUrl: "https://huggingface.co/microsoft/phi-4/tree/main",
    parameterDisplay: "14.7B",
    taskLabel: "Chat & General Assistant",
    taskSuitability: [
      { task: "Chat & Reasoning", fit: "ideal" },
      { task: "Coding", fit: "capable" },
    ],
    whySelected:
      "Strong 14B reasoning model under MIT license that fits comfortably in 16 GB VRAM at Q4.",
    hardwareSummary: "Fits 16 GB VRAM at Q4 (~9.6 GB total, est. 38 tok/s)",
    requiredMemoryGb: 9.6,
    usableMemoryGb: 15.0,
    totalSystemMemoryGb: 16.0,
    weightsMemoryGb: 8.4,
    kvAndOverheadGb: 1.2,
    diskSpaceGb: 9.2,
    evaluatedFormat: {
      precisionLabel: "GGUF (Q4_K_M)",
      weightFormat: "GGUF (Q4_K_M)",
      nativeQuant: null,
      repoNativeFormat: "Safetensors · BF16 (16-bit)",
      requiresQuantization: true,
      memoryGb: 9.6,
      weightsGb: 8.4,
    },
    estTokPerSec: 38,
    safeContextTokens: 16384,
    deploymentMethod: "Local Offline",
    modelFormat: "Safetensors · BF16 (16-bit)",
    compatibleBackends: ["llama.cpp", "vllm", "transformers"],
    licenseDisplayName: "MIT License",
    licenseBadge: "Commercial Friendly",
    licenseStatus: "allowed",
    origin: {
      code: "US",
      label: "United States",
      isOfficial: true,
      confidence: "verified_org",
      isCommonlyRestricted: false,
    },
    zeroInternetReady: true,
    requiresCustomCode: false,
    plainEnglish: {
      speedLabel: "Fast conversational speed",
      contextLabel: "Medium docs & code files",
      headroomLabel: "Comfortable multitasking headroom",
    },
    tradeoffs: {
      gains: [
        "Permissive MIT license for commercial deployment",
        "Zero outbound network calls when run locally",
      ],
      losses: [
        "Requires local GGUF quantization from official BF16 safetensors for llama.cpp",
      ],
    },
    privacy: {
      licenseAndProvenance: "MIT License · Official Microsoft release (US)",
      localOfflineAvailability: "Full weights downloadable for air-gapped execution",
      hostedProviderPolicy: "Not applicable for local offline execution",
      runtimeSecurityNotes: ["No trust_remote_code required."],
      unknownOrUnverified: [
        "Training corpus composition is not independently audited by MODELXRAY.",
      ],
    },
    limitations: ["Context window caps at 16K tokens."],
    downloads30d: 450_000,
    likes: 3200,
    score: 92,
    ...overrides,
  };
}

describe("export-dossier", () => {
  it("never emits --include *.gguf when repo ships Safetensors (even for llama.cpp)", () => {
    const cmd = buildSafeOfflineCommand(makePhi4Rec());
    expect(cmd).not.toContain('--include "*.gguf"');
    expect(cmd).toContain("convert_hf_to_gguf.py");
    expect(cmd).toContain("--revision a1b2c3d4e5f6");
    expect(cmd).toContain("HF_HUB_OFFLINE=1");
  });

  it("emits --include *.gguf only when repoNativeFormat is actually GGUF", () => {
    const cmd = buildSafeOfflineCommand(
      makePhi4Rec({
        evaluatedFormat: {
          precisionLabel: "GGUF (Q4_K_M)",
          weightFormat: "GGUF (Q4_K_M)",
          nativeQuant: "GGUF",
          repoNativeFormat: "GGUF",
          requiresQuantization: false,
          memoryGb: 9.6,
          weightsGb: 8.4,
        },
      })
    );
    expect(cmd).toContain('--include "*.gguf"');
    expect(cmd).toContain("llama-server");
  });

  it("builds a structured Markdown Engineering & IT Approval Brief with all key sections", () => {
    const md = buildItApprovalMarkdown(makePhi4Rec(), {
      appliedConstraints: ["Local Offline", "16 GB VRAM", "US & EU Only"],
      rankLabel: "#1 Best Match",
      xrayUrl: "https://modelxray.com/model/microsoft/phi-4",
    });

    expect(md).toContain("# MODELXRAY — AI Model Engineering & IT Approval Brief");
    expect(md).toContain("## 1. Executive Summary");
    expect(md).toContain("## 2. Provenance, Licensing & Security Posture");
    expect(md).toContain("## 3. Hardware Fit & Resource Budget");
    expect(md).toContain("## 4. Engineering Trade-Offs");
    expect(md).toContain("## 5. Audit Scope");
    expect(md).toContain("## 6. Reproducible Offline Deployment Runbook");
    expect(md).toContain("## 7. Primary Verification Sources");
    expect(md).toContain("MIT License");
    expect(md).toContain("a1b2c3d4e5f6");
  });

  it("renders printable HTML dossiers with escaped content and print controls", () => {
    const itHtml = buildItApprovalHtml(makePhi4Rec(), {
      rankLabel: "#1 Best Match",
    });
    expect(itHtml).toContain("<!DOCTYPE html>");
    expect(itHtml).toContain("Print / Save as PDF");
    expect(itHtml).toContain("microsoft/phi-4");
    expect(itHtml).toContain("Memory Allocation Budget");

    const cmpHtml = buildCompareReportHtml(
      [
        {
          repoId: "microsoft/phi-4",
          modelName: "phi-4",
          parameterDisplay: "14.7B",
          nativePrecision: "BF16",
          fp16Gb: 29.4,
          int4Gb: 9.6,
          maxContextTokens: 16384,
          licenseName: "MIT License",
          gated: false,
          originBadge: "US · United States",
          capabilities: ["System Prompt"],
          compatibility: null,
        },
        {
          repoId: "Qwen/Qwen2.5-14B-Instruct",
          modelName: "Qwen2.5-14B-Instruct",
          parameterDisplay: "14.8B",
          nativePrecision: "BF16",
          fp16Gb: 29.6,
          int4Gb: 9.8,
          maxContextTokens: 131072,
          licenseName: "Apache 2.0",
          gated: false,
          originBadge: "CN · China",
          capabilities: ["Tool Calling"],
          compatibility: null,
        },
      ],
      {
        hardwareLabel: "RTX 4090 (24 GiB)",
        shareUrl: "https://modelxray.com/compare?models=microsoft/phi-4,Qwen/Qwen2.5-14B-Instruct",
      }
    );
    expect(cmpHtml).toContain("Model Comparison Decision Brief");
    expect(cmpHtml).toContain("Executive Takeaways");
    expect(cmpHtml).toContain("RTX 4090 (24 GiB)");
    expect(cmpHtml).toContain("131,072");
  });
});
