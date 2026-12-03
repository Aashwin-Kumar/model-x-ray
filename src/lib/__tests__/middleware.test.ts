import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "../../middleware";

describe("URL-swap middleware route reservations", () => {
  it("allows /companies and /companies/<org> through without redirecting to /models", () => {
    for (const path of [
      "/companies",
      "/companies/facebook",
      "/companies/meta-llama",
      "/companies/nvidia",
      "/models/meta-llama/Llama-3.1-8B-Instruct",
    ]) {
      const req = new NextRequest(`http://localhost:3000${path}`);
      const res = middleware(req);
      expect(res.headers.get("location")).toBeNull();
      expect(res.status).toBe(200);
    }
  });

  it("redirects huggingface-style <owner>/<repo> paths to /models/<owner>/<repo>", () => {
    const req = new NextRequest(
      "http://localhost:3000/meta-llama/Llama-3.1-8B-Instruct?tab=fit"
    );
    const res = middleware(req);
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toBe(
      "http://localhost:3000/models/meta-llama/Llama-3.1-8B-Instruct?tab=fit"
    );
  });
});
