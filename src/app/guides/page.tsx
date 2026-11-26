import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, BookOpen } from "lucide-react";
import { JsonLd } from "@/components/JsonLd";
import { SiteFooter } from "@/components/SiteFooter";
import { SubpageNav } from "@/components/SubpageNav";
import { EDITORIAL_GUIDES } from "@/lib/seo/guides-data";
import { absoluteUrl } from "@/lib/seo/site-config";

export const metadata: Metadata = {
  title: "Developer Guides — Open-Source AI Models, VRAM & Benchmarks",
  description:
    "Practical engineering guides for evaluating open-source LLMs, reading Hugging Face model cards, understanding quantization, and comparing benchmarks.",
  alternates: {
    canonical: "/guides",
  },
  openGraph: {
    title: "Developer Guides | MODELXRAY",
    description:
      "Practical engineering guides for evaluating open-source LLMs, reading Hugging Face model cards, and understanding quantization.",
    url: absoluteUrl("/guides"),
  },
};

export default function GuidesIndexPage() {
  const structuredData = [
    {
      "@context": "https://schema.org",
      "@type": "CollectionPage",
      name: "MODELXRAY Developer Guides",
      url: absoluteUrl("/guides"),
      description:
        "Practical engineering guides for evaluating open-source AI models and hardware requirements.",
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
          name: "Guides",
          item: absoluteUrl("/guides"),
        },
      ],
    },
  ];

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <JsonLd data={structuredData} />
      <SubpageNav />

      <main className="mx-auto max-w-6xl space-y-10 px-6 pb-20 pt-4">
        <header className="space-y-3">
          <nav aria-label="Breadcrumb" className="text-xs text-[var(--text-muted)]">
            <Link href="/" className="hover:text-[var(--text-primary)]">
              Home
            </Link>{" "}
            <span aria-hidden="true">/</span>{" "}
            <span className="text-[var(--text-secondary)]">Guides</span>
          </nav>

          <h1 className="text-3xl font-bold tracking-tight text-[var(--text-primary)] sm:text-4xl">
            Developer Guides &amp; Model Evaluation Playbooks
          </h1>
          <p className="max-w-2xl text-sm leading-relaxed text-[var(--text-secondary)] sm:text-base">
            Clear, primary-source explanations on how to inspect Hugging Face
            models, size GPU/RAM requirements, read benchmarks, and choose the
            right open-source architecture.
          </p>
        </header>

        <section
          aria-label="All developer guides"
          className="grid grid-cols-1 gap-5 md:grid-cols-2"
        >
          {EDITORIAL_GUIDES.map((guide) => (
            <Link
              key={guide.slug}
              href={`/guides/${guide.slug}`}
              className="group flex flex-col justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 transition-colors hover:border-[var(--border-hover)] hover:bg-[var(--bg-surface)]"
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-tech inline-flex items-center gap-1.5 rounded border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-semibold text-[var(--accent-text)]">
                    <BookOpen className="h-3 w-3" aria-hidden="true" />
                    {guide.category}
                  </span>
                  <span className="font-tech text-xs text-[var(--text-muted)]">
                    {guide.readingTimeMinutes} min read
                  </span>
                </div>

                <h2 className="mt-3 text-lg font-bold leading-snug text-[var(--text-primary)] group-hover:text-[var(--accent-text)]">
                  {guide.title}
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
                  {guide.description}
                </p>
              </div>

              <span className="mt-5 inline-flex items-center gap-1 text-xs font-semibold text-[var(--text-secondary)] group-hover:text-[var(--text-primary)]">
                Read guide
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </span>
            </Link>
          ))}
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
