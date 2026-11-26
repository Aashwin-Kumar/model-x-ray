import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowUpRight } from "lucide-react";
import { JsonLd } from "@/components/JsonLd";
import { SiteFooter } from "@/components/SiteFooter";
import { SubpageNav } from "@/components/SubpageNav";
import { EDITORIAL_GUIDES, getGuideBySlug } from "@/lib/seo/guides-data";
import { absoluteUrl, getModelPagePath } from "@/lib/seo/site-config";

interface GuidePageProps {
  params: Promise<{ slug: string }>;
}

export function generateStaticParams() {
  return EDITORIAL_GUIDES.map((guide) => ({ slug: guide.slug }));
}

export async function generateMetadata({
  params,
}: GuidePageProps): Promise<Metadata> {
  const { slug } = await params;
  const guide = getGuideBySlug(slug);
  if (!guide) {
    return { title: "Guide Not Found" };
  }

  return {
    title: guide.title,
    description: guide.description,
    alternates: {
      canonical: `/guides/${guide.slug}`,
    },
    openGraph: {
      type: "article",
      title: guide.title,
      description: guide.description,
      url: absoluteUrl(`/guides/${guide.slug}`),
      publishedTime: guide.publishedAt,
      modifiedTime: guide.updatedAt,
    },
    twitter: {
      card: "summary_large_image",
      title: guide.title,
      description: guide.description,
    },
  };
}

export default async function GuideArticlePage({ params }: GuidePageProps) {
  const { slug } = await params;
  const guide = getGuideBySlug(slug);
  if (!guide) {
    notFound();
  }

  const relatedGuides = EDITORIAL_GUIDES.filter(
    (g) => g.slug !== guide.slug
  ).slice(0, 3);

  const structuredData = [
    {
      "@context": "https://schema.org",
      "@type": "Article",
      headline: guide.title,
      description: guide.description,
      datePublished: guide.publishedAt,
      dateModified: guide.updatedAt,
      mainEntityOfPage: absoluteUrl(`/guides/${guide.slug}`),
      publisher: {
        "@type": "Organization",
        name: "MODELXRAY",
        url: absoluteUrl("/"),
      },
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
        {
          "@type": "ListItem",
          position: 3,
          name: guide.title,
          item: absoluteUrl(`/guides/${guide.slug}`),
        },
      ],
    },
  ];

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <JsonLd data={structuredData} />
      <SubpageNav />

      <main className="mx-auto max-w-3xl space-y-10 px-6 pb-24 pt-4">
        <header className="space-y-4">
          <nav aria-label="Breadcrumb" className="text-xs text-[var(--text-muted)]">
            <Link href="/" className="hover:text-[var(--text-primary)]">
              Home
            </Link>{" "}
            <span aria-hidden="true">/</span>{" "}
            <Link href="/guides" className="hover:text-[var(--text-primary)]">
              Guides
            </Link>{" "}
            <span aria-hidden="true">/</span>{" "}
            <span className="text-[var(--text-secondary)]">{guide.category}</span>
          </nav>

          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="font-tech rounded border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-0.5 font-semibold text-[var(--accent-text)]">
              {guide.category}
            </span>
            <span className="font-tech text-[var(--text-muted)]">
              {guide.readingTimeMinutes} min read · Updated {guide.updatedAt}
            </span>
          </div>

          <h1 className="text-3xl font-bold leading-tight tracking-tight text-[var(--text-primary)] sm:text-4xl">
            {guide.title}
          </h1>

          <p className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5 text-sm leading-relaxed text-[var(--text-secondary)] sm:text-base">
            {guide.summary}
          </p>
        </header>

        <article className="space-y-8">
          {guide.sections.map((section) => (
            <section key={section.heading} className="space-y-3">
              <h2 className="text-xl font-bold tracking-tight text-[var(--text-primary)]">
                {section.heading}
              </h2>
              {section.paragraphs.map((p) => (
                <p
                  key={p}
                  className="text-sm leading-relaxed text-[var(--text-secondary)] sm:text-[15px]"
                >
                  {p}
                </p>
              ))}
              {section.bullets && section.bullets.length > 0 && (
                <ul className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5 text-sm text-[var(--text-secondary)]">
                  {section.bullets.map((bullet) => (
                    <li key={bullet}>• {bullet}</li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </article>

        {/* Related Models */}
        {guide.relatedModels.length > 0 && (
          <section
            aria-label="Inspect related models"
            className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6"
          >
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              Inspect these models in MODELXRAY
            </h2>
            <div className="flex flex-wrap gap-2.5">
              {guide.relatedModels.map((model) => (
                <Link
                  key={model.repoId}
                  href={getModelPagePath(model.repoId)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:border-[var(--accent-border)] hover:text-[var(--accent-text)]"
                >
                  <span>{model.label}</span>
                  <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                </Link>
              ))}
            </div>
          </section>
        )}

        {/* Primary Sources */}
        {guide.references.length > 0 && (
          <section aria-label="Primary sources" className="space-y-2 border-t border-[var(--border-subtle)] pt-6">
            <h2 className="text-xs font-bold uppercase tracking-wider text-[var(--text-muted)]">
              Primary Sources &amp; References
            </h2>
            <ul className="space-y-1 text-xs text-[var(--text-secondary)]">
              {guide.references.map((ref) => (
                <li key={ref.url}>
                  <a
                    href={ref.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline decoration-[var(--border-hover)] underline-offset-2 hover:text-[var(--accent-text)]"
                  >
                    {ref.label}
                  </a>
                </li>
              ))}
            </ul>
          </section>
        )}

        {/* Related Guides */}
        <section aria-label="More guides" className="space-y-4 border-t border-[var(--border-subtle)] pt-8">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[var(--text-primary)]">
              Continue reading
            </h2>
            <Link
              href="/guides"
              className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--text-secondary)] hover:text-[var(--accent-text)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              All guides
            </Link>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            {relatedGuides.map((rel) => (
              <Link
                key={rel.slug}
                href={`/guides/${rel.slug}`}
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4 transition-colors hover:border-[var(--border-hover)] hover:bg-[var(--bg-surface)]"
              >
                <p className="font-tech text-[11px] font-semibold text-[var(--accent-text)]">
                  {rel.category}
                </p>
                <p className="mt-1.5 text-sm font-bold leading-snug text-[var(--text-primary)]">
                  {rel.title}
                </p>
              </Link>
            ))}
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
