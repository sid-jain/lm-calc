import type { AttentionType } from '../../src/lib/types';

// The subset of HF config.json fetch-models reads (text_config already unwrapped).
export interface HfConfig {
  model_type?: string;
  hidden_size?: number;
  num_hidden_layers?: number;
  num_attention_heads?: number;
  num_key_value_heads?: number;
  vocab_size?: number;
  max_position_embeddings?: number;
  tie_word_embeddings?: boolean;
  head_dim?: number;
  sliding_window?: number | null;
  sliding_window_pattern?: number | null;
  layer_types?: string[] | null;
  full_attention_interval?: number | null;
  kv_lora_rank?: number | null;
  // Gemma 4: full-attention ("global") layers use their own KV head count and width.
  num_global_key_value_heads?: number | null;
  global_head_dim?: number | null;
  // Llama 4: RoPE layers attend within fixed chunks; every Nth layer (NoPE) is global.
  attention_chunk_size?: number | null;
  // DeepSeek V4: per-layer KV compression (0 = sliding window only), plus MTP entries.
  compress_ratios?: number[] | null;
  index_head_dim?: number | null;
  // Keys for layouts the math doesn't model; see unmodeledAttentionKeys.
  hybrid_override_pattern?: string | null;
  num_kv_shared_layers?: number | null;
  kv_source_layer_ids?: number[] | null;
  // MLA extras: DSA indexers and cross-layer KV reuse.
  indexer_types?: string[] | null;
  dsa_config?: { dsa_layers?: number[] | null; index_head_dim?: number | null } | null;
  kv_source_layers?: number[] | null;
  // Looped transformers (GLM-5.4) re-run a block of layers.
  loop_cycles?: number | null;
  // Checkpoint storage (multimodal repos keep these at the top level, outside text_config).
  quantization_config?: unknown;
  torch_dtype?: string | null;
  dtype?: string | null;
  no_rope_layers?: number[] | null;
  no_rope_layer_interval?: number | null;
  qk_rope_head_dim?: number | null;
  // Kimi Linear / Kimi K3: lists which layers are full (MLA) attention; the rest are KDA
  // linear-attention layers with constant-size state.
  linear_attn_config?: { full_attn_layers?: number[] | null } | null;
  num_experts?: number | null;
  num_local_experts?: number | null;
  n_routed_experts?: number | null;
}

// Pick the KV-cache model for a config. Order matters: compressed (DeepSeek V4) first,
// then MLA (its configs may also carry layer_types), then hybrid-linear, then Gemma-style
// sliding/full and Llama 4 chunked, then by heads.
export function detectAttention(
  override: AttentionType | undefined,
  attnHeads: number,
  kvHeads: number,
  cfg: HfConfig,
): { type: AttentionType; fullAttentionRatio: number | null } {
  if (override) {
    // These types need per-layer data (ratios, windows) an override can't supply; the
    // schema would reject the row later with a less useful message.
    if (override === 'mixed' || override === 'hybrid-linear' || override === 'compressed') {
      throw new Error(
        `attentionOverride "${override}" is not supported; use full, gqa, mqa or mla`,
      );
    }
    return { type: override, fullAttentionRatio: null };
  }
  // DeepSeek V4 compressed attention (CSA/HCA). Checked first: it also sets head_dim and
  // a single KV head, which would otherwise read as plain MQA over the full context.
  if (Array.isArray(cfg.compress_ratios) && cfg.compress_ratios.length > 0) {
    return { type: 'compressed', fullAttentionRatio: null };
  }
  // MLA: compressed-latent KV cache (DeepSeek V3 family, Kimi K2, Moonlight).
  if (cfg.kv_lora_rank && cfg.qk_rope_head_dim) {
    // Kimi K3-style hybrids interleave MLA with KDA linear-attention layers. Only the
    // MLA layers keep a per-token cache, so carry their share as fullAttentionRatio.
    const fullLayers = cfg.linear_attn_config?.full_attn_layers;
    const totalLayers = cfg.num_hidden_layers;
    if (Array.isArray(fullLayers) && totalLayers && fullLayers.length < totalLayers) {
      if (fullLayers.length === 0) {
        throw new Error('linear_attn_config.full_attn_layers is empty; set attentionOverride');
      }
      return { type: 'mla', fullAttentionRatio: fullLayers.length / totalLayers };
    }
    return { type: 'mla', fullAttentionRatio: null };
  }
  // Hybrid linear+full (Qwen 3.6): every Nth layer is full attention, the rest are
  // linear-attention variants whose KV cost is constant in context.
  if (cfg.full_attention_interval && cfg.full_attention_interval > 1) {
    // Floor, like sliding_window_pattern: 30 layers at interval 4 have 7 full layers.
    return {
      type: 'hybrid-linear',
      fullAttentionRatio: fullLayersByInterval(cfg, cfg.full_attention_interval),
    };
  }
  // Gemma-style mixed: alternating sliding-window and full layers.
  if (cfg.layer_types && Array.isArray(cfg.layer_types)) {
    // Linear/full stacks that list layers instead of setting full_attention_interval.
    if (cfg.layer_types.includes('linear_attention')) {
      const full = cfg.layer_types.filter((t) => t === 'full_attention').length;
      if (full > 0) {
        return { type: 'hybrid-linear', fullAttentionRatio: full / cfg.layer_types.length };
      }
    }
    const fullCount = cfg.layer_types.filter((t) => t === 'full_attention').length;
    if (fullCount > 0 && fullCount < cfg.layer_types.length) {
      return { type: 'mixed', fullAttentionRatio: fullCount / cfg.layer_types.length };
    }
  }
  if (cfg.sliding_window && cfg.sliding_window_pattern && cfg.sliding_window_pattern > 1) {
    // Layer i is full when (i + 1) % pattern === 0, so floor — Gemma 3 4B has 34 layers
    // at pattern 6 → 5 full layers, where round(34 / 6) would give 6.
    return {
      type: 'mixed',
      fullAttentionRatio: fullLayersByInterval(cfg, cfg.sliding_window_pattern),
    };
  }
  // Llama 4 chunked attention: RoPE layers see only their own attention_chunk_size chunk
  // (llama.cpp caches it like a sliding window); the NoPE layers are global.
  if (cfg.attention_chunk_size && cfg.num_hidden_layers) {
    const layers = cfg.num_hidden_layers;
    const explicit = Array.isArray(cfg.no_rope_layers) && cfg.no_rope_layers.length === layers;
    // no_rope_layers[i] === 0 marks a NoPE (global) layer; HF fills the list from the
    // interval (default 4) when the config leaves it empty.
    const globalLayers = explicit
      ? cfg.no_rope_layers!.filter((v) => v === 0).length
      : Math.floor(layers / (cfg.no_rope_layer_interval ?? 4));
    if (globalLayers > 0 && globalLayers < layers) {
      return { type: 'mixed', fullAttentionRatio: globalLayers / layers };
    }
  }
  // Older Gemma 2 configs omit sliding_window_pattern but the architecture is fixed:
  // every other layer is full attention. Use the model_type as a positive signal so we
  // don't accidentally apply this to Phi-3.5 (which sets sliding_window without using it).
  if (cfg.sliding_window && cfg.model_type === 'gemma2') {
    return { type: 'mixed', fullAttentionRatio: 0.5 };
  }
  // Phi-3.5 sets `sliding_window` but uses full attention. With no layer pattern and no
  // gemma model_type, that's the right default — fall through to GQA/full per heads.
  if (kvHeads === attnHeads) return { type: 'full', fullAttentionRatio: null };
  if (kvHeads === 1) return { type: 'mqa', fullAttentionRatio: null };
  return { type: 'gqa', fullAttentionRatio: null };
}

// A `params` override replaces HF's count, so a typo would silently skew every estimate.
export function checkParamsOverride(hfRepo: string, params: number | undefined): void {
  if (params !== undefined && !(Number.isFinite(params) && params > 0)) {
    throw new Error(`${hfRepo}: "params" override must be a positive number of billions`);
  }
}

function fullLayersByInterval(cfg: HfConfig, interval: number): number {
  const layers = cfg.num_hidden_layers;
  if (!layers) return 1 / interval;
  return Math.floor(layers / interval) / layers;
}

// Window for the non-full layers of a mixed model: sliding_window, or Llama 4's chunk.
export function mixedWindow(cfg: HfConfig): number | null {
  return cfg.sliding_window ?? cfg.attention_chunk_size ?? null;
}

// KV shape of the full-attention layers of a mixed model when it differs (Gemma 4).
// K and V are both counted even with attention_k_eq_v: V is taken before K's norm/RoPE,
// so the cached tensors differ.
export function fullLayerKvShape(cfg: HfConfig): {
  fullKvHeads: number | null;
  fullHeadDim: number | null;
} {
  return {
    fullKvHeads: cfg.num_global_key_value_heads ?? null,
    fullHeadDim: cfg.global_head_dim ?? null,
  };
}

// Config keys whose KV layout none of the branches above represent. Their presence would
// silently fall through to GQA/MQA and misstate KV by multiples, so fetch-models refuses
// them unless the entry sets attentionOverride (an explicit, reviewed approximation).
export function unmodeledAttentionKeys(cfg: HfConfig): string[] {
  const found: string[] = [];
  if (cfg.hybrid_override_pattern) found.push('hybrid_override_pattern (Mamba/attention hybrid)');
  if (cfg.num_kv_shared_layers && cfg.num_kv_shared_layers > 0) {
    found.push('num_kv_shared_layers (cross-layer KV sharing)');
  }
  if (Array.isArray(cfg.kv_source_layer_ids))
    found.push('kv_source_layer_ids (encoder-decoder KV)');
  if (cfg.loop_cycles && cfg.loop_cycles > 1) found.push('loop_cycles (looped layers)');
  return found;
}

// Per-layer ratios for the decoder layers only (configs append MTP-layer entries).
export function compressedLayout(cfg: HfConfig): {
  compressRatios: number[];
  indexHeadDim: number | null;
} | null {
  const layers = cfg.num_hidden_layers;
  if (!Array.isArray(cfg.compress_ratios) || !layers) return null;
  if (cfg.compress_ratios.length < layers) {
    throw new Error(
      `compress_ratios has ${cfg.compress_ratios.length} entries for ${layers} layers`,
    );
  }
  return {
    compressRatios: cfg.compress_ratios.slice(0, layers),
    indexHeadDim: cfg.index_head_dim ?? null,
  };
}

// MLA extras: DSA indexer keys and cross-layer KV reuse. Indexer layers: Kimi K3.1 lists
// them in dsa_config.dsa_layers; GLM-5.x / Mistral Large 4 mark each layer "full" (own
// indexer) or "shared" in indexer_types; DeepSeek V3.2 sets index_head_dim with an
// indexer on every layer.
export function mlaExtras(cfg: HfConfig): {
  indexHeadDim?: number;
  indexedLayers?: number;
  kvSourceLayers?: number;
} {
  const out: { indexHeadDim?: number; indexedLayers?: number; kvSourceLayers?: number } = {};
  const layers = cfg.num_hidden_layers ?? 0;
  const dsa = cfg.dsa_config;
  if (dsa?.index_head_dim && Array.isArray(dsa.dsa_layers) && dsa.dsa_layers.length > 0) {
    out.indexHeadDim = dsa.index_head_dim;
    out.indexedLayers = dsa.dsa_layers.length;
  } else if (cfg.index_head_dim) {
    const indexed = Array.isArray(cfg.indexer_types)
      ? cfg.indexer_types.filter((t) => t === 'full').length
      : layers;
    if (indexed > 0) {
      out.indexHeadDim = cfg.index_head_dim;
      out.indexedLayers = indexed;
    }
  }
  if (Array.isArray(cfg.kv_source_layers) && cfg.kv_source_layers.length === layers) {
    const owners = new Set(cfg.kv_source_layers).size;
    if (owners < layers) out.kvSourceLayers = owners;
  }
  return out;
}

// Multimodal configs nest the text architecture under text_config but keep checkpoint
// storage keys (quantization_config, torch_dtype) at the top level. Return the text
// architecture with those filled in, so the quantized-checkpoint and dtype checks see them.
export function flattenConfig(raw: Record<string, unknown>): HfConfig {
  if (!raw.text_config || typeof raw.text_config !== 'object') return raw as HfConfig;
  const text = raw.text_config as Record<string, unknown>;
  const out: Record<string, unknown> = { ...text };
  for (const k of ['quantization_config', 'torch_dtype', 'dtype']) {
    if (out[k] === undefined && raw[k] !== undefined) out[k] = raw[k];
  }
  return out as HfConfig;
}

// FP8 / MXFP4 / INT4 checkpoints still declare torch_dtype bfloat16, so byte counts can't
// be turned into params by dividing by the dtype width.
export function isQuantizedCheckpoint(cfg: HfConfig): boolean {
  return cfg.quantization_config !== undefined && cfg.quantization_config !== null;
}

// Source-entry overrides that must agree with config.json. Thrown errors name the fix.
export function checkSourceOverrides(
  src: { hfRepo: string; maxContext?: number; activeParams?: number },
  isMoE: boolean,
): void {
  if (src.maxContext !== undefined && !(Number.isInteger(src.maxContext) && src.maxContext > 0)) {
    throw new Error(`${src.hfRepo}: "maxContext" override must be a positive integer`);
  }
  if (isMoE && (src.activeParams === undefined || src.activeParams <= 0)) {
    const placeholder =
      src.activeParams === 0 ? ' (currently set to the discover-models placeholder 0)' : '';
    throw new Error(
      `${src.hfRepo}: detected MoE (config has expert count). Set "activeParams"${placeholder} ` +
        `to the per-token active parameter count from the model card, in billions.`,
    );
  }
  if (!isMoE && src.activeParams !== undefined) {
    // Dropping it silently would decode an A3B model at its total size (~10x too slow).
    throw new Error(
      `${src.hfRepo}: "activeParams" is set but config.json has no expert count. ` +
        `Check the repo, or remove "activeParams" for a dense model.`,
    );
  }
}
