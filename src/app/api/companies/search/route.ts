import { NextResponse } from "next/server";
import { searchHuggingFaceCompanies } from "@/lib/company-profile";

export const runtime = "nodejs";
export const maxDuration = 15;

export async function GET(request: Request): Promise<NextResponse> {
  const { searchParams } = new URL(request.url);
  const q = (searchParams.get("q") ?? "").trim();

  if (q.length < 2 || q.length > 80) {
    return NextResponse.json(
      { orgs: [] },
      { status: 200, headers: { "Cache-Control": "public, s-maxage=300" } }
    );
  }

  const orgs = await searchHuggingFaceCompanies(q);
  return NextResponse.json(
    { orgs },
    {
      status: 200,
      headers: {
        "Cache-Control": "public, s-maxage=900, stale-while-revalidate=600",
      },
    }
  );
}
