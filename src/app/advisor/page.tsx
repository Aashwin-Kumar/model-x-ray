import type { Metadata } from "next";
import Link from "next/link";
import { AdvisorClient } from "@/components/AdvisorClient";
import { JsonLd } from "@/components/JsonLd";
import { SiteFooter } from "@/components/SiteFooter";
import { SubpageNav } from "@/components/SubpageNav";
import { absoluteUrl } from "@/lib/seo/site-config";

export const metadata: Metadata = {
  title: "ModelXray Advisor: Rule-Based AI Model Recommender",
  description:
    "Find open-source Hugging Face models that match your task, RAM/VRAM budget, backend, licence, and privacy constraints using deterministic compatibility rules.",
  alternates: {
    canonical: "/advisor",
  },
  openGraph: {
    title: "ModelXray Advisor | MODELXRAY",
    description:
      "Deterministic open-source AI model recommendations based on your hardware, task, and privacy constraints.",
    url: absoluteUrl("/advisor"),
  },
};

export default function AdvisorPage() {
  const structuredData = [
    {
      "@context": "https://schema.org",
      "@type": "WebApplication",
      name: "ModelXray Advisor",
      applicationCategory: "DeveloperApplication",
      operatingSystem: "Web",
      url: absoluteUrl("/advisor"),
      description:
        "Deterministic rule-based open-source AI model recommender using live Hugging Face Hub metadata.",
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
          name: "Advisor",
          item: absoluteUrl("/advisor"),
        },
      ],
    },
  ];

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <JsonLd data={structuredData} />
      <SubpageNav />

      <main className="mx-auto max-w-6xl space-y-8 px-4 pb-24 pt-2 sm:px-6">
        <header className="border-b-2 border-[var(--border-subtle)] pb-6">
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            <Link
              href="/"
              className="font-tech uppercase tracking-wider text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
            >
              Home
            </Link>
            <span aria-hidden="true" className="text-[var(--text-muted)]">
              /
            </span>
            <span className="font-tech uppercase tracking-wider text-[var(--accent-text)]">
              Advisor
            </span>
          </div>

          <div className="mt-4 flex flex-col justify-between gap-4 lg:flex-row lg:items-end">
            <h1 className="font-display text-4xl uppercase leading-[1.02] tracking-[0.02em] text-[var(--text-primary)] sm:text-6xl">
              Model Advisor
            </h1>
            <p className="max-w-xl text-sm leading-relaxed text-[var(--text-secondary)] sm:text-[15px]">
              Deterministic compatibility matching over live Hugging Face
              metadata. Specify your task, memory budget, and privacy rules to
              compare verified candidates side by side.
            </p>
          </div>
        </header>

        <AdvisorClient />
      </main>

      <SiteFooter />
    </div>
  );
}
