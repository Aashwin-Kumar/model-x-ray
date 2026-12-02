import { NextResponse } from "next/server";
import { z } from "zod";
import { findCompareSuggestions } from "@/lib/analyzer/compare-suggestions";

const requestSchema = z.object({
  anchorRepoId: z.string().min(1).max(200),
  anchorAuthor: z.string().min(1).max(120),
  pipelineTag: z.string().min(1).max(80),
  workloadFamily: z.enum([
    "llm",
    "embedding",
    "classifier",
    "audio",
    "diffusion",
    "other",
  ]),
  parameterBillions: z.number().nullable(),
  tuningStatus: z.enum(["instruct", "base", "not-applicable"]),
  specializations: z.array(z.string()).max(10).default([]),
  licenseStatus: z.enum(["allowed", "conditional", "restricted", "unknown"]),
  createdAt: z.string().nullable().optional(),
  excludeRepoIds: z.array(z.string()).max(10).default([]),
  usableMemoryGiB: z.number().positive().nullable().optional(),
  deviceLabel: z.string().max(120).nullable().optional(),
});

export async function POST(request: Request): Promise<NextResponse> {
  try {
    const body: unknown = await request.json();
    const parsed = requestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ suggestions: [] }, { status: 400 });
    }

    const suggestions = await findCompareSuggestions(parsed.data);
    return NextResponse.json(
      { suggestions },
      {
        status: 200,
        headers: {
          "Cache-Control": "private, max-age=300",
        },
      }
    );
  } catch {
    return NextResponse.json({ suggestions: [] }, { status: 200 });
  }
}
