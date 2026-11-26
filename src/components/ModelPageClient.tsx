"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { HardwareCheckInput } from "@/lib/analyzer/compatibility-engine";
import type { ModelUnderstanding, ModelXRayReport } from "@/lib/analyzer/types";
import { trackSeoEvent } from "@/lib/seo/analytics";
import { getModelPagePath } from "@/lib/seo/site-config";
import {
  ReportDashboard,
  type AiUnderstandingStatus,
} from "./ReportDashboard";

interface ModelPageClientProps {
  readonly initialReport: ModelXRayReport;
}

export function ModelPageClient({ initialReport }: ModelPageClientProps) {
  const router = useRouter();
  const [report, setReport] = useState<ModelXRayReport>(initialReport);
  const [hardwareInput, setHardwareInput] = useState<HardwareCheckInput | null>(
    null
  );
  const [aiStatus, setAiStatus] = useState<AiUnderstandingStatus>(
    initialReport.understanding.generatedBy === "primary-source-synthesis"
      ? "pending"
      : "idle"
  );

  useEffect(() => {
    setReport(initialReport);
    trackSeoEvent("model_analyzed", {
      repo_id: initialReport.repoId,
      source: "model_page",
    });

    if (
      initialReport.understanding.generatedBy !== "primary-source-synthesis"
    ) {
      setAiStatus("idle");
      return;
    }

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 30000);
    const slowTimer = window.setTimeout(() => {
      if (!controller.signal.aborted) {
        setAiStatus((prev) => (prev === "pending" ? "slow" : prev));
      }
    }, 10000);

    fetch(`/api/understanding?model=${encodeURIComponent(initialReport.repoId)}`, {
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok || controller.signal.aborted) {
          setAiStatus("failed");
          return;
        }
        const payload = (await res.json()) as {
          understanding?: ModelUnderstanding;
        };
        if (controller.signal.aborted || !payload.understanding) {
          setAiStatus("failed");
          return;
        }
        setReport((prev) => ({
          ...prev,
          understanding: payload.understanding!,
        }));
        setAiStatus("idle");
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setAiStatus("failed");
        }
      })
      .finally(() => {
        window.clearTimeout(timeoutId);
        window.clearTimeout(slowTimer);
      });

    return () => {
      window.clearTimeout(timeoutId);
      window.clearTimeout(slowTimer);
      controller.abort();
    };
  }, [initialReport]);

  const handleApplyHardwareInput = (input: HardwareCheckInput) => {
    setHardwareInput(input);
    trackSeoEvent("hardware_compatibility_checked", {
      repo_id: report.repoId,
      platform: input.platformId,
    });
  };

  return (
    <ReportDashboard
      report={report}
      aiStatus={aiStatus}
      onDismissAiNotice={() => setAiStatus("idle")}
      hardwareInput={hardwareInput}
      onApplyHardwareInput={handleApplyHardwareInput}
      onClearHardwareInput={() => setHardwareInput(null)}
      onSelectModel={(repoId) => router.push(getModelPagePath(repoId))}
    />
  );
}
