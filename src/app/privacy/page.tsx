import type { Metadata } from "next";
import Link from "next/link";
import { JsonLd } from "@/components/JsonLd";
import { SiteFooter } from "@/components/SiteFooter";
import { SubpageNav } from "@/components/SubpageNav";
import { absoluteUrl, getSiteUrl, SITE_NAME } from "@/lib/seo/site-config";

/**
 * Update these 3 constants before publishing to production.
 */
const PRIVACY_OPERATOR_NAME = "[Your Name / Company Name]";
const PRIVACY_CONTACT_EMAIL = "[privacy@yourdomain.com]";
const PRIVACY_LAST_UPDATED = "[Date]";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description:
    "Plain-English Privacy Policy for MODELXRAY covering tool inputs, Google Tag Manager, Google Analytics, Google AdSense, Google Consent Mode v2, GDPR, CCPA/CPRA, and India's DPDP Act.",
  alternates: {
    canonical: "/privacy",
  },
  openGraph: {
    title: `Privacy Policy | ${SITE_NAME}`,
    description:
      "How MODELXRAY handles data, cookies, analytics, advertising, and global privacy rights.",
    url: absoluteUrl("/privacy"),
  },
};

const TOC_ITEMS = [
  { id: "information-we-collect", label: "1. Information We Collect" },
  { id: "gtm-and-analytics", label: "2. GTM & Analytics" },
  { id: "advertising", label: "3. Advertising & AdSense" },
  { id: "cookies-and-consent", label: "4. Cookies & Consent Mode v2" },
  { id: "third-party-links", label: "5. Third-Party Links" },
  { id: "global-privacy-rights", label: "6. Global Privacy Rights" },
  { id: "retention-security-children", label: "7. Retention, Security & Children" },
  { id: "updates-and-contact", label: "8. Updates & Contact" },
] as const;

export default function PrivacyPolicyPage() {
  const siteUrl = getSiteUrl();

  const structuredData = [
    {
      "@context": "https://schema.org",
      "@type": "WebPage",
      name: `Privacy Policy | ${SITE_NAME}`,
      url: absoluteUrl("/privacy"),
      description:
        "Privacy Policy for MODELXRAY covering analytics, advertising, cookies, and global privacy rights.",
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
          name: "Privacy Policy",
          item: absoluteUrl("/privacy"),
        },
      ],
    },
  ];

  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <JsonLd data={structuredData} />
      <SubpageNav />

      <main className="mx-auto max-w-4xl space-y-10 px-4 pb-24 pt-2 sm:px-6">
        {/* Page Header */}
        <header className="border-b border-[var(--border-subtle)] pb-6">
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
              Privacy Policy
            </span>
          </div>

          <h1 className="font-display mt-4 text-4xl uppercase leading-[1.02] tracking-[0.02em] text-[var(--text-primary)] sm:text-5xl">
            Privacy Policy
          </h1>

          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-[var(--text-secondary)] sm:text-[15px]">
            A clear, plain-English explanation of how {SITE_NAME} ({siteUrl})
            collects, uses, and protects information—written for developers and
            everyday users.
          </p>

          <dl className="mt-5 grid grid-cols-1 gap-2 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4 font-tech text-xs sm:grid-cols-3">
            <div>
              <dt className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                Last Updated
              </dt>
              <dd className="mt-0.5 font-semibold text-[var(--text-primary)]">
                {PRIVACY_LAST_UPDATED}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                Operated By
              </dt>
              <dd className="mt-0.5 font-semibold text-[var(--text-primary)]">
                {PRIVACY_OPERATOR_NAME}
              </dd>
            </div>
            <div>
              <dt className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">
                Privacy Contact
              </dt>
              <dd className="mt-0.5 font-semibold text-[var(--accent-text)]">
                {PRIVACY_CONTACT_EMAIL}
              </dd>
            </div>
          </dl>
        </header>

        {/* TL;DR Summary Box */}
        <section
          aria-label="Privacy policy summary"
          className="rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] p-5 sm:p-6"
        >
          <p className="font-tech text-[11px] font-bold uppercase tracking-[0.12em] text-[var(--accent-text)]">
            TL;DR — Quick Summary
          </p>
          <ul className="mt-3 space-y-2 text-sm leading-relaxed text-[var(--text-primary)]">
            <li className="flex items-start gap-2.5">
              <span
                aria-hidden="true"
                className="font-tech mt-0.5 font-bold text-[var(--accent-text)]"
              >
                01
              </span>
              <span>
                <strong>We do not sell your personal data.</strong>
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <span
                aria-hidden="true"
                className="font-tech mt-0.5 font-bold text-[var(--accent-text)]"
              >
                02
              </span>
              <span>
                <strong>Tool inputs are used only for your results:</strong>{" "}
                Hardware specs, model filters, and search queries you enter are
                used strictly to generate your compatibility analysis and
                recommendations.
              </span>
            </li>
            <li className="flex items-start gap-2.5">
              <span
                aria-hidden="true"
                className="font-tech mt-0.5 font-bold text-[var(--accent-text)]"
              >
                03
              </span>
              <span>
                <strong>You control cookies and tags:</strong> We use cookies
                and tags for analytics and advertising, and you can manage or
                withdraw consent at any time.
              </span>
            </li>
          </ul>
        </section>

        {/* Table of Contents */}
        <nav
          aria-label="Privacy policy sections"
          className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4 sm:p-5"
        >
          <p className="font-tech text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--text-muted)]">
            On This Page
          </p>
          <ul className="mt-2.5 grid grid-cols-1 gap-1.5 text-xs sm:grid-cols-2">
            {TOC_ITEMS.map((item) => (
              <li key={item.id}>
                <a
                  href={`#${item.id}`}
                  className="font-tech text-[var(--text-secondary)] transition-colors hover:text-[var(--accent-text)]"
                >
                  {item.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        {/* Policy Body */}
        <article className="space-y-10 text-sm leading-relaxed text-[var(--text-secondary)]">
          {/* 1. Information We Collect */}
          <section id="information-we-collect" className="scroll-mt-24 space-y-4">
            <h2 className="text-xl font-bold tracking-tight text-[var(--text-primary)]">
              1. Information We Collect
            </h2>
            <p>
              We collect information in two straightforward categories: what you
              choose to share with us, and standard technical data collected
              automatically when you browse {SITE_NAME}.
            </p>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5">
                <h3 className="font-tech text-xs font-semibold uppercase tracking-wider text-[var(--accent-text)]">
                  Information You Provide
                </h3>
                <ul className="mt-3 list-disc space-y-2 pl-4 text-xs leading-relaxed">
                  <li>
                    <strong className="text-[var(--text-primary)]">
                      Tool Inputs:
                    </strong>{" "}
                    Optional inputs such as hardware specifications (RAM, VRAM,
                    CPU/GPU), model IDs, comparison shortlists, and filter
                    settings are used only to generate your results. Some
                    preferences may be stored locally in your browser&apos;s{" "}
                    <code className="font-tech text-[var(--text-primary)]">
                      localStorage
                    </code>{" "}
                    for convenience.
                  </li>
                  <li>
                    <strong className="text-[var(--text-primary)]">
                      Contact &amp; Feedback:
                    </strong>{" "}
                    If you email us or submit a contact form, we receive your
                    email address and message so we can respond.
                  </li>
                  <li>
                    <strong className="text-[var(--text-primary)]">
                      Optional Future Features:
                    </strong>{" "}
                    If we add optional features later (such as newsletters,
                    saved workspaces, or user accounts), we will collect only
                    the information you choose to provide when opting in.
                  </li>
                </ul>
              </div>

              <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5">
                <h3 className="font-tech text-xs font-semibold uppercase tracking-wider text-[var(--accent-text)]">
                  Information Collected Automatically
                </h3>
                <ul className="mt-3 list-disc space-y-2 pl-4 text-xs leading-relaxed">
                  <li>
                    Standard server and log data, including IP address (used for
                    security, rate limiting, and approximate region detection).
                  </li>
                  <li>
                    Browser type, operating system, device info, and viewport
                    dimensions.
                  </li>
                  <li>
                    Pages visited, features used, timestamps, and referring URLs
                    collected via cookies, local storage, and site scripts
                    subject to your consent preferences.
                  </li>
                </ul>
              </div>
            </div>
          </section>

          {/* 2. Google Tag Manager & Analytics */}
          <section id="gtm-and-analytics" className="scroll-mt-24 space-y-3">
            <h2 className="text-xl font-bold tracking-tight text-[var(--text-primary)]">
              2. Google Tag Manager (GTM) &amp; Analytics
            </h2>
            <ul className="list-disc space-y-2.5 pl-5">
              <li>
                <strong className="text-[var(--text-primary)]">
                  Google Tag Manager (GTM):
                </strong>{" "}
                We use GTM as a tag-management system to load and manage website
                scripts (such as analytics and advertising tags) in one place.
                GTM itself does not create user profiles or independently build
                personal browsing histories. The individual tags loaded through
                GTM operate according to their own settings and your consent
                choices.
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">
                  Analytics (e.g., Google Analytics 4):
                </strong>{" "}
                We use aggregated usage analytics to understand traffic trends,
                measure which model tools are most useful, diagnose bugs, and
                improve site performance.
              </li>
            </ul>
          </section>

          {/* 3. Advertising, Affiliate Links & Google AdSense */}
          <section id="advertising" className="scroll-mt-24 space-y-3">
            <h2 className="text-xl font-bold tracking-tight text-[var(--text-primary)]">
              3. Advertising, Affiliate Links &amp; Google AdSense
            </h2>
            <p>
              To help keep {SITE_NAME} free and accessible, we may display ads
              through <strong className="text-[var(--text-primary)]">Google AdSense</strong>{" "}
              and other third-party advertising networks.
            </p>
            <ul className="list-disc space-y-2.5 pl-5">
              <li>
                <strong className="text-[var(--text-primary)]">
                  Third-Party Advertising Cookies:
                </strong>{" "}
                Third-party vendors, including Google, use cookies or similar
                technologies to serve ads based on your prior visits to{" "}
                {siteUrl} or other websites on the internet.
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">
                  Opting Out of Personalized Ads:
                </strong>{" "}
                You can opt out of personalized advertising at any time by
                visiting{" "}
                <a
                  href="https://adssettings.google.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-[var(--accent-text)] underline underline-offset-2 hover:opacity-85"
                >
                  Google Ads Settings
                </a>{" "}
                or{" "}
                <a
                  href="https://optout.aboutads.info"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="font-medium text-[var(--accent-text)] underline underline-offset-2 hover:opacity-85"
                >
                  YourAdChoices
                </a>
                .
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">
                  Sponsored Content &amp; Affiliate Links:
                </strong>{" "}
                We may occasionally display clearly labeled sponsored content or
                affiliate links (such as cloud GPU providers or hardware tools).
                If you purchase through an affiliate link, we may earn a small
                commission at no extra cost to you.
              </li>
            </ul>
          </section>

          {/* 4. Cookies & Consent Management */}
          <section id="cookies-and-consent" className="scroll-mt-24 space-y-4">
            <h2 className="text-xl font-bold tracking-tight text-[var(--text-primary)]">
              4. Cookies &amp; Consent Management (Google Consent Mode v2)
            </h2>
            <p>
              We organize cookies and browser storage into three clear
              categories:
            </p>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4">
                <p className="font-tech text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)]">
                  Strictly Necessary
                </p>
                <p className="mt-1.5 text-xs text-[var(--text-secondary)]">
                  Required for core site operation, security, and remembering
                  your cookie consent state. Always active.
                </p>
              </div>
              <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4">
                <p className="font-tech text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)]">
                  Analytics
                </p>
                <p className="mt-1.5 text-xs text-[var(--text-secondary)]">
                  Measures aggregated traffic, feature usage, and errors so we
                  can improve tool accuracy and performance.
                </p>
              </div>
              <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4">
                <p className="font-tech text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)]">
                  Advertising
                </p>
                <p className="mt-1.5 text-xs text-[var(--text-secondary)]">
                  Used by ad partners (such as Google AdSense) to deliver,
                  measure, and personalize advertisements.
                </p>
              </div>
            </div>

            <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 text-xs leading-relaxed">
              <p className="font-semibold text-[var(--text-primary)]">
                Google Consent Mode v2 &amp; Prior-Consent Regions (EEA / UK)
              </p>
              <p className="mt-1.5">
                For visitors in regions requiring prior opt-in consent (such as
                the European Economic Area and the United Kingdom), all
                non-essential analytics and advertising signals (
                <code className="font-tech text-[var(--text-primary)]">
                  analytics_storage
                </code>
                ,{" "}
                <code className="font-tech text-[var(--text-primary)]">
                  ad_storage
                </code>
                ,{" "}
                <code className="font-tech text-[var(--text-primary)]">
                  ad_user_data
                </code>
                , and{" "}
                <code className="font-tech text-[var(--text-primary)]">
                  ad_personalization
                </code>
                ) remain <strong>disabled by default</strong> until you grant
                consent through our cookie banner. You can change or withdraw
                your consent at any time via our cookie settings or your browser
                controls.
              </p>
            </div>
          </section>

          {/* 5. Third-Party Links & External Model Cards */}
          <section id="third-party-links" className="scroll-mt-24 space-y-3">
            <h2 className="text-xl font-bold tracking-tight text-[var(--text-primary)]">
              5. Third-Party Links &amp; External Model Cards
            </h2>
            <p>
              {SITE_NAME} links extensively to external developer platforms—such
              as <strong className="text-[var(--text-primary)]">Hugging Face</strong>,{" "}
              <strong className="text-[var(--text-primary)]">GitHub</strong>,
              research papers, and third-party AI model publishers. We do not
              control those websites. Once you leave {siteUrl}, those third
              parties&apos; own privacy policies apply.
            </p>
          </section>

          {/* 6. Global Privacy Rights */}
          <section id="global-privacy-rights" className="scroll-mt-24 space-y-4">
            <h2 className="text-xl font-bold tracking-tight text-[var(--text-primary)]">
              6. Global Privacy Rights
            </h2>
            <p>
              Depending on where you live, you may exercise any of the following
              rights by emailing{" "}
              <span className="font-tech font-semibold text-[var(--accent-text)]">
                {PRIVACY_CONTACT_EMAIL}
              </span>
              :
            </p>

            <div className="space-y-3">
              <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4">
                <h3 className="font-tech text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)]">
                  EEA &amp; UK Visitors (GDPR / UK GDPR)
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed">
                  You have the right to access, correct, or delete your personal
                  data, restrict or object to processing, request data
                  portability, withdraw consent at any time, and lodge a
                  complaint with your local data protection authority.
                </p>
              </div>

              <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4">
                <h3 className="font-tech text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)]">
                  California Residents (CCPA / CPRA)
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed">
                  You have the right to know what categories of personal
                  information we collect, request deletion or correction of your
                  personal information, opt out of the &ldquo;sale&rdquo; or
                  &ldquo;sharing&rdquo; of personal information for
                  cross-context behavioral advertising (via our cookie settings
                  or the opt-out links in Section 3), and receive equal service
                  without discrimination.
                </p>
              </div>

              <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] p-4">
                <h3 className="font-tech text-xs font-semibold uppercase tracking-wider text-[var(--text-primary)]">
                  India Residents (DPDP Act)
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed">
                  You have the right to access a summary of your personal data
                  being processed, request correction or erasure, withdraw
                  consent at any time, and submit privacy or grievance requests
                  directly to our privacy contact at{" "}
                  <span className="font-tech font-semibold text-[var(--accent-text)]">
                    {PRIVACY_CONTACT_EMAIL}
                  </span>
                  .
                </p>
              </div>
            </div>
          </section>

          {/* 7. Data Retention, Security & Children's Privacy */}
          <section
            id="retention-security-children"
            className="scroll-mt-24 space-y-3"
          >
            <h2 className="text-xl font-bold tracking-tight text-[var(--text-primary)]">
              7. Data Retention, Security &amp; Children&apos;s Privacy
            </h2>
            <ul className="list-disc space-y-2.5 pl-5">
              <li>
                <strong className="text-[var(--text-primary)]">
                  Data Retention:
                </strong>{" "}
                We retain data only as long as necessary for the stated purpose
                (such as responding to inquiries, maintaining security logs, or
                complying with legal obligations), after which it is deleted or
                anonymized.
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">
                  Security:
                </strong>{" "}
                We use reasonable technical and organizational safeguards (such
                as HTTPS encryption in transit and restricted access controls)
                to protect data. No internet transmission or storage system is
                100% immune to risk.
              </li>
              <li>
                <strong className="text-[var(--text-primary)]">
                  Children&apos;s Privacy:
                </strong>{" "}
                {SITE_NAME} is not directed to children under 13 (or under 16/18
                where required by local law), and we do not knowingly collect
                personal data from children. If you believe a child has
                submitted personal data, email {PRIVACY_CONTACT_EMAIL} and we
                will delete it promptly.
              </li>
            </ul>
          </section>

          {/* 8. Policy Updates & Contact Information */}
          <section id="updates-and-contact" className="scroll-mt-24 space-y-3">
            <h2 className="text-xl font-bold tracking-tight text-[var(--text-primary)]">
              8. Policy Updates &amp; Contact Information
            </h2>
            <p>
              We may update this Privacy Policy as we add features or adapt to
              legal changes. When we make material updates, we will revise the{" "}
              <strong className="text-[var(--text-primary)]">
                Last Updated
              </strong>{" "}
              date at the top of this page.
            </p>
            <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5 text-xs">
              <p className="font-tech text-[10px] font-semibold uppercase tracking-[0.12em] text-[var(--accent-text)]">
                Single Privacy &amp; Grievance Contact
              </p>
              <p className="mt-2 text-sm text-[var(--text-primary)]">
                For all privacy questions, data access or deletion requests, and
                GDPR / CCPA / DPDP grievances, contact{" "}
                <strong className="font-tech text-[var(--accent-text)]">
                  {PRIVACY_CONTACT_EMAIL}
                </strong>
                .
              </p>
              <p className="mt-1 text-[var(--text-muted)]">
                Operator: {PRIVACY_OPERATOR_NAME} · Website: {siteUrl}
              </p>
            </div>
          </section>
        </article>
      </main>

      <SiteFooter />
    </div>
  );
}
