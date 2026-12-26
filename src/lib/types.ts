export type AttentionType =
  | 'full'
  | 'gqa'
  | 'mqa'
  | 'mixed'
  | 'mla'
  | 'hybrid-linear'
  | 'compressed';

export interface Model {
  id: string;
  displayName: string;
  developer: string;
  hfRepo: string;
  params: number;
  isMoE: boolean;
  activeParams: number | null;
  arch: {
    layers: number;
    attnHeads: number;
    kvHeads: number;
    headDim: number;
    hiddenSize: number;
    vocabSize: number;
    tiedEmbeddings: boolean;
    maxContext: number;
    attentionType: AttentionType;
    slidingWindowSize: number | null;
    fullAttentionRatio: number | null;
    kvLoraRank: number | null;
    // Mixed attention only: KV shape of the full-attention layers when it differs from the
    // sliding layers (Gemma 4: 4 × 512 global vs 16 × 256 sliding). Absent/null → same.
    fullKvHeads?: number | null;
    fullHeadDim?: number | null;
    // Compressed attention only (DeepSeek V4): per-layer KV compression ratio — 0 means a
    // sliding-window-only layer, r > 0 caches ctx / r compressed entries plus the window.
    // The densest ratio's layers (CSA) also keep an indexer key of indexHeadDim per entry.
    compressRatios?: number[] | null;
    indexHeadDim?: number | null;
    // MLA only: sparse-attention (DSA) indexer keys — indexedLayers layers each cache one
    // indexHeadDim key per token (DeepSeek V3.2, GLM-5.3, Kimi K3.1, Mistral Large 4).
    indexedLayers?: number | null;
    // MLA only: layers that own a KV cache when some reuse another layer's (Mistral Large 4
    // kv_source_layers: 63 of 72). Absent → every MLA layer caches its own.
    kvSourceLayers?: number | null;
    qkRopeHeadDim: number | null;
  };
}

export interface QuantLevel {
  id: string;
  name: string;
  bytesPerParam: number;
  /**
   * Approximate perplexity delta vs FP16, used by the recommender to rank
   * (weight, kv) combinations. Rough rule-of-thumb values from llama.cpp
   * benchmarks; relative ordering matters more than the absolutes.
   */
  qualityLoss: number;
  description: string;
}

export interface KvCacheQuant {
  id: string;
  name: string;
  bytesPerElement: number;
  /** See QuantLevel.qualityLoss. */
  qualityLoss: number;
  description: string;
}

// "Recommend best …" sentinels for the Profile / Controls UI. Deliberately omit
// the bytes-per-* field so they cannot be passed where math expects a real quant
// — TypeScript will reject `kvCacheGB(model, ctx, AUTO_KV_QUANT)` at compile time.
export interface AutoQuantSentinel {
  id: 'auto';
  name: string;
  description: string;
}

export interface AutoKvQuantSentinel {
  id: 'auto';
  name: string;
  description: string;
}

// Union types used by UI surfaces (Controls, App) where either the auto sentinel
// or a concrete quant can flow through. The recommender output, ModelRow, and
// memory functions all use the concrete types only.
export type WeightQuantOption = QuantLevel | AutoQuantSentinel;
export type KvCacheQuantOption = KvCacheQuant | AutoKvQuantSentinel;

export interface MemoryEstimate {
  weightsGB: number;
  kvCacheGB: number;
  overheadGB: number;
  totalGB: number;
  rangeGB: { low: number; high: number };
}

export interface SpeedEstimate {
  theoreticalTps: number;
  lowTps: number;
  highTps: number;
  weightBytesPerToken: number;
  kvBytesPerToken: number;
  bandwidthGBps: number;
}
