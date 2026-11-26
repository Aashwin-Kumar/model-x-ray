import { describe, expect, it } from "vitest";
import {
  formatReadableBenchmarkName,
  formatReadableMetric,
  groupBenchmarksByDataset,
} from "@/lib/analyzer/benchmark-formatter";

describe("benchmark-formatter", () => {
  it("formats PascalCase and MTEB-prefixed benchmark identifiers into readable titles", () => {
    expect(
      formatReadableBenchmarkName("MTEB AmazonCounterfactualClassification")
    ).toEqual({
      displayName: "Amazon Counterfactual Classification",
      suite: "MTEB",
      rawName: "MTEB AmazonCounterfactualClassification",
    });

    expect(formatReadableBenchmarkName("gsm8k")).toEqual({
      displayName: "GSM8K",
      suite: null,
      rawName: "gsm8k",
    });
  });

  it("formats metrics clearly without confusing Accuracy, F1, and AP", () => {
    expect(formatReadableMetric("accuracy").label).toBe("Accuracy");
    expect(formatReadableMetric("f1").label).toBe("F1 Score");
    expect(formatReadableMetric("ap").label).toBe("Average Precision (AP)");
  });

  it("groups multiple metrics for the same benchmark together", () => {
    const grouped = groupBenchmarksByDataset([
      {
        benchmark: "MTEB AmazonCounterfactualClassification",
        metric: "accuracy",
        score: "75.85",
        source: "Model Card Metadata",
      },
      {
        benchmark: "MTEB AmazonCounterfactualClassification",
        metric: "f1",
        score: "69.69",
        source: "Model Card Metadata",
      },
    ]);
    expect(grouped).toHaveLength(1);
    expect(grouped[0]?.entries).toHaveLength(2);
  });
});
