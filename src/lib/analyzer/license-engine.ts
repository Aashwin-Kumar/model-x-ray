import type { HfModelApiResponse, LicenseAnalysis, LicenseStatus } from "./types";

interface LicenseRule {
  readonly displayName: string;
  readonly status: LicenseStatus;
  readonly badgeText: string;
  readonly commercialUseAllowed: boolean | null;
  readonly summary: string;
  readonly requirements: readonly string[];
}

/**
 * O(1) lookup table for canonical SPDX and Hugging Face license identifiers.
 */
const LICENSE_MAP = new Map<string, LicenseRule>([
  [
    "apache-2.0",
    {
      displayName: "Apache License 2.0",
      status: "allowed",
      badgeText: "Commercial Friendly",
      commercialUseAllowed: true,
      summary:
        "Permissive open-source license allowing free commercial use, modification, and distribution with an explicit patent grant.",
      requirements: [
        "Include original copyright notice and Apache 2.0 license text",
        "State significant changes made to the files",
      ],
    },
  ],
  [
    "mit",
    {
      displayName: "MIT License",
      status: "allowed",
      badgeText: "Commercial Friendly",
      commercialUseAllowed: true,
      summary:
        "One of the most permissive open-source licenses. You can freely use, modify, and ship this model in commercial products.",
      requirements: ["Preserve the original copyright and MIT license notice"],
    },
  ],
  [
    "bsd-3-clause",
    {
      displayName: "BSD 3-Clause License",
      status: "allowed",
      badgeText: "Commercial Friendly",
      commercialUseAllowed: true,
      summary:
        "Permissive open-source license permitting commercial deployment with minimal attribution rules.",
      requirements: [
        "Include copyright notice and BSD 3-Clause text",
        "Do not use the author's name to endorse derived products without permission",
      ],
    },
  ],
  [
    "bsd-2-clause",
    {
      displayName: "BSD 2-Clause License",
      status: "allowed",
      badgeText: "Commercial Friendly",
      commercialUseAllowed: true,
      summary:
        "Permissive open-source license allowing commercial use, fine-tuning, and closed-source redistribution.",
      requirements: ["Retain the original copyright and license notice"],
    },
  ],
  [
    "isc",
    {
      displayName: "ISC License",
      status: "allowed",
      badgeText: "Commercial Friendly",
      commercialUseAllowed: true,
      summary:
        "Functionally equivalent to MIT; allows unrestricted commercial and private use.",
      requirements: ["Include copyright notice and permission text"],
    },
  ],
  [
    "cc-by-4.0",
    {
      displayName: "Creative Commons Attribution 4.0 (CC BY 4.0)",
      status: "allowed",
      badgeText: "Commercial Friendly",
      commercialUseAllowed: true,
      summary:
        "Allows commercial use, redistribution, and adaptation as long as proper credit is given to the creators.",
      requirements: ["Give appropriate credit and link to the CC BY 4.0 license"],
    },
  ],
  [
    "unlicense",
    {
      displayName: "The Unlicense (Public Domain)",
      status: "allowed",
      badgeText: "Commercial Friendly",
      commercialUseAllowed: true,
      summary:
        "Dedicated to the public domain with no restrictions on commercial or private use.",
      requirements: ["No attribution required"],
    },
  ],
  [
    "llama3",
    {
      displayName: "Meta Llama 3 Community License",
      status: "conditional",
      badgeText: "Commercial w/ Conditions",
      commercialUseAllowed: true,
      summary:
        "Commercial use is allowed for most organizations, subject to Meta's Acceptable Use Policy and a 700M monthly active user (MAU) threshold.",
      requirements: [
        "Display 'Built with Llama' attribution where applicable",
        "Include 'Llama' at the beginning of derivative model names",
        "Products exceeding 700M MAU must request a separate license from Meta",
      ],
    },
  ],
  [
    "llama3.1",
    {
      displayName: "Meta Llama 3.1 Community License",
      status: "conditional",
      badgeText: "Commercial w/ Conditions",
      commercialUseAllowed: true,
      summary:
        "Permits commercial deployment and synthetic data generation for improving other models, subject to the 700M MAU cap and Acceptable Use Policy.",
      requirements: [
        "Display 'Built with Llama' attribution",
        "Comply with Meta's Acceptable Use Policy",
        "Separate license required above 700M monthly active users",
      ],
    },
  ],
  [
    "llama3.2",
    {
      displayName: "Meta Llama 3.2 Community License",
      status: "conditional",
      badgeText: "Commercial w/ Conditions",
      commercialUseAllowed: true,
      summary:
        "Commercial use allowed under Meta's community terms, with a 700M MAU ceiling and regional/acceptable-use restrictions.",
      requirements: [
        "Display 'Built with Llama' attribution",
        "Comply with Meta's Acceptable Use Policy and regional rules (e.g., EU multimodal restrictions)",
      ],
    },
  ],
  [
    "llama3.3",
    {
      displayName: "Meta Llama 3.3 Community License",
      status: "conditional",
      badgeText: "Commercial w/ Conditions",
      commercialUseAllowed: true,
      summary:
        "Commercial use permitted under Meta's community license with attribution and 700M MAU threshold.",
      requirements: [
        "Display 'Built with Llama' attribution",
        "Comply with Meta's Acceptable Use Policy",
      ],
    },
  ],
  [
    "llama2",
    {
      displayName: "Meta Llama 2 Community License",
      status: "conditional",
      badgeText: "Commercial w/ Conditions",
      commercialUseAllowed: true,
      summary:
        "Allows commercial use under 700M MAU, but prohibits using outputs to train non-Llama language models.",
      requirements: [
        "Do not use Llama 2 outputs to improve non-Llama LLMs",
        "Separate license required above 700M monthly active users",
      ],
    },
  ],
  [
    "gemma",
    {
      displayName: "Gemma Terms of Use",
      status: "conditional",
      badgeText: "Commercial w/ Conditions",
      commercialUseAllowed: true,
      summary:
        "Google allows commercial use, modification, and distribution of Gemma models, provided you follow the Gemma Prohibited Use Policy.",
      requirements: [
        "Pass down Gemma Terms of Use and Prohibited Use Policy to downstream recipients",
        "Clearly state modifications in derivative releases",
      ],
    },
  ],
  [
    "openrail",
    {
      displayName: "OpenRAIL License",
      status: "conditional",
      badgeText: "Commercial w/ Use Restrictions",
      commercialUseAllowed: true,
      summary:
        "Allows commercial use, but enforces legally binding responsible-AI use restrictions (no illegal, harmful, or high-risk abuse).",
      requirements: [
        "Include the OpenRAIL use-based restrictions in any redistribution",
      ],
    },
  ],
  [
    "openrail++",
    {
      displayName: "OpenRAIL++ License",
      status: "conditional",
      badgeText: "Commercial w/ Use Restrictions",
      commercialUseAllowed: true,
      summary:
        "Commercial deployment is allowed as long as you adhere to the embedded responsible-AI behavioral restrictions.",
      requirements: [
        "Propagate OpenRAIL++ use restrictions to downstream users",
      ],
    },
  ],
  [
    "gpl-3.0",
    {
      displayName: "GNU GPL v3.0",
      status: "conditional",
      badgeText: "Copyleft / Share-Alike",
      commercialUseAllowed: true,
      summary:
        "Commercial use is allowed, but distributing derivative works requires releasing them under the same GPL v3.0 license.",
      requirements: ["Disclose source/modifications under GPL v3.0 if distributed"],
    },
  ],
  [
    "agpl-3.0",
    {
      displayName: "GNU AGPL v3.0",
      status: "conditional",
      badgeText: "Strong Copyleft",
      commercialUseAllowed: true,
      summary:
        "Strong copyleft license: even hosting the model as a network service may trigger source-sharing obligations.",
      requirements: [
        "Review legal obligations carefully before hosting as a commercial SaaS API",
      ],
    },
  ],
  [
    "qwen-research",
    {
      displayName: "Qwen Research License",
      status: "restricted",
      badgeText: "Non-Commercial / Research Only",
      commercialUseAllowed: false,
      summary:
        "Restricted to academic research and non-commercial evaluation; commercial deployment requires separate authorization from Alibaba Cloud.",
      requirements: ["Obtain commercial authorization before production business use"],
    },
  ],
  [
    "cc-by-nc-4.0",
    {
      displayName: "Creative Commons NonCommercial 4.0 (CC BY-NC 4.0)",
      status: "restricted",
      badgeText: "Non-Commercial Only",
      commercialUseAllowed: false,
      summary:
        "Strictly prohibits commercial use. Suitable for research, personal experimentation, and academic benchmarks only.",
      requirements: [
        "Do not deploy in revenue-generating or commercial products",
        "Provide attribution for non-commercial use",
      ],
    },
  ],
  [
    "cc-by-nc-sa-4.0",
    {
      displayName: "CC BY-NC-SA 4.0",
      status: "restricted",
      badgeText: "Non-Commercial Only",
      commercialUseAllowed: false,
      summary:
        "Prohibits commercial use and requires non-commercial derivatives to be shared under the same license.",
      requirements: ["Non-commercial use only", "Share derivatives under identical terms"],
    },
  ],
  [
    "cc-by-nc-nd-4.0",
    {
      displayName: "CC BY-NC-ND 4.0",
      status: "restricted",
      badgeText: "Non-Commercial / No Derivatives",
      commercialUseAllowed: false,
      summary:
        "Prohibits both commercial use and distributing fine-tuned or modified versions of the model.",
      requirements: ["Non-commercial use only", "Do not distribute derivatives"],
    },
  ],
]);

/**
 * Extracts raw license identifier from Hugging Face cardData or license:* tags.
 */
function extractRawLicense(metadata: HfModelApiResponse): string | null {
  const cardLicense = metadata.cardData?.license;
  if (typeof cardLicense === "string" && cardLicense.trim().length > 0) {
    return cardLicense.trim();
  }
  if (Array.isArray(cardLicense) && cardLicense.length > 0 && cardLicense[0]) {
    return cardLicense[0].trim();
  }

  if (
    typeof metadata.cardData?.license_name === "string" &&
    metadata.cardData.license_name.trim().length > 0
  ) {
    return metadata.cardData.license_name.trim();
  }

  const tags = metadata.tags ?? [];
  for (const tag of tags) {
    if (tag.toLowerCase().startsWith("license:")) {
      const value = tag.slice("license:".length).trim();
      if (value.length > 0) {
        return value;
      }
    }
  }

  return null;
}

export function analyzeLicenseFromId(rawLicense: string | null): LicenseAnalysis {
  if (!rawLicense) {
    return {
      rawLicense: null,
      displayName: "No License Specified",
      status: "unknown",
      badgeText: "License Missing — Legal Risk",
      commercialUseAllowed: null,
      summary:
        "This repository does not declare a standard license in its metadata. Under copyright law, no license defaults to 'All Rights Reserved' — do not use commercially without checking the model card or contacting the author.",
      requirements: [
        "Verify licensing terms manually in the repository files before any commercial use",
      ],
    };
  }

  const normalized = rawLicense.toLowerCase().trim();

  // 1. O(1) exact match
  const exact = LICENSE_MAP.get(normalized);
  if (exact) {
    return {
      rawLicense,
      ...exact,
    };
  }

  // 2. Deterministic prefix/family rules
  if (normalized.startsWith("cc-by-nc") || normalized.includes("non-commercial") || normalized.includes("noncommercial")) {
    return {
      rawLicense,
      displayName: rawLicense,
      status: "restricted",
      badgeText: "Non-Commercial Only",
      commercialUseAllowed: false,
      summary:
        "Contains a Non-Commercial restriction. Do not use this model in commercial products or paid services without obtaining a separate license.",
      requirements: ["Restricted to non-commercial / research use"],
    };
  }

  if (normalized.startsWith("llama")) {
    const llamaRule = LICENSE_MAP.get("llama3")!;
    return {
      rawLicense,
      ...llamaRule,
      displayName: `Meta Llama License (${rawLicense})`,
    };
  }

  if (normalized.startsWith("gemma")) {
    const gemmaRule = LICENSE_MAP.get("gemma")!;
    return {
      rawLicense,
      ...gemmaRule,
    };
  }

  if (normalized.includes("openrail")) {
    const railRule = LICENSE_MAP.get("openrail")!;
    return {
      rawLicense,
      ...railRule,
      displayName: rawLicense,
    };
  }

  if (normalized === "other") {
    return {
      rawLicense,
      displayName: "Custom License ('other')",
      status: "conditional",
      badgeText: "Custom License — Read Terms",
      commercialUseAllowed: null,
      summary:
        "This model uses a custom license file in the repository rather than a standard SPDX license. Commercial rights depend on the author's custom LICENSE file.",
      requirements: [
        "Inspect the LICENSE file in the Hugging Face repository before deploying commercially",
      ],
    };
  }

  return {
    rawLicense,
    displayName: rawLicense,
    status: "unknown",
    badgeText: "Unrecognized License",
    commercialUseAllowed: null,
    summary: `License "${rawLicense}" is not a standard pre-mapped SPDX identifier. Review the repository's LICENSE file to confirm commercial rights.`,
    requirements: [
      "Read the repository LICENSE file to verify commercial and redistribution terms",
    ],
  };
}

export function analyzeLicense(metadata: HfModelApiResponse): LicenseAnalysis {
  const raw = extractRawLicense(metadata);
  return analyzeLicenseFromId(raw);
}
