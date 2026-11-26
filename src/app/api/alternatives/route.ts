import { NextResponse } from "next/server";
import { z } from "zod";
import { findSmartHardwareAlternatives } from "@/lib/analyzer/smart-alternatives";

export const runtime = "nodejs";
export const maxDuration = 20;

const hardwareSpecSchema = z.object({
  platformId: z.enum([
    "standard-pc",
    "apple-silicon",
    "gaming-gpu",
    "workstation-cloud",
  ]),
  primaryMemoryGb: z.number().min(2).max(4096),
  cpuMemoryGen: z.enum(["ddr4", "ddr5"]).optional(),
  appleChipTier: z.enum(["base", "pro", "max", "ultra"]).optional(),
  pcSystemRamGb: z.number().min(4).max(4096).optional(),
  gpuCount: z.number().int().min(1).max(64).optional(),
});

const requestBodySchema = z.object({
  currentRepoId: z.string().min(1).max(200),
  currentAuthor: z.string().min(1).max(100),
  pipelineTag: z.string().min(1).max(80),
  workloadFamily: z
    .enum(["llm", "embedding", "classifier", "audio", "diffusion", "other"])
    .optional(),
  backend: z
    .enum([
      "mlx",
      "ollama",
      "llama.cpp",
      "vllm",
      "sglang",
      "tensorrt-llm",
      "transformers",
      "faster-whisper",
      "sentence-transformers",
    ])
    .optional(),
  tuningStatus: z.enum(["instruct", "base", "not-applicable"]),
  specializations: z.array(z.string()).max(10),
  hardwareSpec: hardwareSpecSchema,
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

  const parsed = requestBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: {
          message:
            parsed.error.issues[0]?.message ?? "Invalid hardware specification.",
        },
      },
      { status: 400 }
    );
  }

  try {
    const matches = await findSmartHardwareAlternatives(parsed.data);
    return NextResponse.json(
      { matches },
      {
        status: 200,
        headers: {
          "Cache-Control": "public, s-maxage=1800, stale-while-revalidate=600",
        },
      }
    );
  } catch {
    return NextResponse.json(
      {
        error: {
          message: "Could not compute hardware-matched alternatives right now.",
        },
      },
      { status: 502 }
    );
  }
}
