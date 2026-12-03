import Link from "next/link";
import { CURATED_INDEXABLE_MODELS, getModelPagePath } from "@/lib/seo/site-config";

export function SiteFooter() {
  return (
    <footer className="border-t border-[var(--border-subtle)] bg-[var(--bg-canvas)]">
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-10">
        <div className="grid grid-cols-1 gap-8 sm:grid-cols-2 lg:grid-cols-3">
          <div className="space-y-2">
            <p className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]">
              MODELXRAY
            </p>
            <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
              Independent hardware compatibility, license clarity, and
              architectural analysis for open-weight AI models.
            </p>
          </div>

          <nav aria-label="Explore" className="space-y-2">
            <p className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]">
              Explore
            </p>
            <ul className="space-y-1.5 text-xs text-[var(--text-secondary)]">
              <li>
                <Link
                  href="/"
                  className="transition-colors hover:text-[var(--accent-text)]"
                >
                  Model Analyzer
                </Link>
              </li>
              <li>
                <Link
                  href="/advisor"
                  className="transition-colors hover:text-[var(--accent-text)]"
                >
                  ModelXray Advisor
                </Link>
              </li>
              <li>
                <Link
                  href="/companies"
                  className="transition-colors hover:text-[var(--accent-text)]"
                >
                  AI Company Profiles
                </Link>
              </li>
              <li>
                <Link
                  href="/models"
                  className="transition-colors hover:text-[var(--accent-text)]"
                >
                  Open-Source Model Directory
                </Link>
              </li>
              <li>
                <Link
                  href="/guides"
                  className="transition-colors hover:text-[var(--accent-text)]"
                >
                  Developer Guides &amp; Benchmarks
                </Link>
              </li>
              <li>
                <Link
                  href="/privacy"
                  className="transition-colors hover:text-[var(--accent-text)]"
                >
                  Privacy Policy
                </Link>
              </li>
            </ul>
          </nav>

          <nav aria-label="Popular model analyses" className="space-y-2">
            <p className="text-xs font-bold uppercase tracking-wider text-[var(--text-primary)]">
              Popular Model Reports
            </p>
            <ul className="grid grid-cols-1 gap-1.5 text-xs text-[var(--text-secondary)] sm:grid-cols-2">
              {CURATED_INDEXABLE_MODELS.slice(0, 6).map((item) => (
                <li key={item.repoId}>
                  <Link
                    href={getModelPagePath(item.repoId)}
                    className="truncate transition-colors hover:text-[var(--accent-text)]"
                  >
                    {item.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>

        <div className="mt-8 flex flex-col justify-between gap-2 border-t border-[var(--border-subtle)] pt-6 text-[11px] text-[var(--text-muted)] sm:flex-row sm:items-center">
          <p>
            Model specifications and licenses remain the property of their
            respective publishers.
          </p>
          <p>Built for developers, ML engineers, and researchers.</p>
        </div>
      </div>
    </footer>
  );
}
