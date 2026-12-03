import { NextResponse } from "next/server";
import { fetchCompanyProfile } from "@/lib/company-profile";

export const runtime = "nodejs";
export const maxDuration = 20;

interface RouteContext {
  params: Promise<{ org: string }>;
}

export async function GET(
  _request: Request,
  context: RouteContext
): Promise<NextResponse> {
  const { org } = await context.params;
  const profile = await fetchCompanyProfile(org);

  if (!profile) {
    return NextResponse.json(
      {
        error: {
          code: "NOT_FOUND",
          message: `Organization "${org}" was not found on Hugging Face.`,
        },
      },
      { status: 404 }
    );
  }

  return NextResponse.json(
    { profile },
    {
      status: 200,
      headers: {
        "Cache-Control": "public, s-maxage=1800, stale-while-revalidate=600",
      },
    }
  );
}
