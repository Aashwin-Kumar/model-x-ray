import type { Metadata } from "next";
import Link from "next/link";
import { AdvisorClient } from "@/components/AdvisorClient";
import { JsonLd } from "@/components/JsonLd";
import { SiteFooter } from "@/components/SiteFooter";
import { SubpageNav } from "@/components/SubpageNav";
import { absoluteUrl } from "@/lib/seo/site-config";

export const metadata: Metadata = {
  title: "ModelXray Advisor — Rule-Based AI Model Recommender",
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

      <main className="mx-auto max-w-5xl space-y-8 px-4 pb-24 pt-4 sm:px-6">
        <header className="space-y-3">
          <nav aria-label="Breadcrumb" className="text-xs text-[var(--text-muted)]">
            <Link href="/" className="hover:text-[var(--text-primary)]">
              Home
            </Link>{" "}
            <span aria-hidden="true">/</span>{" "}
            <span className="text-[var(--text-secondary)]">Advisor</span>
          </nav>

          <span className="inline-block rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-[0.1em] text-[var(--accent-text)]">
            Deterministic Rule Engine
          </span>

          <h1 className="text-3xl font-extrabold tracking-tight text-[var(--text-primary)] sm:text-4xl">
            ModelXray Advisor
          </h1>
          <p className="max-w-2xl text-sm leading-relaxed text-[var(--text-secondary)] sm:text-base">
            Filter live Hugging Face models against your exact task, RAM/VRAM
            budget, deployment mode, and privacy constraints—with zero
            generative-AI guesswork.
          </p>
        </header>

        <AdvisorClient />
      </main>

      <SiteFooter />
    </div>
  );
}
