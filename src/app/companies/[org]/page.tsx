import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CompanyProfileView } from "@/components/CompanyProfileView";
import { JsonLd } from "@/components/JsonLd";
import { SiteFooter } from "@/components/SiteFooter";
import { SubpageNav } from "@/components/SubpageNav";
import { fetchCompanyProfile } from "@/lib/company-profile";
import { absoluteUrl } from "@/lib/seo/site-config";

export const revalidate = 1800;

interface CompanyProfilePageProps {
  params: Promise<{ org: string }>;
}

export async function generateMetadata({
  params,
}: CompanyProfilePageProps): Promise<Metadata> {
  const { org } = await params;
  const profile = await fetchCompanyProfile(org);
  if (!profile) {
    return {
      title: "Organization Not Found",
      robots: { index: false, follow: false },
    };
  }

  const title = `${profile.org.fullname} (@${profile.org.name}) AI Company Profile`;
  const description = `Explore ${profile.org.fullname}: ${profile.org.numModels} models, ${profile.org.numDatasets} datasets, ${profile.org.numSpaces} demos, top downloads, recent releases, and official organization links.`;
  const canonicalPath = `/companies/${encodeURIComponent(profile.org.name)}`;

  return {
    title,
    description,
    alternates: { canonical: canonicalPath },
    openGraph: {
      type: "profile",
      title,
      description,
      url: absoluteUrl(canonicalPath),
    },
  };
}

export default async function CompanyProfilePage({
  params,
}: CompanyProfilePageProps) {
  const { org } = await params;
  const profile = await fetchCompanyProfile(org);
  if (!profile) {
    notFound();
  }

  const canonicalPath = `/companies/${encodeURIComponent(profile.org.name)}`;
  const structuredData = [
    {
      "@context": "https://schema.org",
      "@type": "Organization",
      name: profile.org.fullname,
      url: profile.externalReference?.officialWebsiteUrl ?? profile.org.hfUrl,
      sameAs: [profile.org.hfUrl],
      description:
        profile.org.details ?? profile.externalReference?.summary ?? undefined,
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
        {
          "@type": "ListItem",
          position: 3,
          name: profile.org.fullname,
          item: absoluteUrl(canonicalPath),
        },
      ],
    },
  ];

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <JsonLd data={structuredData} />
      <SubpageNav />

      <main className="mx-auto max-w-6xl space-y-6 px-4 pb-20 pt-2 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href="/"
              className="font-tech uppercase tracking-wider text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
            >
              Home
            </Link>
            <span aria-hidden="true" className="text-[var(--text-muted)]">
              ·
            </span>
            <Link
              href="/companies"
              className="font-tech uppercase tracking-wider text-[var(--text-muted)] transition-colors hover:text-[var(--text-primary)]"
            >
              Companies
            </Link>
            <span aria-hidden="true" className="text-[var(--text-muted)]">
              ·
            </span>
            <span className="font-tech uppercase tracking-wider text-[var(--accent-text)]">
              {profile.org.fullname}
            </span>
          </div>

          <Link
            href="/companies"
            className="font-tech text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--accent-text)]"
          >
            ← All Companies
          </Link>
        </div>

        <CompanyProfileView profile={profile} />
      </main>

      <SiteFooter />
    </div>
  );
}
