import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchCompanyProfile,
  normalizeOrgAvatar,
  searchHuggingFaceCompanies,
} from "../company-profile";

describe("Hugging Face Company Profiles", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("normalizes relative and absolute organization avatars cleanly without inventing URLs", () => {
    expect(normalizeOrgAvatar("https://cdn-avatars.huggingface.co/a.png")).toBe(
      "https://cdn-avatars.huggingface.co/a.png"
    );
    expect(normalizeOrgAvatar("/avatars/org.svg")).toBe(
      "https://huggingface.co/avatars/org.svg"
    );
    expect(normalizeOrgAvatar(null)).toBeNull();
  });

  it("ranks verified active organizations above unverified placeholder shells when searching 'meta'", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input) => {
        const url = String(input);
        if (url.includes("/api/quicksearch?q=meta")) {
          return new Response(
            JSON.stringify({
              orgs: [
                { name: "meta", fullname: "Meta" },
                { name: "meta-llama", fullname: "Meta Llama" },
                { name: "facebook", fullname: "AI at Meta" },
              ],
            }),
            { status: 200 }
          );
        }
        if (url.includes("/api/organizations/meta/overview")) {
          return new Response(
            JSON.stringify({
              name: "meta",
              fullname: "Meta",
              isVerified: false,
              numModels: 0,
              numDatasets: 0,
              numSpaces: 0,
              numPapers: 29,
              numFollowers: 106,
            }),
            { status: 200 }
          );
        }
        if (url.includes("/api/organizations/meta-llama/overview")) {
          return new Response(
            JSON.stringify({
              name: "meta-llama",
              fullname: "Meta Llama",
              isVerified: true,
              plan: "enterprise",
              numModels: 70,
              numDatasets: 11,
              numSpaces: 1,
              numPapers: 5,
              numFollowers: 90024,
            }),
            { status: 200 }
          );
        }
        if (url.includes("/api/organizations/facebook/overview")) {
          return new Response(
            JSON.stringify({
              name: "facebook",
              fullname: "AI at Meta",
              isVerified: true,
              plan: "enterprise",
              numModels: 2359,
              numDatasets: 130,
              numSpaces: 56,
              numPapers: 75,
              numFollowers: 16868,
            }),
            { status: 200 }
          );
        }
        return new Response("Not Found", { status: 404 });
      });

    const hits = await searchHuggingFaceCompanies("meta");
    expect(hits.map((h) => h.name)).toEqual([
      "facebook",
      "meta-llama",
      "meta",
    ]);
    expect(hits[0]?.isVerified).toBe(true);
    expect(hits[0]?.profilePath).toBe("/companies/facebook");
    expect(fetchSpy).toHaveBeenCalled();
  });

  it("retrieves full verified HF portfolio + clearly separated Wikipedia/Wikidata external reference and documents API limitations", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/organizations/facebook/overview")) {
        return new Response(
          JSON.stringify({
            name: "facebook",
            fullname: "AI at Meta",
            isVerified: true,
            plan: "enterprise",
            numUsers: 365,
            numModels: 2359,
            numDatasets: 130,
            numSpaces: 56,
            numPapers: 75,
            numFollowers: 16868,
          }),
          { status: 200 }
        );
      }
      if (url.includes("/api/models?author=facebook&sort=downloads")) {
        return new Response(
          JSON.stringify([
            {
              id: "facebook/sam2-hiera-large",
              pipeline_tag: "image-segmentation",
              downloads: 420_000,
              likes: 1500,
              lastModified: "2026-02-10T00:00:00.000Z",
              gated: false,
            },
          ]),
          { status: 200 }
        );
      }
      if (url.includes("/api/models?author=facebook&sort=lastModified")) {
        return new Response(
          JSON.stringify([
            {
              id: "facebook/vjepa2-vitg",
              pipeline_tag: "video-text-to-text",
              downloads: 18_000,
              likes: 340,
              lastModified: "2026-03-01T00:00:00.000Z",
            },
          ]),
          { status: 200 }
        );
      }
      if (url.includes("/api/datasets?author=facebook")) {
        return new Response(
          JSON.stringify([
            {
              id: "facebook/seamless-interaction",
              description: "Multimodal interaction dataset",
              downloads: 25_000,
              likes: 219,
            },
          ]),
          { status: 200 }
        );
      }
      if (url.includes("/api/spaces?author=facebook")) {
        return new Response(
          JSON.stringify([
            { id: "facebook/MusicGen", sdk: "gradio", likes: 980 },
          ]),
          { status: 200 }
        );
      }
      if (url.includes("/api/collections?owner=facebook")) {
        return new Response(
          JSON.stringify([
            {
              slug: "facebook/dinov3-123",
              title: "DINOv3",
              description: "Foundation vision models",
              items: [{}, {}],
            },
          ]),
          { status: 200 }
        );
      }
      if (url.includes("/api/quicksearch")) {
        return new Response(
          JSON.stringify({
            orgs: [
              { name: "facebook", fullname: "AI at Meta" },
              { name: "meta-llama", fullname: "Meta Llama" },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes("/api/organizations/meta-llama/overview")) {
        return new Response(
          JSON.stringify({
            name: "meta-llama",
            fullname: "Meta Llama",
            isVerified: true,
            numModels: 70,
          }),
          { status: 200 }
        );
      }
      if (url === "https://huggingface.co/facebook") {
        return new Response("<html></html>", { status: 200 });
      }
      if (url.includes("en.wikipedia.org/w/api.php")) {
        return new Response(
          JSON.stringify({ query: { search: [{ title: "Meta AI" }] } }),
          { status: 200 }
        );
      }
      if (url.includes("en.wikipedia.org/api/rest_v1/page/summary/Meta_AI")) {
        return new Response(
          JSON.stringify({
            title: "Meta AI",
            description: "Artificial intelligence division of Meta Platforms",
            extract: "Meta AI is an artificial intelligence research lab.",
            wikibase_item: "Q23663042",
            content_urls: {
              desktop: { page: "https://en.wikipedia.org/wiki/Meta_AI" },
            },
          }),
          { status: 200 }
        );
      }
      if (url.includes("wikidata.org/w/api.php")) {
        return new Response(
          JSON.stringify({
            entities: {
              Q23663042: {
                claims: {
                  P856: [{ mainsnak: { datavalue: { value: "https://ai.meta.com/" } } }],
                },
              },
            },
          }),
          { status: 200 }
        );
      }
      return new Response("Not Found", { status: 404 });
    });

    const profile = await fetchCompanyProfile("facebook");
    expect(profile).not.toBeNull();
    expect(profile!.org.fullname).toBe("AI at Meta");
    expect(profile!.org.details).toBeNull(); // HF omitted bio -> stayed null, never fabricated!
    expect(profile!.org.isVerified).toBe(true);
    expect(profile!.topModels[0]?.repoId).toBe("facebook/sam2-hiera-large");
    expect(profile!.topModels[0]?.inspectPath).toBe(
      "/models/facebook/sam2-hiera-large"
    );
    expect(profile!.recentModels[0]?.repoId).toBe("facebook/vjepa2-vitg");
    expect(profile!.topDatasets[0]?.id).toBe("facebook/seamless-interaction");
    expect(profile!.topSpaces[0]?.id).toBe("facebook/MusicGen");
    expect(profile!.collections[0]?.itemCount).toBe(2);
    expect(profile!.relatedOrgs.map((r) => r.name)).toContain("meta-llama");
    expect(profile!.externalReference?.sourceName).toBe("Wikipedia & Wikidata");
    expect(profile!.externalReference?.officialWebsiteUrl).toBe(
      "https://ai.meta.com/"
    );
    expect(
      profile!.apiLimitations.some((note) =>
        note.includes("No public organization bio")
      )
    ).toBe(true);
  });

  it("surfaces ungated sister-organization open-source models when the primary namespace is 100% license-gated", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/api/organizations/meta-llama/overview")) {
        return new Response(
          JSON.stringify({
            name: "meta-llama",
            fullname: "Meta Llama",
            isVerified: true,
            numModels: 70,
          }),
          { status: 200 }
        );
      }
      if (url.includes("/api/organizations/facebook/overview")) {
        return new Response(
          JSON.stringify({
            name: "facebook",
            fullname: "AI at Meta",
            isVerified: true,
            numModels: 2359,
          }),
          { status: 200 }
        );
      }
      if (url.includes("/api/models?author=meta-llama")) {
        return new Response(
          JSON.stringify([
            {
              id: "meta-llama/Llama-3.1-8B-Instruct",
              pipeline_tag: "text-generation",
              downloads: 3_700_000,
              likes: 8200,
              gated: "manual",
            },
          ]),
          { status: 200 }
        );
      }
      if (url.includes("/api/models?author=facebook")) {
        return new Response(
          JSON.stringify([
            {
              id: "facebook/contriever",
              pipeline_tag: "feature-extraction",
              downloads: 8_200_000,
              likes: 410,
              gated: false,
            },
          ]),
          { status: 200 }
        );
      }
      if (url.includes("/api/quicksearch")) {
        return new Response(
          JSON.stringify({
            orgs: [{ name: "facebook", fullname: "AI at Meta" }],
          }),
          { status: 200 }
        );
      }
      return new Response("[]", { status: 200 });
    });

    const llamaProfile = await fetchCompanyProfile("meta-llama");
    expect(llamaProfile).not.toBeNull();
    expect(llamaProfile!.topModels.every((m) => m.gated)).toBe(true);
    expect(llamaProfile!.sisterOpenOrg?.name).toBe("facebook");
    expect(llamaProfile!.sisterOpenModels[0]?.repoId).toBe("facebook/contriever");
    expect(llamaProfile!.sisterOpenModels[0]?.gated).toBe(false);
  });

  it("returns null cleanly for nonexistent organizations", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response("Not Found", { status: 404 })
    );
    const missing = await fetchCompanyProfile("definitely-not-a-real-org-99999");
    expect(missing).toBeNull();
  });
});
