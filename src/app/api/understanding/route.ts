import { NextResponse } from "next/server";
import { z } from "zod";
import { analyzeModelUnderstandingOnly } from "@/lib/analyzer/analyze-model";
import { AnalyzerError } from "@/lib/analyzer/types";

export const runtime = "nodejs";
export const maxDuration = 60;

const requestQuerySchema = z.object({
  model: z
    .string()
    .min(1, "Model ID or URL is required")
    .max(300, "Input is too long"),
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
    const understanding = await analyzeModelUnderstandingOnly(parsed.data.model);
    return NextResponse.json(
      { understanding },
      {
        status: 200,
        headers: {
          "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=600",
        },
      }
    );
  } catch (error: unknown) {
    if (error instanceof AnalyzerError) {
      return NextResponse.json(
        {
          error: {
            code: error.code,
            message: error.message,
            suggestion: error.suggestion,
          },
        },
        { status: error.statusCode }
      );
    }

    return NextResponse.json(
      {
        error: {
          code: "UPSTREAM_ERROR",
          message: "An unexpected error occurred while generating model insights.",
          suggestion: "Please try again in a few moments.",
        },
      },
      { status: 500 }
    );
  }
}
