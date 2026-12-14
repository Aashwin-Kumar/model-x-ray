import { z } from "zod";
import type {
  BinaryInspectionStatus,
  GgufQuantDistributionEntry,
  LayerArchitectureDispatch,
  StructuralWeightBuckets,
} from "@/core/sizing-engine/types";
import type { OriginProfile } from "../origin-engine";
import type { ModelDownloadSummary } from "./download-catalog";

export type HardwareTierId =
  | "standard-pc"
  | "apple-silicon"
  | "gaming-gpu"
  | "workstation-cloud";

export type CompatibilityLevel = "instant" | "smooth" | "usable" | "heavy" | "unknown";

export type LicenseStatus = "allowed" | "conditional" | "restricted" | "unknown";

export type TuningStatus = "instruct" | "base" | "not-applicable";

export type ParameterSource = "safetensors" | "weight-files" | "repo-name" | "unknown";

export type WorkloadFamily =
  | "llm"
  | "embedding"
  | "classifier"
  | "audio"
  | "diffusion"
  | "other";

export type AnalyzerErrorCode =
  | "INVALID_INPUT"
  | "NOT_FOUND"
  | "GATED_OR_PRIVATE"
  | "RATE_LIMITED"
  | "TIMEOUT"
  | "NETWORK_ERROR"
  | "UPSTREAM_ERROR";

export interface ModelSearchSuggestion {
  readonly repoId: string;
  readonly author: string;
  readonly modelName: string;
  readonly taskLabel: string;
  readonly parameterDisplay: string;
  readonly downloads30d: number;
  readonly likes: number;
  readonly isVerifiedOrg: boolean;
}

export class AnalyzerError extends Error {
  public readonly code: AnalyzerErrorCode;
  public readonly statusCode: number;
  public readonly suggestion: string;
  public readonly candidates?: readonly ModelSearchSuggestion[];

  constructor(
    code: AnalyzerErrorCode,
    message: string,
    statusCode: number,
    suggestion: string,
    candidates?: readonly ModelSearchSuggestion[]
  ) {
    super(message);
    this.name = "AnalyzerError";
    this.code = code;
    this.statusCode = statusCode;
    this.suggestion = suggestion;
    this.candidates = candidates;
  }
}

export const hfModelIndexMetricSchema = z
  .object({
    name: z.string().optional(),
    type: z.string().optional(),
    value: z.union([z.number(), z.string()]).optional(),
  })
  .passthrough();

export const hfModelIndexResultSchema = z
  .object({
    task: z
      .object({
        name: z.string().optional(),
        type: z.string().optional(),
      })
      .passthrough()
      .optional(),
    dataset: z
      .object({
        name: z.string().optional(),
        type: z.string().optional(),
      })
      .passthrough()
      .optional(),
    metrics: z.array(hfModelIndexMetricSchema).optional(),
  })
  .passthrough();

export const hfModelIndexEntrySchema = z
  .object({
    name: z.string().optional(),
    results: z.array(hfModelIndexResultSchema).optional(),
  })
  .passthrough();

export const hfCardDataSchema = z
  .object({
    license: z.union([z.string(), z.array(z.string())]).optional(),
    license_name: z.string().optional(),
    language: z.union([z.string(), z.array(z.string())]).optional(),
    pipeline_tag: z.string().optional(),
    base_model: z.union([z.string(), z.array(z.string())]).optional(),
    datasets: z.union([z.string(), z.array(z.string())]).optional(),
    "model-index": z.array(hfModelIndexEntrySchema).optional(),
  })
  .passthrough();

export const hfSafetensorsSchema = z
  .object({
    total: z.number().nonnegative().optional(),
    parameters: z.record(z.string(), z.number()).optional(),
  })
  .passthrough();

export const hfSiblingSchema = z
  .object({
    rfilename: z.string(),
    size: z.number().nonnegative().optional(),
  })
  .passthrough();

export const hfInferenceProviderEntrySchema = z
  .object({
    provider: z.string().optional(),
    providerId: z.string().optional(),
    status: z.string().optional(),
    task: z.string().optional(),
    performance: z
      .object({
        requestLatencyMs: z.number().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

export const hfModelApiResponseSchema = z
  .object({
    id: z.string(),
    modelId: z.string().optional(),
    author: z.string().optional(),
    sha: z.string().optional(),
    createdAt: z.string().optional(),
    lastModified: z.string().optional(),
    private: z.boolean().optional(),
    gated: z.union([z.boolean(), z.string()]).optional(),
    disabled: z.boolean().optional(),
    downloads: z.number().nonnegative().optional(),
    downloadsAllTime: z.number().nonnegative().optional(),
    likes: z.number().nonnegative().optional(),
    trendingScore: z.number().optional(),
    inference: z.string().optional(),
    inferenceProviderMapping: z
      .union([
        z.array(hfInferenceProviderEntrySchema),
        z.record(z.string(), hfInferenceProviderEntrySchema),
      ])
      .optional(),
    library_name: z.string().optional(),
    pipeline_tag: z.string().optional(),
    tags: z.array(z.string()).optional(),
    siblings: z.array(hfSiblingSchema).optional(),
    cardData: hfCardDataSchema.optional(),
    safetensors: hfSafetensorsSchema.optional(),
    config: z
      .object({
        architectures: z.array(z.string()).optional(),
        model_type: z.string().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

export type HfModelApiResponse = z.infer<typeof hfModelApiResponseSchema>;

const hfNestedTextConfigSchema = z
  .object({
    architectures: z.array(z.string()).optional(),
    model_type: z.string().optional(),
    max_position_embeddings: z.number().positive().optional(),
    model_max_length: z.number().positive().optional(),
    seq_length: z.number().positive().optional(),
    max_seq_len: z.number().positive().optional(),
    n_positions: z.number().positive().optional(),
    num_hidden_layers: z.number().positive().optional(),
    n_layer: z.number().positive().optional(),
    hidden_size: z.number().positive().optional(),
    d_model: z.number().positive().optional(),
    num_attention_heads: z.number().positive().optional(),
    num_key_value_heads: z.number().positive().optional(),
    head_dim: z.number().positive().optional(),
    num_local_experts: z.number().positive().optional(),
    num_experts: z.number().positive().optional(),
    n_routed_experts: z.number().positive().optional(),
    n_shared_experts: z.number().nonnegative().optional(),
    num_experts_per_tok: z.number().positive().optional(),
    sliding_window: z.number().positive().nullable().optional(),
    sliding_window_size: z.number().positive().nullable().optional(),
    local_layer_ids: z.array(z.number().int().nonnegative()).optional(),
    layer_types: z.array(z.string()).optional(),
    full_attention_interval: z.number().int().positive().optional(),
    hybrid_override_pattern: z.string().optional(),
    attn_layer_period: z.number().int().positive().optional(),
    attn_layer_offset: z.number().int().nonnegative().optional(),
    linear_num_key_heads: z.number().positive().optional(),
    linear_num_value_heads: z.number().positive().optional(),
    linear_key_head_dim: z.number().positive().optional(),
    linear_value_head_dim: z.number().positive().optional(),
    linear_conv_kernel_dim: z.number().positive().optional(),
    conv_kernel: z.number().positive().optional(),
    d_conv: z.number().positive().optional(),
    mamba_d_conv: z.number().positive().optional(),
    expand: z.number().positive().optional(),
    mamba_expand: z.number().positive().optional(),
    d_state: z.number().positive().optional(),
    state_size: z.number().positive().optional(),
    mamba_d_state: z.number().positive().optional(),
    kv_lora_rank: z.number().positive().optional(),
    qk_rope_head_dim: z.number().positive().optional(),
    engram_config: z
      .object({
        table_bytes: z.number().nonnegative().optional(),
        num_parameters: z.number().nonnegative().optional(),
        vocab_size: z.number().positive().optional(),
        embedding_dim: z.number().positive().optional(),
        num_tables: z.number().positive().optional(),
      })
      .passthrough()
      .optional(),
    ngram_vocab_size: z.number().positive().optional(),
    ngram_embed_dim: z.number().positive().optional(),
    loop_config: z
      .object({
        core_start: z.number().int().nonnegative().optional(),
        core_end: z.number().int().nonnegative().optional(),
        num_passes: z.number().int().positive().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough()
  .optional();

export const hfConfigJsonSchema = z
  .object({
    architectures: z.array(z.string()).optional(),
    model_type: z.string().optional(),
    max_position_embeddings: z.number().positive().optional(),
    seq_length: z.number().positive().optional(),
    n_positions: z.number().positive().optional(),
    max_seq_len: z.number().positive().optional(),
    model_max_length: z.number().positive().optional(),
    max_source_positions: z.number().positive().optional(),
    max_target_positions: z.number().positive().optional(),
    vocab_size: z.number().positive().optional(),
    num_hidden_layers: z.number().positive().optional(),
    n_layer: z.number().positive().optional(),
    hidden_size: z.number().positive().optional(),
    d_model: z.number().positive().optional(),
    num_attention_heads: z.number().positive().optional(),
    num_key_value_heads: z.number().positive().optional(),
    head_dim: z.number().positive().optional(),
    // Mamba / SSM & Hybrid SSM-Transformer fields (Mamba-1/2, Jamba 1.5, Nemotron-H, Granite 4, Zamba)
    d_state: z.number().positive().optional(),
    state_size: z.number().positive().optional(),
    mamba_d_state: z.number().positive().optional(),
    d_conv: z.number().positive().optional(),
    conv_kernel: z.number().positive().optional(),
    mamba_d_conv: z.number().positive().optional(),
    expand: z.number().positive().optional(),
    mamba_expand: z.number().positive().optional(),
    attn_layer_period: z.number().int().positive().optional(),
    attn_layer_offset: z.number().int().nonnegative().optional(),
    full_attention_interval: z.number().int().positive().optional(),
    hybrid_override_pattern: z.string().optional(),
    layer_types: z.array(z.string()).optional(),
    // Gated DeltaNet / Linear Attention & MLA (Qwen3.5, Qwen4, DeepSeek V2/V3/R1)
    linear_num_key_heads: z.number().positive().optional(),
    linear_num_value_heads: z.number().positive().optional(),
    linear_key_head_dim: z.number().positive().optional(),
    linear_value_head_dim: z.number().positive().optional(),
    linear_conv_kernel_dim: z.number().positive().optional(),
    kv_lora_rank: z.number().positive().optional(),
    qk_rope_head_dim: z.number().positive().optional(),
    engram_config: z
      .object({
        table_bytes: z.number().nonnegative().optional(),
        num_parameters: z.number().nonnegative().optional(),
        vocab_size: z.number().positive().optional(),
        embedding_dim: z.number().positive().optional(),
        num_tables: z.number().positive().optional(),
      })
      .passthrough()
      .optional(),
    ngram_vocab_size: z.number().positive().optional(),
    ngram_embed_dim: z.number().positive().optional(),
    num_local_experts: z.number().positive().optional(),
    num_experts: z.number().positive().optional(),
    n_routed_experts: z.number().positive().optional(),
    n_shared_experts: z.number().nonnegative().optional(),
    num_experts_per_tok: z.number().positive().optional(),
    intermediate_size: z.number().positive().optional(),
    hidden_act: z.string().optional(),
    rope_theta: z.number().positive().optional(),
    sliding_window: z.number().positive().nullable().optional(),
    sliding_window_size: z.number().positive().nullable().optional(),
    local_layer_ids: z.array(z.number().int().nonnegative()).optional(),
    loop_config: z
      .object({
        core_start: z.number().int().nonnegative().optional(),
        core_end: z.number().int().nonnegative().optional(),
        num_passes: z.number().int().positive().optional(),
      })
      .passthrough()
      .optional(),
    quantization_config: z
      .object({
        quant_method: z.string().optional(),
        quant_algo: z.string().optional(),
        bits: z.number().optional(),
      })
      .passthrough()
      .optional(),
    vision_config: z
      .object({
        image_size: z.number().positive().optional(),
        patch_size: z.number().positive().optional(),
        hidden_size: z.number().positive().optional(),
        num_hidden_layers: z.number().positive().optional(),
      })
      .passthrough()
      .optional(),
    text_config: hfNestedTextConfigSchema,
    language_config: hfNestedTextConfigSchema,
  })
  .passthrough();

export type HfConfigJson = z.infer<typeof hfConfigJsonSchema>;

export const hfPreprocessorConfigSchema = z
  .object({
    feature_extractor_type: z.string().optional(),
    image_processor_type: z.string().optional(),
    processor_class: z.string().optional(),
    sampling_rate: z.number().positive().optional(),
    feature_size: z.number().positive().optional(),
    nb_max_frames: z.number().positive().optional(),
    chunk_length: z.number().positive().optional(),
    size: z
      .union([
        z.number(),
        z.object({
          height: z.number().optional(),
          width: z.number().optional(),
          shortest_edge: z.number().optional(),
          longest_edge: z.number().optional(),
        }),
      ])
      .optional(),
  })
  .passthrough();

export type HfPreprocessorConfig = z.infer<typeof hfPreprocessorConfigSchema>;

export const hfTokenizerConfigSchema = z
  .object({
    tokenizer_class: z.string().optional(),
    model_max_length: z.number().optional(),
    chat_template: z
      .union([
        z.string(),
        z.array(z.object({ name: z.string().optional(), template: z.string().optional() }).passthrough()),
      ])
      .optional(),
  })
  .passthrough();

export type HfTokenizerConfig = z.infer<typeof hfTokenizerConfigSchema>;

export const hfPoolingConfigSchema = z
  .object({
    word_embedding_dimension: z.number().positive().optional(),
    pooling_mode_cls_token: z.boolean().optional(),
    pooling_mode_mean_tokens: z.boolean().optional(),
    pooling_mode_max_tokens: z.boolean().optional(),
    pooling_mode_lasttoken: z.boolean().optional(),
  })
  .passthrough();

export type HfPoolingConfig = z.infer<typeof hfPoolingConfigSchema>;

export const hfPaperSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    summary: z.string().optional(),
    publishedAt: z.string().optional(),
  })
  .passthrough();

export type HfPaperInfo = z.infer<typeof hfPaperSchema>;

export interface EvidenceSource {
  readonly label: string;
  readonly url: string;
}

export interface GroundedPoint {
  readonly text: string;
  readonly sources: readonly EvidenceSource[];
}

export interface TaskFitHighlight {
  readonly task: string;
  readonly detail: string;
  readonly sources: readonly EvidenceSource[];
}

export interface ModelUnderstanding {
  readonly generatedBy: "hf-router-ai" | "llm-grounded" | "primary-source-synthesis";
  readonly generatorModel?: string | null;
  /** Everyday-language 2–3 sentence summary written for non-technical users. */
  readonly plainSummary: string;
  /** Verified tasks this model is genuinely suited for (never invented). */
  readonly taskFit: readonly TaskFitHighlight[];
  /** Practical benefits translated from specs/benchmarks into plain English. */
  readonly whyItsUseful: readonly GroundedPoint[];
  readonly whatItDoes: {
    readonly summary: string;
    readonly points: readonly GroundedPoint[];
    readonly sources: readonly EvidenceSource[];
  };
  readonly howItWorks: {
    readonly summary: string;
    readonly points: readonly GroundedPoint[];
    readonly sources: readonly EvidenceSource[];
  };
  readonly whatYouCanBuild: {
    readonly points: readonly GroundedPoint[];
    readonly missingDocumentationNote: string | null;
  };
  readonly limitations: {
    readonly points: readonly GroundedPoint[];
    readonly missingDocumentationNote: string | null;
  };
  readonly unverifiedOrMissing: readonly string[];
  readonly allSources: readonly EvidenceSource[];
}

export interface HostedInferenceProvider {
  readonly provider: string;
  readonly status: string;
  readonly task: string | null;
  readonly latencyMs: number | null;
}

export interface HostedInferenceInfo {
  readonly available: boolean;
  readonly status: string | null;
  readonly providers: readonly HostedInferenceProvider[];
}

export interface BenchmarkEntry {
  readonly benchmark: string;
  readonly metric: string;
  readonly score: string;
  readonly source: "Model Card Metadata" | "Model Card README";
}

export interface InstallationSnippet {
  readonly id: string;
  readonly label: string;
  readonly language: "bash" | "python";
  readonly code: string;
  readonly note: string;
  readonly requiresGgufConversion?: boolean;
}

export interface MemoryPrecisionOption {
  readonly id: "int4" | "int8" | "fp16" | "fp32";
  readonly label: string;
  readonly sublabel: string;
  readonly totalGb: number;
  readonly weightsGb: number;
  readonly recommended: boolean;
}

export interface MemoryFootprint {
  fp16Gb: number;
  int8Gb: number;
  int4Gb: number;
  kvCache4kGb: number;
  runtimeOverheadGb: number;
  defaultEvalPrecision: "INT4 (Q4)" | "FP16";
  /** Task-relevant precision options (e.g. hides 4-bit on small encoders/ASR). */
  relevantOptions: readonly MemoryPrecisionOption[];
}

export interface HardwareTierVerdict {
  tierId: HardwareTierId;
  name: string;
  specSummary: string;
  level: CompatibilityLevel;
  label: string;
  explanation: string;
  estimatedTokPerSec: number | null;
  recommendedPrecision: "FP16" | "INT8" | "INT4 (Q4)" | "Multi-GPU / Cloud" | "Unknown";
}

export type DataBasis = "measured" | "sourced" | "estimated" | "unknown";

export type CompatibilityOutcome =
  | "compatible"
  | "limited"
  | "not-recommended"
  | "insufficient-metadata";

export type QuantizationProvenance =
  | "official-checkpoint"
  | "third-party-quant"
  | "theoretical-estimate"
  | "unsupported";

export interface QuantizationVariant {
  readonly id: string;
  readonly label: string;
  readonly precisionFormat: string;
  readonly provenance: QuantizationProvenance;
  readonly provenanceLabel: string;
  /** True when this format is an unverified theoretical estimate (never published in repo). */
  readonly isTheoretical?: boolean;
  /** Exact measured checkpoint bytes on disk (null for theoretical estimates). */
  readonly checkpointBytes: number | null;
  /** Runtime weight memory in bytes. For MEASURED checkpoints, equals exact disk tensor bytes. */
  readonly weightMemoryBytes: number | null;
  /** Quantization scale/block metadata bytes (0 for measured checkpoints; explicit for theoretical). */
  readonly quantizationOverheadBytes: number;
  /** Measured or estimated offloadable lookup table bytes (Engram / N-gram) inside this variant. */
  readonly offloadableTableBytes?: number;
  /** Verified GGUF mixed-quant tensor distribution parsed from real GGUF header. */
  readonly ggufQuantDistribution?: readonly GgufQuantDistributionEntry[];
  /** Effective bits per weight measured from GGUF header or theoretical formula. */
  readonly bitsPerWeight?: number | null;
  /** Source HF repo ID when resolved from a verified community quant repo (e.g. unsloth, bartowski). */
  readonly sourceRepoId?: string;
  readonly supportedBackends: readonly string[];
  readonly requiresNvfp4OrDequant: boolean;
  readonly note: string;
}

export type ArchitectureParadigm =
  | "transformer"
  | "pure-ssm"
  | "hybrid-ssm"
  | "native-1bit";

export interface VerifiedModelMetadata {
  readonly repoId: string;
  readonly publisher: string;
  readonly modelName: string;
  readonly revision: string | null;
  readonly verifiedAt: string;
  readonly confidence: "high" | "medium" | "low";
  readonly sources: readonly string[];
  readonly totalParameters: number | null;
  readonly activeParameters: number | null;
  readonly architectureClass: "MoE" | "Dense" | "Encoder-Decoder" | "Encoder" | "Unknown";
  readonly architectureName: string | null;
  readonly modelType?: string | null;
  /** Explicit per-layer architecture dispatch (full attn, SWA, linear/DeltaNet/SSM, MLA). */
  readonly layerDispatch?: LayerArchitectureDispatch;
  /** Structural weight bucketing (resident backbone vs offloadable Engram/N-gram tables vs optional modules). */
  readonly weightBuckets?: StructuralWeightBuckets;
  /** Number of repository weight/config files inspected during verification. */
  readonly inspectedFileCount?: number;
  /** Outcome of live HTTP Range binary header inspection (prevents fake MEASURED badges on failures/timeouts). */
  readonly headerInspectionStatus?: BinaryInspectionStatus;
  /** Exact failure or partial-inspection diagnostic surfaced inside Audit Math & Provenance. */
  readonly headerInspectionReason?: string | null;
  /** True only when this architecture has verified AWQ / GPTQ kernel support. */
  readonly supportsAwqGptq?: boolean;
  /** First-class architecture paradigm (additive: defaults to "transformer"). */
  readonly paradigm?: ArchitectureParadigm;
  readonly paradigmLabel?: string;
  readonly paradigmNote?: string | null;
  readonly ssmLayers?: number | null;
  readonly attentionLayers?: number | null;
  readonly ssmStateSize?: number | null;
  readonly ssmConvKernel?: number | null;
  readonly ssmExpand?: number | null;
  readonly isNative1Bit?: boolean;
  readonly isMultimodal: boolean;
  readonly numLayers: number | null;
  readonly hiddenSize: number | null;
  readonly numAttentionHeads: number | null;
  readonly numKeyValueHeads: number | null;
  readonly headDim: number | null;
  readonly slidingWindowSize: number | null;
  readonly localLayerCount: number | null;
  readonly loopPasses: number | null;
  readonly loopCoreLayers: number | null;
  readonly totalExperts: number | null;
  readonly activeExperts: number | null;
  readonly maxContextTokens: number | null;
  readonly nativeWeightFormat: string | null;
  readonly nativeDtypeBreakdown: Readonly<Record<string, number>> | null;
  /** Measured primary checkpoint weight shards in bytes (no double-counting). */
  readonly primaryWeightBytes: number | null;
  readonly primaryShardCount: number;
  /** Optional auxiliary weight files (e.g. mtp.safetensors) kept separate from primary weights. */
  readonly auxiliaryWeightBytes: number;
  readonly totalCheckpointBytes: number | null;
  readonly variants: readonly QuantizationVariant[];
  readonly missingFields: readonly string[];
}
export interface HardwareAnalysis {
  workloadFamily: WorkloadFamily;
  verifiedMetadata?: VerifiedModelMetadata;
  parameterCount: number | null;
  parameterBillions: number | null;
  activeParameterBillions: number | null;
  isMoE: boolean;
  nativePrecision: string | null;
  embeddingDimension: number | null;
  parameterDisplay: string;
  parameterSource: ParameterSource;
  memory: MemoryFootprint | null;
  tiers: readonly HardwareTierVerdict[];
}

export interface LicenseAnalysis {
  rawLicense: string | null;
  displayName: string;
  status: LicenseStatus;
  badgeText: string;
  commercialUseAllowed: boolean | null;
  summary: string;
  requirements: readonly string[];
}

export interface ContextWindowInfo {
  tokens: number;
  approxWords: number;
  sourceField: string;
}

export interface TaxonomyAnalysis {
  pipelineTag: string;
  workloadFamily: WorkloadFamily;
  taskLabel: string;
  taskCategory: string;
  architecture: string | null;
  modelType: string | null;
  baseModel: string | null;
  languages: readonly string[];
  tuningStatus: TuningStatus;
  baseModelWarning: string | null;
  quantizationFormat: string | null;
  specializations: readonly string[];
  contextWindow: ContextWindowInfo | null;
  idealUseCases: readonly string[];
  caveats: readonly string[];
}

export interface ReadmeAnalysis {
  overview: string | null;
  highlights: readonly string[];
  limitations: readonly string[];
  promptTemplateHints: readonly string[];
  benchmarks: readonly BenchmarkEntry[];
  hasModelCard: boolean;
}

export type DeploymentTier = 1 | 2 | 3 | 4;

export type SmartTrioRole =
  | "Closest peer"
  | "Lighter & faster"
  | "Higher capacity";

export interface RecommendedAlternative {
  readonly repoId: string;
  readonly modelName: string;
  readonly author: string;
  readonly taskLabel: string;
  readonly parameterDisplay: string;
  readonly parameterBillions: number | null;
  /** Normalized minimum usable memory footprint in GB (single source of truth across card & modal). */
  readonly usableMemGb?: number | null;
  readonly requiredMemoryGb: number | null;
  readonly memoryPrecisionLabel?: "1.58-bit" | "Q4" | "BF16" | "FP16";
  readonly fp16MemoryGb?: number | null;
  readonly int4MemoryGb?: number | null;
  readonly nativePrecision?: string | null;
  readonly maxContextTokens?: number | null;
  readonly downloads30d: number;
  readonly likes: number;
  /** Single source of truth for whether a live hosted inference API endpoint exists. */
  readonly hasLiveHostedApi?: boolean;
  readonly hostedInference: boolean;
  readonly licenseStatus: LicenseStatus;
  readonly licenseName?: string | null;
  readonly licenseBadge?: string;
  readonly gated?: boolean;
  readonly comparisonRole?: SmartTrioRole;
  readonly deploymentTier?: DeploymentTier;
  readonly closenessScore?: number;
  readonly reason: string;
  readonly laptopLevel: CompatibilityLevel;
  readonly laptopLabel: string;
}

export interface ChatTemplateCapabilities {
  readonly toolCalling: boolean;
  readonly reasoning: boolean;
  readonly systemPrompt: boolean;
}

export interface ReportCacheMeta {
  readonly source: "live" | "supabase";
  readonly isStaleFallback: boolean;
  readonly cachedAt?: string;
}

export interface ModelXRayReport {
  repoId: string;
  hubUrl: string;
  author: string;
  authorAvatarUrl?: string | null;
  modelName: string;
  downloads: number;
  downloadsAllTime: number | null;
  likes: number;
  trendingScore: number | null;
  createdAt: string | null;
  lastModified: string | null;
  libraryName: string | null;
  gated: boolean;
  origin?: OriginProfile;
  chatCapabilities?: ChatTemplateCapabilities;
  tags: readonly string[];
  hostedInference: HostedInferenceInfo;
  hardware: HardwareAnalysis;
  license: LicenseAnalysis;
  taxonomy: TaxonomyAnalysis;
  readme: ReadmeAnalysis;
  understanding: ModelUnderstanding;
  benchmarks: readonly BenchmarkEntry[];
  alternatives: readonly RecommendedAlternative[];
  installation: readonly InstallationSnippet[];
  downloadCatalog?: ModelDownloadSummary;
  analyzedAt: string;
  cacheMeta?: ReportCacheMeta;
}

export type DiscoveryCategoryId =
  | "trending-laptop"
  | "coding"
  | "lightweight-hosted"
  | "new-notable"
  | "trending"
  | "most-downloaded"
  | "most-liked"
  | "recently-released"
  | "recently-updated"
  | "lightweight"
  | "hosted-inference";

export interface DiscoveryModelItem {
  readonly repoId: string;
  readonly modelName: string;
  readonly author: string;
  readonly taskLabel: string;
  readonly pipelineTag: string;
  readonly parameterDisplay: string;
  readonly parameterBillions: number | null;
  readonly downloads30d: number;
  readonly downloadsAllTime: number | null;
  readonly likes: number;
  readonly trendingScore: number | null;
  readonly createdAt: string | null;
  readonly lastModified: string | null;
  readonly hostedInference: boolean;
  readonly hostedProviderCount: number;
  readonly hostedProviderName: string | null;
  readonly licenseName: string | null;
  readonly licenseBadge: string;
  readonly licenseStatus: LicenseStatus;
  readonly whyConsider: string;
  readonly tierVerdicts: Record<
    HardwareTierId,
    {
      readonly level: CompatibilityLevel;
      readonly label: string;
      readonly estimatedTokPerSec: number | null;
    }
  >;
}

export interface DiscoveryCollection {
  readonly id: DiscoveryCategoryId;
  readonly title: string;
  readonly subtitle: string;
  readonly group: "curated" | "rankings";
  readonly items: readonly DiscoveryModelItem[];
}

export interface DiscoveryFeed {
  readonly fetchedAt: string;
  readonly collections: readonly DiscoveryCollection[];
}
