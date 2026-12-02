"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { HardwareCheckInput } from "@/lib/analyzer/compatibility-engine";
import type { ModelUnderstanding, ModelXRayReport } from "@/lib/analyzer/types";
import {
  resolveInitialHardwareInput,
  saveHardwareProfile,
  syncHardwareToBrowserUrl,
} from "@/lib/hardware-persistence";
import { trackSeoEvent } from "@/lib/seo/analytics";
import { getModelPagePath } from "@/lib/seo/site-config";
import {
  ReportDashboard,
  type AiUnderstandingStatus,
} from "./ReportDashboard";
import { ShortlistDock } from "./ShortlistDock";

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
    const slowTimer = window.setTimeout(() => {
      if (!controller.signal.aborted) {
        setAiStatus((prev) => (prev === "pending" ? "slow" : prev));
      }
    }, 30_000);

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
        window.clearTimeout(slowTimer);
      });

    return () => {
      window.clearTimeout(slowTimer);
      controller.abort();
    };
  }, [initialReport]);

  // Restore hardware profile on mount (priority: URL query params > localStorage)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const resolved = resolveInitialHardwareInput(params);
    if (resolved) {
      setHardwareInput(resolved);
      syncHardwareToBrowserUrl(resolved);
    }
  }, [initialReport.repoId]);

  const handleApplyHardwareInput = (input: HardwareCheckInput) => {
    saveHardwareProfile(input);
    setHardwareInput(input);
    syncHardwareToBrowserUrl(input);
    trackSeoEvent("hardware_compatibility_checked", {
      repo_id: report.repoId,
      platform: input.platformId,
    });
  };

  const handleClearHardwareInput = () => {
    setHardwareInput(null);
    syncHardwareToBrowserUrl(null);
  };

  return (
    <>
      <ReportDashboard
        report={report}
        aiStatus={aiStatus}
        onDismissAiNotice={() => setAiStatus("idle")}
        hardwareInput={hardwareInput}
        onApplyHardwareInput={handleApplyHardwareInput}
        onClearHardwareInput={handleClearHardwareInput}
        onSelectModel={(repoId) => router.push(getModelPagePath(repoId))}
      />
      <ShortlistDock hardwareInput={hardwareInput} />
    </>
  );
}
