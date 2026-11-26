import { NextResponse } from "next/server";
import { fetchDiscoveryFeed } from "@/lib/analyzer/discovery-engine";

export const runtime = "nodejs";
export const maxDuration = 20;

export async function GET(): Promise<NextResponse> {
  try {
    const feed = await fetchDiscoveryFeed();
    return NextResponse.json(feed, {
      status: 200,
      headers: {
        "Cache-Control": "public, s-maxage=1800, stale-while-revalidate=600",
      },
    });
  } catch {
    return NextResponse.json(
      {
        error: {
          message: "Could not load live discovery feeds from Hugging Face Hub.",
        },
      },
      { status: 502 }
    );
  }
}
