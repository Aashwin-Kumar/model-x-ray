import { NextResponse } from "next/server";
import { z } from "zod";
import { analyzeModel } from "@/lib/analyzer/analyze-model";
import { AnalyzerError } from "@/lib/analyzer/types";

export const runtime = "nodejs";
export const maxDuration = 60;

const requestQuerySchema = z.object({
  model: z.string().min(1, "Model ID or URL is required").max(300, "Input is too long"),
});

export async function GET(request: Request): Promise<NextResponse> {
  const { searchParams } = new URL(request.url);
  const parsed = requestQuerySchema.safeParse({
    model: searchParams.get("model") ?? "",
  });

  if (!parsed.success) {
    return NextResponse.json(
      {
        error: {
          code: "INVALID_INPUT",
          message: parsed.error.issues[0]?.message ?? "Invalid model parameter.",
          suggestion: "Provide a Hugging Face model ID like Qwen/Qwen3.5-0.8B.",
        },
      },
      { status: 400 }
    );
  }

  try {
    // Load Hugging Face metadata & deterministic checks immediately without blocking on external AI
    const includeAi = searchParams.get("ai") === "1";
    const report = await analyzeModel(parsed.data.model, {
      includeAi,
      allowHfSearchFallback: true,
    });
    return NextResponse.json(report, {
      status: 200,
      headers: {
        "Cache-Control": report.cacheMeta?.isStaleFallback
          ? "no-store"
          : "public, s-maxage=3600, stale-while-revalidate=600",
      },
    });
  } catch (error: unknown) {
    if (error instanceof AnalyzerError) {
      return NextResponse.json(
        {
          error: {
            code: error.code,
            message: error.message,
            suggestion: error.suggestion,
            candidates: error.candidates ?? [],
          },
        },
        { status: error.statusCode }
      );
    }

    return NextResponse.json(
      {
        error: {
          code: "UPSTREAM_ERROR",
          message: "An unexpected error occurred while analyzing the model.",
          suggestion: "Please try again in a few moments.",
        },
      },
      { status: 500 }
    );
  }
}
