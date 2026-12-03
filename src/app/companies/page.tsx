import type { Metadata } from "next";
import Link from "next/link";
import { CompaniesDirectoryClient } from "@/components/CompaniesDirectoryClient";
import { JsonLd } from "@/components/JsonLd";
import { SiteFooter } from "@/components/SiteFooter";
import { SubpageNav } from "@/components/SubpageNav";
import { getFeaturedCompanySummaries } from "@/lib/company-profile";
import { absoluteUrl } from "@/lib/seo/site-config";

export const revalidate = 3600;

export const metadata: Metadata = {
  title: "Company Profiles: AI Labs, Models, Datasets & Research",
  description:
    "Search verified AI companies and research labs to inspect their open-source models, datasets, interactive demos, papers, and recent releases in one place.",
  alternates: {
    canonical: "/companies",
  },
  openGraph: {
    title: "Company Profiles | MODELXRAY",
    description:
      "Explore AI companies and research labs with live models, datasets, demos, and provenance-tracked details.",
    url: absoluteUrl("/companies"),
  },
};

export default async function CompaniesPage() {
  const featured = await getFeaturedCompanySummaries();

  const structuredData = [
    {
      "@context": "https://schema.org",
      "@type": "CollectionPage",
      name: "Company Profiles",
      url: absoluteUrl("/companies"),
      description:
        "Directory of AI research organizations and companies publishing open-weight models and datasets.",
    },
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Home", item: absoluteUrl("/") },
        {
          "@type": "ListItem",
          position: 2,
          name: "Companies",
          item: absoluteUrl("/companies"),
        },
      ],
    },
  ];

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <JsonLd data={structuredData} />
      <SubpageNav />

      <main className="mx-auto max-w-6xl space-y-6 px-4 pb-20 pt-2 sm:px-6">
        <header className="border-b border-[var(--border-subtle)] pb-4">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Link
              href="/"
              className="font-tech uppercase tracking-wider text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
            >
              Home
            </Link>
            <span aria-hidden="true" className="text-[var(--text-muted)]">
              ·
            </span>
            <span className="font-tech uppercase tracking-wider text-[var(--accent-text)]">
              Companies
            </span>
          </div>

          <div className="mt-2 flex flex-col justify-between gap-3 lg:flex-row lg:items-end">
            <h1 className="font-display text-3xl uppercase leading-[1.02] tracking-[0.02em] text-[var(--text-primary)] sm:text-5xl">
              Company Profiles
            </h1>
            <p className="max-w-xl text-sm leading-relaxed text-[var(--text-secondary)] sm:text-[15px]">
              Search any AI company or research lab to explore their models, datasets, demos, papers, and recent releases in one place.
            </p>
          </div>
        </header>

        <CompaniesDirectoryClient featured={featured} />
      </main>

      <SiteFooter />
    </div>
  );
}
