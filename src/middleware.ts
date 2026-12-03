import { NextResponse, type NextRequest } from "next/server";

const RESERVED_FIRST_SEGMENTS = new Set([
  "api",
  "models",
  "advisor",
  "companies",
  "compare",
  "guides",
  "privacy",
  "_next",
  "static",
  "favicon.ico",
  "robots.txt",
  "sitemap.xml",
  "apple-icon.png",
  "icon.svg",
  "manifest.json",
  "datasets",
  "spaces",
  "collections",
  "docs",
]);

const HF_SEGMENT_REGEX = /^[a-zA-Z0-9._-]+$/;
const HF_SUBPATHS = new Set([
  "tree",
  "blob",
  "resolve",
  "raw",
  "discussions",
  "commits",
]);

/**
 * URL-swap shortcut: lets developers replace `huggingface.co/<owner>/<repo>`
 * directly with `modelxray.com/<owner>/<repo>` (including `/tree/main` or `/blob/...`)
 * and land straight on `/models/<owner>/<repo>`.
 */
export function middleware(request: NextRequest): NextResponse {
  const { pathname, search } = request.nextUrl;
  const segments = pathname.split("/").filter(Boolean);

  if (segments.length < 2) {
    return NextResponse.next();
  }

  const first = segments[0]!;
  const second = segments[1]!;

  // Never intercept reserved app routes or static assets
  if (
    RESERVED_FIRST_SEGMENTS.has(first.toLowerCase()) ||
    first.startsWith("_") ||
    /\.(png|jpg|jpeg|gif|webp|svg|ico|css|js|map|xml|txt|json|woff2?)$/i.test(
      pathname
    )
  ) {
    return NextResponse.next();
  }

  // Only match `<owner>/<repo>` or `<owner>/<repo>/<hf-subpath>/...`
  const isCleanTwoSeg = segments.length === 2;
  const isHfSubpath =
    segments.length > 2 && HF_SUBPATHS.has(segments[2]!.toLowerCase());

  if (
    (isCleanTwoSeg || isHfSubpath) &&
    HF_SEGMENT_REGEX.test(first) &&
    HF_SEGMENT_REGEX.test(second)
  ) {
    const targetUrl = request.nextUrl.clone();
    targetUrl.pathname = `/models/${encodeURIComponent(first)}/${encodeURIComponent(second)}`;
    targetUrl.search = search;
    return NextResponse.redirect(targetUrl, 307);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|api|models|advisor|companies|compare|guides|privacy|favicon.ico|robots.txt|sitemap.xml|icon.svg|apple-icon.png).*)",
  ],
};
