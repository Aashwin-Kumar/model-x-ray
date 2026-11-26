# Vercel Production Deployment Guide — MODELXRAY

This guide covers everything required to deploy **MODELXRAY** reliably on Vercel.

---

## 1. Framework & Build Settings (Auto-Detected by Vercel)

| Setting | Value |
|---|---|
| **Framework Preset** | Next.js |
| **Node.js Version** | `20.x` or `22.x` (`engines.node: ">=20.9.0"`) |
| **Install Command** | `npm ci` (or default `npm install`) |
| **Build Command** | `npm run build` |
| **Output Directory** | `.next` (default) |

No custom `vercel.json` is required; Next.js App Router handles routing, ISR, `robots.txt`, `sitemap.xml`, and serverless functions (`maxDuration` exported directly on API routes).

---

## 2. Required & Optional Environment Variables

Configure these in **Vercel Dashboard → Project Settings → Environment Variables** (for Production & Preview as needed):

| Variable | Scope | Required? | Purpose |
|---|---|---|---|
| `NEXT_PUBLIC_SITE_URL` | Client & Server | **Recommended** | Canonical production URL (e.g. `https://modelxray.com`) for `sitemap.xml`, `robots.txt`, Open Graph, and JSON-LD. Falls back to `VERCEL_PROJECT_PRODUCTION_URL`. |
| `HF_TOKEN` | Server-only | **Recommended** | Hugging Face token for higher Hub API rate limits and optional HF Inference Router access. |
| `GEMINI_API_KEY` | Server-only | Optional | Enables AI-refined plain-English Overview & Why It Matters summaries via Google Gemini. |
| `OPENAI_API_KEY` | Server-only | Optional | Secondary AI fallback if Gemini/HF Router are unavailable. |
| `NEXT_PUBLIC_GSC_VERIFICATION` | Client & Server | Optional | Google Search Console HTML meta verification token. |
| `NEXT_PUBLIC_BING_VERIFICATION` | Client & Server | Optional | Bing Webmaster Tools HTML meta verification token. |
| `NEXT_PUBLIC_GA_MEASUREMENT_ID` | Client & Server | Optional | Google Analytics 4 Measurement ID (`G-XXXXXXXXXX`). |

> **Security Note:** Never prefix `HF_TOKEN`, `GEMINI_API_KEY`, or `OPENAI_API_KEY` with `NEXT_PUBLIC_`. All external AI and Hugging Face API requests execute exclusively on the server.

---

## 3. Serverless Architecture & Caching Notes

- **Independent Non-AI & AI Pipelines:**
  - `/api/analyze` (`maxDuration = 30`) fetches Hugging Face Hub metadata, `config.json`, `README.md`, hardware compatibility, licence, and benchmarks without waiting for external LLMs.
  - `/api/understanding` (`maxDuration = 30`) runs independently on demand in its own serverless invocation. If AI credentials are missing, rate-limited, or time out, the UI gracefully keeps all Hugging Face data intact with a retry option.
- **Caching on Vercel:**
  - API responses emit `Cache-Control: public, s-maxage=3600, stale-while-revalidate=600` (and `1800` for `/api/discover` and `/api/alternatives`), enabling Vercel's Edge CDN to cache responses across users.
  - In-memory `SharedTtlCache` accelerates warm serverless invocations, and `sessionStorage` caches reports per browser session.
  - No external database or Redis instance is required to launch; if traffic scales heavily and cross-instance AI deduplication becomes desirable, Upstash Redis can be added later.

---

## 4. Pre-Deployment Verification Commands

Run locally before pushing to Git:

```bash
npm run typecheck
npm test
npm run build
```

Ensure `.env.local` is **not** staged in Git (`.gitignore` excludes `.env*` while keeping `.env.example`).

---

## 5. Post-Deployment Verification Checklist

After deploying to Vercel:

1. **Core Routes:**
   - `/` renders hero, search bar, and collapsed **Trending Models** bar immediately.
   - `/models` lists popular & live trending models.
   - `/models/mistralai/Mistral-7B-Instruct-v0.3` renders full SSR report with hardware checker and publisher logo.
   - `/guides` and `/guides/how-to-evaluate-an-open-source-ai-model` render statically.
   - `/nonexistent-route` returns HTTP `404`.
2. **SEO & Crawlability:**
   - `/robots.txt` returns `200` with `Sitemap:` pointing to your production domain.
   - `/sitemap.xml` returns `200` with valid XML entries.
3. **API & Error States:**
   - Expand **Trending Models** on `/` and confirm cards load via `/api/discover`.
   - Analyze a model on `/` and expand **AI Analysis** to verify `/api/understanding` works (or degrades cleanly with Retry if no AI key is configured).
   - Search an invalid model ID (e.g. `invalid/does-not-exist-xyz`) and confirm clean error alert with Retry.
4. **Security Headers:**
   - Inspect response headers on `/` to confirm `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, and `Strict-Transport-Security` are present and `X-Powered-By` is absent.
5. **Search Console:**
   - Submit `https://your-domain/sitemap.xml` in Google Search Console and Bing Webmaster Tools.
