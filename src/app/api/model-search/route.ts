import { NextResponse } from "next/server";
import { searchModelSuggestions } from "@/lib/analyzer/model-search";

export const runtime = "nodejs";
export const maxDuration = 10;

export async function GET(request: Request): Promise<NextResponse> {
  const { searchParams } = new URL(request.url);
  const rawQuery = (searchParams.get("q") ?? "").trim();

  if (rawQuery.length < 3 || rawQuery.length > 160) {
    return NextResponse.json({ suggestions: [] }, { status: 200 });
  }

  try {
    // Strictly `allowHfNetwork: false` -> ZERO Hugging Face API hits during live typing!
    // Uses in-memory DSA Index (Trie + Trigrams) + Supabase `model_snapshots` only.
    const suggestions = await searchModelSuggestions(rawQuery, 6, {
      allowHfNetwork: false,
    });
    return NextResponse.json(
      { suggestions },
      {
        status: 200,
        headers: {
          "Cache-Control": "public, s-maxage=900, stale-while-revalidate=600",
        },
      }
    );
  } catch {
    return NextResponse.json({ suggestions: [] }, { status: 200 });
  }
}
