import { NextResponse } from "next/server";
import { z } from "zod";
import {
  findPeerAlternatives,
  findSmartHardwareAlternatives,
  type PeerCandidateProfile,
} from "@/lib/analyzer/smart-alternatives";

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

const peerProfileSchema = z.object({
  model_id: z.string().min(1).max(200),
  modelName: z.string().min(1).max(200),
  author: z.string().min(1).max(120),
  task: z.string().min(1).max(80),
  taskLabel: z.string().min(1).max(120),
  parameterDisplay: z.string().min(1).max(40),
  params_b: z.number().nullable(),
  disk_gb: z.number().nullable(),
  min_ram_q4_gb: z.number().nullable(),
  min_ram_fp16_gb: z.number().nullable(),
  usableMemGb: z.number().nullable().optional(),
  maxContextTokens: z.number().nullable().optional(),
  license_tier: z.enum([
    "commercial_friendly",
    "conditional",
    "restricted",
    "unknown",
  ]),
  is_gated: z.boolean(),
  is_verified_org: z.boolean(),
  is_1bit: z.boolean(),
  is_moe: z.boolean().optional(),
  is_coding: z.boolean().optional(),
  is_vision: z.boolean().optional(),
  is_reasoning: z.boolean().optional(),
  tool_calling: z.boolean().optional(),
  hasLiveHostedApi: z.boolean(),
  downloads_30d: z.number().min(0),
  likes: z.number().min(0),
});

const peerRequestSchema = z.object({
  mode: z.literal("peer"),
  activeProfile: peerProfileSchema,
});

const hardwareRequestSchema = z.object({
  mode: z.literal("hardware").optional(),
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
      "bitnet.cpp",
    ])
    .optional(),
  tuningStatus: z.enum(["instruct", "base", "not-applicable"]),
  specializations: z.array(z.string()).max(10),
  hardwareSpec: hardwareSpecSchema,
});

const requestBodySchema = z.union([peerRequestSchema, hardwareRequestSchema]);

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
            parsed.error.issues[0]?.message ?? "Invalid alternatives request.",
        },
      },
      { status: 400 }
    );
  }

  try {
    if (parsed.data.mode === "peer") {
      const alternatives = await findPeerAlternatives(
        parsed.data.activeProfile as PeerCandidateProfile
      );
      return NextResponse.json(
        { alternatives },
        {
          status: 200,
          headers: {
            "Cache-Control": "public, s-maxage=1800, stale-while-revalidate=600",
          },
        }
      );
    }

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
          message: "Could not compute peer alternatives right now.",
        },
      },
      { status: 502 }
    );
  }
}
