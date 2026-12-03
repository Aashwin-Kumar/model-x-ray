import { NextResponse } from "next/server";
import {
  advisorExplainRequestSchema,
  generateAdvisorExplanations,
} from "@/lib/advisor/advisor-explainer";

export const runtime = "nodejs";
export const maxDuration = 15;

export async function POST(request: Request): Promise<NextResponse> {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { explanations: {}, source: "deterministic" },
      { status: 400 }
    );
  }

  const parsed = advisorExplainRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { explanations: {}, source: "deterministic" },
      { status: 400 }
    );
  }

  try {
    const result = await generateAdvisorExplanations(parsed.data);
    return NextResponse.json(result, {
      status: 200,
      headers: {
        "Cache-Control": "private, max-age=300",
      },
    });
  } catch {
    // Always fail gracefully so deterministic UI copy stays intact
    return NextResponse.json(
      { explanations: {}, source: "deterministic" },
      { status: 200 }
    );
  }
}
