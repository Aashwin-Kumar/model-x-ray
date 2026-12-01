import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { JsonLd } from "@/components/JsonLd";
import { ModelPageClient } from "@/components/ModelPageClient";
import { SiteFooter } from "@/components/SiteFooter";
import { SubpageNav } from "@/components/SubpageNav";
import { analyzeModel } from "@/lib/analyzer/analyze-model";
import { AnalyzerError } from "@/lib/analyzer/types";
import {
  absoluteUrl,
  assessModelIndexability,
  getModelPagePath,
} from "@/lib/seo/site-config";

export const revalidate = 3600;

interface ModelPageProps {
  params: Promise<{ slug: string[] }>;
}

function parseRepoIdFromSlug(slug: string[]): string | null {
  if (!slug || slug.length !== 2) return null;
  const owner = decodeURIComponent(slug[0] ?? "").trim();
  const name = decodeURIComponent(slug[1] ?? "").trim();
  if (!owner || !name) return null;
  return `${owner}/${name}`;
}

export async function generateMetadata({
  params,
}: ModelPageProps): Promise<Metadata> {
  const { slug } = await params;
  const repoId = parseRepoIdFromSlug(slug);
  if (!repoId) {
    return {
      title: "Model Not Found",
      robots: { index: false, follow: false },
    };
  }

  try {
    const report = await analyzeModel(repoId, { includeAi: false });
    const assessment = assessModelIndexability(report);
    const canonicalPath = getModelPagePath(report.repoId);
    const paramText =
      report.hardware.parameterDisplay !== "Unknown"
        ? `${report.hardware.parameterDisplay} parameters, `
        : "";
    const title = `${report.modelName} Analysis: Architecture, Capabilities & Benchmarks`;
    const description = `Detailed analysis of ${report.repoId} by ${report.author}: ${paramText}${report.taxonomy.taskLabel}, ${report.license.displayName} licence, VRAM requirements, and setup guide.`;

    return {
      title,
      description,
      alternates: {
        canonical: canonicalPath,
      },
      openGraph: {
        type: "article",
        title,
        description,
        url: absoluteUrl(canonicalPath),
      },
      twitter: {
        card: "summary_large_image",
        title,
        description,
      },
      robots: {
        index: assessment.indexable,
        follow: true,
      },
    };
  } catch {
    return {
      title: "Model Not Found",
      robots: { index: false, follow: false },
    };
  }
}

export default async function ModelDetailPage({ params }: ModelPageProps) {
  const { slug } = await params;
  const repoId = parseRepoIdFromSlug(slug);
  if (!repoId) {
    notFound();
  }

  let report;
  try {
    report = await analyzeModel(repoId, { includeAi: false });
  } catch (error: unknown) {
    if (
      error instanceof AnalyzerError &&
      (error.statusCode === 404 || error.statusCode === 400)
    ) {
      notFound();
    }
    throw error;
  }

  const canonicalPath = getModelPagePath(report.repoId);
  const structuredData = [
    {
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      name: report.modelName,
      applicationCategory: "AI Model",
      operatingSystem: "Cross-platform",
      author: {
        "@type": "Organization",
        name: report.author,
      },
      url: absoluteUrl(canonicalPath),
      sameAs: report.hubUrl,
      description: report.understanding.plainSummary,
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
        {
          "@type": "ListItem",
          position: 3,
          name: report.repoId,
          item: absoluteUrl(canonicalPath),
        },
      ],
    },
  ];

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <JsonLd data={structuredData} />
      <SubpageNav />

      <main className="mx-auto max-w-6xl space-y-6 px-6 pb-20 pt-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
          <nav aria-label="Breadcrumb">
            <Link href="/" className="hover:text-[var(--text-primary)]">
              Home
            </Link>{" "}
            <span aria-hidden="true">/</span>{" "}
            <Link href="/models" className="hover:text-[var(--text-primary)]">
              Models
            </Link>{" "}
            <span aria-hidden="true">/</span>{" "}
            <span className="font-tech text-[var(--text-secondary)]">
              {report.repoId}
            </span>
          </nav>

          <p className="text-[11px] text-[var(--text-muted)]">
            Sourced from{" "}
            <a
              href={report.hubUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="underline decoration-[var(--border-hover)] underline-offset-2 hover:text-[var(--accent-text)]"
            >
              Hugging Face model card
            </a>
          </p>
        </div>

        <h1 className="sr-only">
          {report.modelName} Analysis: Architecture, Hardware Fit &amp; Benchmarks
        </h1>

        <ModelPageClient initialReport={report} />
      </main>

      <SiteFooter />
    </div>
  );
}
