import type { Metadata } from "next";
import { CompareClient } from "@/components/CompareClient";
import { SiteFooter } from "@/components/SiteFooter";
import { SubpageNav } from "@/components/SubpageNav";

export const metadata: Metadata = {
  title: "Compare Models Side by Side | MODELXRAY",
  description:
    "Compare open-source Hugging Face AI models side by side across memory requirements, context length, license posture, publisher region, and exact hardware compatibility.",
  robots: { index: false, follow: true },
};

export default function ComparePage() {
  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <SubpageNav />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-20 pt-2 sm:px-6">
        <CompareClient />
      </main>
      <SiteFooter />
    </div>
  );
}
