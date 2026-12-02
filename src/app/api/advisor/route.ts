import { NextResponse } from "next/server";
import { runModelAdvisor } from "@/lib/advisor/advisor-engine";
import { advisorRequestSchema } from "@/lib/advisor/spec-validator";
import { AnalyzerError } from "@/lib/analyzer/types";

export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(request: Request): Promise<NextResponse> {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: { message: "Invalid JSON payload." } },
      { status: 400 }
    );
  }

  const parsed = advisorRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: {
          message:
            parsed.error.issues[0]?.message ?? "Invalid advisor requirements.",
        },
      },
      { status: 400 }
    );
  }

  try {
    const result = await runModelAdvisor(parsed.data);
    return NextResponse.json(result, {
      status: 200,
      headers: {
        "Cache-Control": "public, s-maxage=900, stale-while-revalidate=300",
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
          },
        },
        { status: error.statusCode }
      );
    }

    return NextResponse.json(
      {
        error: {
          message:
            "Could not load model recommendations right now.",
          suggestion: "Please try again in a few moments.",
        },
      },
      { status: 502 }
    );
  }
}
