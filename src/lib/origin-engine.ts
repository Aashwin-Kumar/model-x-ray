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
  | "SE"
  | "NO"
  | "FI"
  | "ES"
  | "IT"
  | "NL"
  | "PL"
  | "AU"
  | "BR"
  | "IE"
  | "BE"
  | "AT"
  | "GLOBAL"
  | "UNKNOWN";

export type WorldRegion =
  | "North America"
  | "Europe"
  | "East Asia"
  | "South & SE Asia"
  | "Middle East"
  | "Oceania & LatAm"
  | "Global";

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
  SE: "Sweden",
  NO: "Norway",
  FI: "Finland",
  ES: "Spain",
  IT: "Italy",
  NL: "Netherlands",
  PL: "Poland",
  AU: "Australia",
  BR: "Brazil",
  IE: "Ireland",
  BE: "Belgium",
  AT: "Austria",
  GLOBAL: "Global Consortium",
  UNKNOWN: "Community · Unverified",
};

export const JURISDICTION_REGION: Readonly<Record<JurisdictionCode, WorldRegion>> = {
  US: "North America",
  CA: "North America",
  FR: "Europe",
  GB: "Europe",
  DE: "Europe",
  CH: "Europe",
  SE: "Europe",
  NO: "Europe",
  FI: "Europe",
  ES: "Europe",
  IT: "Europe",
  NL: "Europe",
  PL: "Europe",
  IE: "Europe",
  BE: "Europe",
  AT: "Europe",
  CN: "East Asia",
  HK: "East Asia",
  TW: "East Asia",
  JP: "East Asia",
  KR: "East Asia",
  IN: "South & SE Asia",
  SG: "South & SE Asia",
  AE: "Middle East",
  IL: "Middle East",
  AU: "Oceania & LatAm",
  BR: "Oceania & LatAm",
  GLOBAL: "Global",
  UNKNOWN: "Global",
};

export function getRegionForJurisdiction(code: string | null | undefined): WorldRegion {
  if (!code) return "Global";
  const upper = code.toUpperCase() as JurisdictionCode;
  return JURISDICTION_REGION[upper] ?? "Global";
}

export function normalizeCountryCodeToJurisdiction(
  raw: string | null | undefined
): JurisdictionCode | null {
  if (!raw) return null;
  const clean = raw.trim().toUpperCase();
  if (clean === "UK") return "GB";
  if (clean in JURISDICTION_LABELS) {
    return clean as JurisdictionCode;
  }
  const lower = raw.trim().toLowerCase();
  for (const [code, label] of Object.entries(JURISDICTION_LABELS)) {
    if (label.toLowerCase() === lower) {
      return code as JurisdictionCode;
    }
  }
  if (lower.includes("united states") || lower === "usa") return "US";
  if (lower.includes("united kingdom") || lower.includes("britain")) return "GB";
  if (lower.includes("south korea") || lower === "republic of korea") return "KR";
  if (lower.includes("united arab emirates")) return "AE";
  if (lower.includes("people's republic of china")) return "CN";
  return null;
}

interface VerifiedOrgEntry {
  readonly code: JurisdictionCode;
  readonly entityType: Exclude<OriginEntityType, "community">;
  readonly secondaryCodes?: readonly JurisdictionCode[];
  readonly hqCity?: string;
  readonly officialWebsite?: string;
}

/**
 * Curated registry of verified Hugging Face & global AI organization slugs mapped
 * strictly to legal headquarters / primary research jurisdiction (ISO 3166-1 + CLDR).
 * Keys are strictly lowercase. Never inferred from language tags, README text,
 * storage region, or individual usernames.
 */
export const VERIFIED_ORG_REGISTRY: Readonly<Record<string, VerifiedOrgEntry>> = {
  // --- United States (US) ---
  openai: { code: "US", entityType: "company", hqCity: "San Francisco", officialWebsite: "https://openai.com" },
  "openai-community": { code: "US", entityType: "company", hqCity: "San Francisco", officialWebsite: "https://openai.com" },
  "meta-llama": { code: "US", entityType: "company", hqCity: "Menlo Park", officialWebsite: "https://llama.meta.com" },
  facebook: { code: "US", entityType: "company", hqCity: "Menlo Park", officialWebsite: "https://ai.meta.com" },
  facebookai: { code: "US", entityType: "company", hqCity: "Menlo Park", officialWebsite: "https://ai.meta.com" },
  google: { code: "US", entityType: "company", hqCity: "Mountain View", officialWebsite: "https://ai.google" },
  "google-bert": { code: "US", entityType: "company", hqCity: "Mountain View", officialWebsite: "https://ai.google" },
  "google-t5": { code: "US", entityType: "company", hqCity: "Mountain View", officialWebsite: "https://ai.google" },
  "google-research": { code: "US", entityType: "company", hqCity: "Mountain View", officialWebsite: "https://research.google" },
  microsoft: { code: "US", entityType: "company", hqCity: "Redmond", officialWebsite: "https://www.microsoft.com/en-us/research" },
  nvidia: { code: "US", entityType: "company", hqCity: "Santa Clara", officialWebsite: "https://www.nvidia.com" },
  apple: { code: "US", entityType: "company", hqCity: "Cupertino", officialWebsite: "https://machinelearning.apple.com" },
  "ibm-granite": { code: "US", entityType: "company", hqCity: "Armonk", officialWebsite: "https://www.ibm.com/granite" },
  ibm: { code: "US", entityType: "company", hqCity: "Armonk", officialWebsite: "https://research.ibm.com" },
  anthropic: { code: "US", entityType: "company", hqCity: "San Francisco", officialWebsite: "https://www.anthropic.com" },
  "xai-org": { code: "US", entityType: "company", hqCity: "Palo Alto", officialWebsite: "https://x.ai" },
  "x-ai": { code: "US", entityType: "company", hqCity: "Palo Alto", officialWebsite: "https://x.ai" },
  amazon: { code: "US", entityType: "company", hqCity: "Seattle", officialWebsite: "https://www.amazon.science" },
  allenai: { code: "US", entityType: "research_consortium", hqCity: "Seattle", officialWebsite: "https://allenai.org" },
  databricks: { code: "US", entityType: "company", hqCity: "San Francisco", officialWebsite: "https://www.databricks.com" },
  mosaicml: { code: "US", entityType: "company", hqCity: "San Francisco", officialWebsite: "https://www.databricks.com" },
  salesforce: { code: "US", entityType: "company", hqCity: "San Francisco", officialWebsite: "https://www.salesforceairesearch.com" },
  snowflake: { code: "US", entityType: "company", hqCity: "Bozeman", officialWebsite: "https://www.snowflake.com" },
  adobe: { code: "US", entityType: "company", hqCity: "San Jose", officialWebsite: "https://research.adobe.com" },
  intel: { code: "US", entityType: "company", hqCity: "Santa Clara", officialWebsite: "https://www.intel.com" },
  amd: { code: "US", entityType: "company", hqCity: "Santa Clara", officialWebsite: "https://www.amd.com" },
  qualcomm: { code: "US", entityType: "company", hqCity: "San Diego", officialWebsite: "https://www.qualcomm.com" },
  cerebras: { code: "US", entityType: "company", hqCity: "Sunnyvale", officialWebsite: "https://www.cerebras.ai" },
  togethercomputer: { code: "US", entityType: "company", hqCity: "San Francisco", officialWebsite: "https://www.together.ai" },
  nousresearch: { code: "US", entityType: "company", hqCity: "New York", officialWebsite: "https://nousresearch.com" },
  "nomic-ai": { code: "US", entityType: "company", hqCity: "New York", officialWebsite: "https://www.nomic.ai" },
  contextualai: { code: "US", entityType: "company", hqCity: "Mountain View", officialWebsite: "https://contextual.ai" },
  liquidai: { code: "US", entityType: "company", hqCity: "Cambridge, MA", officialWebsite: "https://www.liquid.ai" },
  "perplexity-ai": { code: "US", entityType: "company", hqCity: "San Francisco", officialWebsite: "https://www.perplexity.ai" },
  zyphra: { code: "US", entityType: "company", hqCity: "Palo Alto", officialWebsite: "https://www.zyphra.com" },
  runwayml: { code: "US", entityType: "company", hqCity: "New York", officialWebsite: "https://runwayml.com" },
  elevenlabs: { code: "US", entityType: "company", hqCity: "New York", secondaryCodes: ["GB"], officialWebsite: "https://elevenlabs.io" },
  servicenow: { code: "US", entityType: "company", hqCity: "Santa Clara", officialWebsite: "https://www.servicenow.com" },
  "servicenow-ai": { code: "US", entityType: "company", hqCity: "Santa Clara", officialWebsite: "https://www.servicenow.com" },
  unsloth: { code: "US", entityType: "company", hqCity: "San Francisco", officialWebsite: "https://unsloth.ai" },
  "vllm-project": { code: "US", entityType: "research_consortium", hqCity: "Berkeley", officialWebsite: "https://vllm.ai" },
  "mlc-ai": { code: "US", entityType: "research_consortium", hqCity: "Pittsburgh", officialWebsite: "https://mlc.ai" },
  "reka-ai": { code: "US", entityType: "company", hqCity: "San Francisco", officialWebsite: "https://www.reka.ai" },
  inflectionai: { code: "US", entityType: "company", hqCity: "Palo Alto", officialWebsite: "https://inflection.ai" },
  sambanovasystems: { code: "US", entityType: "company", hqCity: "Palo Alto", officialWebsite: "https://sambanova.ai" },
  groq: { code: "US", entityType: "company", hqCity: "Mountain View", officialWebsite: "https://groq.com" },
  stanfordnlp: { code: "US", entityType: "university", hqCity: "Stanford", officialWebsite: "https://nlp.stanford.edu" },
  "princeton-nlp": { code: "US", entityType: "university", hqCity: "Princeton", officialWebsite: "https://nlp.cs.princeton.edu" },
  "berkeley-nest": { code: "US", entityType: "university", hqCity: "Berkeley", officialWebsite: "https://sky.cs.berkeley.edu" },
  "mit-han-lab": { code: "US", entityType: "university", hqCity: "Cambridge, MA", officialWebsite: "https://hanlab.mit.edu" },
  lmsys: { code: "US", entityType: "research_consortium", hqCity: "Berkeley", officialWebsite: "https://lmsys.org" },
  mlfoundations: { code: "US", entityType: "research_consortium", hqCity: "Seattle", officialWebsite: "https://mlfoundations.org" },
  eleutherai: { code: "US", entityType: "research_consortium", hqCity: "New York", officialWebsite: "https://www.eleuther.ai" },
  huggingface: { code: "US", entityType: "company", secondaryCodes: ["FR"], hqCity: "New York", officialWebsite: "https://huggingface.co" },
  huggingfacetb: { code: "US", entityType: "company", secondaryCodes: ["FR"], hqCity: "New York", officialWebsite: "https://huggingface.co" },
  huggingfaceh4: { code: "US", entityType: "company", secondaryCodes: ["FR"], hqCity: "New York", officialWebsite: "https://huggingface.co" },

  // --- China (CN) ---
  qwen: { code: "CN", entityType: "company", hqCity: "Hangzhou", officialWebsite: "https://qwenlm.github.io" },
  "deepseek-ai": { code: "CN", entityType: "company", hqCity: "Hangzhou", officialWebsite: "https://www.deepseek.com" },
  thudm: { code: "CN", entityType: "university", hqCity: "Beijing", officialWebsite: "https://keg.cs.tsinghua.edu.cn" },
  "zai-org": { code: "CN", entityType: "company", hqCity: "Beijing", officialWebsite: "https://z.ai" },
  baai: { code: "CN", entityType: "research_consortium", hqCity: "Beijing", officialWebsite: "https://www.baai.ac.cn" },
  internlm: { code: "CN", entityType: "research_consortium", hqCity: "Shanghai", officialWebsite: "https://internlm.intern-ai.org.cn" },
  opengvlab: { code: "CN", entityType: "research_consortium", hqCity: "Shanghai", officialWebsite: "https://opengvlab.shlab.org.cn" },
  "01-ai": { code: "CN", entityType: "company", hqCity: "Beijing", officialWebsite: "https://www.01.ai" },
  "baichuan-inc": { code: "CN", entityType: "company", hqCity: "Beijing", officialWebsite: "https://www.baichuan-ai.com" },
  moonshotai: { code: "CN", entityType: "company", hqCity: "Beijing", officialWebsite: "https://www.moonshot.cn" },
  minimaxai: { code: "CN", entityType: "company", hqCity: "Shanghai", officialWebsite: "https://www.minimaxi.com" },
  "stepfun-ai": { code: "CN", entityType: "company", hqCity: "Shanghai", officialWebsite: "https://www.stepfun.com" },
  tencent: { code: "CN", entityType: "company", hqCity: "Shenzhen", officialWebsite: "https://ai.tencent.com" },
  bytedance: { code: "CN", entityType: "company", hqCity: "Beijing", officialWebsite: "https://seed.bytedance.com" },
  "bytedance-seed": { code: "CN", entityType: "company", hqCity: "Beijing", officialWebsite: "https://seed.bytedance.com" },
  "alibaba-nlp": { code: "CN", entityType: "company", hqCity: "Hangzhou", officialWebsite: "https://damo.alibaba.com" },
  "alibaba-pai": { code: "CN", entityType: "company", hqCity: "Hangzhou", officialWebsite: "https://www.alibabacloud.com" },
  paddlepaddle: { code: "CN", entityType: "company", hqCity: "Beijing", officialWebsite: "https://www.paddlepaddle.org.cn" },
  baidu: { code: "CN", entityType: "company", hqCity: "Beijing", officialWebsite: "https://research.baidu.com" },
  openbmb: { code: "CN", entityType: "research_consortium", hqCity: "Beijing", officialWebsite: "https://www.openbmb.org" },
  sensetime: { code: "CN", entityType: "company", hqCity: "Shanghai", officialWebsite: "https://www.sensetime.com" },
  meituan: { code: "CN", entityType: "company", hqCity: "Beijing", officialWebsite: "https://www.meituan.com" },
  iflytek: { code: "CN", entityType: "company", hqCity: "Hefei", officialWebsite: "https://www.iflytek.com" },
  inclusionai: { code: "CN", entityType: "company", hqCity: "Hangzhou", officialWebsite: "https://www.antgroup.com" },
  "rednote-hilab": { code: "CN", entityType: "company", hqCity: "Shanghai", officialWebsite: "https://www.xiaohongshu.com" },
  xiaomi: { code: "CN", entityType: "company", hqCity: "Beijing", officialWebsite: "https://www.mi.com" },
  xiaomimimo: { code: "CN", entityType: "company", hqCity: "Beijing", officialWebsite: "https://www.mi.com" },
  "miromind-ai": { code: "CN", entityType: "company", hqCity: "Beijing" },
  kwaivgi: { code: "CN", entityType: "company", hqCity: "Beijing", officialWebsite: "https://klingai.com" },

  // --- Hong Kong (HK) ---
  "hkust-nlp": { code: "HK", entityType: "university", hqCity: "Hong Kong", officialWebsite: "https://nlp.hkust.edu.hk" },
  "hku-nlp": { code: "HK", entityType: "university", hqCity: "Hong Kong", officialWebsite: "https://nlp.cs.hku.hk" },
  "cuhk-nlp": { code: "HK", entityType: "university", hqCity: "Hong Kong" },
  "hkbu-nlp": { code: "HK", entityType: "university", hqCity: "Hong Kong" },

  // --- Taiwan (TW) ---
  taide: { code: "TW", entityType: "research_consortium", hqCity: "Taipei", officialWebsite: "https://taide.tw" },
  "mediatek-research": { code: "TW", entityType: "company", hqCity: "Hsinchu", officialWebsite: "https://www.mediatek.com" },
  "ntu-spml": { code: "TW", entityType: "university", hqCity: "Taipei" },
  "ckip-joint": { code: "TW", entityType: "research_consortium", hqCity: "Taipei" },
  asus: { code: "TW", entityType: "company", hqCity: "Taipei", officialWebsite: "https://www.asus.com" },

  // --- France (FR) ---
  mistralai: { code: "FR", entityType: "company", hqCity: "Paris", officialWebsite: "https://mistral.ai" },
  kyutai: { code: "FR", entityType: "research_consortium", hqCity: "Paris", officialWebsite: "https://kyutai.org" },
  lightonai: { code: "FR", entityType: "company", hqCity: "Paris", officialWebsite: "https://www.lighton.ai" },
  hcompany: { code: "FR", entityType: "company", hqCity: "Paris", officialWebsite: "https://www.hcompany.ai" },
  pleias: { code: "FR", entityType: "company", hqCity: "Paris", officialWebsite: "https://pleias.fr" },
  inria: { code: "FR", entityType: "research_consortium", hqCity: "Rocquencourt", officialWebsite: "https://www.inria.fr" },

  // --- United Kingdom (GB) ---
  stabilityai: { code: "GB", entityType: "company", hqCity: "London", officialWebsite: "https://stability.ai" },
  deepmind: { code: "GB", entityType: "company", hqCity: "London", officialWebsite: "https://deepmind.google" },
  "google-deepmind": { code: "GB", entityType: "company", secondaryCodes: ["US"], hqCity: "London", officialWebsite: "https://deepmind.google" },
  graphcore: { code: "GB", entityType: "company", hqCity: "Bristol", officialWebsite: "https://www.graphcore.ai" },
  synthesia: { code: "GB", entityType: "company", hqCity: "London", officialWebsite: "https://www.synthesia.io" },

  // --- Germany (DE) ---
  "black-forest-labs": { code: "DE", entityType: "company", hqCity: "Freiburg", officialWebsite: "https://blackforestlabs.ai" },
  jinaai: { code: "DE", entityType: "company", hqCity: "Berlin", officialWebsite: "https://jina.ai" },
  "aleph-alpha": { code: "DE", entityType: "company", hqCity: "Heidelberg", officialWebsite: "https://aleph-alpha.com" },
  laion: { code: "DE", entityType: "research_consortium", hqCity: "Hamburg", officialWebsite: "https://laion.ai" },
  deepset: { code: "DE", entityType: "company", hqCity: "Berlin", officialWebsite: "https://www.deepset.ai" },
  ukplab: { code: "DE", entityType: "university", hqCity: "Darmstadt", officialWebsite: "https://www.ukp.tu-darmstadt.de" },
  dfki: { code: "DE", entityType: "research_consortium", hqCity: "Kaiserslautern", officialWebsite: "https://www.dfki.de" },

  // --- Canada (CA) ---
  cohere: { code: "CA", entityType: "company", hqCity: "Toronto", officialWebsite: "https://cohere.com" },
  cohereforai: { code: "CA", entityType: "research_consortium", hqCity: "Toronto", officialWebsite: "https://cohere.com/research" },
  coherelabs: { code: "CA", entityType: "company", hqCity: "Toronto", officialWebsite: "https://cohere.com/research" },
  "mila-iqia": { code: "CA", entityType: "research_consortium", hqCity: "Montreal", officialWebsite: "https://mila.quebec" },
  "mcgill-nlp": { code: "CA", entityType: "university", hqCity: "Montreal" },

  // --- India (IN) ---
  sarvamai: { code: "IN", entityType: "company", hqCity: "Bengaluru", officialWebsite: "https://www.sarvam.ai" },
  ai4bharat: { code: "IN", entityType: "research_consortium", hqCity: "Chennai", officialWebsite: "https://ai4bharat.iitm.ac.in" },
  "krutrim-ai-labs": { code: "IN", entityType: "company", hqCity: "Bengaluru", officialWebsite: "https://chat.olakrutrim.com" },
  bharatgen: { code: "IN", entityType: "research_consortium", hqCity: "Mumbai", officialWebsite: "https://bharatgen.com" },

  // --- Singapore (SG) ---
  aisingapore: { code: "SG", entityType: "research_consortium", hqCity: "Singapore", officialWebsite: "https://aisingapore.org" },
  sail: { code: "SG", entityType: "company", hqCity: "Singapore", officialWebsite: "https://sail.sea.com" },
  "nus-nlp": { code: "SG", entityType: "university", hqCity: "Singapore" },

  // --- Japan (JP) ---
  sakanaai: { code: "JP", entityType: "company", hqCity: "Tokyo", officialWebsite: "https://sakana.ai" },
  rinna: { code: "JP", entityType: "company", hqCity: "Tokyo", officialWebsite: "https://rinna.co.jp" },
  cyberagent: { code: "JP", entityType: "company", hqCity: "Tokyo", officialWebsite: "https://www.cyberagent.co.jp" },
  elyza: { code: "JP", entityType: "company", hqCity: "Tokyo", officialWebsite: "https://elyza.ai" },
  pfnet: { code: "JP", entityType: "company", hqCity: "Tokyo", officialWebsite: "https://www.preferred.jp" },
  "llm-jp": { code: "JP", entityType: "research_consortium", hqCity: "Tokyo", officialWebsite: "https://llm-jp.nii.ac.jp" },
  "matsuo-lab": { code: "JP", entityType: "university", hqCity: "Tokyo", officialWebsite: "https://weblab.t.u-tokyo.ac.jp" },
  sbintuitions: { code: "JP", entityType: "company", hqCity: "Tokyo", officialWebsite: "https://www.sbintuitions.co.jp" },
  rakuten: { code: "JP", entityType: "company", hqCity: "Tokyo", officialWebsite: "https://corp.rakuten.co.jp" },
  sony: { code: "JP", entityType: "company", hqCity: "Tokyo", officialWebsite: "https://www.sony.com" },

  // --- South Korea (KR) ---
  upstage: { code: "KR", entityType: "company", hqCity: "Yongin", officialWebsite: "https://www.upstage.ai" },
  "naver-clova-ix": { code: "KR", entityType: "company", hqCity: "Seongnam", officialWebsite: "https://clova.ai" },
  naver: { code: "KR", entityType: "company", hqCity: "Seongnam", officialWebsite: "https://clova.ai" },
  "lgai-exaone": { code: "KR", entityType: "company", hqCity: "Seoul", officialWebsite: "https://www.lgresearch.ai" },
  kakaocorp: { code: "KR", entityType: "company", hqCity: "Jeju", officialWebsite: "https://www.kakaocorp.com" },
  skt: { code: "KR", entityType: "company", hqCity: "Seoul", officialWebsite: "https://www.sktelecom.com" },
  etri: { code: "KR", entityType: "research_consortium", hqCity: "Daejeon", officialWebsite: "https://www.etri.re.kr" },
  "kaist-ai": { code: "KR", entityType: "university", hqCity: "Daejeon", officialWebsite: "https://gsai.kaist.ac.kr" },
  snunlp: { code: "KR", entityType: "university", hqCity: "Seoul" },
  "motif-technologies": { code: "KR", entityType: "company", hqCity: "Seoul" },

  // --- UAE (AE) ---
  tiiuae: { code: "AE", entityType: "research_consortium", hqCity: "Abu Dhabi", officialWebsite: "https://www.tii.ae" },
  inceptionai: { code: "AE", entityType: "company", hqCity: "Abu Dhabi", officialWebsite: "https://www.inceptionai.ai" },
  mbzuai: { code: "AE", entityType: "university", hqCity: "Abu Dhabi", officialWebsite: "https://mbzuai.ac.ae" },
  core42: { code: "AE", entityType: "company", hqCity: "Abu Dhabi", officialWebsite: "https://core42.ai" },
  llm360: { code: "AE", entityType: "research_consortium", hqCity: "Abu Dhabi", officialWebsite: "https://www.llm360.ai" },

  // --- Switzerland (CH) ---
  "swiss-ai": { code: "CH", entityType: "research_consortium", hqCity: "Zurich", officialWebsite: "https://www.swiss-ai.org" },
  "eth-zurich": { code: "CH", entityType: "university", hqCity: "Zurich", officialWebsite: "https://ethz.ch" },
  "epfl-llm": { code: "CH", entityType: "university", hqCity: "Lausanne", officialWebsite: "https://www.epfl.ch" },
  idiap: { code: "CH", entityType: "research_consortium", hqCity: "Martigny", officialWebsite: "https://www.idiap.ch" },

  // --- Israel (IL) ---
  ai21labs: { code: "IL", entityType: "company", hqCity: "Tel Aviv", officialWebsite: "https://www.ai21.com" },
  briaai: { code: "IL", entityType: "company", hqCity: "Tel Aviv", officialWebsite: "https://bria.ai" },
  deciai: { code: "IL", entityType: "company", hqCity: "Tel Aviv", officialWebsite: "https://deci.ai" },
  lightricks: { code: "IL", entityType: "company", hqCity: "Jerusalem", officialWebsite: "https://www.lightricks.com" },

  // --- Nordics & Continental Europe (SE, FI, NO, ES, IT, NL, PL, AT) ---
  "ai-sweden": { code: "SE", entityType: "research_consortium", hqCity: "Gothenburg", officialWebsite: "https://www.ai.se" },
  kblab: { code: "SE", entityType: "research_consortium", hqCity: "Stockholm", officialWebsite: "https://www.kb.se" },
  "helsinki-nlp": { code: "FI", entityType: "university", hqCity: "Helsinki", officialWebsite: "https://www.helsinki.fi" },
  turkunlp: { code: "FI", entityType: "university", hqCity: "Turku", officialWebsite: "https://turkunlp.org" },
  norwai: { code: "NO", entityType: "research_consortium", hqCity: "Trondheim", officialWebsite: "https://www.ntnu.edu/norwai" },
  "bsc-lt": { code: "ES", entityType: "research_consortium", hqCity: "Barcelona", officialWebsite: "https://www.bsc.es" },
  "projecte-aina": { code: "ES", entityType: "research_consortium", hqCity: "Barcelona", officialWebsite: "https://projecteaina.cat" },
  sapienzanlp: { code: "IT", entityType: "university", hqCity: "Rome", officialWebsite: "https://nlp.uniroma1.it" },
  gronlp: { code: "NL", entityType: "university", hqCity: "Groningen" },
  speakleash: { code: "PL", entityType: "research_consortium", hqCity: "Warsaw", officialWebsite: "https://speakleash.org" },
  "clarin-pl": { code: "PL", entityType: "research_consortium", hqCity: "Wroclaw", officialWebsite: "https://clarin-pl.eu" },
  "ista-daslab": { code: "AT", entityType: "university", hqCity: "Klosterneuburg", officialWebsite: "https://ista.ac.at" },

  // --- Global Consortium (GLOBAL) ---
  bigscience: { code: "GLOBAL", entityType: "research_consortium", officialWebsite: "https://bigscience.huggingface.co" },
  bigcode: { code: "GLOBAL", entityType: "research_consortium", officialWebsite: "https://www.bigcode-project.org" },
  "sentence-transformers": { code: "GLOBAL", entityType: "research_consortium", officialWebsite: "https://sbert.net" },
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

export interface ResolvedOrgOriginInfo {
  readonly code: JurisdictionCode;
  readonly countryName: string;
  readonly hqCity: string | null;
  readonly region: WorldRegion;
  readonly entityType: OriginEntityType;
  readonly secondaryCodes?: readonly JurisdictionCode[];
  readonly officialWebsite: string | null;
}

/**
 * Resolves verified origin / headquarters metadata for an organization slug.
 * Returns null if the organization handle is not in the curated verified registry.
 */
export function resolveOrgOrigin(orgHandle: string): ResolvedOrgOriginInfo | null {
  const key = orgHandle.trim().toLowerCase();
  const entry = VERIFIED_ORG_REGISTRY[key];
  if (!entry) return null;

  return {
    code: entry.code,
    countryName: JURISDICTION_LABELS[entry.code],
    hqCity: entry.hqCity ?? null,
    region: getRegionForJurisdiction(entry.code),
    entityType: entry.entityType,
    secondaryCodes: entry.secondaryCodes,
    officialWebsite: entry.officialWebsite ?? null,
  };
}
