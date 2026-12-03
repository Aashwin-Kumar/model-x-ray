import type { MetadataRoute } from "next";
import { fetchDiscoveryFeed } from "@/lib/analyzer/discovery-engine";
import { EDITORIAL_GUIDES } from "@/lib/seo/guides-data";
import {
  absoluteUrl,
  CURATED_INDEXABLE_MODELS,
  getModelPagePath,
} from "@/lib/seo/site-config";

export const revalidate = 3600;

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const now = new Date();

  const staticEntries: MetadataRoute.Sitemap = [
    {
      url: absoluteUrl("/"),
      lastModified: now,
      changeFrequency: "daily",
      priority: 1.0,
    },
    {
      url: absoluteUrl("/advisor"),
      lastModified: now,
      changeFrequency: "weekly",
      priority: 0.9,
    },
    {
      url: absoluteUrl("/companies"),
      lastModified: now,
      changeFrequency: "daily",
      priority: 0.9,
    },
    {
      url: absoluteUrl("/models"),
      lastModified: now,
      changeFrequency: "daily",
      priority: 0.9,
    },
    {
      url: absoluteUrl("/guides"),
      lastModified: now,
      changeFrequency: "weekly",
      priority: 0.9,
    },
    {
      url: absoluteUrl("/privacy"),
      lastModified: now,
      changeFrequency: "yearly",
      priority: 0.4,
    },
  ];

  const guideEntries: MetadataRoute.Sitemap = EDITORIAL_GUIDES.map((guide) => ({
    url: absoluteUrl(`/guides/${guide.slug}`),
    lastModified: new Date(guide.updatedAt),
    changeFrequency: "monthly",
    priority: 0.8,
  }));

  const modelRepoIds = new Set<string>(
    CURATED_INDEXABLE_MODELS.map((m) => m.repoId)
  );

  try {
    const feed = await fetchDiscoveryFeed();
    for (const collection of feed.collections) {
      for (const item of collection.items) {
        if (item.repoId) {
          modelRepoIds.add(item.repoId);
        }
      }
    }
  } catch {
    // Fall back to curated models if Hugging Face Hub is temporarily unreachable
  }

  const modelEntries: MetadataRoute.Sitemap = Array.from(modelRepoIds).map(
    (repoId) => ({
      url: absoluteUrl(getModelPagePath(repoId)),
      lastModified: now,
      changeFrequency: "weekly",
      priority: 0.8,
    })
  );

  return [...staticEntries, ...guideEntries, ...modelEntries];
}
