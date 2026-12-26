import { DEFAULT_KV_CACHE_QUANT } from './kvCacheQuants';
import type { KvCacheQuant, Model, QuantLevel, MemoryEstimate, SpeedEstimate } from './types';

// Framework overhead bumped 0.5 → 0.75 after RTX 4070 + RTX 5070 Ti measurements
// on Gemma 2 9B showed the constant 0.5 was too tight: across both GPUs and
// every (ctx, kv-quant) combo, measured peak VRAM sat 0.6–1.0 GB above
// (weights + kv). The 3060 + Llama 3.1 8B data showed the same direction with
// smaller magnitude (~0.6 GB extra), so 0.75 is a data-backed midpoint.
const FRAMEWORK_OVERHEAD_GB = 0.75;
// Low factor lowered 0.95 → 0.90 after Qwen3 8B Q4_K_M on RTX 4070 + RTX 5070 Ti
// landed 0.94–0.95 of the point estimate (i.e. just below the 0.95 floor by
// 12–16 MiB / ~0.2%). Reverse-solving says Qwen's real overhead at small ctx is
// ~0.4 GB, vs Gemma's ~1.0 GB — the constant 0.75 GB has to compromise. 0.90
// gives architecture-specific variability and nvidia-smi 1Hz sampling slack.
const ESTIMATE_LOW_FACTOR = 0.9;
// High factor bumped 1.20 → 1.30 to bracket Gemma 2 9B's higher per-config
// scratch/activation memory (large vocab + mixed-attention compute buffers
// llama.cpp allocates beyond the weights+KV+overhead model). Tightest fit is
// gemma+rtx-4070+ctx=4096+q4_0 at measured/point ≈ 1.23; 1.30 gives ~5%
// headroom. Future per-model architecture-aware overhead would let us tighten.
const ESTIMATE_HIGH_FACTOR = 1.3;
export const DECODE_EFFICIENCY_LOW = 0.5;
// Bumped 0.85 → 0.92 based on RTX 3060 + Llama 3.1 8B Q4_K_M measurements:
// every fp16-KV decode came in at 0.85–0.904 of the bandwidth-bound theoretical
// max (see benchmarks/measurements/llama-3-1-8b__rtx-3060-12gb.json). 0.92
// gives ~1.5% headroom over the observed max. Future multi-GPU data may
// revise this further.
export const DECODE_EFFICIENCY_HIGH = 0.92;

export function weightsGB(model: Model, quant: QuantLevel): number {
  return model.params * quant.bytesPerParam;
}

// kvQuant defaults to FP16 to preserve the historical hard-coded behavior for any
// callsite that hasn't been threaded through yet.
export function kvCacheGB(model: Model, contextLen: number, kvQuant?: KvCacheQuant): number {
  const ctx = Math.min(contextLen, model.arch.maxContext);
  const bpe = (kvQuant ?? DEFAULT_KV_CACHE_QUANT).bytesPerElement;
  const {
    layers,
    kvHeads,
    headDim,
    attentionType,
    slidingWindowSize,
    fullAttentionRatio,
    kvLoraRank,
    qkRopeHeadDim,
    fullKvHeads,
    fullHeadDim,
    compressRatios,
    indexHeadDim,
    indexedLayers,
    kvSourceLayers,
  } = model.arch;

  if (attentionType === 'compressed' && compressRatios) {
    // DeepSeek V4 CSA/HCA: each layer keeps the last slidingWindowSize tokens plus
    // ceil(ctx / r) compressed entries. One shared K=V vector (kvHeads × headDim) per
    // entry; the densest-ratio (CSA) layers add an indexer key per compressed entry.
    const window = Math.min(ctx, slidingWindowSize ?? 0);
    const nonzero = compressRatios.filter((r) => r > 0);
    const csaRatio = nonzero.length > 0 ? Math.min(...nonzero) : 0;
    let elements = 0;
    for (const r of compressRatios) {
      const compressed = r > 0 ? Math.ceil(ctx / r) : 0;
      elements += (compressed + window) * kvHeads * headDim;
      if (r > 0 && r === csaRatio) elements += compressed * (indexHeadDim ?? 0);
    }
    return (elements * bpe) / 1e9;
  }

  if (attentionType === 'mla') {
    // MLA stores a compressed KV latent + a rope-K cache, shared across all heads (per layer).
    // Per token per layer: (kv_lora_rank + qk_rope_head_dim) × bytesPerElement.
    // MLA + linear hybrids (Kimi K3) set fullAttentionRatio: only the MLA layers cache
    // per-token state; the linear-attention layers' fixed state folds into overhead.
    const perTokenPerLayer = ((kvLoraRank ?? 0) + (qkRopeHeadDim ?? 0)) * bpe;
    const mlaLayers =
      kvSourceLayers ??
      (fullAttentionRatio === null ? layers : Math.round(layers * fullAttentionRatio));
    // DSA indexer: one indexHeadDim key per token on each layer with its own indexer.
    const indexerPerToken = (indexedLayers ?? 0) * (indexHeadDim ?? 0) * bpe;
    return ((mlaLayers * perTokenPerLayer + indexerPerToken) * ctx) / 1e9;
  }

  // Standard KV: 2 (K + V) × kv_heads × head_dim × ctx × bytesPerElement.
  const bytesPerLayerAt = (c: number) => 2 * kvHeads * headDim * c * bpe;

  if (attentionType === 'mixed') {
    const fullLayers = Math.round(layers * (fullAttentionRatio ?? 0));
    const slidingLayers = layers - fullLayers;
    const slidingCtx = Math.min(ctx, slidingWindowSize ?? ctx);
    // Full layers may use their own KV shape (Gemma 4 global layers: fewer, wider heads).
    const fullBytesPerLayer = 2 * (fullKvHeads ?? kvHeads) * (fullHeadDim ?? headDim) * ctx * bpe;
    const bytes = fullLayers * fullBytesPerLayer + slidingLayers * bytesPerLayerAt(slidingCtx);
    return bytes / 1e9;
  }

  // Linear-attention layers (Gated DeltaNet etc.) keep a constant-size recurrent state
  // independent of context length — small enough to fold into framework_overhead. Only
  // the full-attention layers contribute the standard KV cost.
  if (attentionType === 'hybrid-linear') {
    const fullLayers = Math.round(layers * (fullAttentionRatio ?? 0));
    return (fullLayers * bytesPerLayerAt(ctx)) / 1e9;
  }

  return (layers * bytesPerLayerAt(ctx)) / 1e9;
}

export function decodeTokensPerSecond(
  model: Model,
  quant: QuantLevel,
  contextLen: number,
  bandwidthGBps: number,
  kvQuant?: KvCacheQuant,
): SpeedEstimate {
  const activeParams =
    model.isMoE && model.activeParams !== null ? model.activeParams : model.params;
  const weightBytesPerToken = activeParams * quant.bytesPerParam * 1e9;
  const kvBytesPerToken = kvCacheGB(model, contextLen, kvQuant) * 1e9;
  const bytesPerToken = weightBytesPerToken + kvBytesPerToken;
  const theoreticalTps = (bandwidthGBps * 1e9) / bytesPerToken;
  return {
    theoreticalTps,
    lowTps: theoreticalTps * DECODE_EFFICIENCY_LOW,
    highTps: theoreticalTps * DECODE_EFFICIENCY_HIGH,
    weightBytesPerToken,
    kvBytesPerToken,
    bandwidthGBps,
  };
}

export function estimateMemory(
  model: Model,
  quant: QuantLevel,
  contextLen: number,
  kvQuant?: KvCacheQuant,
): MemoryEstimate {
  const weights = weightsGB(model, quant);
  const kv = kvCacheGB(model, contextLen, kvQuant);
  const overhead = FRAMEWORK_OVERHEAD_GB;
  const total = weights + kv + overhead;
  return {
    weightsGB: weights,
    kvCacheGB: kv,
    overheadGB: overhead,
    totalGB: total,
    rangeGB: {
      low: total * ESTIMATE_LOW_FACTOR,
      high: total * ESTIMATE_HIGH_FACTOR,
    },
  };
}
