import { describe, expect, test } from 'vitest';
import {
  checkParamsOverride,
  checkSourceOverrides,
  flattenConfig,
  isQuantizedCheckpoint,
  compressedLayout,
  detectAttention,
  fullLayerKvShape,
  mlaExtras,
  mixedWindow,
  unmodeledAttentionKeys,
} from './hfArch';

describe('detectAttention', () => {
  test('plain MLA (Kimi K2 / DeepSeek V3) has no full-attention ratio', () => {
    const r = detectAttention(undefined, 64, 64, {
      num_hidden_layers: 61,
      kv_lora_rank: 512,
      qk_rope_head_dim: 64,
    });
    expect(r).toEqual({ type: 'mla', fullAttentionRatio: null });
  });

  test('MLA + KDA hybrid (Kimi K3) carries the MLA-layer share', () => {
    const full = [4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48, 52, 56, 60, 64, 68, 72, 76, 80];
    const r = detectAttention(undefined, 96, 96, {
      num_hidden_layers: 93,
      kv_lora_rank: 512,
      qk_rope_head_dim: 64,
      linear_attn_config: { full_attn_layers: [...full, 84, 88, 92, 93] },
    });
    expect(r.type).toBe('mla');
    expect(r.fullAttentionRatio).toBeCloseTo(24 / 93, 12);
  });

  test('full_attn_layers covering every layer is plain MLA', () => {
    const r = detectAttention(undefined, 8, 8, {
      num_hidden_layers: 3,
      kv_lora_rank: 512,
      qk_rope_head_dim: 64,
      linear_attn_config: { full_attn_layers: [1, 2, 3] },
    });
    expect(r.fullAttentionRatio).toBeNull();
  });

  test('an empty full_attn_layers list is refused, not read as zero KV', () => {
    expect(() =>
      detectAttention(undefined, 8, 8, {
        num_hidden_layers: 3,
        kv_lora_rank: 512,
        qk_rope_head_dim: 64,
        linear_attn_config: { full_attn_layers: [] },
      }),
    ).toThrow(/full_attn_layers is empty/);
  });

  test('MLA wins over layer_types (Mistral Large 4 lists indexed_attention layers)', () => {
    const r = detectAttention(undefined, 64, 64, {
      num_hidden_layers: 2,
      kv_lora_rank: 512,
      qk_rope_head_dim: 64,
      layer_types: ['indexed_attention', 'indexed_attention'],
    });
    expect(r.type).toBe('mla');
  });

  test('hybrid-linear and Gemma-style mixed still detect', () => {
    expect(detectAttention(undefined, 16, 2, { full_attention_interval: 4 })).toEqual({
      type: 'hybrid-linear',
      fullAttentionRatio: 0.25,
    });
    const mixed = detectAttention(undefined, 16, 8, {
      layer_types: ['sliding_attention', 'sliding_attention', 'full_attention'],
    });
    expect(mixed.type).toBe('mixed');
    expect(mixed.fullAttentionRatio).toBeCloseTo(1 / 3, 12);
  });
});

describe('detectAttention — layouts added for Gemma 3/4, Llama 4, DeepSeek V4', () => {
  test('Gemma 3 4B: sliding_window_pattern 6 over 34 layers is 5 full layers, not 6', () => {
    const r = detectAttention(undefined, 8, 4, {
      num_hidden_layers: 34,
      sliding_window: 1024,
      sliding_window_pattern: 6,
    });
    expect(r.type).toBe('mixed');
    expect(Math.round(34 * r.fullAttentionRatio!)).toBe(5);
  });

  test('Llama 4 chunked attention: every 4th (NoPE) layer is global, chunk is the window', () => {
    const cfg = { num_hidden_layers: 48, attention_chunk_size: 8192, no_rope_layers: [] };
    const r = detectAttention(undefined, 40, 8, cfg);
    expect(r).toEqual({ type: 'mixed', fullAttentionRatio: 12 / 48 });
    expect(mixedWindow(cfg)).toBe(8192);
    // An explicit list wins: 0 marks a NoPE/global layer.
    const explicit = detectAttention(undefined, 40, 8, {
      num_hidden_layers: 4,
      attention_chunk_size: 8192,
      no_rope_layers: [1, 0, 1, 0],
    });
    expect(explicit.fullAttentionRatio).toBe(0.5);
  });

  test('Gemma 4 global layers carry their own KV shape', () => {
    expect(fullLayerKvShape({ num_global_key_value_heads: 4, global_head_dim: 512 })).toEqual({
      fullKvHeads: 4,
      fullHeadDim: 512,
    });
    expect(fullLayerKvShape({})).toEqual({ fullKvHeads: null, fullHeadDim: null });
  });

  test('DeepSeek V4 compress_ratios → compressed, MTP entries trimmed', () => {
    const cfg = {
      num_hidden_layers: 3,
      num_key_value_heads: 1,
      sliding_window: 128,
      compress_ratios: [0, 4, 128, 4],
      index_head_dim: 128,
    };
    expect(detectAttention(undefined, 64, 1, cfg).type).toBe('compressed');
    expect(compressedLayout(cfg)).toEqual({ compressRatios: [0, 4, 128], indexHeadDim: 128 });
  });

  test('layouts the math cannot represent are reported, not silently read as GQA', () => {
    expect(unmodeledAttentionKeys({ hybrid_override_pattern: 'M-M*' })).toHaveLength(1);
    expect(unmodeledAttentionKeys({ num_kv_shared_layers: 18 })).toHaveLength(1);
    expect(unmodeledAttentionKeys({ num_kv_shared_layers: 0 })).toHaveLength(0);
    expect(unmodeledAttentionKeys({ kv_source_layer_ids: [2, 8] })).toHaveLength(1);
  });

  test('overrides that need per-layer data are refused', () => {
    expect(() => detectAttention('mixed', 8, 8, {})).toThrow(/not supported/);
    expect(detectAttention('gqa', 8, 2, {}).type).toBe('gqa');
  });
});

describe('checkParamsOverride', () => {
  test('absent or positive passes', () => {
    expect(() => checkParamsOverride('a/b', undefined)).not.toThrow();
    expect(() => checkParamsOverride('a/b', 1000)).not.toThrow();
  });
  test.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])('rejects %s', (v) => {
    expect(() => checkParamsOverride('a/b', v)).toThrow(/positive number/);
  });
});

describe('mlaExtras — DSA indexers and KV reuse', () => {
  test('DeepSeek V3.2: index_head_dim with no indexer_types → indexer on every layer', () => {
    expect(mlaExtras({ num_hidden_layers: 61, index_head_dim: 128 })).toEqual({
      indexHeadDim: 128,
      indexedLayers: 61,
    });
  });

  test('GLM-5.x / Mistral Large 4: only "full" indexer_types layers own keys', () => {
    const types = [...Array(21).fill('full'), ...Array(57).fill('shared')];
    expect(mlaExtras({ num_hidden_layers: 78, index_head_dim: 128, indexer_types: types })).toEqual(
      { indexHeadDim: 128, indexedLayers: 21 },
    );
  });

  test('Kimi K3.1: dsa_config.dsa_layers', () => {
    const r = mlaExtras({
      num_hidden_layers: 93,
      dsa_config: { dsa_layers: Array.from({ length: 24 }, (_, i) => i), index_head_dim: 128 },
    });
    expect(r).toEqual({ indexHeadDim: 128, indexedLayers: 24 });
  });

  test('Mistral Large 4: kv_source_layers → distinct KV owners', () => {
    const src = Array.from({ length: 72 }, (_, i) => i);
    for (const i of [39, 43, 47, 51, 55, 59, 63, 67, 71]) src[i] = 35;
    expect(mlaExtras({ num_hidden_layers: 72, kv_source_layers: src }).kvSourceLayers).toBe(63);
  });

  test('plain MLA has no extras', () => {
    expect(mlaExtras({ num_hidden_layers: 61 })).toEqual({});
  });
});

describe('detectAttention — more layouts', () => {
  test('layer_types with linear_attention is hybrid-linear, not mixed', () => {
    const r = detectAttention(undefined, 16, 2, {
      layer_types: ['linear_attention', 'linear_attention', 'linear_attention', 'full_attention'],
    });
    expect(r).toEqual({ type: 'hybrid-linear', fullAttentionRatio: 0.25 });
  });

  test('looped models are reported as unmodeled', () => {
    expect(unmodeledAttentionKeys({ loop_cycles: 2 })).toHaveLength(1);
    expect(unmodeledAttentionKeys({ loop_cycles: 1 })).toHaveLength(0);
  });
});

describe('flattenConfig / isQuantizedCheckpoint', () => {
  test('multimodal: top-level quantization_config and dtype reach the text config', () => {
    const cfg = flattenConfig({
      quantization_config: { quant_method: 'fp8' },
      torch_dtype: 'bfloat16',
      text_config: { hidden_size: 4096 },
    });
    expect(cfg.hidden_size).toBe(4096);
    expect(cfg.torch_dtype).toBe('bfloat16');
    expect(isQuantizedCheckpoint(cfg)).toBe(true);
  });
  test('text_config values win over top-level ones', () => {
    const cfg = flattenConfig({ torch_dtype: 'float32', text_config: { torch_dtype: 'bfloat16' } });
    expect(cfg.torch_dtype).toBe('bfloat16');
  });
  test('plain configs pass through; no quantization_config → not quantized', () => {
    const cfg = flattenConfig({ hidden_size: 2048 });
    expect(cfg.hidden_size).toBe(2048);
    expect(isQuantizedCheckpoint(cfg)).toBe(false);
  });
});

describe('checkSourceOverrides', () => {
  const repo = 'org/model';
  test('maxContext must be a positive integer', () => {
    expect(() => checkSourceOverrides({ hfRepo: repo, maxContext: 0 }, false)).toThrow(
      /maxContext/,
    );
    expect(() => checkSourceOverrides({ hfRepo: repo, maxContext: 1.5 }, false)).toThrow();
    expect(() => checkSourceOverrides({ hfRepo: repo, maxContext: 262144 }, false)).not.toThrow();
  });
  test('MoE needs a positive activeParams; the discover placeholder 0 is named', () => {
    expect(() => checkSourceOverrides({ hfRepo: repo }, true)).toThrow(/activeParams/);
    expect(() => checkSourceOverrides({ hfRepo: repo, activeParams: 0 }, true)).toThrow(
      /placeholder/,
    );
    expect(() => checkSourceOverrides({ hfRepo: repo, activeParams: 3 }, true)).not.toThrow();
  });
  test('activeParams on a dense config is refused', () => {
    expect(() => checkSourceOverrides({ hfRepo: repo, activeParams: 3 }, false)).toThrow(
      /no expert count/,
    );
  });
});

describe('hybrid-linear full-layer count floors', () => {
  test('30 layers at interval 4 → 7 full layers', () => {
    const r = detectAttention(undefined, 16, 2, {
      num_hidden_layers: 30,
      full_attention_interval: 4,
    });
    expect(r.type).toBe('hybrid-linear');
    expect(Math.round(30 * r.fullAttentionRatio!)).toBe(7);
  });
});
