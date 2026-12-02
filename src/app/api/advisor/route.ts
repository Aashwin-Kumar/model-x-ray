import { NextResponse } from "next/server";
import { z } from "zod";
import { runModelAdvisor } from "@/lib/advisor/advisor-engine";
import { AnalyzerError } from "@/lib/analyzer/types";

export const runtime = "nodejs";
export const maxDuration = 30;

const advisorRequestSchema = z.object({
  task: z.enum(["chat", "coding", "speech", "embeddings", "image"]),
  secondaryTasks: z
    .array(z.enum(["chat", "coding", "speech", "embeddings", "image"]))
    .max(1)
    .optional(),
  useCase: z.string().max(240).optional(),
  notes: z.string().max(500).optional(),
  deploymentMode: z.enum(["local-offline", "private-cloud", "hosted-api"]),
  computeMode: z.enum([
    "cpu-only",
    "apple-silicon",
    "dedicated-gpu",
    "cloud-gpu",
  ]),
  ramGb: z.number().int().min(4).max(2048),
  vramGb: z.number().int().min(4).max(2048).nullable().optional(),
  dataSensitivity: z.enum(["public", "internal", "confidential"]),
  priority: z.enum(["balanced", "speed", "quality", "low-cost"]),
  strictPrivacy: z.boolean().optional(),
  originFilter: z.enum(["any", "us-eu", "exclude-regions"]).optional(),
  excludedRegions: z.array(z.string().max(16)).max(12).optional(),
});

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
