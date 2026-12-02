export type JurisdictionCode =
  | "US"
  | "CN"
  | "HK"
  | "TW"
  | "FR"
  | "GB"
  | "DE"
  | "CA"
  | "IN"
  | "SG"
  | "JP"
  | "KR"
  | "AE"
  | "CH"
  | "IL"
  | "GLOBAL"
  | "UNKNOWN";

export type OriginEntityType =
  | "company"
  | "university"
  | "research_consortium"
  | "community";

export interface OriginProfile {
  readonly code: JurisdictionCode;
  readonly label: string;
  readonly entityType: OriginEntityType;
  readonly confidence: "verified_org" | "inherited_from_base" | "unverified";
  readonly secondaryCodes?: readonly JurisdictionCode[];
  readonly baseModelOrigin?: {
    readonly code: JurisdictionCode;
    readonly label: string;
    readonly baseModelId: string;
  };
  /** Null when completely unverified with no verified base model origin. */
  readonly displayBadge: string | null;
}

export const JURISDICTION_LABELS: Readonly<Record<JurisdictionCode, string>> = {
  US: "United States",
  CN: "China",
  HK: "Hong Kong",
  TW: "Taiwan",
  FR: "France",
  GB: "United Kingdom",
  DE: "Germany",
  CA: "Canada",
  IN: "India",
  SG: "Singapore",
  JP: "Japan",
  KR: "South Korea",
  AE: "UAE",
  CH: "Switzerland",
  IL: "Israel",
  GLOBAL: "Global Consortium",
  UNKNOWN: "Community · Unverified",
};

interface VerifiedOrgEntry {
  readonly code: JurisdictionCode;
  readonly entityType: Exclude<OriginEntityType, "community">;
  readonly secondaryCodes?: readonly JurisdictionCode[];
}

/**
 * Curated registry of verified Hugging Face organization slugs mapped strictly
 * to legal headquarters / primary research jurisdiction (ISO 3166-1 + CLDR).
 * Keys are strictly lowercase. Never inferred from language tags, README text,
 * storage region, or individual usernames.
 */
export const VERIFIED_ORG_REGISTRY: Readonly<Record<string, VerifiedOrgEntry>> = {
  // --- United States (US) ---
  openai: { code: "US", entityType: "company" },
  "openai-community": { code: "US", entityType: "company" },
  "meta-llama": { code: "US", entityType: "company" },
  facebook: { code: "US", entityType: "company" },
  google: { code: "US", entityType: "company" },
  "google-bert": { code: "US", entityType: "company" },
  "google-t5": { code: "US", entityType: "company" },
  microsoft: { code: "US", entityType: "company" },
  nvidia: { code: "US", entityType: "company" },
  apple: { code: "US", entityType: "company" },
  "ibm-granite": { code: "US", entityType: "company" },
  ibm: { code: "US", entityType: "company" },
  anthropic: { code: "US", entityType: "company" },
  "xai-org": { code: "US", entityType: "company" },
  amazon: { code: "US", entityType: "company" },
  allenai: { code: "US", entityType: "research_consortium" },
  databricks: { code: "US", entityType: "company" },
  mosaicml: { code: "US", entityType: "company" },
  salesforce: { code: "US", entityType: "company" },
  snowflake: { code: "US", entityType: "company" },
  adobe: { code: "US", entityType: "company" },
  intel: { code: "US", entityType: "company" },
  amd: { code: "US", entityType: "company" },
  qualcomm: { code: "US", entityType: "company" },
  cerebras: { code: "US", entityType: "company" },
  togethercomputer: { code: "US", entityType: "company" },
  nousresearch: { code: "US", entityType: "company" },
  "nomic-ai": { code: "US", entityType: "company" },
  contextualai: { code: "US", entityType: "company" },
  liquidai: { code: "US", entityType: "company" },
  "perplexity-ai": { code: "US", entityType: "company" },
  zyphra: { code: "US", entityType: "company" },
  stanfordnlp: { code: "US", entityType: "university" },
  "princeton-nlp": { code: "US", entityType: "university" },
  "berkeley-nest": { code: "US", entityType: "university" },
  lmsys: { code: "US", entityType: "research_consortium" },
  mlfoundations: { code: "US", entityType: "research_consortium" },
  eleutherai: { code: "US", entityType: "research_consortium" },
  huggingface: { code: "US", entityType: "company", secondaryCodes: ["FR"] },
  huggingfacetb: { code: "US", entityType: "company", secondaryCodes: ["FR"] },
  huggingfaceh4: { code: "US", entityType: "company", secondaryCodes: ["FR"] },

  // --- China (CN) ---
  qwen: { code: "CN", entityType: "company" },
  "deepseek-ai": { code: "CN", entityType: "company" },
  thudm: { code: "CN", entityType: "university" },
  "zai-org": { code: "CN", entityType: "company" },
  baai: { code: "CN", entityType: "research_consortium" },
  internlm: { code: "CN", entityType: "research_consortium" },
  opengvlab: { code: "CN", entityType: "research_consortium" },
  "01-ai": { code: "CN", entityType: "company" },
  "baichuan-inc": { code: "CN", entityType: "company" },
  moonshotai: { code: "CN", entityType: "company" },
  minimaxai: { code: "CN", entityType: "company" },
  "stepfun-ai": { code: "CN", entityType: "company" },
  tencent: { code: "CN", entityType: "company" },
  bytedance: { code: "CN", entityType: "company" },
  "bytedance-seed": { code: "CN", entityType: "company" },
  "alibaba-nlp": { code: "CN", entityType: "company" },
  "alibaba-pai": { code: "CN", entityType: "company" },
  paddlepaddle: { code: "CN", entityType: "company" },
  openbmb: { code: "CN", entityType: "research_consortium" },
  sensetime: { code: "CN", entityType: "company" },
  meituan: { code: "CN", entityType: "company" },
  iflytek: { code: "CN", entityType: "company" },
  inclusionai: { code: "CN", entityType: "company" },
  "rednote-hilab": { code: "CN", entityType: "company" },
  xiaomi: { code: "CN", entityType: "company" },
  "miromind-ai": { code: "CN", entityType: "company" },

  // --- Hong Kong (HK) ---
  "hkust-nlp": { code: "HK", entityType: "university" },
  "hku-nlp": { code: "HK", entityType: "university" },
  "cuhk-nlp": { code: "HK", entityType: "university" },
  "hkbu-nlp": { code: "HK", entityType: "university" },

  // --- Taiwan (TW) ---
  taide: { code: "TW", entityType: "research_consortium" },
  "mediatek-research": { code: "TW", entityType: "company" },
  "ntu-spml": { code: "TW", entityType: "university" },
  "ckip-joint": { code: "TW", entityType: "research_consortium" },
  asus: { code: "TW", entityType: "company" },

  // --- France (FR) ---
  mistralai: { code: "FR", entityType: "company" },
  kyutai: { code: "FR", entityType: "research_consortium" },
  lightonai: { code: "FR", entityType: "company" },
  hcompany: { code: "FR", entityType: "company" },
  pleias: { code: "FR", entityType: "company" },
  inria: { code: "FR", entityType: "research_consortium" },

  // --- United Kingdom (GB) ---
  stabilityai: { code: "GB", entityType: "company" },
  deepmind: { code: "GB", entityType: "company" },
  "google-deepmind": { code: "GB", entityType: "company", secondaryCodes: ["US"] },
  graphcore: { code: "GB", entityType: "company" },

  // --- Germany (DE) ---
  "black-forest-labs": { code: "DE", entityType: "company" },
  jinaai: { code: "DE", entityType: "company" },
  "aleph-alpha": { code: "DE", entityType: "company" },
  laion: { code: "DE", entityType: "research_consortium" },
  deepset: { code: "DE", entityType: "company" },
  ukplab: { code: "DE", entityType: "university" },
  dfki: { code: "DE", entityType: "research_consortium" },

  // --- Canada (CA) ---
  cohere: { code: "CA", entityType: "company" },
  cohereforai: { code: "CA", entityType: "research_consortium" },
  coherelabs: { code: "CA", entityType: "company" },
  "mila-iqia": { code: "CA", entityType: "research_consortium" },
  "mcgill-nlp": { code: "CA", entityType: "university" },

  // --- India (IN) ---
  sarvamai: { code: "IN", entityType: "company" },
  ai4bharat: { code: "IN", entityType: "research_consortium" },
  "krutrim-ai-labs": { code: "IN", entityType: "company" },
  bharatgen: { code: "IN", entityType: "research_consortium" },

  // --- Singapore (SG) ---
  aisingapore: { code: "SG", entityType: "research_consortium" },
  sail: { code: "SG", entityType: "company" },
  "nus-nlp": { code: "SG", entityType: "university" },

  // --- Japan (JP) ---
  sakanaai: { code: "JP", entityType: "company" },
  rinna: { code: "JP", entityType: "company" },
  cyberagent: { code: "JP", entityType: "company" },
  elyza: { code: "JP", entityType: "company" },
  pfnet: { code: "JP", entityType: "company" },
  "llm-jp": { code: "JP", entityType: "research_consortium" },
  "matsuo-lab": { code: "JP", entityType: "university" },
  sbintuitions: { code: "JP", entityType: "company" },
  rakuten: { code: "JP", entityType: "company" },
  sony: { code: "JP", entityType: "company" },

  // --- South Korea (KR) ---
  upstage: { code: "KR", entityType: "company" },
  "naver-clova-ix": { code: "KR", entityType: "company" },
  naver: { code: "KR", entityType: "company" },
  "lgai-exaone": { code: "KR", entityType: "company" },
  kakaocorp: { code: "KR", entityType: "company" },
  skt: { code: "KR", entityType: "company" },
  etri: { code: "KR", entityType: "research_consortium" },
  "kaist-ai": { code: "KR", entityType: "university" },
  snunlp: { code: "KR", entityType: "university" },

  // --- UAE (AE) ---
  tiiuae: { code: "AE", entityType: "research_consortium" },
  inceptionai: { code: "AE", entityType: "company" },
  mbzuai: { code: "AE", entityType: "university" },
  core42: { code: "AE", entityType: "company" },
  llm360: { code: "AE", entityType: "research_consortium" },

  // --- Switzerland (CH) ---
  "swiss-ai": { code: "CH", entityType: "research_consortium" },
  "eth-zurich": { code: "CH", entityType: "university" },
  "epfl-llm": { code: "CH", entityType: "university" },
  idiap: { code: "CH", entityType: "research_consortium" },

  // --- Israel (IL) ---
  ai21labs: { code: "IL", entityType: "company" },
  briaai: { code: "IL", entityType: "company" },
  deciai: { code: "IL", entityType: "company" },
  lightricks: { code: "IL", entityType: "company" },

  // --- Global Consortium (GLOBAL) ---
  bigscience: { code: "GLOBAL", entityType: "research_consortium" },
  bigcode: { code: "GLOBAL", entityType: "research_consortium" },
  "sentence-transformers": { code: "GLOBAL", entityType: "research_consortium" },
  "open-r1": { code: "GLOBAL", entityType: "research_consortium" },
};

const COMMUNITY_QUANT_REGEX =
  /(?:^|[-_./])(gguf|awq|gptq|bnb|exl2|mlx|fp8)(?:$|[-_./])/i;

function extractOrgSlug(repoId: string): string | null {
  const trimmed = repoId.trim();
  if (!trimmed.includes("/")) return null;
  const org = trimmed.split("/")[0]?.trim().toLowerCase() ?? "";
  return org.length > 0 ? org : null;
}

function formatVerifiedDisplayBadge(entry: VerifiedOrgEntry): string {
  const primaryLabel = JURISDICTION_LABELS[entry.code];
  if (entry.secondaryCodes && entry.secondaryCodes.length > 0) {
    const codes = [entry.code, ...entry.secondaryCodes].join(" / ");
    const labels = [
      primaryLabel,
      ...entry.secondaryCodes.map((c) => JURISDICTION_LABELS[c]),
    ].join(" / ");
    return `${codes} · ${labels}`;
  }
  return `${entry.code} · ${primaryLabel}`;
}

/**
 * Resolves Publisher Region / Origin Jurisdiction strictly from verified
 * organization headquarters and (optionally) verified base model origin.
 */
export function resolveModelOrigin(
  modelId: string,
  baseModelId?: string | readonly string[] | null
): OriginProfile {
  const publisherOrg = extractOrgSlug(modelId);
  const publisherEntry = publisherOrg
    ? VERIFIED_ORG_REGISTRY[publisherOrg]
    : undefined;

  const firstBaseId = Array.isArray(baseModelId)
    ? (baseModelId.find((v) => typeof v === "string" && v.trim().length > 0) ?? null)
    : typeof baseModelId === "string" && baseModelId.trim().length > 0
      ? baseModelId.trim()
      : null;

  const baseOrg = firstBaseId ? extractOrgSlug(firstBaseId) : null;
  const baseEntry = baseOrg ? VERIFIED_ORG_REGISTRY[baseOrg] : undefined;

  const resolvedBaseOrigin =
    firstBaseId && baseEntry
      ? {
          code: baseEntry.code,
          label: JURISDICTION_LABELS[baseEntry.code],
          baseModelId: firstBaseId,
        }
      : undefined;

  // Case 1 & 2: Verified publisher
  if (publisherEntry) {
    const hasDifferentBase =
      resolvedBaseOrigin !== undefined &&
      resolvedBaseOrigin.code !== publisherEntry.code;

    return {
      code: publisherEntry.code,
      label: JURISDICTION_LABELS[publisherEntry.code],
      entityType: publisherEntry.entityType,
      confidence: "verified_org",
      secondaryCodes: publisherEntry.secondaryCodes,
      baseModelOrigin: hasDifferentBase ? resolvedBaseOrigin : undefined,
      displayBadge: formatVerifiedDisplayBadge(publisherEntry),
    };
  }

  // Case 3: Unverified publisher + verified base model
  if (resolvedBaseOrigin) {
    const repoName = modelId.includes("/")
      ? modelId.split("/").slice(1).join("/")
      : modelId;
    const isQuant = COMMUNITY_QUANT_REGEX.test(repoName);

    return {
      code: "UNKNOWN",
      label: JURISDICTION_LABELS.UNKNOWN,
      entityType: "community",
      confidence: "inherited_from_base",
      baseModelOrigin: resolvedBaseOrigin,
      displayBadge: isQuant
        ? `Community quant · Base: ${resolvedBaseOrigin.code}`
        : `Community · Base: ${resolvedBaseOrigin.code}`,
    };
  }

  // Case 4: Unverified publisher + no verified base model
  return {
    code: "UNKNOWN",
    label: JURISDICTION_LABELS.UNKNOWN,
    entityType: "community",
    confidence: "unverified",
    displayBadge: null,
  };
}
