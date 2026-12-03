"use client";

import { useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  ArrowUpRight,
  Building2,
  ExternalLink,
  Globe,
  ShieldCheck,
} from "lucide-react";
import type {
  CompanyPortfolioModel,
  CompanyProfile,
} from "@/lib/company-profile";

function formatCompact(value: number): string {
  return new Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);
}

function formatDateShort(iso: string | null): string | null {
  if (!iso) return null;
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return null;
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(parsed));
}

type ProfileTab =
  | "overview"
  | "models"
  | "datasets"
  | "spaces"
  | "research"
  | "activity";

type ModelAccessFilter = "open" | "all";

function ModelListRow({
  model,
  dateLabel,
}: {
  readonly model: CompanyPortfolioModel;
  readonly dateLabel?: string;
}) {
  const updated = formatDateShort(model.lastModified ?? model.createdAt);

  return (
    <div className="group flex items-center justify-between gap-2 transition-colors hover:bg-[var(--bg-surface)]/70">
      <Link
        href={model.inspectPath}
        className="flex min-w-0 flex-1 flex-col gap-1 px-4 py-3 text-left sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-5 sm:py-3.5"
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="truncate text-sm font-semibold text-[var(--text-primary)] transition-colors group-hover:text-[var(--accent-text)] sm:text-[15px]">
              {model.modelName}
            </span>
            {model.gated && (
              <span className="font-tech text-[10px] text-[var(--text-muted)]">
                License approval
              </span>
            )}
          </div>
          <p className="font-tech mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
            {model.taskLabel}
            {model.libraryName ? ` · ${model.libraryName}` : ""}
            {updated ? ` · ${dateLabel ?? "Updated"} ${updated}` : ""}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-4 font-tech text-[11px] tabular-nums text-[var(--text-secondary)]">
          <span>{formatCompact(model.downloads30d)} dl/30d</span>
          <span className="text-[var(--text-muted)]">
            {formatCompact(model.likes)} likes
          </span>
          <span className="hidden items-center gap-1 font-medium text-[var(--accent-text)] opacity-0 transition-opacity group-hover:opacity-100 md:inline-flex">
            <span>Inspect</span>
            <ArrowRight className="h-3 w-3" aria-hidden="true" />
          </span>
        </div>
      </Link>

      <a
        href={model.hubUrl}
        target="_blank"
        rel="noopener noreferrer"
        title={`Open ${model.repoId} external repository`}
        aria-label={`Open ${model.repoId} external repository`}
        className="mr-2 inline-flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center rounded-sm text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)] sm:mr-3"
      >
        <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
      </a>
    </div>
  );
}

interface CompanyProfileViewProps {
  readonly profile: CompanyProfile;
}

export function CompanyProfileView({ profile }: CompanyProfileViewProps) {
  const {
    org,
    topModels,
    recentModels,
    topDatasets,
    topSpaces,
    collections,
    papers,
    blogPosts,
    recentActivities,
    relatedOrgs,
    sisterOpenOrg,
    sisterOpenModels,
    externalReference,
    apiLimitations,
  } = profile;

  const openTopModels = topModels.filter((m) => !m.gated);
  const openRecentModels = recentModels.filter((m) => !m.gated);
  const hasOpenModels = openTopModels.length > 0;
  const hasGatedModels = topModels.some((m) => m.gated);
  const allTopModelsGated = topModels.length > 0 && openTopModels.length === 0;

  const [activeTab, setActiveTab] = useState<ProfileTab>("overview");
  const [accessFilter, setAccessFilter] = useState<ModelAccessFilter>(
    hasOpenModels ? "open" : "all"
  );

  const visibleTopModels =
    accessFilter === "open" && hasOpenModels ? openTopModels : topModels;
  const visibleRecentModels =
    accessFilter === "open" && openRecentModels.length > 0
      ? openRecentModels
      : recentModels;

  const isSparseUnverifiedShell =
    !org.isVerified &&
    org.numModels === 0 &&
    org.numDatasets === 0 &&
    relatedOrgs.some((r) => r.isVerified && r.numModels > 0);

  const tabs: Array<{
    readonly id: ProfileTab;
    readonly label: string;
    readonly count?: number;
  }> = [
    { id: "overview", label: "Overview" },
    { id: "models", label: "Models", count: org.numModels },
    { id: "datasets", label: "Datasets", count: org.numDatasets },
    { id: "spaces", label: "Spaces", count: org.numSpaces },
    {
      id: "research",
      label: "Papers & Series",
      count: papers.length + collections.length,
    },
    {
      id: "activity",
      label: "Activity",
      count: recentActivities.length + blogPosts.length,
    },
  ];

  return (
    <div className="space-y-8">
      {/* Header / Company Overview */}
      <section
        aria-label="Company Overview"
        className="overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)]"
      >
        <div className="space-y-5 p-5 sm:p-7">
          <div className="flex flex-col justify-between gap-4 lg:flex-row lg:items-start">
            <div className="flex min-w-0 items-start gap-4">
              {org.avatarUrl ? (
                <img
                  src={org.avatarUrl}
                  alt={`${org.fullname} logo`}
                  width={56}
                  height={56}
                  className="h-12 w-12 shrink-0 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] object-cover sm:h-14 sm:w-14"
                />
              ) : (
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)] sm:h-14 sm:w-14">
                  <Building2 className="h-6 w-6" aria-hidden="true" />
                </div>
              )}

              <div className="min-w-0 space-y-1">
                <h1 className="font-display text-3xl uppercase leading-[1.02] tracking-[0.02em] text-[var(--text-primary)] sm:text-5xl">
                  {org.fullname}
                </h1>
                <div className="font-tech flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[var(--text-muted)]">
                  <span>@{org.name}</span>
                  {org.isVerified && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1 text-[var(--accent-text)]">
                        <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                        Verified Organization
                      </span>
                    </>
                  )}
                  {org.plan && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{org.plan}</span>
                    </>
                  )}
                  {org.verifiedEmailDomains.map((domain) => (
                    <span
                      key={domain}
                      className="inline-flex items-center gap-1 text-[var(--text-secondary)]"
                    >
                      <span aria-hidden="true">·</span>
                      {domain}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            {/* Understated External Links (no bright green CTA wall) */}
            <div className="flex flex-wrap items-center gap-2 sm:shrink-0">
              {externalReference?.officialWebsiteUrl && (
                <a
                  href={externalReference.officialWebsiteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  title="Official website retrieved via Wikidata"
                  className="font-tech inline-flex min-h-[36px] items-center gap-1.5 rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--accent-text)]"
                >
                  <Globe className="h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden="true" />
                  <span>Website</span>
                  <ExternalLink className="h-3 w-3 opacity-70" aria-hidden="true" />
                </a>
              )}
              <a
                href={org.hfUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="font-tech inline-flex min-h-[36px] items-center gap-1.5 rounded-sm border border-[var(--border-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-hover)] hover:text-[var(--text-primary)]"
              >
                <span>Source Repository</span>
                <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            </div>
          </div>

          {/* Editorial Bio & External Reference (clean typographic dividers, not boxes inside boxes) */}
          {(org.details || externalReference?.summary) ? (
            <div className="space-y-3 pt-1">
              {org.details && (
                <div className="border-l-2 border-[var(--accent-border)] pl-3.5">
                  <p className="font-tech text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--accent-text)]">
                    Organization Bio
                  </p>
                  <p className="mt-1 text-sm leading-relaxed text-[var(--text-primary)]">
                    {org.details}
                  </p>
                </div>
              )}

              {externalReference?.summary && (
                <div className="border-l-2 border-[var(--border-subtle)] pl-3.5">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    <span className="font-tech text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--text-muted)]">
                      Background ({externalReference.sourceName})
                    </span>
                    {externalReference.wikipediaUrl && (
                      <a
                        href={externalReference.wikipediaUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-tech inline-flex items-center gap-0.5 text-[10px] text-[var(--accent-text)] hover:underline"
                      >
                        <span>Wikipedia</span>
                        <ArrowUpRight className="h-2.5 w-2.5" aria-hidden="true" />
                      </a>
                    )}
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)] sm:text-sm">
                    {externalReference.summary}
                  </p>
                </div>
              )}
            </div>
          ) : (
            <p className="text-xs text-[var(--text-muted)]">
              No public organization bio has been published yet.
            </p>
          )}

          {/* Sparse placeholder redirect note */}
          {isSparseUnverifiedShell && (
            <div className="border-l-2 border-[var(--accent)] pl-3.5 text-xs leading-relaxed text-[var(--text-secondary)]">
              <p className="font-semibold text-[var(--text-primary)]">
                Looking for {org.fullname}&apos;s active open-source models?
              </p>
              <p className="mt-0.5">
                Public repositories are published under the verified organization namespaces linked below.
              </p>
            </div>
          )}

          {/* Related Organizations */}
          {relatedOrgs.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-[var(--border-subtle)] pt-3.5 text-xs">
              <span className="font-tech text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--text-muted)]">
                Related Namespaces
              </span>
              {relatedOrgs.map((rel) => (
                <Link
                  key={rel.name}
                  href={rel.profilePath}
                  className="inline-flex items-center gap-1.5 font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--accent-text)]"
                >
                  {rel.isVerified && (
                    <ShieldCheck className="h-3 w-3 text-[var(--accent)]" aria-hidden="true" />
                  )}
                  <span>{rel.fullname}</span>
                  <span className="font-tech text-[11px] text-[var(--text-muted)]">
                    ({formatCompact(rel.numModels)})
                  </span>
                </Link>
              ))}
            </div>
          )}
        </div>

        {/* Clean Monospace Telemetry Strip */}
        <dl className="grid grid-cols-2 divide-x divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]/45 sm:grid-cols-3 sm:divide-y-0 lg:grid-cols-6">
          <div className="px-4 py-3">
            <dt className="font-tech text-[10px] uppercase tracking-[0.1em] text-[var(--text-muted)]">
              Models
            </dt>
            <dd className="font-tech mt-0.5 text-base font-semibold tabular-nums text-[var(--text-primary)] sm:text-lg">
              {org.numModels.toLocaleString("en-US")}
            </dd>
          </div>
          <div className="px-4 py-3">
            <dt className="font-tech text-[10px] uppercase tracking-[0.1em] text-[var(--text-muted)]">
              Datasets
            </dt>
            <dd className="font-tech mt-0.5 text-base font-semibold tabular-nums text-[var(--text-primary)] sm:text-lg">
              {org.numDatasets.toLocaleString("en-US")}
            </dd>
          </div>
          <div className="px-4 py-3">
            <dt className="font-tech text-[10px] uppercase tracking-[0.1em] text-[var(--text-muted)]">
              Spaces
            </dt>
            <dd className="font-tech mt-0.5 text-base font-semibold tabular-nums text-[var(--text-primary)] sm:text-lg">
              {org.numSpaces.toLocaleString("en-US")}
            </dd>
          </div>
          <div className="px-4 py-3">
            <dt className="font-tech text-[10px] uppercase tracking-[0.1em] text-[var(--text-muted)]">
              Papers
            </dt>
            <dd className="font-tech mt-0.5 text-base font-semibold tabular-nums text-[var(--text-primary)] sm:text-lg">
              {org.numPapers.toLocaleString("en-US")}
            </dd>
          </div>
          <div className="px-4 py-3">
            <dt className="font-tech text-[10px] uppercase tracking-[0.1em] text-[var(--text-muted)]">
              Followers
            </dt>
            <dd className="font-tech mt-0.5 text-base font-semibold tabular-nums text-[var(--text-primary)] sm:text-lg">
              {formatCompact(org.numFollowers)}
            </dd>
          </div>
          <div className="px-4 py-3">
            <dt className="font-tech text-[10px] uppercase tracking-[0.1em] text-[var(--text-muted)]">
              Members
            </dt>
            <dd className="font-tech mt-0.5 text-base font-semibold tabular-nums text-[var(--text-primary)] sm:text-lg">
              {org.numUsers.toLocaleString("en-US")}
            </dd>
          </div>
        </dl>
      </section>

      {/* Clean Underline Tabs (GitHub / Linear Style — no boxed button clutter) */}
      <div
        role="tablist"
        aria-label="Company profile sections"
        className="flex gap-5 overflow-x-auto border-b border-[var(--border-subtle)] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={`font-tech -mb-px inline-flex min-h-[40px] shrink-0 items-center gap-2 border-b-2 px-0.5 py-2 text-xs font-medium transition-colors ${
                active
                  ? "border-[var(--accent)] text-[var(--text-primary)]"
                  : "border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              }`}
            >
              <span>{tab.label}</span>
              {typeof tab.count === "number" && tab.count > 0 && (
                <span className="text-[11px] tabular-nums text-[var(--text-muted)]">
                  {formatCompact(tab.count)}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* OVERVIEW TAB */}
      {activeTab === "overview" && (
        <div className="space-y-9">
          {/* Open-Source Sister Org Notice & Models when current namespace is 100% license-gated */}
          {allTopModelsGated && (
            <section className="space-y-3">
              <div className="border-l-2 border-[var(--border-hover)] pl-3.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                <p className="font-medium text-[var(--text-primary)]">
                  Models under @{org.name} are open-weight releases that require a one-time license agreement before download.
                </p>
                {sisterOpenOrg && (
                  <p className="mt-1">
                    Looking for ungated open-source models? See{" "}
                    <Link
                      href={sisterOpenOrg.profilePath}
                      className="font-semibold text-[var(--accent-text)] hover:underline"
                    >
                      {sisterOpenOrg.fullname} (@{sisterOpenOrg.name})
                    </Link>{" "}
                    with {sisterOpenOrg.numModels.toLocaleString("en-US")} public models.
                  </p>
                )}
              </div>

              {sisterOpenOrg && sisterOpenModels.length > 0 && (
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <h2 className="text-base font-semibold tracking-tight text-[var(--text-primary)]">
                      Ungated Open-Source Models ({sisterOpenOrg.fullname})
                    </h2>
                    <Link
                      href={sisterOpenOrg.profilePath}
                      className="font-tech text-xs font-medium text-[var(--accent-text)] hover:underline"
                    >
                      Open @{sisterOpenOrg.name} profile →
                    </Link>
                  </div>
                  <div className="overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] divide-y divide-[var(--border-subtle)]">
                    {sisterOpenModels.map((m) => (
                      <ModelListRow key={`sister-${m.repoId}`} model={m} />
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Top Work: Most Downloaded Models */}
          {topModels.length > 0 && (
            <section aria-labelledby="top-work-heading" className="space-y-3">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <h2
                    id="top-work-heading"
                    className="text-lg font-semibold tracking-tight text-[var(--text-primary)]"
                  >
                    {allTopModelsGated
                      ? `Top Releases under @${org.name} (License Approval)`
                      : "Top Work"}
                  </h2>
                  <p className="text-xs text-[var(--text-muted)]">
                    Ranked by 30-day downloads · Click any row to inspect hardware fit
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  {hasOpenModels && hasGatedModels && (
                    <div
                      role="group"
                      aria-label="Filter models by access"
                      className="inline-flex rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 font-tech text-[11px]"
                    >
                      <button
                        type="button"
                        onClick={() => setAccessFilter("open")}
                        className={`rounded-xs px-2.5 py-1 transition-colors ${
                          accessFilter === "open"
                            ? "bg-[var(--bg-card)] font-semibold text-[var(--accent-text)]"
                            : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        Open Access ({openTopModels.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setAccessFilter("all")}
                        className={`rounded-xs px-2.5 py-1 transition-colors ${
                          accessFilter === "all"
                            ? "bg-[var(--bg-card)] font-semibold text-[var(--accent-text)]"
                            : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        All ({topModels.length})
                      </button>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => setActiveTab("models")}
                    className="font-tech text-xs font-medium text-[var(--accent-text)] hover:underline"
                  >
                    View all {visibleTopModels.length} →
                  </button>
                </div>
              </div>

              <div className="overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] divide-y divide-[var(--border-subtle)]">
                {visibleTopModels.slice(0, 8).map((m) => (
                  <ModelListRow key={m.repoId} model={m} />
                ))}
              </div>
            </section>
          )}

          {/* Current Work & Recent Releases */}
          {(visibleRecentModels.length > 0 ||
            recentActivities.length > 0 ||
            blogPosts.length > 0) && (
            <section aria-labelledby="current-work-heading" className="space-y-4">
              <div>
                <h2
                  id="current-work-heading"
                  className="text-lg font-semibold tracking-tight text-[var(--text-primary)]"
                >
                  Current Work &amp; Recent Releases
                </h2>
                <p className="text-xs text-[var(--text-muted)]">
                  Recently updated models, public discussions, and engineering notes
                </p>
              </div>

              {visibleRecentModels.length > 0 && (
                <div className="overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] divide-y divide-[var(--border-subtle)]">
                  {visibleRecentModels.slice(0, 5).map((m) => (
                    <ModelListRow
                      key={`recent-${m.repoId}`}
                      model={m}
                      dateLabel="Active"
                    />
                  ))}
                </div>
              )}

              {(recentActivities.length > 0 || blogPosts.length > 0) && (
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                  {recentActivities.length > 0 && (
                    <div className="space-y-2.5">
                      <p className="font-tech text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                        Recent Public Discussions
                      </p>
                      <ul className="overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] divide-y divide-[var(--border-subtle)] text-xs">
                        {recentActivities.slice(0, 5).map((act, idx) => (
                          <li
                            key={`${act.repoId ?? ""}-${idx}`}
                            className="flex items-start justify-between gap-3 px-4 py-3"
                          >
                            <div className="min-w-0">
                              {act.url ? (
                                <a
                                  href={act.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="font-medium text-[var(--text-primary)] hover:text-[var(--accent-text)] hover:underline"
                                >
                                  {act.title}
                                </a>
                              ) : (
                                <span className="font-medium text-[var(--text-primary)]">
                                  {act.title}
                                </span>
                              )}
                              {act.repoId && (
                                <p className="font-tech mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
                                  {act.repoId}
                                  {act.isPullRequest ? " · PR" : ""}
                                  {act.numComments > 0
                                    ? ` · ${act.numComments} comments`
                                    : ""}
                                </p>
                              )}
                            </div>
                            {act.time && (
                              <span className="font-tech shrink-0 text-[10px] text-[var(--text-muted)]">
                                {formatDateShort(act.time)}
                              </span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {blogPosts.length > 0 && (
                    <div className="space-y-2.5">
                      <p className="font-tech text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--text-muted)]">
                        Published Engineering Posts
                      </p>
                      <ul className="overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] divide-y divide-[var(--border-subtle)] text-xs">
                        {blogPosts.slice(0, 5).map((post) => (
                          <li key={post.url}>
                            <a
                              href={post.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="group flex items-start justify-between gap-3 px-4 py-3 transition-colors hover:bg-[var(--bg-surface)]/70"
                            >
                              <div className="min-w-0">
                                <span className="block font-medium text-[var(--text-primary)] group-hover:text-[var(--accent-text)]">
                                  {post.title}
                                </span>
                                {post.publishedAt && (
                                  <span className="font-tech mt-0.5 block text-[10px] text-[var(--text-muted)]">
                                    {formatDateShort(post.publishedAt)}
                                  </span>
                                )}
                              </div>
                              <ArrowUpRight
                                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]"
                                aria-hidden="true"
                              />
                            </a>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {/* Datasets & Curated Series */}
          {(topDatasets.length > 0 || collections.length > 0) && (
            <section
              aria-labelledby="datasets-collections-heading"
              className="grid grid-cols-1 gap-6 lg:grid-cols-2"
            >
              {topDatasets.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h2
                      id="datasets-collections-heading"
                      className="text-lg font-semibold tracking-tight text-[var(--text-primary)]"
                    >
                      Top Datasets
                    </h2>
                    <button
                      type="button"
                      onClick={() => setActiveTab("datasets")}
                      className="font-tech text-xs font-medium text-[var(--accent-text)] hover:underline"
                    >
                      View all →
                    </button>
                  </div>
                  <div className="overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] divide-y divide-[var(--border-subtle)]">
                    {topDatasets.slice(0, 4).map((ds) => (
                      <a
                        key={ds.id}
                        href={ds.hubUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="group flex items-start justify-between gap-3 px-4 py-3 transition-colors hover:bg-[var(--bg-surface)]/70"
                      >
                        <div className="min-w-0">
                          <span className="block truncate text-sm font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent-text)]">
                            {ds.name}
                          </span>
                          {ds.description && (
                            <p className="mt-0.5 line-clamp-1 text-xs text-[var(--text-secondary)]">
                              {ds.description}
                            </p>
                          )}
                          <p className="font-tech mt-1 text-[11px] tabular-nums text-[var(--text-muted)]">
                            {formatCompact(ds.downloads)} dl · {formatCompact(ds.likes)} likes
                          </p>
                        </div>
                        <ArrowUpRight
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]"
                          aria-hidden="true"
                        />
                      </a>
                    ))}
                  </div>
                </div>
              )}

              {collections.length > 0 && (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <h2 className="text-lg font-semibold tracking-tight text-[var(--text-primary)]">
                      Curated Series &amp; Collections
                    </h2>
                    <button
                      type="button"
                      onClick={() => setActiveTab("research")}
                      className="font-tech text-xs font-medium text-[var(--accent-text)] hover:underline"
                    >
                      View all →
                    </button>
                  </div>
                  <div className="overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] divide-y divide-[var(--border-subtle)]">
                    {collections.slice(0, 4).map((col) => (
                      <a
                        key={col.slug}
                        href={col.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="group flex items-start justify-between gap-3 px-4 py-3 transition-colors hover:bg-[var(--bg-surface)]/70"
                      >
                        <div className="min-w-0">
                          <span className="block truncate text-sm font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent-text)]">
                            {col.title}
                          </span>
                          {col.description && (
                            <p className="mt-0.5 line-clamp-1 text-xs text-[var(--text-secondary)]">
                              {col.description}
                            </p>
                          )}
                          <p className="font-tech mt-1 text-[11px] text-[var(--text-muted)]">
                            {col.itemCount} items
                            {col.lastUpdated
                              ? ` · Updated ${formatDateShort(col.lastUpdated)}`
                              : ""}
                          </p>
                        </div>
                        <ArrowUpRight
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]"
                          aria-hidden="true"
                        />
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}

          {/* Other Resources: Interactive Demos & Indexed Papers */}
          {(topSpaces.length > 0 || papers.length > 0) && (
            <section
              aria-labelledby="other-resources-heading"
              className="grid grid-cols-1 gap-6 lg:grid-cols-2"
            >
              {topSpaces.length > 0 && (
                <div className="space-y-3">
                  <h2
                    id="other-resources-heading"
                    className="text-lg font-semibold tracking-tight text-[var(--text-primary)]"
                  >
                    Interactive Demos &amp; Spaces
                  </h2>
                  <div className="overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] divide-y divide-[var(--border-subtle)]">
                    {topSpaces.slice(0, 5).map((sp) => (
                      <a
                        key={sp.id}
                        href={sp.hubUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="group flex items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-[var(--bg-surface)]/70"
                      >
                        <div className="min-w-0">
                          <span className="block truncate text-sm font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent-text)]">
                            {sp.name}
                          </span>
                          <span className="font-tech text-[11px] text-[var(--text-muted)]">
                            {sp.sdk ? `${sp.sdk} · ` : ""}
                            {formatCompact(sp.likes)} likes
                          </span>
                        </div>
                        <ArrowUpRight
                          className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]"
                          aria-hidden="true"
                        />
                      </a>
                    ))}
                  </div>
                </div>
              )}

              {papers.length > 0 && (
                <div className="space-y-3">
                  <h2 className="text-lg font-semibold tracking-tight text-[var(--text-primary)]">
                    Research Papers
                  </h2>
                  <div className="overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] divide-y divide-[var(--border-subtle)]">
                    {papers.slice(0, 4).map((paper) => (
                      <div key={paper.id} className="px-4 py-3">
                        <p className="text-xs font-semibold leading-snug text-[var(--text-primary)] sm:text-sm">
                          {paper.title}
                        </p>
                        <div className="font-tech mt-1.5 flex flex-wrap items-center gap-3 text-[11px]">
                          <a
                            href={paper.arxivUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[var(--accent-text)] hover:underline"
                          >
                            <span>arXiv:{paper.id}</span>
                            <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                          </a>
                          <a
                            href={paper.hfPaperUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[var(--text-secondary)] hover:underline"
                          >
                            <span>Paper Page</span>
                            <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                          </a>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* MODELS TAB */}
      {activeTab === "models" && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <h2 className="text-lg font-semibold text-[var(--text-primary)]">
              Top Models by 30d Downloads
            </h2>
            {hasOpenModels && hasGatedModels && (
              <div
                role="group"
                aria-label="Filter models by access"
                className="inline-flex rounded-sm border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-0.5 font-tech text-[11px]"
              >
                <button
                  type="button"
                  onClick={() => setAccessFilter("open")}
                  className={`rounded-xs px-2.5 py-1 transition-colors ${
                    accessFilter === "open"
                      ? "bg-[var(--bg-card)] font-semibold text-[var(--accent-text)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  Open Access ({openTopModels.length})
                </button>
                <button
                  type="button"
                  onClick={() => setAccessFilter("all")}
                  className={`rounded-xs px-2.5 py-1 transition-colors ${
                    accessFilter === "all"
                      ? "bg-[var(--bg-card)] font-semibold text-[var(--accent-text)]"
                      : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  }`}
                >
                  All ({topModels.length})
                </button>
              </div>
            )}
          </div>

          {visibleTopModels.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)]">
              No public models published under @{org.name}.
            </p>
          ) : (
            <div className="overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] divide-y divide-[var(--border-subtle)]">
              {visibleTopModels.map((m) => (
                <ModelListRow key={`top-${m.repoId}`} model={m} />
              ))}
            </div>
          )}

          {visibleRecentModels.length > 0 && (
            <div className="space-y-3 pt-2">
              <h2 className="text-lg font-semibold text-[var(--text-primary)]">
                Most Recently Updated Models
              </h2>
              <div className="overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] divide-y divide-[var(--border-subtle)]">
                {visibleRecentModels.map((m) => (
                  <ModelListRow
                    key={`rec-${m.repoId}`}
                    model={m}
                    dateLabel="Active"
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* DATASETS TAB */}
      {activeTab === "datasets" && (
        <div className="space-y-3">
          <h2 className="text-lg font-semibold text-[var(--text-primary)]">
            Published Datasets
          </h2>
          {topDatasets.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)]">
              No public datasets published under @{org.name}.
            </p>
          ) : (
            <div className="overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] divide-y divide-[var(--border-subtle)]">
              {topDatasets.map((ds) => (
                <a
                  key={ds.id}
                  href={ds.hubUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group flex items-start justify-between gap-3 px-4 py-3.5 transition-colors hover:bg-[var(--bg-surface)]/70"
                >
                  <div className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent-text)]">
                      {ds.id}
                    </span>
                    {ds.description && (
                      <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                        {ds.description}
                      </p>
                    )}
                    <p className="font-tech mt-1.5 flex flex-wrap items-center gap-3 text-[11px] tabular-nums text-[var(--text-muted)]">
                      <span>{formatCompact(ds.downloads)} downloads</span>
                      <span>{formatCompact(ds.likes)} likes</span>
                      {ds.lastModified && (
                        <span>Updated {formatDateShort(ds.lastModified)}</span>
                      )}
                    </p>
                  </div>
                  <ArrowUpRight
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]"
                    aria-hidden="true"
                  />
                </a>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SPACES TAB */}
      {activeTab === "spaces" && (
        <div className="space-y-3">
          <h2 className="text-lg font-semibold text-[var(--text-primary)]">
            Interactive Demos &amp; Spaces
          </h2>
          {topSpaces.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)]">
              No public Spaces published under @{org.name}.
            </p>
          ) : (
            <div className="overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] divide-y divide-[var(--border-subtle)]">
              {topSpaces.map((sp) => (
                <a
                  key={sp.id}
                  href={sp.hubUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group flex items-center justify-between gap-3 px-4 py-3.5 transition-colors hover:bg-[var(--bg-surface)]/70"
                >
                  <div className="min-w-0">
                    <span className="block truncate text-sm font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent-text)]">
                      {sp.name}
                    </span>
                    <p className="font-tech mt-1 flex flex-wrap items-center gap-3 text-[11px] text-[var(--text-muted)]">
                      {sp.sdk && <span>SDK: {sp.sdk}</span>}
                      <span>{formatCompact(sp.likes)} likes</span>
                      {sp.lastModified && (
                        <span>Updated {formatDateShort(sp.lastModified)}</span>
                      )}
                    </p>
                  </div>
                  <ArrowUpRight
                    className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]"
                    aria-hidden="true"
                  />
                </a>
              ))}
            </div>
          )}
        </div>
      )}

      {/* RESEARCH & COLLECTIONS TAB */}
      {activeTab === "research" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="space-y-3">
            <h2 className="text-lg font-semibold text-[var(--text-primary)]">
              Curated Series
            </h2>
            {collections.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">
                No public collections listed under @{org.name}.
              </p>
            ) : (
              <div className="overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] divide-y divide-[var(--border-subtle)]">
                {collections.map((col) => (
                  <a
                    key={col.slug}
                    href={col.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group flex items-start justify-between gap-3 px-4 py-3.5 transition-colors hover:bg-[var(--bg-surface)]/70"
                  >
                    <div className="min-w-0">
                      <span className="block text-sm font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent-text)]">
                        {col.title}
                      </span>
                      {col.description && (
                        <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
                          {col.description}
                        </p>
                      )}
                    </div>
                    <ArrowUpRight
                      className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]"
                      aria-hidden="true"
                    />
                  </a>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-3">
            <h2 className="text-lg font-semibold text-[var(--text-primary)]">
              Indexed Papers
            </h2>
            {papers.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">
                No public papers returned for @{org.name}.
              </p>
            ) : (
              <div className="overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] divide-y divide-[var(--border-subtle)]">
                {papers.map((paper) => (
                  <div key={paper.id} className="px-4 py-3.5">
                    <p className="text-sm font-semibold text-[var(--text-primary)]">
                      {paper.title}
                    </p>
                    <div className="font-tech mt-1.5 flex flex-wrap items-center gap-3 text-xs">
                      <a
                        href={paper.arxivUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[var(--accent-text)] hover:underline"
                      >
                        <span>arXiv:{paper.id}</span>
                        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                      </a>
                      <a
                        href={paper.hfPaperUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[var(--text-secondary)] hover:underline"
                      >
                        <span>Paper Page</span>
                        <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ACTIVITY & BLOG TAB */}
      {activeTab === "activity" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="space-y-3">
            <h2 className="text-lg font-semibold text-[var(--text-primary)]">
              Recent Public Discussions &amp; Updates
            </h2>
            {recentActivities.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">
                No recent public organization activity exposed.
              </p>
            ) : (
              <ul className="overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] divide-y divide-[var(--border-subtle)]">
                {recentActivities.map((act, idx) => (
                  <li
                    key={`${act.repoId ?? ""}-${idx}`}
                    className="px-4 py-3.5 text-xs"
                  >
                    <div className="flex items-start justify-between gap-2">
                      {act.url ? (
                        <a
                          href={act.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-semibold text-[var(--text-primary)] hover:text-[var(--accent-text)] hover:underline"
                        >
                          {act.title}
                        </a>
                      ) : (
                        <span className="font-semibold text-[var(--text-primary)]">
                          {act.title}
                        </span>
                      )}
                      {act.time && (
                        <span className="font-tech shrink-0 text-[10px] text-[var(--text-muted)]">
                          {formatDateShort(act.time)}
                        </span>
                      )}
                    </div>
                    {act.repoId && (
                      <p className="font-tech mt-1 text-[11px] text-[var(--text-muted)]">
                        {act.repoId}
                      </p>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="space-y-3">
            <h2 className="text-lg font-semibold text-[var(--text-primary)]">
              Engineering Blog Posts
            </h2>
            {blogPosts.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">
                No public blog posts listed for @{org.name}.
              </p>
            ) : (
              <ul className="overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] divide-y divide-[var(--border-subtle)]">
                {blogPosts.map((post) => (
                  <li key={post.url}>
                    <a
                      href={post.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group flex items-start justify-between gap-3 px-4 py-3.5 transition-colors hover:bg-[var(--bg-surface)]/70"
                    >
                      <div className="min-w-0">
                        <span className="block text-xs font-semibold text-[var(--text-primary)] group-hover:text-[var(--accent-text)] sm:text-sm">
                          {post.title}
                        </span>
                        {post.publishedAt && (
                          <span className="font-tech mt-1 block text-[11px] text-[var(--text-muted)]">
                            Published {formatDateShort(post.publishedAt)}
                          </span>
                        )}
                      </div>
                      <ArrowUpRight
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]"
                        aria-hidden="true"
                      />
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* Quiet Provenance Note */}
      <footer className="border-t border-[var(--border-subtle)] pt-4 text-xs text-[var(--text-muted)]">
        <p className="font-tech text-[10px] font-medium uppercase tracking-[0.1em] text-[var(--text-secondary)]">
          Source Provenance
        </p>
        <ul className="mt-1.5 list-disc space-y-1 pl-4 leading-relaxed">
          <li>
            Repository counts, download figures, models, datasets, Spaces, and collections are retrieved live from public registry endpoints without synthetic metrics.
          </li>
          {apiLimitations.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      </footer>
    </div>
  );
}
