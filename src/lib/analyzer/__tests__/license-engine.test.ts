import { describe, expect, it } from "vitest";
import { analyzeLicense, analyzeLicenseFromId } from "../license-engine";

describe("license-engine", () => {
  it("maps permissive licenses (Apache 2.0, MIT) to allowed/green", () => {
    const apache = analyzeLicenseFromId("apache-2.0");
    expect(apache.status).toBe("allowed");
    expect(apache.commercialUseAllowed).toBe(true);

    const mit = analyzeLicenseFromId("MIT");
    expect(mit.status).toBe("allowed");
    expect(mit.commercialUseAllowed).toBe(true);
  });

  it("maps Llama and Gemma community licenses to conditional/amber", () => {
    const llama = analyzeLicenseFromId("llama3.1");
    expect(llama.status).toBe("conditional");
    expect(llama.commercialUseAllowed).toBe(true);

    const gemma = analyzeLicenseFromId("gemma");
    expect(gemma.status).toBe("conditional");
    expect(gemma.commercialUseAllowed).toBe(true);
  });

  it("maps cc-by-nc-* licenses to restricted/red", () => {
    const nc = analyzeLicenseFromId("cc-by-nc-4.0");
    expect(nc.status).toBe("restricted");
    expect(nc.commercialUseAllowed).toBe(false);

    const ncVariant = analyzeLicenseFromId("cc-by-nc-3.0");
    expect(ncVariant.status).toBe("restricted");
    expect(ncVariant.commercialUseAllowed).toBe(false);
  });

  it("flags missing licenses as unknown with legal warning", () => {
    const missing = analyzeLicense({ id: "org/no-license-model" });
    expect(missing.status).toBe("unknown");
    expect(missing.commercialUseAllowed).toBeNull();
    expect(missing.badgeText).toContain("Missing");
  });

  it("falls back to license:* tags when cardData.license is absent", () => {
    const fromTag = analyzeLicense({
      id: "org/tagged-model",
      tags: ["transformers", "license:mit"],
    });
    expect(fromTag.rawLicense).toBe("mit");
    expect(fromTag.status).toBe("allowed");
  });
});
