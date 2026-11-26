import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { JsonLd } from "@/components/JsonLd";
import { SiteFooter } from "@/components/SiteFooter";
import { SubpageNav } from "@/components/SubpageNav";
import { fetchDiscoveryFeed } from "@/lib/analyzer/discovery-engine";
import type { DiscoveryModelItem } from "@/lib/analyzer/types";
import {
  absoluteUrl,
  CURATED_INDEXABLE_MODELS,
  getModelPagePath,
} from "@/lib/seo/site-config";

export const revalidate = 3600;

export const metadata: Metadata = {
  title: "Open-Source AI Model Directory — Architecture, VRAM & Benchmarks",
  description:
    "Browse open-source Hugging Face AI models with verified parameter counts, hardware compatibility checks, licence terms, and published benchmarks.",
  alternates: {
    canonical: "/models",
  },
  openGraph: {
    title: "Open-Source AI Model Directory | MODELXRAY",
    description:
      "Browse open-source Hugging Face AI models with verified parameter counts, hardware compatibility checks, and benchmarks.",
    url: absoluteUrl("/models"),
  },
};

export default async function ModelsDirectoryPage() {
  let trendingItems: readonly DiscoveryModelItem[] = [];
  try {
    const feed = await fetchDiscoveryFeed();
    trendingItems =
      feed.collections.find((c) => c.id === "trending")?.items ??
      feed.collections[0]?.items ??
      [];
  } catch {
    trendingItems = [];
  }

  const structuredData = [
    {
      "@context": "https://schema.org",
      "@type": "CollectionPage",
      name: "Open-Source AI Model Directory",
      url: absoluteUrl("/models"),
      description:
        "Browse open-source Hugging Face AI models with verified parameter counts, hardware compatibility checks, and benchmarks.",
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        {
          "@type": "ListItem",
          position: 1,
          name: "Home",
          item: absoluteUrl("/"),
        },
        {
          "@type": "ListItem",
          position: 2,
          name: "Models",
          item: absoluteUrl("/models"),
        },
      ],
    },
  ];

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <JsonLd data={structuredData} />
      <SubpageNav />

      <main className="mx-auto max-w-6xl space-y-12 px-6 pb-20 pt-4">
        <header className="space-y-3">
          <nav aria-label="Breadcrumb" className="text-xs text-[var(--text-muted)]">
            <Link href="/" className="hover:text-[var(--text-primary)]">
              Home
            </Link>{" "}
            <span aria-hidden="true">/</span>{" "}
            <span className="text-[var(--text-secondary)]">Models</span>
          </nav>

          <h1 className="text-3xl font-bold tracking-tight text-[var(--text-primary)] sm:text-4xl">
            Open-Source AI Model Directory
          </h1>
          <p className="max-w-2xl text-sm leading-relaxed text-[var(--text-secondary)] sm:text-base">
            Inspect verified Hugging Face metadata, VRAM requirements, licence
            terms, and published benchmarks for popular and trending open-source
            models.
          </p>
        </header>

        {/* Curated Core Models */}
        <section aria-labelledby="curated-models-heading" className="space-y-4">
          <h2
            id="curated-models-heading"
            className="text-lg font-bold tracking-tight text-[var(--text-primary)] sm:text-xl"
          >
            Popular Reference Models
          </h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {CURATED_INDEXABLE_MODELS.map((item) => (
              <Link
                key={item.repoId}
                href={getModelPagePath(item.repoId)}
                className="group flex flex-col justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5 transition-colors hover:border-[var(--border-hover)] hover:bg-[var(--bg-surface)]"
              >
                <div>
                  <span className="font-tech inline-block rounded border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent-text)]">
                    {item.category}
                  </span>
                  <h3 className="mt-3 text-base font-bold text-[var(--text-primary)] group-hover:text-[var(--accent-text)]">
                    {item.label}
                  </h3>
                  <p className="font-tech mt-1 truncate text-xs text-[var(--text-muted)]">
                    {item.repoId}
                  </p>
                </div>
                <span className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-[var(--text-secondary)] group-hover:text-[var(--text-primary)]">
                  View analysis
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                </span>
              </Link>
            ))}
          </div>
        </section>

        {/* Live Trending Models */}
        {trendingItems.length > 0 && (
          <section aria-labelledby="live-trending-heading" className="space-y-4">
            <h2
              id="live-trending-heading"
              className="text-lg font-bold tracking-tight text-[var(--text-primary)] sm:text-xl"
            >
              Trending on Hugging Face
            </h2>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {trendingItems.map((item) => (
                <Link
                  key={item.repoId}
                  href={getModelPagePath(item.repoId)}
                  className="group flex flex-col justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5 transition-colors hover:border-[var(--border-hover)] hover:bg-[var(--bg-surface)]"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                      <span className="truncate font-medium">{item.author}</span>
                      {item.parameterDisplay !== "Unknown" && (
                        <span className="font-tech font-semibold text-[var(--accent-text)]">
                          {item.parameterDisplay}
                        </span>
                      )}
                    </div>
                    <h3 className="mt-2 truncate text-base font-bold text-[var(--text-primary)] group-hover:text-[var(--accent-text)]">
                      {item.modelName}
                    </h3>
                    <p className="mt-1 text-xs text-[var(--text-secondary)]">
                      {item.taskLabel}
                      {item.licenseName ? ` · ${item.licenseName}` : ""}
                    </p>
                  </div>
                  <span className="mt-4 inline-flex items-center gap-1 text-xs font-semibold text-[var(--text-secondary)] group-hover:text-[var(--text-primary)]">
                    Inspect specs &amp; VRAM
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                </Link>
              ))}
            </div>
          </section>
        )}
      </main>

      <SiteFooter />
    </div>
  );
}
