import { SubpageNav } from "./SubpageNav";

function ShimmerBar({ className }: { readonly className: string }) {
  return (
    <div
      aria-hidden="true"
      className={`mxr-shimmer rounded-xs ${className}`}
    />
  );
}

function LoadingHeaderBadge({ label }: { readonly label: string }) {
  return (
    <div className="inline-flex items-center gap-2 font-tech text-[11px] uppercase tracking-[0.12em] text-[var(--accent-text)]">
      <span
        aria-hidden="true"
        className="mxr-breathe h-2 w-2 rounded-full bg-[var(--accent)]"
      />
      <span>{label}</span>
    </div>
  );
}

/**
 * In-page skeleton shown below the Advisor specification form while matching models.
 */
export function AdvisorResultsSkeleton() {
  return (
    <section
      aria-label="Matching compatible models"
      aria-busy="true"
      className="mxr-fade-in space-y-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-y border-[var(--border-subtle)] py-3">
        <LoadingHeaderBadge label="Evaluating compatible candidates" />
        <div className="flex items-center gap-2">
          <ShimmerBar className="h-7 w-28 rounded-sm" />
          <ShimmerBar className="h-7 w-28 rounded-sm" />
        </div>
      </div>

      {/* Unified 3-Card Candidate Deck + Attached Live Inspector Skeleton */}
      <div className="overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)]">
        {/* 3-Card Deck */}
        <div className="grid grid-cols-1 gap-px border-b border-[var(--border-subtle)] bg-[var(--border-subtle)] md:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="space-y-3 bg-[var(--bg-card)] p-4 sm:p-5">
              <div className="flex items-center justify-between">
                <ShimmerBar className="h-5 w-24" />
                <ShimmerBar className="h-4 w-12" />
              </div>
              <div className="space-y-1.5">
                <ShimmerBar className="h-5 w-44" />
                <ShimmerBar className="h-3.5 w-28" />
              </div>
              <div className="space-y-1.5 pt-1">
                <div className="flex justify-between">
                  <ShimmerBar className="h-3.5 w-24" />
                  <ShimmerBar className="h-3.5 w-16" />
                </div>
                <ShimmerBar className="h-2.5 w-full rounded-sm" />
              </div>
              <div className="grid grid-cols-2 gap-2 border-t border-[var(--border-subtle)] pt-3">
                <ShimmerBar className="h-7 w-full" />
                <ShimmerBar className="h-7 w-full" />
              </div>
            </div>
          ))}
        </div>

        {/* Attached Deep-Dive Inspector */}
        <div className="divide-y divide-[var(--border-subtle)]">
          <div className="flex flex-wrap items-start justify-between gap-4 p-5 sm:p-6">
            <div className="space-y-2">
              <ShimmerBar className="h-3.5 w-40" />
              <ShimmerBar className="h-7 w-64" />
              <ShimmerBar className="h-4 w-96 max-w-full" />
            </div>
            <div className="flex gap-2">
              <ShimmerBar className="h-9 w-32 rounded-sm" />
              <ShimmerBar className="h-9 w-24 rounded-sm" />
            </div>
          </div>

          <div className="bg-[var(--bg-surface)]/45 p-5 sm:p-6 space-y-3">
            <div className="flex items-center justify-between">
              <ShimmerBar className="h-3 w-36" />
              <ShimmerBar className="h-3 w-48" />
            </div>
            <ShimmerBar className="h-5 w-full rounded-sm" />
          </div>

          <div className="grid grid-cols-1 gap-px bg-[var(--border-subtle)] md:grid-cols-2">
            <div className="space-y-2.5 bg-[var(--bg-card)] p-5 sm:p-6">
              <ShimmerBar className="h-3 w-36" />
              <ShimmerBar className="h-3.5 w-full" />
              <ShimmerBar className="h-3.5 w-5/6" />
            </div>
            <div className="space-y-2.5 bg-[var(--bg-card)] p-5 sm:p-6">
              <ShimmerBar className="h-3 w-40" />
              <ShimmerBar className="h-3.5 w-full" />
              <ShimmerBar className="h-3.5 w-4/5" />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/**
 * Full-route skeleton for `/advisor`.
 */
export function AdvisorPageSkeleton() {
  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SubpageNav />
      <main
        aria-busy="true"
        aria-label="Loading Model Advisor"
        className="mx-auto max-w-6xl space-y-8 px-4 py-8 sm:px-6 sm:py-10"
      >
        <div className="space-y-3">
          <LoadingHeaderBadge label="Loading Model Advisor" />
          <ShimmerBar className="h-9 w-72 max-w-full sm:w-96" />
          <ShimmerBar className="h-4 w-full max-w-xl" />
        </div>

        {/* Spec Sheet Form Skeleton */}
        <div className="overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)]">
          <div className="flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-surface)] px-5 py-3 sm:px-6">
            <ShimmerBar className="h-3.5 w-48" />
            <ShimmerBar className="h-3.5 w-32" />
          </div>
          <div className="divide-y divide-[var(--border-subtle)]">
            <div className="grid grid-cols-2 gap-3 p-5 sm:grid-cols-5 sm:p-6">
              {Array.from({ length: 5 }).map((_, i) => (
                <ShimmerBar key={i} className="h-16 w-full rounded-sm" />
              ))}
            </div>
            <div className="grid grid-cols-1 gap-4 p-5 sm:p-6 lg:grid-cols-12">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:col-span-7">
                {Array.from({ length: 4 }).map((_, i) => (
                  <ShimmerBar key={i} className="h-20 w-full rounded-sm" />
                ))}
              </div>
              <div className="grid grid-cols-2 gap-3 lg:col-span-5">
                <ShimmerBar className="h-16 w-full rounded-sm" />
                <ShimmerBar className="h-16 w-full rounded-sm" />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-4 p-5 sm:p-6 md:grid-cols-3">
              {Array.from({ length: 3 }).map((_, i) => (
                <ShimmerBar key={i} className="h-14 w-full rounded-sm" />
              ))}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

/**
 * Full-route skeleton for `/models/[...slug]` (Model X-Ray Report).
 */
export function ModelReportSkeleton() {
  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SubpageNav />
      <main
        aria-busy="true"
        aria-label="Loading Model X-Ray Report"
        className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6 sm:py-10"
      >
        {/* Top Hero Card Skeleton */}
        <div className="overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)]">
          <div className="space-y-4 p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <LoadingHeaderBadge label="Loading Model X-Ray" />
              <div className="flex gap-2">
                <ShimmerBar className="h-8 w-28 rounded-sm" />
                <ShimmerBar className="h-8 w-28 rounded-sm" />
              </div>
            </div>
            <ShimmerBar className="h-10 w-80 max-w-full sm:w-[28rem]" />
            <div className="flex flex-wrap gap-2">
              <ShimmerBar className="h-6 w-32 rounded-xs" />
              <ShimmerBar className="h-6 w-24 rounded-xs" />
              <ShimmerBar className="h-6 w-28 rounded-xs" />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-px border-t border-[var(--border-subtle)] bg-[var(--border-subtle)] sm:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="space-y-2 bg-[var(--bg-card)] p-4">
                <ShimmerBar className="h-3 w-20" />
                <ShimmerBar className="h-5 w-28" />
              </div>
            ))}
          </div>
        </div>

        {/* Hardware Compatibility Workbench Skeleton */}
        <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] p-6 space-y-4">
          <div className="flex items-center justify-between">
            <ShimmerBar className="h-5 w-56" />
            <ShimmerBar className="h-7 w-32 rounded-sm" />
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <ShimmerBar key={i} className="h-24 w-full rounded-sm" />
            ))}
          </div>
        </div>

        {/* Lower Section Cards Skeleton */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <ShimmerBar className="h-52 w-full rounded-md" />
          <ShimmerBar className="h-52 w-full rounded-md" />
        </div>
      </main>
    </div>
  );
}

/**
 * Full-route skeleton for `/` and `/models` (Model Selection / Discovery).
 */
export function ModelDirectorySkeleton() {
  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SubpageNav />
      <main
        aria-busy="true"
        aria-label="Loading Model Selection"
        className="mx-auto max-w-6xl space-y-8 px-4 py-8 sm:px-6 sm:py-10"
      >
        <div className="space-y-4">
          <LoadingHeaderBadge label="Loading Model Directory" />
          <ShimmerBar className="h-10 w-80 max-w-full sm:w-[30rem]" />
          <ShimmerBar className="h-12 w-full max-w-2xl rounded-sm" />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="space-y-3 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5"
            >
              <div className="flex items-center justify-between">
                <ShimmerBar className="h-4 w-24" />
                <ShimmerBar className="h-5 w-16" />
              </div>
              <ShimmerBar className="h-6 w-48" />
              <ShimmerBar className="h-3.5 w-full" />
              <div className="flex gap-2 pt-2">
                <ShimmerBar className="h-5 w-16" />
                <ShimmerBar className="h-5 w-20" />
              </div>
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}

/**
 * Full-route skeleton for `/compare`.
 */
export function ComparePageSkeleton() {
  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SubpageNav />
      <main
        aria-busy="true"
        aria-label="Loading Side-by-Side Comparison"
        className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6 sm:py-10"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-2">
            <LoadingHeaderBadge label="Loading Comparison Matrix" />
            <ShimmerBar className="h-8 w-64" />
          </div>
          <div className="flex gap-2">
            <ShimmerBar className="h-9 w-32 rounded-sm" />
            <ShimmerBar className="h-9 w-28 rounded-sm" />
          </div>
        </div>

        <div className="overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)]">
          <div className="grid grid-cols-3 gap-px bg-[var(--border-subtle)]">
            {Array.from({ length: 12 }).map((_, i) => (
              <div key={i} className="bg-[var(--bg-card)] p-4">
                <ShimmerBar className="h-4 w-3/4" />
              </div>
            ))}
          </div>
        </div>
      </main>
    </div>
  );
}

/**
 * Full-route skeleton for `/companies`.
 */
export function CompaniesDirectorySkeleton() {
  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SubpageNav />
      <main
        aria-busy="true"
        aria-label="Loading Company Profiles Directory"
        className="mx-auto max-w-6xl space-y-8 px-4 py-8 sm:px-6 sm:py-10"
      >
        <div className="space-y-3 border-b border-[var(--border-subtle)] pb-6">
          <LoadingHeaderBadge label="Loading Company Profiles" />
          <ShimmerBar className="h-10 w-80 max-w-full sm:w-[28rem]" />
          <ShimmerBar className="h-4 w-full max-w-2xl" />
          <ShimmerBar className="mt-4 h-12 w-full max-w-2xl rounded-sm" />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="space-y-3 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5"
            >
              <div className="flex items-center gap-3">
                <ShimmerBar className="h-11 w-11 shrink-0 rounded-md" />
                <div className="min-w-0 flex-1 space-y-2">
                  <ShimmerBar className="h-4 w-36" />
                  <ShimmerBar className="h-3 w-24" />
                </div>
              </div>
              <ShimmerBar className="h-3.5 w-full" />
              <ShimmerBar className="h-3.5 w-4/5" />
              <div className="flex gap-2 pt-2">
                <ShimmerBar className="h-5 w-20" />
                <ShimmerBar className="h-5 w-20" />
                <ShimmerBar className="h-5 w-20" />
              </div>
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}

/**
 * Full-route skeleton for `/companies/[org]`.
 */
export function CompanyProfileSkeleton() {
  return (
    <div className="min-h-screen bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SubpageNav />
      <main
        aria-busy="true"
        aria-label="Loading Organization Profile"
        className="mx-auto max-w-6xl space-y-8 px-4 py-8 sm:px-6 sm:py-10"
      >
        <div className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5 sm:p-7">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-4">
              <ShimmerBar className="h-14 w-14 shrink-0 rounded-md sm:h-16 sm:w-16" />
              <div className="space-y-2.5">
                <LoadingHeaderBadge label="Fetching Organization Data" />
                <ShimmerBar className="h-8 w-56 max-w-full sm:w-72" />
                <ShimmerBar className="h-4 w-64 max-w-full sm:w-96" />
              </div>
            </div>
            <div className="flex gap-2">
              <ShimmerBar className="h-9 w-28 rounded-sm" />
              <ShimmerBar className="h-9 w-36 rounded-sm" />
            </div>
          </div>
          <div className="mt-6 grid grid-cols-2 gap-3 border-t border-[var(--border-subtle)] pt-5 sm:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="space-y-2">
                <ShimmerBar className="h-3 w-20" />
                <ShimmerBar className="h-6 w-16" />
              </div>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {Array.from({ length: 4 }).map((_, i) => (
            <div
              key={i}
              className="space-y-3 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-card)] p-5"
            >
              <ShimmerBar className="h-4 w-32" />
              <ShimmerBar className="h-3.5 w-full" />
              <ShimmerBar className="h-3.5 w-5/6" />
              <ShimmerBar className="h-3.5 w-2/3" />
            </div>
          ))}
        </div>
      </main>
    </div>
  );
}
